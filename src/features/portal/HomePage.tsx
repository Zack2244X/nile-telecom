import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../contexts/ThemeContext';
import { formatCairoDateTime, formatCurrencyEgp, formatNumber } from '../../lib/format';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { CardListSkeleton, Skeleton } from '../../components/ui/Skeleton';
import { StatusLabel } from '../../components/ui/StatusLabel';
import { TopUpSheet } from './TopUpSheet';
import { usePortalOverview } from './usePortalOverview';

function AllowanceRing({
  label,
  remaining,
  total,
  unit,
  lang,
}: {
  label: string;
  remaining: number;
  total: number;
  unit: string;
  lang: string;
}) {
  const pct = total > 0 ? Math.min(100, Math.max(0, Math.round((remaining / total) * 100))) : 0;
  const r = 34;
  const circ = 2 * Math.PI * r;
  const dashOffset = circ - (pct / 100) * circ;

  return (
    <div className="flex items-center gap-4 p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
      <div className="relative w-20 h-20 shrink-0 flex items-center justify-center">
        <svg className="w-20 h-20 -rotate-90" viewBox="0 0 80 80" aria-hidden="true">
          <circle cx="40" cy="40" r={r} fill="none" stroke="var(--border-hairline)" strokeWidth="7" />
          <circle
            cx="40"
            cy="40"
            r={r}
            fill="none"
            stroke="var(--brand-primary)"
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={dashOffset}
          />
        </svg>
        <span className="absolute text-xs font-extrabold tabular-nums text-[var(--text-primary)]">
          {pct}%
        </span>
      </div>
      <div className="min-w-0">
        <div className="text-xs font-medium text-[var(--text-secondary)]">{label}</div>
        <div className="text-lg font-extrabold tabular-nums text-[var(--text-primary)] mt-0.5">
          {formatNumber(remaining, lang)} <span className="text-xs font-medium text-[var(--text-secondary)]">{unit}</span>
        </div>
        <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
          {formatNumber(total, lang)} {unit}
        </div>
      </div>
    </div>
  );
}

export function HomePage() {
  const { t } = useTranslation();
  const { lang } = useTheme();
  const navigate = useNavigate();
  const { data, isLoading, isError, error, refetch, offlineFallback } = usePortalOverview();

  const [selectedLineIdx, setSelectedLineIdx] = useState(0);
  const [topUpOpen, setTopUpOpen] = useState(false);

  const overview = data ?? (offlineFallback && !offlineFallback.expired ? offlineFallback.data : undefined);

  if (isLoading && !overview) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-44 w-full rounded-3xl" />
        <CardListSkeleton rows={3} />
      </div>
    );
  }

  if (isError && !overview) {
    const errMsg = error instanceof Error ? error.message : '';
    if (errMsg.startsWith('OFFLINE_CACHE_EXPIRED:')) {
      const ts = Number(errMsg.split(':')[1]);
      return (
        <div className="space-y-4">
          <EmptyState
            title={t('common.offlineExpired')}
            description={t('common.lastUpdated', { time: formatCairoDateTime(new Date(ts), lang) })}
            actionLabel={t('common.refresh')}
            onAction={() => refetch()}
          />
        </div>
      );
    }
    return <ErrorState onRetry={() => refetch()} />;
  }

  if (!overview) {
    return <ErrorState onRetry={() => refetch()} />;
  }

  const lines = overview.lines;
  const activeLine = lines[selectedLineIdx] ?? lines[0];
  const sub = activeLine?.activeSubscription;
  const dataAllow = sub?.allowances.find((a) => a.code === 'DATA_MB');
  const voiceAllow = sub?.allowances.find((a) => a.code === 'VOICE_MIN');
  const cacheMeta = (data as { _cacheMeta?: { isStale: boolean; updatedAt: number } } | undefined)?._cacheMeta;

  return (
    <div className="space-y-6">
      {/* Greeting & Line Selector */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-fluid-h1 font-extrabold text-[var(--text-primary)]">
            {t('portal.welcome', { name: overview.customer.fullName.split(' ')[0] })}
          </h1>
          {cacheMeta?.isStale ? (
            <p className="text-xs text-[var(--status-warning)] mt-0.5 tabular-nums">
              {t('common.lastUpdated', { time: formatCairoDateTime(new Date(cacheMeta.updatedAt), lang) })}
            </p>
          ) : null}
        </div>

        {lines.length > 1 ? (
          <div className="flex items-center gap-1.5 overflow-x-auto max-w-full">
            {lines.map((l, idx) => (
              <button
                key={l.lineId}
                type="button"
                onClick={() => setSelectedLineIdx(idx)}
                className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold tabular-nums border whitespace-nowrap transition-colors ${
                  idx === selectedLineIdx
                    ? 'bg-[var(--brand-primary)] text-white border-[var(--brand-primary)]'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-hairline)]'
                }`}
              >
                {l.msisdn || `#${l.lineId}`}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <section
        aria-label={t('portal.balanceLabel')}
        className="nile-signature-card rounded-3xl p-5 sm:p-8 text-white relative overflow-hidden"
      >
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-5">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-xs font-medium text-white/85">
              <span>{t('portal.balanceLabel')}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums font-semibold text-[#e3c56b]">
                {activeLine?.msisdn ?? `#${activeLine?.lineId ?? '-'}`}
              </span>
            </div>
            <div
              data-testid="computed-balance"
              className="text-fluid-balance font-extrabold tabular-nums tracking-tight"
            >
              {formatCurrencyEgp(activeLine?.balancePiasters ?? 0, lang)}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              variant="secondary"
              size="md"
              icon="fa-solid fa-bolt"
              onClick={() => setTopUpOpen(true)}
              className="!bg-white !text-[#1a1523] hover:!bg-white/90 !border-0"
            >
              {t('portal.topUp')}
            </Button>
            <Button
              variant="outline"
              size="md"
              icon="fa-solid fa-layer-group"
              onClick={() => navigate('/plans')}
              className="!border-white/30 !text-white hover:!bg-white/10"
            >
              {t('portal.buyPlan')}
            </Button>
          </div>
        </div>
      </section>

      {/* Screen Blueprint #2 Item 2: Consumption Ring + Active Plan Summary */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="min-w-0">
            <h2 className="text-fluid-h2 font-bold text-[var(--text-primary)] truncate">
              {sub ? (lang === 'ar' ? sub.planNameAr : sub.planNameEn) : t('portal.noActivePlan')}
            </h2>
            {sub ? (
              <p className="text-xs text-[var(--text-secondary)] mt-0.5 tabular-nums">
                {t('portal.validUntil', { date: formatCairoDateTime(sub.endDate, lang, false) })}
              </p>
            ) : null}
          </div>
        </div>

        {sub ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {dataAllow ? (
              <AllowanceRing
                label={t('portal.dataRemaining')}
                remaining={dataAllow.remainingUnits}
                total={dataAllow.includedUnits}
                unit={dataAllow.unit}
                lang={lang}
              />
            ) : null}
            {voiceAllow ? (
              <AllowanceRing
                label={t('portal.voiceRemaining')}
                remaining={voiceAllow.remainingUnits}
                total={voiceAllow.includedUnits}
                unit={voiceAllow.unit}
                lang={lang}
              />
            ) : null}
          </div>
        ) : (
          <EmptyState
            title={t('portal.noActivePlan')}
            actionLabel={t('portal.choosePlanCta')}
            onAction={() => navigate('/plans')}
          />
        )}
      </Card>

      {/* Screen Blueprint #2 Item 3: 3 Quick Actions + Weekly Insight */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-1">
          <h2 className="text-sm font-bold text-[var(--text-primary)] mb-3">{t('portal.quickActions')}</h2>
          <div className="grid grid-cols-3 lg:grid-cols-1 gap-2">
            <button
              type="button"
              onClick={() => setTopUpOpen(true)}
              className="min-h-[48px] px-2 sm:px-3.5 py-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface-muted)] flex flex-col sm:flex-row items-center justify-center lg:justify-start gap-1 sm:gap-2.5 text-xs sm:text-sm font-semibold text-[var(--text-primary)] transition-colors"
            >
              <i className="fa-solid fa-bolt text-[var(--brand-primary)]" aria-hidden="true" />
              <span className="truncate max-w-full">{t('portal.topUp')}</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/plans')}
              className="min-h-[48px] px-2 sm:px-3.5 py-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface-muted)] flex flex-col sm:flex-row items-center justify-center lg:justify-start gap-1 sm:gap-2.5 text-xs sm:text-sm font-semibold text-[var(--text-primary)] transition-colors"
            >
              <i className="fa-solid fa-layer-group text-[var(--brand-primary)]" aria-hidden="true" />
              <span className="truncate max-w-full">{t('portal.buyPlan')}</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/tickets?new=1')}
              className="min-h-[48px] px-2 sm:px-3.5 py-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface-muted)] flex flex-col sm:flex-row items-center justify-center lg:justify-start gap-1 sm:gap-2.5 text-xs sm:text-sm font-semibold text-[var(--text-primary)] transition-colors"
            >
              <i className="fa-solid fa-headset text-[var(--brand-primary)]" aria-hidden="true" />
              <span className="truncate max-w-full">{t('portal.openTicket')}</span>
            </button>
          </div>

          <div className="mt-5 pt-4 border-t border-[var(--border-hairline)] space-y-2">
            <h3 className="text-xs font-bold text-[var(--text-secondary)]">{t('portal.weeklyInsight')}</h3>
            {overview.weeklySummary.map((w) => (
              <div key={w.code} className="flex items-center justify-between text-xs">
                <span className="text-[var(--text-secondary)]">{lang === 'ar' ? w.nameAr : w.nameEn}</span>
                <span className="font-bold tabular-nums text-[var(--text-primary)]">
                  {formatNumber(w.unitsUsed, lang)} {w.unit}
                </span>
              </div>
            ))}
          </div>
        </Card>

        {/* Screen Blueprint #2 Item 4: Latest 3 Transactions */}
        <Card className="lg:col-span-2">
          <div className="flex items-center justify-between gap-4 mb-4">
            <h2 className="text-base font-bold text-[var(--text-primary)]">{t('portal.recentTransactions')}</h2>
            <Link
              to="/transactions"
              className="text-xs font-semibold text-[var(--brand-primary)] hover:underline whitespace-nowrap"
            >
              {t('portal.viewAllTransactions')}
            </Link>
          </div>

          {overview.recentTransactions.length === 0 ? (
            <EmptyState
              title={t('common.noResults')}
              description={t('transactions.subtitle')}
              actionLabel={t('portal.topUp')}
              onAction={() => setTopUpOpen(true)}
            />
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {overview.recentTransactions.map((tx) => {
                const tone =
                  tx.status === 'Completed'
                    ? 'success'
                    : tx.status === 'Pending'
                      ? 'warning'
                      : tx.status === 'Reversed'
                        ? 'info'
                        : 'danger';
                return (
                  <div key={tx.transactionId} className="py-3.5 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                        {tx.description}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--text-secondary)] mt-0.5">
                        <span className="tabular-nums">{tx.referenceCode}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatCairoDateTime(tx.createdAt, lang)}</span>
                      </div>
                    </div>
                    <div className="text-end shrink-0">
                      <div className="text-sm font-extrabold tabular-nums text-[var(--text-primary)]">
                        {formatCurrencyEgp(tx.amount, lang)}
                      </div>
                      <StatusLabel tone={tone} label={t(`transactions.status.${tx.status}`)} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      <TopUpSheet
        open={topUpOpen}
        onClose={() => setTopUpOpen(false)}
        lines={lines}
        defaultLineId={activeLine?.lineId}
      />
    </div>
  );
}
