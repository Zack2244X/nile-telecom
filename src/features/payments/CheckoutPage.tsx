import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { apiRequest, ApiClientError } from '../../lib/apiClient';
import { formatCairoDateTime, formatCurrencyEgp } from '../../lib/format';
import { useTheme } from '../../contexts/ThemeContext';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { ErrorState } from '../../components/ui/ErrorState';
import { CardListSkeleton } from '../../components/ui/Skeleton';
import { StatusLabel } from '../../components/ui/StatusLabel';

interface TestCard {
  code: string;
  labelAr: string;
  labelEn: string;
  cardNumber: string;
  last4: string;
  outcome: 'Completed' | 'Failed' | 'Pending';
}

interface CheckoutSessionData {
  transaction: {
    transactionId: number;
    referenceCode: string;
    transactionType: string;
    amount: number;
    status: 'Completed' | 'Failed' | 'Pending' | 'Reversed';
    failureReason: string | null;
    providerRef: string | null;
    expiresAt: string | null;
    createdAt: string;
    description: string;
  };
  msisdn: string | null;
  plan: { planId: number; nameAr: string; nameEn: string; validityDays: number } | null;
  sandbox: boolean;
  testCards: TestCard[];
}

export function CheckoutPage() {
  const { transactionId } = useParams();
  const { t } = useTranslation();
  const { lang } = useTheme();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [selectedCard, setSelectedCard] = useState('4242424242424242');
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [completeKey, setCompleteKey] = useState(() => crypto.randomUUID());

  const sessionQuery = useQuery({
    queryKey: ['portal', 'checkout', transactionId],
    enabled: Boolean(transactionId),
    queryFn: async () => {
      const res = await apiRequest<CheckoutSessionData>(`/api/v1/portal/payments/${transactionId}`);
      return res.data;
    },
  });

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  if (sessionQuery.isLoading) {
    return <CardListSkeleton rows={2} />;
  }

  if (sessionQuery.isError || !sessionQuery.data) {
    return <ErrorState onRetry={() => sessionQuery.refetch()} />;
  }

  const { transaction: tx, msisdn, plan, testCards } = sessionQuery.data;
  const expiresMs = tx.expiresAt ? new Date(tx.expiresAt).getTime() : 0;
  const remainingSec = tx.expiresAt ? Math.max(0, Math.floor((expiresMs - nowMs) / 1000)) : 0;
  const isWindowExpired =
    (tx.status === 'Failed' && tx.failureReason === 'EXPIRED') ||
    (tx.status === 'Pending' && tx.expiresAt !== null && remainingSec <= 0);

  const mm = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const ss = String(remainingSec % 60).padStart(2, '0');

  const handleComplete = async () => {
    if (!navigator.onLine) {
      toast.error(t('common.offlineFinancialBlocked'));
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest(`/api/v1/portal/payments/${tx.transactionId}/complete`, {
        method: 'POST',
        idempotencyKey: completeKey,
        isFinancialMutation: true,
        body: { cardNumber: selectedCard },
      });
      setCompleteKey(crypto.randomUUID());
      await Promise.all([sessionQuery.refetch(), qc.invalidateQueries({ queryKey: ['portal'] })]);
    } catch (err) {
      if (err instanceof ApiClientError) {
        toast.error(err.message);
        await sessionQuery.refetch();
      } else {
        toast.error(t('common.errorGeneric'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async () => {
    setCancelling(true);
    try {
      await apiRequest(`/api/v1/portal/payments/${tx.transactionId}/cancel`, {
        method: 'POST',
        isFinancialMutation: true,
      });
      await Promise.all([sessionQuery.refetch(), qc.invalidateQueries({ queryKey: ['portal'] })]);
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-5 pb-20 md:pb-6">
      {/* Screen Blueprint #4 Item 1: Top fixed summary */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs font-medium text-[var(--text-secondary)]">{t('checkout.amountDue')}</div>
            <div className="text-fluid-balance font-extrabold tabular-nums text-[var(--brand-primary)] mt-0.5">
              {formatCurrencyEgp(tx.amount, lang)}
            </div>
            <div className="text-xs text-[var(--text-secondary)] mt-1 flex flex-wrap items-center gap-2">
              <span>{plan ? (lang === 'ar' ? plan.nameAr : plan.nameEn) : tx.description}</span>
              {msisdn ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{msisdn}</span>
                </>
              ) : null}
            </div>
          </div>

          {tx.status === 'Pending' && !isWindowExpired ? (
            <div className="text-end">
              <div className="text-xs text-[var(--text-secondary)]">{t('checkout.expiresIn')}</div>
              <div
                data-testid="checkout-countdown"
                className="text-fluid-kpi font-extrabold tabular-nums text-[var(--status-warning)]"
              >
                {mm}:{ss}
              </div>
            </div>
          ) : null}
        </div>
      </Card>

      <div
        role="note"
        className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-muted)] px-4 py-3 text-xs font-medium text-[var(--text-primary)] flex items-center gap-2.5"
      >
        <i className="fa-solid fa-flask text-[var(--brand-primary)]" aria-hidden="true" />
        <span>{t('checkout.sandboxNotice')}</span>
      </div>

      {tx.status === 'Completed' ? (
        <Card className="space-y-5 text-center py-8">
          <div className="w-14 h-14 mx-auto rounded-full bg-emerald-500/15 text-[var(--status-success)] flex items-center justify-center">
            <i className="fa-solid fa-check text-2xl" aria-hidden="true" />
          </div>
          <h1 className="text-fluid-h1 font-extrabold text-[var(--text-primary)]">{t('checkout.receiptTitle')}</h1>
          <div className="max-w-sm mx-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4 text-xs space-y-2 text-start">
            <div className="flex justify-between gap-2">
              <span className="text-[var(--text-secondary)]">{t('checkout.reference')}</span>
              <span className="font-bold tabular-nums">{tx.referenceCode}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[var(--text-secondary)]">{lang === 'ar' ? 'مرجع الدفع' : 'Payment ref'}</span>
              <span className="font-bold tabular-nums">{tx.providerRef || '-'}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[var(--text-secondary)]">{t('checkout.amountDue')}</span>
              <span className="font-bold tabular-nums">{formatCurrencyEgp(tx.amount, lang)}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[var(--text-secondary)]">{lang === 'ar' ? 'التوقيت' : 'Time'}</span>
              <span className="tabular-nums">{formatCairoDateTime(tx.createdAt, lang)}</span>
            </div>
          </div>
          <div className="flex justify-center gap-3">
            <Button variant="primary" size="lg" onClick={() => navigate('/')}>
              {t('checkout.backHome')}
            </Button>
          </div>
        </Card>
      ) : isWindowExpired ? (
        <Card className="space-y-4 text-center py-8">
          <StatusLabel tone="danger" label={lang === 'ar' ? 'منتهية' : 'Expired'} />
          <h1 className="text-fluid-h1 font-extrabold text-[var(--text-primary)]">{t('checkout.expiredTitle')}</h1>
          <p className="text-sm text-[var(--text-secondary)] max-w-md mx-auto">{t('checkout.expiredDesc')}</p>
          <Button variant="primary" size="md" onClick={() => navigate('/')}>
            {t('checkout.backHome')}
          </Button>
        </Card>
      ) : tx.status === 'Failed' ? (
        <Card className="space-y-4 text-center py-8">
          <StatusLabel tone="danger" label={t('transactions.status.Failed')} />
          <h1 className="text-fluid-h1 font-extrabold text-[var(--text-primary)]">{t('checkout.failedTitle')}</h1>
          <p className="text-xs text-[var(--text-secondary)] tabular-nums">{tx.referenceCode}</p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <Button variant="primary" size="md" onClick={() => navigate('/plans')}>
              {t('checkout.tryAgain')}
            </Button>
            <Button variant="outline" size="md" onClick={() => navigate('/')}>
              {t('checkout.backHome')}
            </Button>
          </div>
        </Card>
      ) : (
        <Card className="space-y-5">
          {tx.failureReason === 'PENDING_BANK_CONFIRMATION' ? (
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs font-medium text-[var(--status-warning)]">
              {t('checkout.pendingTitle')}
            </div>
          ) : null}

          <h2 className="text-sm font-bold text-[var(--text-primary)]">{t('checkout.selectTestCard')}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {testCards.map((card) => {
              const active = selectedCard === card.cardNumber;
              return (
                <button
                  key={card.code}
                  type="button"
                  onClick={() => setSelectedCard(card.cardNumber)}
                  className={`min-h-[64px] p-3.5 rounded-xl border text-start transition-all flex flex-col justify-between gap-1 ${
                    active
                      ? 'border-[var(--brand-primary)] bg-[var(--bg-surface-muted)] ring-1 ring-[var(--brand-primary)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface-muted)]'
                  }`}
                >
                  <span className="text-xs font-bold text-[var(--text-primary)]">
                    {lang === 'ar' ? card.labelAr : card.labelEn}
                  </span>
                  <span className="text-xs font-mono tabular-nums text-[var(--text-secondary)]">
                    •••• •••• •••• {card.last4}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <Button
              variant="primary"
              size="lg"
              loading={submitting}
              onClick={handleComplete}
              className="flex-1"
              icon="fa-solid fa-lock"
            >
              {t('checkout.payNow')}
            </Button>
            <Button
              variant="outline"
              size="lg"
              loading={cancelling}
              onClick={handleCancel}
            >
              {t('checkout.cancelPayment')}
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
