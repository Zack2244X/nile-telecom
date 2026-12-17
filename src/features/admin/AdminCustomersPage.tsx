import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { apiRequest, ApiClientError } from '../../lib/apiClient';
import { useTheme } from '../../contexts/ThemeContext';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { DataToolbar } from '../../components/ui/DataToolbar';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Pagination } from '../../components/ui/Pagination';
import { CardListSkeleton } from '../../components/ui/Skeleton';
import { StatusLabel } from '../../components/ui/StatusLabel';
import { Select } from '../../components/ui/Select';

interface AdminCustomerRow {
  customerId: number;
  fullName: string;
  email: string;
  nationalId: string;
  governorate: string;
  city: string;
  status: 'Active' | 'Suspended' | 'Closed';
  lines: Array<{
    lineId: number;
    status: string;
    numberAssignments: Array<{ phoneNumber: { msisdn: string } }>;
  }>;
  _count: { lines: number; tickets: number; transactions: number };
}

export function AdminCustomersPage() {
  const { t } = useTranslation();
  const { lang } = useTheme();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 200);
  const [status, setStatus] = useState('');

  const query = useQuery({
    queryKey: ['admin', 'customers', page, debouncedSearch, status],
    queryFn: async () => {
      const sp = new URLSearchParams({ page: String(page), limit: '20' });
      if (debouncedSearch.trim()) sp.set('search', debouncedSearch.trim());
      if (status) sp.set('status', status);
      const res = await apiRequest<AdminCustomerRow[]>(`/api/v1/admin/customers?${sp.toString()}`);
      return { items: res.data, meta: res.meta as { page: number; totalPages: number; total: number } };
    },
  });

  const translateStatus = (s: AdminCustomerRow['status']) => {
    if (lang !== 'ar') return s;
    if (s === 'Active') return 'نشط';
    if (s === 'Suspended') return 'موقوف';
    return 'مغلق';
  };

  const handleStatusToggle = async (c: AdminCustomerRow) => {
    const nextStatus = c.status === 'Active' ? 'Suspended' : 'Active';
    try {
      await apiRequest(`/api/v1/admin/customers/${c.customerId}/status`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      toast.success(`${c.fullName}: ${translateStatus(nextStatus)}`);
      await query.refetch();
      await qc.invalidateQueries({ queryKey: ['admin'] });
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    }
  };

  const formatNumbers = (c: AdminCustomerRow) => {
    const nums = c.lines
      .map((l) => l.numberAssignments[0]?.phoneNumber.msisdn)
      .filter((n): n is string => Boolean(n));
    return nums.length > 0 ? nums.join(' · ') : lang === 'ar' ? 'بدون رقم' : 'No numbers';
  };

  const clearFilters = () => {
    setSearch('');
    setStatus('');
    setPage(1);
  };

  return (
    <div className="space-y-5">
      <h1 className="text-fluid-h1 font-extrabold text-[var(--text-primary)]">
        {t('admin.customersTitle')}
      </h1>

      <Card className="space-y-4">
        <DataToolbar
          searchValue={search}
          onSearchChange={(val) => {
            setSearch(val);
            setPage(1);
          }}
          searchPlaceholder={lang === 'ar' ? 'بحث بالاسم، البريد، الرقم القومي أو الموبايل...' : 'Search name, email, ID, or mobile...'}
          totalCount={query.data?.meta.total}
          hasActiveFilters={Boolean(search || status)}
          onClearFilters={clearFilters}
          filters={
            <div className="w-40">
              <Select
                value={status}
                onChange={(v) => {
                  setStatus(v);
                  setPage(1);
                }}
                ariaLabel={lang === 'ar' ? 'تصفية بالحالة' : 'Filter by status'}
                options={[
                  { value: '', label: lang === 'ar' ? 'كل الحالات' : 'All statuses' },
                  { value: 'Active', label: translateStatus('Active') },
                  { value: 'Suspended', label: translateStatus('Suspended') },
                  { value: 'Closed', label: translateStatus('Closed') },
                ]}
              />
            </div>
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
              {query.data.items.map((c) => (
                <div key={c.customerId} className="py-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        to={`/admin/customers/${c.customerId}`}
                        className="text-sm font-bold text-[var(--brand-primary)] hover:underline truncate block"
                      >
                        {c.fullName}
                      </Link>
                      <div className="text-xs text-[var(--text-secondary)] tabular-nums truncate">
                        {formatNumbers(c)}
                      </div>
                    </div>
                    <StatusLabel
                      tone={c.status === 'Active' ? 'success' : 'danger'}
                      label={translateStatus(c.status)}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                    <span className="truncate">{c.governorate} · {c.city}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Link
                        to={`/admin/customers/${c.customerId}`}
                        className="min-h-[36px] px-3 inline-flex items-center justify-center rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold"
                      >
                        {lang === 'ar' ? 'إدارة' : 'Manage'}
                      </Link>
                      <Button variant="outline" size="sm" onClick={() => handleStatusToggle(c)}>
                        {c.status === 'Active'
                          ? lang === 'ar' ? 'إيقاف' : 'Suspend'
                          : lang === 'ar' ? 'تفعيل' : 'Activate'}
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm text-start border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-xs text-[var(--text-secondary)]">
                    <th className="py-2.5 pe-4 text-start">#</th>
                    <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'العميل' : 'Customer'}</th>
                    <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'الأرقام' : 'Numbers'}</th>
                    <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'المحافظة' : 'Governorate'}</th>
                    <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
                    <th className="py-2.5 ps-3 text-end">{lang === 'ar' ? 'الإجراء' : 'Action'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {query.data.items.map((c) => (
                    <tr key={c.customerId} className="hover:bg-[var(--bg-surface-muted)]/40">
                      <td className="py-3 pe-4 tabular-nums">{c.customerId}</td>
                      <td className="py-3 px-3">
                        <Link
                          to={`/admin/customers/${c.customerId}`}
                          className="font-bold text-[var(--brand-primary)] hover:underline"
                        >
                          {c.fullName}
                        </Link>
                        <div className="text-xs text-[var(--text-secondary)]">{c.email}</div>
                      </td>
                      <td className="py-3 px-3 text-xs tabular-nums font-medium text-[var(--text-primary)]">
                        <div>{formatNumbers(c)}</div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          {lang === 'ar' ? `${c.lines.length} / 2 خط` : `${c.lines.length} / 2 lines`}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-xs">{c.governorate} · {c.city}</td>
                      <td className="py-3 px-3">
                        <StatusLabel
                          tone={c.status === 'Active' ? 'success' : 'danger'}
                          label={translateStatus(c.status)}
                        />
                      </td>
                      <td className="py-3 ps-3 text-end">
                        <div className="inline-flex items-center gap-2">
                          <Link
                            to={`/admin/customers/${c.customerId}`}
                            className="min-h-[36px] px-3 inline-flex items-center justify-center rounded-xl bg-[var(--brand-primary)] text-white text-xs font-semibold hover:bg-[var(--brand-primary-hover)] transition-colors"
                          >
                            {lang === 'ar' ? 'إدارة' : 'Manage'}
                          </Link>
                          <Button variant="outline" size="sm" onClick={() => handleStatusToggle(c)}>
                            {c.status === 'Active'
                              ? lang === 'ar' ? 'إيقاف' : 'Suspend'
                              : lang === 'ar' ? 'تفعيل' : 'Activate'}
                          </Button>
                        </div>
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
    </div>
  );
}
