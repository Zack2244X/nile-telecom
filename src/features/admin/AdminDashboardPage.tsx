import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiRequest } from '../../lib/apiClient';
import { formatCurrencyEgp, formatNumber } from '../../lib/format';
import { useTheme } from '../../contexts/ThemeContext';
import { ApexChart } from '../../components/ui/ApexChart';
import { Card } from '../../components/ui/Card';
import { ErrorState } from '../../components/ui/ErrorState';
import { CardListSkeleton } from '../../components/ui/Skeleton';
import { StatusLabel } from '../../components/ui/StatusLabel';

interface AdminInsightsResponse {
  kpis: {
    totalCustomers: number;
    activeLines: number;
    openTickets: number;
    overdueTicketsCount: number;
    revenue30dPiasters: number;
    failedRatePercent: number;
  };
  insights: Array<{
    id: string;
    severity: 'high' | 'medium';
    count: number;
    ruleCode: string;
    tagAr?: string;
    tagEn?: string;
    titleAr: string;
    titleEn: string;
    ruleDescriptionAr: string;
    ruleDescriptionEn: string;
    actionPath: string;
    items: Array<{ id: number; label: string }>;
  }>;
  revenueSeries: Array<{ month: string; topUps: number; plans: number; overage: number }>;
  topPlans: Array<{ planId: number; nameAr: string; nameEn: string; subscriptionsCount: number }>;
}

export function AdminDashboardPage() {
  const { t } = useTranslation();
  const { lang } = useTheme();

  const query = useQuery({
    queryKey: ['admin', 'insights'],
    queryFn: async () => {
      const res = await apiRequest<AdminInsightsResponse>('/api/v1/admin/insights');
      return res.data;
    },
  });

  const revSeries = useMemo(() => {
    const rows = query.data?.revenueSeries ?? [];
    return [
      { name: lang === 'ar' ? 'شحن رصيد' : 'Top-Ups', data: rows.map((r) => r.topUps) },
      { name: lang === 'ar' ? 'الباقات' : 'Plans', data: rows.map((r) => r.plans) },
      { name: lang === 'ar' ? 'خارج الباقة' : 'Overage', data: rows.map((r) => r.overage) },
    ];
  }, [query.data, lang]);

  const revOptions = useMemo(
    () => ({
      colors: ['#5b21b6', '#c9a227', '#8b5cf6'],
      xaxis: { categories: (query.data?.revenueSeries ?? []).map((r) => r.month) },
      dataLabels: { enabled: false },
      plotOptions: { bar: { borderRadius: 4 } },
    }),
    [query.data],
  );

  if (query.isLoading) return <CardListSkeleton rows={4} />;
  if (query.isError || !query.data) return <ErrorState onRetry={() => query.refetch()} />;

  const { kpis, insights, topPlans } = query.data;

  return (
    <div className="space-y-6">
      <h1 className="text-fluid-h1 font-extrabold text-[var(--text-primary)]">
        {t('admin.dashboardTitle')}
      </h1>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
        <Card padding="sm">
          <div className="text-xs text-[var(--text-secondary)]">{t('admin.kpiCustomers')}</div>
          <div className="text-fluid-kpi font-extrabold tabular-nums mt-1">{formatNumber(kpis.totalCustomers, lang)}</div>
        </Card>
        <Card padding="sm">
          <div className="text-xs text-[var(--text-secondary)]">{t('admin.kpiLines')}</div>
          <div className="text-fluid-kpi font-extrabold tabular-nums mt-1">{formatNumber(kpis.activeLines, lang)}</div>
        </Card>
        <Card padding="sm">
          <div className="text-xs text-[var(--text-secondary)]">{t('admin.kpiOpenTickets')}</div>
          <div className="text-fluid-kpi font-extrabold tabular-nums mt-1 text-[var(--status-warning)]">
            {formatNumber(kpis.openTickets, lang)}
          </div>
        </Card>
        <Card padding="sm">
          <div className="text-xs text-[var(--text-secondary)]">{t('admin.kpiRevenue30d')}</div>
          <div className="text-fluid-kpi font-extrabold tabular-nums mt-1 text-[var(--brand-primary)]">
            {formatCurrencyEgp(kpis.revenue30dPiasters, lang)}
          </div>
        </Card>
        <Card padding="sm" className="col-span-2 lg:col-span-1">
          <div className="text-xs text-[var(--text-secondary)]">{t('admin.kpiFailedRate')}</div>
          <div className="text-fluid-kpi font-extrabold tabular-nums mt-1">{kpis.failedRatePercent}%</div>
        </Card>
      </div>

      <Card className="space-y-4">
        <h2 className="text-fluid-h2 font-bold text-[var(--text-primary)]">{t('admin.insightsTitle')}</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {insights.map((ins) => (
            <div
              key={ins.id}
              className="p-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] flex flex-col justify-between gap-3"
            >
              <div className="space-y-2">
                <StatusLabel
                  tone={ins.severity === 'high' ? 'danger' : 'warning'}
                  label={lang === 'ar' ? ins.tagAr || ins.ruleCode : ins.tagEn || ins.ruleCode}
                />
                <h3 className="text-sm font-bold text-[var(--text-primary)] leading-snug">
                  {lang === 'ar' ? ins.titleAr : ins.titleEn}
                </h3>
                <ul className="space-y-1">
                  {ins.items.slice(0, 3).map((item) => (
                    <li key={item.id} className="text-xs text-[var(--text-secondary)] truncate">
                      · {item.label}
                    </li>
                  ))}
                </ul>
              </div>
              <Link
                to={ins.actionPath}
                className="min-h-[40px] px-3 rounded-xl bg-[var(--bg-surface-muted)] text-xs font-bold text-[var(--brand-primary)] flex items-center justify-between hover:opacity-90"
              >
                <span>{t('admin.takeAction')}</span>
                <i className={`fa-solid ${lang === 'ar' ? 'fa-arrow-left' : 'fa-arrow-right'}`} aria-hidden="true" />
              </Link>
            </div>
          ))}
        </div>
      </Card>

      {/* Screen Blueprint #9 Row 3: Charts & Top Plans */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="lg:col-span-2">
          <h2 className="text-sm font-bold text-[var(--text-primary)] mb-3">{t('admin.revenueChart')}</h2>
          <ApexChart type="bar" series={revSeries} options={revOptions} height={270} />
        </Card>
        <Card className="lg:col-span-1 space-y-3">
          <h2 className="text-sm font-bold text-[var(--text-primary)]">{t('admin.topPlans')}</h2>
          <div className="divide-y divide-[var(--border-hairline)]">
            {topPlans.map((p) => (
              <div key={p.planId} className="py-3 flex items-center justify-between gap-3">
                <span className="text-sm font-semibold text-[var(--text-primary)] truncate">
                  {lang === 'ar' ? p.nameAr : p.nameEn}
                </span>
                <span className="text-sm font-extrabold tabular-nums text-[var(--brand-primary)]">
                  {formatNumber(p.subscriptionsCount, lang)}
                </span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
