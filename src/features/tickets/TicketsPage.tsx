import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { apiRequest, ApiClientError } from '../../lib/apiClient';
import { formatCairoDateTime, textDirection } from '../../lib/format';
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

interface TicketUpdateRow {
  updateId: number;
  authorType: 'CUSTOMER' | 'EMPLOYEE';
  message: string;
  newStatus: string | null;
  createdAt: string;
  authorCustomer: { fullName: string } | null;
  authorEmployee: { fullName: string } | null;
}

interface TicketItem {
  ticketId: number;
  category: 'Billing' | 'Network' | 'SIM' | 'Plan' | 'General';
  subject: string;
  description: string;
  priority: 'Low' | 'Medium' | 'High' | 'Urgent';
  status: 'Open' | 'In_Progress' | 'Resolved' | 'Closed';
  createdAt: string;
  assignedEmployee: { employeeId: number; fullName: string } | null;
  updates: TicketUpdateRow[];
}

export function TicketsPage() {
  const { t } = useTranslation();
  const { lang } = useTheme();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 200);
  const [statusFilter, setStatusFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(searchParams.get('new') === '1');
  const [selectedTicketId, setSelectedTicketId] = useState<number | null>(null);

  // Category is required; the subject appears ONLY for the custom case (user defines their own case title)
  const [category, setCategory] = useState<TicketItem['category'] | 'Custom'>('Billing');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);

  const [replyText, setReplyText] = useState('');
  const [replying, setReplying] = useState(false);

  useEffect(() => {
    if (searchParams.get('new') === '1') {
      setCreateOpen(true);
    }
  }, [searchParams]);

  const query = useQuery({
    queryKey: ['portal', 'tickets', page, statusFilter, debouncedSearch],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const sp = new URLSearchParams({ page: String(page), limit: '20' });
      if (statusFilter) sp.set('status', statusFilter);
      if (debouncedSearch.trim()) sp.set('search', debouncedSearch.trim());
      const res = await apiRequest<TicketItem[]>(`/api/v1/portal/tickets?${sp.toString()}`);
      return {
        items: res.data,
        meta: res.meta as { page: number; totalPages: number; total: number },
      };
    },
  });

  const selectedTicket = query.data?.items.find((x) => x.ticketId === selectedTicketId) ?? null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (category === 'Custom' && subject.trim().length < 3) {
      toast.error(lang === 'ar' ? 'اكتب عنوان الحالة (3 أحرف على الأقل)' : 'Write the case title (min 3 chars)');
      return;
    }
    setCreating(true);
    try {
      const res = await apiRequest<TicketItem>('/api/v1/portal/tickets', {
        method: 'POST',
        body: {
          category,
          subject: category === 'Custom' ? subject.trim() : undefined,
          description,
        },
      });
      setSubject('');
      setDescription('');
      setCategory('Billing');
      setCreateOpen(false);
      setSearchParams({});
      await qc.invalidateQueries({ queryKey: ['portal', 'tickets'] });
      setSelectedTicketId(res.data.ticketId);
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    } finally {
      setCreating(false);
    }
  };

  const handleReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || !replyText.trim()) return;
    setReplying(true);
    try {
      await apiRequest(`/api/v1/portal/tickets/${selectedTicket.ticketId}/reply`, {
        method: 'POST',
        body: { message: replyText },
      });
      setReplyText('');
      await query.refetch();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    } finally {
      setReplying(false);
    }
  };

  const hasActiveFilters = Boolean(search.trim() || statusFilter);
  const clearFilters = () => {
    setSearch('');
    setStatusFilter('');
    setPage(1);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-fluid-h1 font-extrabold text-[var(--text-primary)]">{t('tickets.title')}</h1>
        <Button variant="primary" size="md" icon="fa-solid fa-plus" onClick={() => setCreateOpen(true)}>
          {t('tickets.newTicket')}
        </Button>
      </div>

      <Card className="space-y-4">
        <DataToolbar
          searchValue={search}
          onSearchChange={(val) => {
            setSearch(val);
            setPage(1);
          }}
          searchPlaceholder={
            lang === 'ar'
              ? 'بحث برقم التذكرة أو الموضوع...'
              : 'Search ticket # or subject...'
          }
          totalCount={query.data?.meta.total}
          hasActiveFilters={hasActiveFilters}
          onClearFilters={clearFilters}
          filters={
            <div className="w-40">
              <Select
                value={statusFilter}
                onChange={(v) => {
                  setStatusFilter(v);
                  setPage(1);
                }}
                ariaLabel={lang === 'ar' ? 'الحالة' : 'Status'}
                options={[
                  { value: '', label: lang === 'ar' ? 'كل الحالات' : 'All statuses' },
                  ...(['Open', 'In_Progress', 'Resolved', 'Closed'] as const).map((s) => ({
                    value: s,
                    label: t(`tickets.statuses.${s}`),
                  })),
                ]}
              />
            </div>
          }
        />

        {query.isLoading && !query.data ? (
          <CardListSkeleton rows={3} />
        ) : query.isError && !query.data ? (
          <ErrorState onRetry={() => query.refetch()} />
        ) : !query.data || query.data.items.length === 0 ? (
          <EmptyState
            title={t('common.noResults')}
            description={
              hasActiveFilters
                ? t('common.noResultsHint')
                : lang === 'ar'
                  ? 'لا توجد تذاكر حالياً.'
                  : 'No support tickets yet.'
            }
            actionLabel={hasActiveFilters ? t('common.clearFilters') : t('tickets.newTicket')}
            onAction={hasActiveFilters ? clearFilters : () => setCreateOpen(true)}
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Tickets list */}
            <div className="lg:col-span-1 border border-[var(--border-hairline)] rounded-xl divide-y divide-[var(--border-hairline)] overflow-hidden bg-[var(--bg-canvas)]">
              {query.data.items.map((ticket) => {
                const tone =
                  ticket.status === 'Resolved' || ticket.status === 'Closed'
                    ? 'success'
                    : ticket.status === 'In_Progress'
                      ? 'info'
                      : 'warning';
                const active = selectedTicket?.ticketId === ticket.ticketId;
                return (
                  <button
                    key={ticket.ticketId}
                    type="button"
                    onClick={() => setSelectedTicketId(ticket.ticketId)}
                    className={`w-full p-4 text-start transition-colors ${
                      active ? 'bg-[var(--bg-surface-muted)]' : 'hover:bg-[var(--bg-surface-muted)]/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-xs font-semibold text-[var(--text-secondary)] tabular-nums">
                        #{ticket.ticketId} · {t(`tickets.categories.${ticket.category}`)}
                      </span>
                      <StatusLabel tone={tone} label={t(`tickets.statuses.${ticket.status}`)} />
                    </div>
                    <div className="text-sm font-bold text-[var(--text-primary)] truncate">{ticket.subject}</div>
                    <div className="text-xs text-[var(--text-secondary)] mt-1 tabular-nums">
                      {formatCairoDateTime(ticket.createdAt, lang)}
                    </div>
                  </button>
                );
              })}
              <div className="p-3 bg-[var(--bg-surface)]">
                <Pagination
                  page={query.data.meta.page}
                  totalPages={query.data.meta.totalPages}
                  onPageChange={setPage}
                />
              </div>
            </div>

            {/* Ticket Updates Timeline */}
            <div className="lg:col-span-2 border border-[var(--border-hairline)] rounded-xl p-4 sm:p-5 bg-[var(--bg-canvas)]">
              {selectedTicket ? (
                <div className="space-y-5">
                  <div className="pb-4 border-b border-[var(--border-hairline)]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-base font-extrabold text-[var(--text-primary)]">
                        #{selectedTicket.ticketId} {selectedTicket.subject}
                      </h2>
                      <StatusLabel
                        tone={selectedTicket.status === 'Open' ? 'warning' : 'success'}
                        label={t(`tickets.statuses.${selectedTicket.status}`)}
                      />
                    </div>
                    <p className="text-sm text-[var(--text-secondary)] mt-2 leading-relaxed">
                      {selectedTicket.description}
                    </p>
                    {selectedTicket.assignedEmployee ? (
                      <div className="mt-3 inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[var(--bg-surface-muted)] border border-[var(--border-hairline)]">
                        <i className="fa-solid fa-user-tie text-[var(--brand-primary)]" aria-hidden="true" />
                        <span className="text-xs text-[var(--text-secondary)]">
                          {lang === 'ar' ? 'الموظف المسؤول' : 'Assigned employee'}
                        </span>
                        <span className="text-xs font-bold text-[var(--text-primary)]">
                          {selectedTicket.assignedEmployee.fullName}
                        </span>
                      </div>
                    ) : null}
                  </div>

                  {/* Timeline */}
                  <div className="space-y-3">
                    {selectedTicket.updates.map((upd) => {
                      const isEmployee = upd.authorType === 'EMPLOYEE';
                      const authorName = isEmployee
                        ? upd.authorEmployee?.fullName || (lang === 'ar' ? 'الدعم' : 'Support')
                        : upd.authorCustomer?.fullName || (lang === 'ar' ? 'العميل' : 'Customer');
                      return (
                        <div
                          key={upd.updateId}
                          className={`p-3.5 rounded-xl border border-[var(--border-hairline)] ${
                            isEmployee ? 'bg-[var(--bg-surface-muted)]' : 'bg-[var(--bg-surface)]'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-1">
                            <span className="inline-flex items-center gap-1.5">
                              <i
                                className={isEmployee ? 'fa-solid fa-user-tie text-[var(--brand-primary)]' : 'fa-solid fa-user text-[var(--text-secondary)]'}
                                aria-hidden="true"
                              />
                              <span className="font-bold text-[var(--text-primary)]">{authorName}</span>
                              {isEmployee ? (
                                <span className="px-1.5 py-0.5 rounded-lg bg-[var(--brand-primary)]/10 text-[var(--brand-primary)] font-bold text-[10px]">
                                  {lang === 'ar' ? 'فريق الدعم' : 'Support team'}
                                </span>
                              ) : null}
                            </span>
                            <span className="text-[var(--text-secondary)] tabular-nums">
                              {formatCairoDateTime(upd.createdAt, lang)}
                            </span>
                          </div>
                          <p className="text-sm text-[var(--text-primary)] leading-relaxed">{upd.message}</p>
                        </div>
                      );
                    })}
                  </div>

                  {selectedTicket.status !== 'Closed' ? (
                    <form onSubmit={handleReply} className="pt-2 flex flex-col sm:flex-row gap-2.5">
                      <input
                        type="text"
                        required
                        minLength={2}
                        maxLength={2000}
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                        placeholder={t('tickets.replyPlaceholder')}
                        className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)]"
                      />
                      <Button type="submit" variant="primary" size="md" loading={replying}>
                        {t('tickets.sendReply')}
                      </Button>
                    </form>
                  ) : null}
                </div>
              ) : (
                <EmptyState
                  title={t('tickets.title')}
                  description={lang === 'ar' ? 'اختر تذكرة لعرض التفاصيل والردود.' : 'Select a ticket to view updates and replies.'}
                  actionLabel={t('tickets.newTicket')}
                  onAction={() => setCreateOpen(true)}
                />
              )}
            </div>
          </div>
        )}
      </Card>

      {/* 3-field Create Ticket BottomSheet */}
      <BottomSheet
        open={createOpen}
        onClose={() => {
          setCreateOpen(false);
          setSearchParams({});
        }}
        title={t('tickets.newTicket')}
      >
        <form id="create-ticket-form" onSubmit={handleCreate} className="space-y-4">
          <div>
            <label htmlFor="tkt-cat" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
              {t('tickets.category')}
            </label>
            <Select
              id="tkt-cat"
              value={category}
              onChange={(v) => setCategory(v as TicketItem['category'] | 'Custom')}
              ariaLabel={t('tickets.category')}
              options={[
                ...(['Billing', 'Network', 'SIM', 'Plan'] as const).map((cat) => ({
                  value: cat,
                  label: t(`tickets.categories.${cat}`),
                })),
                { value: 'Custom', label: t('tickets.categories.Custom') },
              ]}
            />
          </div>

          {category === 'Custom' && (
            <div>
              <label htmlFor="tkt-subject" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                {t('tickets.customSubject')}
              </label>
              <input
                id="tkt-subject"
                type="text"
                required
                minLength={3}
                maxLength={150}
                dir={textDirection(subject)}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)]"
              />
            </div>
          )}

          <div>
            <label htmlFor="tkt-desc" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
              {t('tickets.description')}
            </label>
            <textarea
              id="tkt-desc"
              required
              minLength={10}
              maxLength={2000}
              rows={4}
              dir={textDirection(description)}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full p-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)]"
            />
            <p className="text-[11px] text-[var(--text-secondary)] mt-1 tabular-nums">
              {description.length} / 2000
            </p>
          </div>

          <Button type="submit" variant="primary" size="lg" loading={creating} className="w-full">
            {t('tickets.submitTicket')}
          </Button>
        </form>
      </BottomSheet>
    </div>
  );
}
