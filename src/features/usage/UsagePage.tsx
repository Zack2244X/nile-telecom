import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiRequest } from '../../lib/apiClient';
import { formatCairoDateTime, formatCurrencyEgp, formatNumber } from '../../lib/format';
import { useTheme } from '../../contexts/ThemeContext';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { ApexChart } from '../../components/ui/ApexChart';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { Card } from '../../components/ui/Card';
import { DataToolbar } from '../../components/ui/DataToolbar';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Pagination } from '../../components/ui/Pagination';
import { CardListSkeleton } from '../../components/ui/Skeleton';
import { StatusLabel } from '../../components/ui/StatusLabel';
import { Select } from '../../components/ui/Select';
import { usePortalOverview } from '../portal/usePortalOverview';

interface UsageItem {
  usageId: number;
  lineId: number;
  msisdn: string | null;
  unitsUsed: number;
  usageTimestamp: string;
  payerType: 'SUBSCRIPTION' | 'USAGE_CHARGE';
  serviceType: { code: string; nameAr: string; nameEn: string; unit: string; defaultUnitPrice: number };
  subscription: { subscriptionId: number; planNameAr: string; planNameEn: string } | null;
  usageCharge: { chargeId: number; unitPriceApplied: number; totalAmount: number; transactionRef: string } | null;
}

interface UsageResponse {
  items: UsageItem[];
  summary: {
    monthDataMb: number;
    monthVoiceMin: number;
    monthOveragePiasters: number;
    monthlySeries: Array<{ month: string; dataMb: number; voiceMin: number; smsCount: number }>;
    hourlySeries: Array<{ hour: number; units: number }>;
  };
}

export function UsagePage() {
  const { t } = useTranslation();
  const { lang } = useTheme();
  const overviewQuery = usePortalOverview();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 200);
  const [payerFilter, setPayerFilter] = useState<'' | 'SUBSCRIPTION' | 'USAGE_CHARGE'>('');
  const [serviceFilter, setServiceFilter] = useState<'' | 'DATA_MB' | 'VOICE_MIN' | 'SMS_MSG'>('');
  const [lineFilter, setLineFilter] = useState<string>('');
  const [selectedRecord, setSelectedRecord] = useState<UsageItem | null>(null);

  const query = useQuery({
    queryKey: ['portal', 'usage', page, payerFilter, serviceFilter, lineFilter, debouncedSearch],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const sp = new URLSearchParams({ page: String(page), limit: '15' });
      if (payerFilter) sp.set('payer', payerFilter);
      if (serviceFilter) sp.set('serviceCode', serviceFilter);
      if (lineFilter) sp.set('lineId', lineFilter);
      if (debouncedSearch.trim()) sp.set('search', debouncedSearch.trim());
      const res = await apiRequest<UsageResponse>(`/api/v1/portal/usage?${sp.toString()}`);
      return { ...res.data, meta: res.meta as { page: number; totalPages: number; total: number } };
    },
  });

  const summary = query.data?.summary;

  const monthlyChartSeries = useMemo(
    () => [
      {
        name: lang === 'ar' ? 'بيانات (MB)' : 'Data (MB)',
        data: (summary?.monthlySeries ?? []).map((m) => m.dataMb),
      },
      {
        name: lang === 'ar' ? 'مكالمات (دقيقة)' : 'Voice (MIN)',
        data: (summary?.monthlySeries ?? []).map((m) => m.voiceMin),
      },
    ],
    [summary, lang],
  );

  const monthlyChartOptions = useMemo(
    () => ({
      colors: ['#5b21b6', '#c9a227'],
      xaxis: { categories: (summary?.monthlySeries ?? []).map((m) => m.month) },
      dataLabels: { enabled: false },
      stroke: { curve: 'smooth' as const, width: 2.5 },
    }),
    [summary],
  );

  const peakSeries = useMemo(
    () => [
      {
        name: lang === 'ar' ? 'الوحدات' : 'Units',
        data: (summary?.hourlySeries ?? []).map((h) => h.units),
      },
    ],
    [summary, lang],
  );

  const peakOptions = useMemo(
    () => ({
      colors: ['#8b5cf6'],
      xaxis: { categories: (summary?.hourlySeries ?? []).map((h) => `${h.hour}:00`) },
      dataLabels: { enabled: false },
      plotOptions: { bar: { borderRadius: 4 } },
    }),
    [summary],
  );

  const lines = overviewQuery.data?.lines ?? [];
  const hasActiveFilters = Boolean(search.trim() || payerFilter || serviceFilter || lineFilter);
  const clearFilters = () => {
    setSearch('');
    setPayerFilter('');
    setServiceFilter('');
    setLineFilter('');
    setPage(1);
  };

  if (query.isLoading && !query.data) return <CardListSkeleton rows={4} />;
  if (query.isError && !query.data) return <ErrorState onRetry={() => query.refetch()} />;

  const items = query.data?.items ?? [];
  const meta = query.data?.meta ?? { page: 1, totalPages: 1, total: 0 };

  return (
    <div className="space-y-5">
      <h1 className="text-fluid-h1 font-extrabold text-[var(--text-primary)]">{t('usage.title')}</h1>

      {summary ? (
        <Card className="bg-[var(--bg-surface-muted)]">
          <p className="text-sm sm:text-base font-semibold text-[var(--text-primary)] leading-relaxed tabular-nums">
            {t('usage.monthlySummary', {
              data: formatNumber(summary.monthDataMb, lang),
              voice: formatNumber(summary.monthVoiceMin, lang),
              overage: formatCurrencyEgp(summary.monthOveragePiasters, lang),
            })}
          </p>
        </Card>
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card>
          <h2 className="text-sm font-bold text-[var(--text-primary)] mb-3">{t('usage.chartTitle')}</h2>
          <ApexChart type="area" series={monthlyChartSeries} options={monthlyChartOptions} height={240} />
        </Card>
        <Card>
          <h2 className="text-sm font-bold text-[var(--text-primary)] mb-3">{t('usage.peakTitle')}</h2>
          <ApexChart type="bar" series={peakSeries} options={peakOptions} height={240} />
        </Card>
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
              ? 'بحث برقم الهاتف، الباقة، أو المرجع...'
              : 'Search mobile #, plan, or reference...'
          }
          totalCount={meta.total}
          hasActiveFilters={hasActiveFilters}
          onClearFilters={clearFilters}
          filters={
            <>
              <div className="w-40">
                <Select
                  value={payerFilter}
                  onChange={(v) => {
                    setPayerFilter(v as '' | 'SUBSCRIPTION' | 'USAGE_CHARGE');
                    setPage(1);
                  }}
                  ariaLabel={lang === 'ar' ? 'المصدر' : 'Source'}
                  options={[
                    { value: '', label: lang === 'ar' ? 'كل المصادر' : 'All sources' },
                    { value: 'SUBSCRIPTION', label: t('usage.filterSub') },
                    { value: 'USAGE_CHARGE', label: t('usage.filterOverage') },
                  ]}
                />
              </div>

              <div className="w-40">
                <Select
                  value={serviceFilter}
                  onChange={(v) => {
                    setServiceFilter(v as '' | 'DATA_MB' | 'VOICE_MIN' | 'SMS_MSG');
                    setPage(1);
                  }}
                  ariaLabel={lang === 'ar' ? 'الخدمة' : 'Service'}
                  options={[
                    { value: '', label: lang === 'ar' ? 'كل الخدمات' : 'All services' },
                    { value: 'DATA_MB', label: t('portal.dataRemaining') },
                    { value: 'VOICE_MIN', label: t('portal.voiceRemaining') },
                    { value: 'SMS_MSG', label: t('portal.smsRemaining') },
                  ]}
                />
              </div>

              {lines.length > 1 ? (
                <div className="w-44">
                  <Select
                    value={lineFilter}
                    onChange={(v) => {
                      setLineFilter(v);
                      setPage(1);
                    }}
                    ariaLabel={t('topup.selectLine')}
                    options={[
                      { value: '', label: lang === 'ar' ? 'كل الخطوط' : 'All lines' },
                      ...lines.map((l) => ({
                        value: String(l.lineId),
                        label: l.msisdn || `#${l.lineId}`,
                      })),
                    ]}
                  />
                </div>
              ) : null}
            </>
          }
        />

        {items.length === 0 ? (
          <EmptyState
            title={t('common.noResults')}
            description={t('common.noResultsHint')}
            actionLabel={hasActiveFilters ? t('common.clearFilters') : undefined}
            onAction={hasActiveFilters ? clearFilters : undefined}
          />
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]">
            {items.map((item) => (
              <button
                key={item.usageId}
                type="button"
                onClick={() => setSelectedRecord(item)}
                className="w-full py-3.5 px-2 hover:bg-[var(--bg-surface-muted)] rounded-xl transition-colors flex items-center justify-between gap-4 text-start"
              >
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[var(--text-primary)]">
                    {lang === 'ar' ? item.serviceType.nameAr : item.serviceType.nameEn} ·{' '}
                    <span className="tabular-nums">
                      {formatNumber(item.unitsUsed, lang)} {item.serviceType.unit}
                    </span>
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] mt-0.5 flex flex-wrap items-center gap-2">
                    <span className="tabular-nums">{formatCairoDateTime(item.usageTimestamp, lang)}</span>
                    {item.msisdn ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{item.msisdn}</span>
                      </>
                    ) : null}
                  </div>
                </div>
                <div className="text-end shrink-0">
                  <StatusLabel
                    tone={item.payerType === 'SUBSCRIPTION' ? 'success' : 'warning'}
                    label={
                      item.payerType === 'SUBSCRIPTION'
                        ? t('usage.payerSubscription')
                        : t('usage.payerCharge')
                    }
                  />
                  {item.usageCharge ? (
                    <div className="text-xs font-extrabold tabular-nums text-[var(--text-primary)] mt-0.5">
                      {formatCurrencyEgp(item.usageCharge.totalAmount, lang)}
                    </div>
                  ) : null}
                </div>
              </button>
            ))}
          </div>
        )}

        <Pagination page={meta.page} totalPages={meta.totalPages} onPageChange={setPage} />
      </Card>

      <BottomSheet
        open={Boolean(selectedRecord)}
        onClose={() => setSelectedRecord(null)}
        title={t('usage.sourceDetailTitle')}
      >
        {selectedRecord ? (
          <div className="space-y-3 text-sm">
            <div className="flex justify-between py-2 border-b border-[var(--border-hairline)]">
              <span className="text-[var(--text-secondary)]">{t('nav.usage')}</span>
              <span className="font-bold tabular-nums">
                {formatNumber(selectedRecord.unitsUsed, lang)} {selectedRecord.serviceType.unit}
              </span>
            </div>
            <div className="flex justify-between py-2 border-b border-[var(--border-hairline)]">
              <span className="text-[var(--text-secondary)]">{t('usage.sourceDetailTitle')}</span>
              <StatusLabel
                tone={selectedRecord.payerType === 'SUBSCRIPTION' ? 'success' : 'warning'}
                label={
                  selectedRecord.payerType === 'SUBSCRIPTION'
                    ? t('usage.payerSubscription')
                    : t('usage.payerCharge')
                }
              />
            </div>
            {selectedRecord.subscription ? (
              <div className="flex justify-between py-2 border-b border-[var(--border-hairline)]">
                <span className="text-[var(--text-secondary)]">{t('nav.plans')}</span>
                <span className="font-bold">
                  {lang === 'ar' ? selectedRecord.subscription.planNameAr : selectedRecord.subscription.planNameEn}
                </span>
              </div>
            ) : null}
            {selectedRecord.usageCharge ? (
              <>
                <div className="flex justify-between py-2 border-b border-[var(--border-hairline)]">
                  <span className="text-[var(--text-secondary)]">{t('checkout.reference')}</span>
                  <span className="font-bold tabular-nums">{selectedRecord.usageCharge.transactionRef}</span>
                </div>
                <p className="text-xs text-[var(--text-secondary)] pt-1 tabular-nums">
                  {t('usage.unitPriceLocked', {
                    price: selectedRecord.usageCharge.unitPriceApplied,
                    unit: selectedRecord.serviceType.unit,
                  })}
                </p>
                <div className="text-base font-extrabold text-[var(--brand-primary)] tabular-nums">
                  {t('usage.totalDeducted', {
                    amount: formatCurrencyEgp(selectedRecord.usageCharge.totalAmount, lang),
                  })}
                </div>
              </>
            ) : null}
          </div>
        ) : null}
      </BottomSheet>
    </div>
  );
}
