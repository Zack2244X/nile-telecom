import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { apiRequest, ApiClientError } from '../../lib/apiClient';
import { formatCairoDateTime, formatCurrencyEgp } from '../../lib/format';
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

interface AdminTxRow {
  transactionId: number;
  referenceCode: string;
  transactionType: string;
  paymentMethod: string;
  amount: number;
  status: string;
  description: string;
  createdAt: string;
  msisdn: string | null;
  customer: { fullName: string; email: string };
}

export function AdminTransactionsPage() {
  const { t } = useTranslation();
  const { lang } = useTheme();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 200);
  const [status, setStatus] = useState('');
  const [type, setType] = useState('');
  const [refundTarget, setRefundTarget] = useState<AdminTxRow | null>(null);
  const [refundMode, setRefundMode] = useState<'with_money' | 'without_money'>('with_money');
  const [refundReason, setRefundReason] = useState('');
  const [refunding, setRefunding] = useState(false);

  const query = useQuery({
    queryKey: ['admin', 'transactions', page, status, type, debouncedSearch],
    queryFn: async () => {
      const sp = new URLSearchParams({ page: String(page), limit: '20' });
      if (status) sp.set('status', status);
      if (type) sp.set('type', type);
      if (debouncedSearch.trim()) sp.set('search', debouncedSearch.trim());
      const res = await apiRequest<AdminTxRow[]>(`/api/v1/admin/transactions?${sp.toString()}`);
      return { items: res.data, meta: res.meta as { page: number; totalPages: number; total: number } };
    },
  });

  const openRefundSheet = (tx: AdminTxRow) => {
    setRefundMode('with_money');
    setRefundReason('');
    setRefundTarget(tx);
  };

  const handleRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!refundTarget) return;
    setRefunding(true);
    try {
      await apiRequest(`/api/v1/admin/transactions/${refundTarget.transactionId}/refund`, {
        method: 'POST',
        idempotencyKey: crypto.randomUUID(),
        isFinancialMutation: true,
        body: { reason: refundReason, mode: refundMode },
      });
      toast.success(
        lang === 'ar'
          ? refundMode === 'with_money'
            ? 'تم الاسترداد وإرجاع المال لمحفظة الخط'
            : 'تم سحب الباقة بدون إعادة المال'
          : refundMode === 'with_money'
            ? 'Refunded and money returned to the line wallet'
            : 'Plan withdrawn without money return',
      );
      setRefundTarget(null);
      setRefundReason('');
      await query.refetch();
      await qc.invalidateQueries({ queryKey: ['admin'] });
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    } finally {
      setRefunding(false);
    }
  };

  const clearFilters = () => {
    setSearch('');
    setStatus('');
    setType('');
    setPage(1);
  };

  return (
    <div className="space-y-5">
      <h1 className="text-fluid-h1 font-extrabold text-[var(--text-primary)]">
        {t('admin.transactionsTitle')}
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
              ? 'بحث بالمرجع، اسم العميل، رقم الموبايل أو الوصف...'
              : 'Search reference, customer, mobile, or note...'
          }
          totalCount={query.data?.meta.total}
          hasActiveFilters={Boolean(search || status || type)}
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
                  ariaLabel={lang === 'ar' ? 'تصفية بالحالة' : 'Filter by status'}
                  options={[
                    { value: '', label: lang === 'ar' ? 'كل الحالات' : 'All statuses' },
                    { value: 'Completed', label: t('transactions.status.Completed') },
                    { value: 'Pending', label: t('transactions.status.Pending') },
                    { value: 'Failed', label: t('transactions.status.Failed') },
                    { value: 'Reversed', label: t('transactions.status.Reversed') },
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
                  ariaLabel={lang === 'ar' ? 'تصفية بالنوع' : 'Filter by type'}
                  options={[
                    { value: '', label: lang === 'ar' ? 'كل الأنواع' : 'All types' },
                    { value: 'Top_Up', label: t('transactions.type.Top_Up') },
                    { value: 'Plan_Purchase', label: t('transactions.type.Plan_Purchase') },
                    { value: 'Usage_Deduction', label: t('transactions.type.Usage_Deduction') },
                    { value: 'Refund', label: t('transactions.type.Refund') },
                    { value: 'Adjustment', label: t('transactions.type.Adjustment') },
                  ]}
                />
              </div>
            </>
          }
        />

        {query.isLoading ? (
          <CardListSkeleton rows={5} />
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
              {query.data.items.map((tx) => (
                <div key={tx.transactionId} className="py-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-[var(--text-primary)] truncate">
                        {tx.customer.fullName}
                      </div>
                      <div className="text-[11px] font-mono text-[var(--text-secondary)] tabular-nums truncate">
                        {tx.referenceCode} {tx.msisdn ? `· ${tx.msisdn}` : ''} ·{' '}
                        {t(`transactions.type.${tx.transactionType}`, { defaultValue: tx.transactionType })}
                      </div>
                    </div>
                    <div className="text-end shrink-0">
                      <div className="text-sm font-extrabold tabular-nums">{formatCurrencyEgp(tx.amount, lang)}</div>
                      <StatusLabel
                        tone={tx.status === 'Completed' ? 'success' : tx.status === 'Pending' ? 'warning' : 'danger'}
                        label={t(`transactions.status.${tx.status}`, { defaultValue: tx.status })}
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                      {formatCairoDateTime(tx.createdAt, lang)}
                    </span>
                    {tx.status === 'Completed' && tx.transactionType !== 'Refund' && tx.transactionType !== 'Usage_Deduction' ? (
                      <Button variant="outline" size="sm" onClick={() => openRefundSheet(tx)}>
                        {t('admin.issueRefund')}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm text-start border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-xs text-[var(--text-secondary)]">
                    <th className="py-2.5 pe-3 text-start">{t('checkout.reference')}</th>
                    <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'العميل' : 'Customer'}</th>
                    <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'النوع' : 'Type'}</th>
                    <th className="py-2.5 px-3 text-start">{t('checkout.amountDue')}</th>
                    <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
                    <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'التاريخ' : 'Date'}</th>
                    <th className="py-2.5 ps-3 text-end">{lang === 'ar' ? 'الإجراء' : 'Action'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {query.data.items.map((tx) => (
                    <tr key={tx.transactionId} className="hover:bg-[var(--bg-surface-muted)]/40">
                      <td className="py-3 pe-3 font-mono text-xs tabular-nums">{tx.referenceCode}</td>
                      <td className="py-3 px-3 text-xs">
                        <div className="font-semibold text-[var(--text-primary)]">{tx.customer.fullName}</div>
                        {tx.msisdn ? (
                          <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">{tx.msisdn}</div>
                        ) : null}
                      </td>
                      <td className="py-3 px-3 text-xs">
                        {t(`transactions.type.${tx.transactionType}`, { defaultValue: tx.transactionType })}
                      </td>
                      <td className="py-3 px-3 font-bold tabular-nums">{formatCurrencyEgp(tx.amount, lang)}</td>
                      <td className="py-3 px-3">
                        <StatusLabel
                          tone={tx.status === 'Completed' ? 'success' : tx.status === 'Pending' ? 'warning' : 'danger'}
                          label={t(`transactions.status.${tx.status}`, { defaultValue: tx.status })}
                        />
                      </td>
                      <td className="py-3 px-3 text-xs tabular-nums">{formatCairoDateTime(tx.createdAt, lang)}</td>
                      <td className="py-3 ps-3 text-end">
                        {tx.status === 'Completed' && tx.transactionType !== 'Refund' && tx.transactionType !== 'Usage_Deduction' ? (
                          <Button variant="outline" size="sm" onClick={() => openRefundSheet(tx)}>
                            {t('admin.issueRefund')}
                          </Button>
                        ) : null}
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

      <BottomSheet
        open={Boolean(refundTarget)}
        onClose={() => setRefundTarget(null)}
        title={t('admin.issueRefund')}
        subtitle={refundTarget ? `${refundTarget.referenceCode} · ${formatCurrencyEgp(refundTarget.amount, lang)}` : undefined}
      >
        <form onSubmit={handleRefund} className="space-y-4">
          {refundTarget?.transactionType === 'Plan_Purchase' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setRefundMode('with_money')}
                className={`text-start p-3.5 rounded-xl border-2 transition-colors ${
                  refundMode === 'with_money'
                    ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)]/5'
                    : 'border-[var(--border-hairline)] hover:border-[var(--brand-primary)]/40'
                }`}
              >
                <div className="flex items-center gap-2 mb-1">
                  <i className="fa-solid fa-rotate-left text-[var(--brand-primary)]" aria-hidden="true" />
                  <span className="text-sm font-bold text-[var(--text-primary)]">
                    {lang === 'ar' ? 'استرداد الباقة مع إعادة الأموال' : 'Refund plan + money back'}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] leading-5">
                  {lang === 'ar'
                    ? 'سحب الباقة من الخط وإرجاع المبلغ لمحفظة العميل.'
                    : 'Withdraw the plan and return the amount to the customer wallet.'}
                </p>
              </button>
              <button
                type="button"
                onClick={() => setRefundMode('without_money')}
                className={`text-start p-3.5 rounded-xl border-2 transition-colors ${
                  refundMode === 'without_money'
                    ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)]/5'
                    : 'border-[var(--border-hairline)] hover:border-[var(--brand-primary)]/40'
                }`}
              >
                <div className="flex items-center gap-2 mb-1">
                  <i className="fa-solid fa-ban text-[var(--status-warning)]" aria-hidden="true" />
                  <span className="text-sm font-bold text-[var(--text-primary)]">
                    {lang === 'ar' ? 'استرداد الباقة بدون إعادة الأموال' : 'Refund plan without money back'}
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-secondary)] leading-5">
                  {lang === 'ar'
                    ? 'سحب الباقة فقط والمبلغ بيفضل مخصوم من محفظة العميل.'
                    : 'Withdraw the plan only and the amount stays deducted from the wallet.'}
                </p>
              </button>
            </div>
          ) : null}
          <input
            type="text"
            required
            minLength={3}
            maxLength={200}
            value={refundReason}
            onChange={(e) => setRefundReason(e.target.value)}
            placeholder={lang === 'ar' ? 'سبب الاسترداد...' : 'Refund reason...'}
            className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm"
          />
          <Button type="submit" variant="danger" size="lg" loading={refunding} className="w-full">
            {refundTarget?.transactionType === 'Plan_Purchase' && refundMode === 'without_money'
              ? lang === 'ar'
                ? 'سحب الباقة بدون إعادة المال'
                : 'Withdraw plan, keep money'
              : t('common.confirm')}
          </Button>
        </form>
      </BottomSheet>
    </div>
  );
}
