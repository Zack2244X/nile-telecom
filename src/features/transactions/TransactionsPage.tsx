import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiRequest } from '../../lib/apiClient';
import { formatCairoDateTime, formatCurrencyEgp } from '../../lib/format';
import { useTheme } from '../../contexts/ThemeContext';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { Card } from '../../components/ui/Card';
import { DataToolbar } from '../../components/ui/DataToolbar';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Pagination } from '../../components/ui/Pagination';
import { CardListSkeleton } from '../../components/ui/Skeleton';
import { StatusLabel } from '../../components/ui/StatusLabel';
import { Select } from '../../components/ui/Select';
import type { PortalTransaction } from '../portal/usePortalOverview';

const FILTER_STORAGE_KEY = 'nile_tx_filters';

export function TransactionsPage() {
  const { t } = useTranslation();
  const { lang } = useTheme();

  const saved = (() => {
    try {
      return JSON.parse(sessionStorage.getItem(FILTER_STORAGE_KEY) || '{}') as {
        status?: string;
        type?: string;
        search?: string;
      };
    } catch {
      return {};
    }
  })();

  const [page, setPage] = useState(1);
  const [status, setStatus] = useState(saved.status || '');
  const [type, setType] = useState(saved.type || '');
  const [searchInput, setSearchInput] = useState(saved.search || '');
  const debouncedSearch = useDebouncedValue(searchInput, 200);

  useEffect(() => {
    try {
      sessionStorage.setItem(FILTER_STORAGE_KEY, JSON.stringify({ status, type, search: debouncedSearch }));
    } catch {
      // ignore
    }
  }, [debouncedSearch, status, type]);

  const query = useQuery({
    queryKey: ['portal', 'transactions', page, status, type, debouncedSearch],
    queryFn: async () => {
      const sp = new URLSearchParams({ page: String(page), limit: '20' });
      if (status) sp.set('status', status);
      if (type) sp.set('type', type);
      if (debouncedSearch.trim()) sp.set('search', debouncedSearch.trim());
      const res = await apiRequest<PortalTransaction[]>(`/api/v1/portal/transactions?${sp.toString()}`);
      return {
        items: res.data,
        meta: res.meta as { page: number; totalPages: number; total: number },
      };
    },
  });

  const clearFilters = () => {
    setStatus('');
    setType('');
    setSearchInput('');
    setPage(1);
  };

  const hasActiveFilters = Boolean(status || type || searchInput.trim());

  return (
    <div className="space-y-5">
      <h1 className="text-fluid-h1 font-extrabold text-[var(--text-primary)]">
        {t('transactions.title')}
      </h1>

      <Card className="space-y-4">
        <DataToolbar
          searchValue={searchInput}
          onSearchChange={(val) => {
            setSearchInput(val);
            setPage(1);
          }}
          searchPlaceholder={t('transactions.searchPlaceholder')}
          totalCount={query.data?.meta.total}
          hasActiveFilters={hasActiveFilters}
          onClearFilters={clearFilters}
          filters={
            <>
              <div className="w-36">
                <Select
                  value={status}
                  onChange={(v) => {
                    setStatus(v);
                    setPage(1);
                  }}
                  ariaLabel={lang === 'ar' ? 'الحالة' : 'Status'}
                  options={[
                    { value: '', label: lang === 'ar' ? 'كل الحالات' : 'All statuses' },
                    ...(['Completed', 'Pending', 'Failed', 'Reversed'] as const).map((st) => ({
                      value: st,
                      label: t(`transactions.status.${st}`),
                    })),
                  ]}
                />
              </div>

              <div className="w-40">
                <Select
                  value={type}
                  onChange={(v) => {
                    setType(v);
                    setPage(1);
                  }}
                  ariaLabel={lang === 'ar' ? 'النوع' : 'Type'}
                  options={[
                    { value: '', label: lang === 'ar' ? 'كل الأنواع' : 'All types' },
                    ...(['Top_Up', 'Plan_Purchase', 'Usage_Deduction', 'Refund', 'Adjustment'] as const).map((tp) => ({
                      value: tp,
                      label: t(`transactions.type.${tp}`),
                    })),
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
            actionLabel={hasActiveFilters ? t('common.clearFilters') : undefined}
            onAction={hasActiveFilters ? clearFilters : undefined}
          />
        ) : (
          <>
            {/* Mobile Cards (< 768px) */}
            <div className="md:hidden divide-y divide-[var(--border-hairline)]">
              {query.data.items.map((tx) => {
                const tone =
                  tx.status === 'Completed'
                    ? 'success'
                    : tx.status === 'Pending'
                      ? 'warning'
                      : tx.status === 'Reversed'
                        ? 'info'
                        : 'danger';
                return (
                  <div key={tx.transactionId} className="py-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-[var(--text-primary)] truncate">
                        {tx.description}
                      </div>
                      <div className="text-xs text-[var(--text-secondary)] mt-0.5 tabular-nums">
                        {tx.referenceCode} · {formatCairoDateTime(tx.createdAt, lang)}
                      </div>
                    </div>
                    <div className="text-end shrink-0">
                      <div className="text-sm font-extrabold tabular-nums">
                        {formatCurrencyEgp(tx.amount, lang)}
                      </div>
                      <StatusLabel tone={tone} label={t(`transactions.status.${tx.status}`)} />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table (>= 768px) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm text-start border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-xs text-[var(--text-secondary)]">
                    <th className="py-3 pe-4 text-start font-semibold">{t('checkout.reference')}</th>
                    <th className="py-3 px-3 text-start font-semibold">{t('tickets.description')}</th>
                    <th className="py-3 px-3 text-start font-semibold">{lang === 'ar' ? 'الطريقة' : 'Method'}</th>
                    <th className="py-3 px-3 text-start font-semibold">{t('checkout.amountDue')}</th>
                    <th className="py-3 px-3 text-start font-semibold">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
                    <th className="py-3 ps-3 text-start font-semibold">{lang === 'ar' ? 'التاريخ' : 'Date'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {query.data.items.map((tx) => {
                    const tone =
                      tx.status === 'Completed'
                        ? 'success'
                        : tx.status === 'Pending'
                          ? 'warning'
                          : tx.status === 'Reversed'
                            ? 'info'
                            : 'danger';
                    return (
                      <tr key={tx.transactionId} className="hover:bg-[var(--bg-surface-muted)]/40">
                        <td className="py-3 pe-4 font-mono text-xs tabular-nums whitespace-nowrap">
                          {tx.referenceCode}
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-medium text-[var(--text-primary)]">{tx.description}</div>
                          <div className="text-xs text-[var(--text-secondary)]">
                            {t(`transactions.type.${tx.transactionType}`)}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-xs text-[var(--text-secondary)] whitespace-nowrap">
                          {tx.paymentMethod}
                        </td>
                        <td className="py-3 px-3 font-bold tabular-nums whitespace-nowrap">
                          {formatCurrencyEgp(tx.amount, lang)}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <StatusLabel tone={tone} label={t(`transactions.status.${tx.status}`)} />
                        </td>
                        <td className="py-3 ps-3 text-xs text-[var(--text-secondary)] tabular-nums whitespace-nowrap">
                          {formatCairoDateTime(tx.createdAt, lang)}
                        </td>
                      </tr>
                    );
                  })}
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
