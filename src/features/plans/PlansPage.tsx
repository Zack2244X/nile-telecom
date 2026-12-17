import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { apiRequest, ApiClientError } from '../../lib/apiClient';
import { formatCurrencyEgp, formatNumber } from '../../lib/format';
import { useTheme } from '../../contexts/ThemeContext';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { DataToolbar } from '../../components/ui/DataToolbar';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { CardListSkeleton } from '../../components/ui/Skeleton';
import { StatusLabel } from '../../components/ui/StatusLabel';
import { Select } from '../../components/ui/Select';
import { usePortalOverview } from '../portal/usePortalOverview';

interface PlanAllowance {
  allowanceId: number;
  serviceTypeId: number;
  includedUnits: number;
  extraUnitPrice: number;
  serviceType: {
    code: string;
    nameAr: string;
    nameEn: string;
    unit: string;
  };
}

interface RecommendedPlan {
  planId: number;
  planCode: string;
  version: number;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  descriptionEn: string;
  price: number;
  validityDays: number;
  isCurrentActive: boolean;
  isBestMatch?: boolean;
  recommendationReasonAr: string;
  recommendationReasonEn: string;
  allowances: PlanAllowance[];
}

export function PlansPage() {
  const { t } = useTranslation();
  const { lang } = useTheme();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const overviewQuery = usePortalOverview();
  const [selectedLineId, setSelectedLineId] = useState<number>(0);
  const [search, setSearch] = useState('');
  const [busyPlanId, setBusyPlanId] = useState<number | null>(null);

  const plansQuery = useQuery({
    queryKey: ['portal', 'plans'],
    queryFn: async () => {
      const res = await apiRequest<{
        plans: RecommendedPlan[];
        observedMonthlyDataMb: number;
        observedMonthlyVoiceMin: number;
      }>('/api/v1/portal/plans');
      return res.data;
    },
  });

  if (plansQuery.isLoading) {
    return <CardListSkeleton rows={4} />;
  }

  if (plansQuery.isError || !plansQuery.data) {
    return <ErrorState onRetry={() => plansQuery.refetch()} />;
  }

  const lines = overviewQuery.data?.lines ?? [];
  const activeLineId = selectedLineId || lines[0]?.lineId || 0;
  const activeLine = lines.find((l) => l.lineId === activeLineId) ?? lines[0];

  // Screen Blueprint #3: Active plan shown FIRST, then ordered by usage fit
  const sortedPlans = [...plansQuery.data.plans].sort((a, b) => {
    if (a.isCurrentActive && !b.isCurrentActive) return -1;
    if (!a.isCurrentActive && b.isCurrentActive) return 1;
    return 0;
  });

  const q = search.trim().toLowerCase();
  const filteredPlans = q
    ? sortedPlans.filter(
        (p) =>
          p.nameAr.toLowerCase().includes(q) ||
          p.nameEn.toLowerCase().includes(q) ||
          p.planCode.toLowerCase().includes(q) ||
          p.descriptionAr.toLowerCase().includes(q) ||
          p.descriptionEn.toLowerCase().includes(q),
      )
    : sortedPlans;

  const handleWalletBuy = async (plan: RecommendedPlan) => {
    if (!navigator.onLine) {
      toast.error(t('common.offlineFinancialBlocked'));
      return;
    }
    if (!activeLineId) return;
    setBusyPlanId(plan.planId);
    try {
      await apiRequest('/api/v1/portal/plans/purchase-wallet', {
        method: 'POST',
        idempotencyKey: crypto.randomUUID(),
        isFinancialMutation: true,
        body: {
          lineId: activeLineId,
          planId: plan.planId,
          expectedPricePiasters: plan.price,
        },
      });
      toast.success(t('plans.purchasedSuccess'));
      await qc.invalidateQueries({ queryKey: ['portal'] });
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    } finally {
      setBusyPlanId(null);
    }
  };

  const handleCardBuy = async (plan: RecommendedPlan) => {
    if (!navigator.onLine) {
      toast.error(t('common.offlineFinancialBlocked'));
      return;
    }
    if (!activeLineId) return;
    setBusyPlanId(plan.planId);
    try {
      const res = await apiRequest<{ transaction: { transactionId: number } }>('/api/v1/portal/payments/initiate', {
        method: 'POST',
        idempotencyKey: crypto.randomUUID(),
        isFinancialMutation: true,
        body: {
          lineId: activeLineId,
          purpose: 'Plan_Purchase',
          planId: plan.planId,
          paymentMethod: 'Card',
        },
      });
      navigate(`/checkout/${res.data.transaction.transactionId}`);
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    } finally {
      setBusyPlanId(null);
    }
  };

  return (
    <div className="space-y-5">
      <h1 className="text-fluid-h1 font-extrabold text-[var(--text-primary)]">{t('plans.title')}</h1>

      <Card>
        <DataToolbar
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder={
            lang === 'ar'
              ? 'بحث باسم الباقة أو الكود...'
              : 'Search plan name or code...'
          }
          totalCount={filteredPlans.length}
          hasActiveFilters={Boolean(search.trim())}
          onClearFilters={() => setSearch('')}
          filters={
            lines.length > 1 ? (
              <div className="w-56">
                <Select
                  value={String(activeLineId)}
                  onChange={(v) => setSelectedLineId(Number(v))}
                  ariaLabel={t('topup.selectLine')}
                  options={lines.map((l) => ({
                    value: String(l.lineId),
                    label: `${l.msisdn || `#${l.lineId}`} (${formatCurrencyEgp(l.balancePiasters, lang)})`,
                  }))}
                />
              </div>
            ) : undefined
          }
        />
      </Card>

      {/* Plans Grid */}
      {filteredPlans.length === 0 ? (
        <Card>
          <EmptyState
            title={t('common.noResults')}
            description={t('common.noResultsHint')}
            actionLabel={t('common.clearFilters')}
            onAction={() => setSearch('')}
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredPlans.map((plan) => {
            const canAffordWallet = (activeLine?.balancePiasters ?? 0) >= plan.price;
            return (
              <Card key={plan.planId} className="flex flex-col justify-between gap-5">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    {plan.isCurrentActive ? (
                      <StatusLabel tone="success" label={t('plans.activeBadge')} />
                    ) : plan.isBestMatch ? (
                      <StatusLabel tone="info" icon="fa-solid fa-star" label={t('plans.bestMatchBadge')} />
                    ) : (
                      <span className="text-xs text-[var(--text-secondary)] tabular-nums">
                        {t('plans.validity', { days: plan.validityDays })}
                      </span>
                    )}
                    <span className="text-lg font-extrabold tabular-nums text-[var(--brand-primary)]">
                      {formatCurrencyEgp(plan.price, lang)}
                    </span>
                  </div>

                  <div>
                    <h2 className="text-fluid-h2 font-bold text-[var(--text-primary)]">
                      {lang === 'ar' ? plan.nameAr : plan.nameEn}
                    </h2>
                    <div className="text-xs text-[var(--text-secondary)] mt-0.5 tabular-nums">
                      {t('plans.validity', { days: plan.validityDays })}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-[var(--border-hairline)] space-y-2">
                    {plan.allowances.map((a) => (
                      <div key={a.allowanceId} className="flex items-center justify-between text-xs">
                        <span className="text-[var(--text-secondary)]">
                          {lang === 'ar' ? a.serviceType.nameAr : a.serviceType.nameEn}
                        </span>
                        <span className="font-bold tabular-nums text-[var(--text-primary)]">
                          {formatNumber(a.includedUnits, lang)} {a.serviceType.unit}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-2 pt-2">
                  <Button
                    variant="primary"
                    size="md"
                    loading={busyPlanId === plan.planId}
                    onClick={() => handleCardBuy(plan)}
                    className="w-full"
                    icon="fa-solid fa-credit-card"
                  >
                    {t('plans.buyCard')}
                  </Button>
                  <Button
                    variant="outline"
                    size="md"
                    disabled={!canAffordWallet}
                    loading={busyPlanId === plan.planId}
                    onClick={() => handleWalletBuy(plan)}
                    className="w-full"
                    icon="fa-solid fa-wallet"
                  >
                    {t('plans.buyWallet')}
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Compact comparison matrix */}
      <Card>
        <h2 className="text-base font-bold text-[var(--text-primary)] mb-4">{t('plans.comparisonTitle')}</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-start border-collapse">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-xs text-[var(--text-secondary)]">
                <th className="py-2.5 pe-4 text-start font-semibold">{t('nav.plans')}</th>
                <th className="py-2.5 px-3 text-start font-semibold">{t('checkout.amountDue')}</th>
                <th className="py-2.5 px-3 text-start font-semibold">{t('portal.dataRemaining')}</th>
                <th className="py-2.5 px-3 text-start font-semibold">{t('portal.voiceRemaining')}</th>
                <th className="py-2.5 ps-3 text-start font-semibold">{t('portal.smsRemaining')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {sortedPlans.map((p) => {
                const d = p.allowances.find((a) => a.serviceType.code === 'DATA_MB')?.includedUnits ?? 0;
                const v = p.allowances.find((a) => a.serviceType.code === 'VOICE_MIN')?.includedUnits ?? 0;
                const s = p.allowances.find((a) => a.serviceType.code === 'SMS_MSG')?.includedUnits ?? 0;
                return (
                  <tr key={p.planId}>
                    <td className="py-3 pe-4 font-semibold text-[var(--text-primary)] whitespace-nowrap">
                      {lang === 'ar' ? p.nameAr : p.nameEn}
                    </td>
                    <td className="py-3 px-3 tabular-nums font-bold text-[var(--brand-primary)] whitespace-nowrap">
                      {formatCurrencyEgp(p.price, lang)}
                    </td>
                    <td className="py-3 px-3 tabular-nums">{formatNumber(d, lang)}</td>
                    <td className="py-3 px-3 tabular-nums">{formatNumber(v, lang)}</td>
                    <td className="py-3 ps-3 tabular-nums">{formatNumber(s, lang)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
