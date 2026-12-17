import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { apiRequest, ApiClientError } from '../../lib/apiClient';
import { formatCairoDateTime } from '../../lib/format';
import { useTheme } from '../../contexts/ThemeContext';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { DataToolbar } from '../../components/ui/DataToolbar';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Pagination } from '../../components/ui/Pagination';
import { CardListSkeleton } from '../../components/ui/Skeleton';
import { StatusLabel } from '../../components/ui/StatusLabel';
import { Select } from '../../components/ui/Select';

interface TicketItem {
  ticketId: number;
  subject: string;
  category: 'Billing' | 'Network' | 'SIM' | 'Plan' | 'General';
  description: string;
  priority: string;
  status: 'Open' | 'In_Progress' | 'Resolved' | 'Closed';
  createdAt: string;
  customer: { fullName: string };
  assignedEmployee: { employeeId: number; fullName: string } | null;
  updates: Array<{
    updateId: number;
    authorType: 'CUSTOMER' | 'EMPLOYEE';
    message: string;
    createdAt: string;
    authorCustomer: { fullName: string } | null;
    authorEmployee: { fullName: string } | null;
  }>;
}

interface AdminTicketResponse {
  items: TicketItem[];
  employees: Array<{ employeeId: number; fullName: string; role: string }>;
}

export function AdminTicketsPage() {
  const { t } = useTranslation();
  const { lang } = useTheme();
  const qc = useQueryClient();
  const [searchParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 200);
  const [statusFilter, setStatusFilter] = useState(searchParams.get('status') || '');
  const [priorityFilter, setPriorityFilter] = useState('');

  const [activeTicketId, setActiveTicketId] = useState<number | null>(null);
  const [replyText, setReplyText] = useState('');
  // Which employee the next reply is attributed to ("الرد باسم موظف"). Defaults to the
  // ticket assignee; falls back to the acting admin account when empty.
  const [replyAsId, setReplyAsId] = useState('');
  const [busy, setBusy] = useState(false);

  const query = useQuery({
    queryKey: ['admin', 'tickets', page, statusFilter, priorityFilter, debouncedSearch],
    queryFn: async () => {
      const sp = new URLSearchParams({ page: String(page), limit: '20' });
      if (statusFilter) sp.set('status', statusFilter);
      if (priorityFilter) sp.set('priority', priorityFilter);
      if (debouncedSearch.trim()) sp.set('search', debouncedSearch.trim());
      const res = await apiRequest<AdminTicketResponse>(`/api/v1/admin/tickets?${sp.toString()}`);
      return { ...res.data, meta: res.meta as { page: number; totalPages: number; total: number } };
    },
  });

  const activeTicket = query.data?.items.find((x) => x.ticketId === activeTicketId) ?? null;

  const openTicket = (ticketId: number) => {
    setActiveTicketId(ticketId);
    const ticket = query.data?.items.find((x) => x.ticketId === ticketId);
    setReplyAsId(ticket?.assignedEmployee?.employeeId ? String(ticket.assignedEmployee.employeeId) : '');
  };

  const handleUpdate = async (
    ticketId: number,
    patch: { assignedEmployeeId?: number | null; status?: string; message?: string; replyAsEmployeeId?: number },
  ) => {
    setBusy(true);
    try {
      await apiRequest(`/api/v1/admin/tickets/${ticketId}`, {
        method: 'PATCH',
        body: patch,
      });
      toast.success(lang === 'ar' ? `تم تحديث التذكرة #${ticketId}` : `Ticket #${ticketId} updated`);
      if (patch.message) setReplyText('');
      if (patch.assignedEmployeeId !== undefined) {
        // Keep the reply attribution in sync with the linked employee.
        setReplyAsId(patch.assignedEmployeeId ? String(patch.assignedEmployeeId) : '');
      }
      await query.refetch();
      await qc.invalidateQueries({ queryKey: ['admin'] });
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  const clearFilters = () => {
    setSearch('');
    setStatusFilter('');
    setPriorityFilter('');
    setPage(1);
  };

  const statusTone = (status: TicketItem['status']) =>
    status === 'Open' ? 'warning' : status === 'In_Progress' ? 'info' : 'success';

  return (
    <div className="space-y-5">
      <h1 className="text-fluid-h1 font-extrabold text-[var(--text-primary)]">
        {t('admin.ticketsTitle')}
      </h1>

      <Card className="space-y-4">
        <DataToolbar
          searchValue={search}
          onSearchChange={(val) => {
            setSearch(val);
            setPage(1);
          }}
          searchPlaceholder={
            lang === 'ar'
              ? 'بحث برقم التذكرة أو العميل...'
              : 'Search ticket # or customer...'
          }
          totalCount={query.data?.meta.total}
          hasActiveFilters={Boolean(search || statusFilter || priorityFilter)}
          onClearFilters={clearFilters}
          filters={
            <>
              <div className="w-36">
                <Select
                  value={statusFilter}
                  onChange={(v) => {
                    setStatusFilter(v);
                    setPage(1);
                  }}
                  ariaLabel={lang === 'ar' ? 'تصفية بالحالة' : 'Filter by status'}
                  options={[
                    { value: '', label: lang === 'ar' ? 'كل الحالات' : 'All statuses' },
                    { value: 'Open', label: t('tickets.statuses.Open') },
                    { value: 'In_Progress', label: t('tickets.statuses.In_Progress') },
                    { value: 'Resolved', label: t('tickets.statuses.Resolved') },
                    { value: 'Closed', label: t('tickets.statuses.Closed') },
                  ]}
                />
              </div>
              <div className="w-36">
                <Select
                  value={priorityFilter}
                  onChange={(v) => {
                    setPriorityFilter(v);
                    setPage(1);
                  }}
                  ariaLabel={lang === 'ar' ? 'تصفية بالأولوية' : 'Filter by priority'}
                  options={[
                    { value: '', label: lang === 'ar' ? 'كل الأولويات' : 'All priorities' },
                    { value: 'Low', label: t('tickets.priorities.Low') },
                    { value: 'Medium', label: t('tickets.priorities.Medium') },
                    { value: 'High', label: t('tickets.priorities.High') },
                    { value: 'Urgent', label: t('tickets.priorities.Urgent') },
                  ]}
                />
              </div>
            </>
          }
        />

        {query.isLoading ? (
          <CardListSkeleton rows={4} />
        ) : query.isError || !query.data ? (
          <ErrorState onRetry={() => query.refetch()} />
        ) : query.data.items.length === 0 ? (
          <EmptyState
            title={t('common.noResults')}
            description={t('common.noResultsHint')}
            actionLabel={t('common.clearFilters')}
            onAction={clearFilters}
          />
        ) : (
          <>
            {/* Mobile compact cards */}
            <div className="md:hidden divide-y divide-[var(--border-hairline)]">
              {query.data.items.map((ticket) => (
                <div key={ticket.ticketId} className="py-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-[var(--text-primary)] truncate">
                        #{ticket.ticketId} · {t(`tickets.categories.${ticket.category}`, { defaultValue: ticket.category })}
                      </div>
                      <div className="text-xs text-[var(--text-secondary)] truncate">
                        {ticket.customer.fullName} ·{' '}
                        {t(`tickets.priorities.${ticket.priority}`, { defaultValue: ticket.priority })}
                      </div>
                    </div>
                    <StatusLabel
                      tone={statusTone(ticket.status)}
                      label={t(`tickets.statuses.${ticket.status}`)}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                      {formatCairoDateTime(ticket.createdAt, lang)}
                    </span>
                    <Button variant="primary" size="sm" onClick={() => openTicket(ticket.ticketId)}>
                      {lang === 'ar' ? 'إدارة' : 'Manage'}
                    </Button>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm text-start border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-xs text-[var(--text-secondary)]">
                    <th className="py-2.5 pe-3 text-start">#</th>
                    <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'العميل' : 'Customer'}</th>
                    <th className="py-2.5 px-3 text-start">{t('tickets.category')}</th>
                    <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
                    <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'المسؤول' : 'Assignee'}</th>
                    <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'التاريخ' : 'Date'}</th>
                    <th className="py-2.5 ps-3 text-end">{lang === 'ar' ? 'الإجراء' : 'Action'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {query.data.items.map((ticket) => (
                    <tr key={ticket.ticketId} className="hover:bg-[var(--bg-surface-muted)]/40">
                      <td className="py-3 pe-3 tabular-nums font-semibold">#{ticket.ticketId}</td>
                      <td className="py-3 px-3 text-xs font-semibold whitespace-nowrap">
                        {ticket.customer.fullName}
                      </td>
                      <td className="py-3 px-3 text-xs whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-lg bg-[var(--bg-surface-muted)] font-semibold text-[var(--text-primary)]">
                          {t(`tickets.categories.${ticket.category}`, { defaultValue: ticket.category })}
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <StatusLabel
                          tone={statusTone(ticket.status)}
                          label={`${t(`tickets.statuses.${ticket.status}`)} · ${t(`tickets.priorities.${ticket.priority}`, { defaultValue: ticket.priority })}`}
                        />
                      </td>
                      <td className="py-3 px-3 text-xs text-[var(--text-secondary)] whitespace-nowrap">
                        {ticket.assignedEmployee?.fullName || (lang === 'ar' ? 'غير مسند' : 'Unassigned')}
                      </td>
                      <td className="py-3 px-3 text-xs tabular-nums whitespace-nowrap">
                        {formatCairoDateTime(ticket.createdAt, lang)}
                      </td>
                      <td className="py-3 ps-3 text-end whitespace-nowrap">
                        <Button variant="primary" size="sm" onClick={() => openTicket(ticket.ticketId)}>
                          {lang === 'ar' ? 'إدارة' : 'Manage'}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <Pagination
              page={query.data.meta.page}
              totalPages={query.data.meta.totalPages}
              onPageChange={setPage}
            />
          </>
        )}
      </Card>

      {/* Ticket Management BottomSheet */}
      <BottomSheet
        open={Boolean(activeTicket)}
        onClose={() => {
          setActiveTicketId(null);
          setReplyText('');
          setReplyAsId('');
        }}
        title={activeTicket ? `#${activeTicket.ticketId} · ${activeTicket.subject}` : ''}
        subtitle={activeTicket?.customer.fullName}
      >
        {activeTicket && query.data ? (
          <div className="space-y-4">
            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{activeTicket.description}</p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-semibold mb-1">
                  {lang === 'ar' ? 'الموظف المسؤول' : 'Assignee'}
                </label>
                <Select
                  disabled={busy}
                  value={activeTicket.assignedEmployee?.employeeId ? String(activeTicket.assignedEmployee.employeeId) : ''}
                  onChange={(v) =>
                    handleUpdate(activeTicket.ticketId, {
                      assignedEmployeeId: v ? Number(v) : null,
                    })
                  }
                  ariaLabel={lang === 'ar' ? 'الموظف المسؤول' : 'Assignee'}
                  placeholder={lang === 'ar' ? 'غير مسند' : 'Unassigned'}
                  options={query.data.employees.map((emp) => ({
                    value: String(emp.employeeId),
                    label: emp.fullName,
                  }))}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  {lang === 'ar' ? 'الحالة' : 'Status'}
                </label>
                <Select
                  disabled={busy}
                  value={activeTicket.status}
                  onChange={(v) => handleUpdate(activeTicket.ticketId, { status: v })}
                  ariaLabel={lang === 'ar' ? 'الحالة' : 'Status'}
                  options={[
                    { value: 'Open', label: t('tickets.statuses.Open') },
                    { value: 'In_Progress', label: t('tickets.statuses.In_Progress') },
                    { value: 'Resolved', label: t('tickets.statuses.Resolved') },
                    { value: 'Closed', label: t('tickets.statuses.Closed') },
                  ]}
                />
              </div>
            </div>

            {activeTicket.updates.length > 0 ? (
              <div className="space-y-2 pt-2 border-t border-[var(--border-hairline)]">
                {activeTicket.updates.map((u) => (
                  <div
                    key={u.updateId}
                    className={`p-3 rounded-xl border border-[var(--border-hairline)] text-xs ${
                      u.authorType === 'EMPLOYEE' ? 'bg-[var(--bg-surface-muted)]' : 'bg-[var(--bg-canvas)]'
                    }`}
                  >
                    <div className="flex justify-between gap-2 mb-1">
                      <span className="font-bold">
                        {u.authorType === 'EMPLOYEE'
                          ? u.authorEmployee?.fullName || 'Support'
                          : u.authorCustomer?.fullName || activeTicket.customer.fullName}
                      </span>
                      <span className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                        {formatCairoDateTime(u.createdAt, lang)}
                      </span>
                    </div>
                    <p className="text-[var(--text-primary)]">{u.message}</p>
                  </div>
                ))}
              </div>
            ) : null}

            {/* Reply attribution: the linked employee name is what the customer sees */}
            <div className="pt-2 border-t border-[var(--border-hairline)] space-y-2">
              <div>
                <label htmlFor="reply-as" className="block text-xs font-semibold mb-1">
                  {lang === 'ar' ? 'الرد باسم الموظف' : 'Reply as employee'}
                </label>
                <Select
                  id="reply-as"
                  disabled={busy}
                  value={replyAsId}
                  onChange={(v) => setReplyAsId(v)}
                  ariaLabel={lang === 'ar' ? 'الرد باسم الموظف' : 'Reply as employee'}
                  placeholder={lang === 'ar' ? 'حسابك الحالي (المسؤول)' : 'Your current admin account'}
                  options={query.data.employees.map((emp) => ({
                    value: String(emp.employeeId),
                    label: emp.fullName,
                  }))}
                />
                <p className="text-[11px] text-[var(--text-secondary)] mt-1.5">
                  {lang === 'ar'
                    ? 'سيظهر اسم الموظف المختار للعميل وكأنه من رد على التذكرة.'
                    : 'The selected employee name will be shown to the customer as the replier.'}
                </p>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (replyText.trim()) {
                    handleUpdate(activeTicket.ticketId, {
                      message: replyText,
                      replyAsEmployeeId: replyAsId ? Number(replyAsId) : undefined,
                    });
                  }
                }}
                className="flex flex-col sm:flex-row gap-2"
              >
                <input
                  type="text"
                  required
                  maxLength={2000}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  placeholder={t('tickets.replyPlaceholder')}
                  className="flex-1 min-h-[42px] px-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm"
                />
                <Button type="submit" variant="primary" size="md" loading={busy}>
                  {t('tickets.sendReply')}
                </Button>
              </form>
            </div>
          </div>
        ) : null}
      </BottomSheet>
    </div>
  );
}
