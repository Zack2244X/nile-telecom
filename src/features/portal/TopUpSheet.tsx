import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { apiRequest, ApiClientError } from '../../lib/apiClient';
import { formatCurrencyEgp } from '../../lib/format';
import { useTheme } from '../../contexts/ThemeContext';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { Button } from '../../components/ui/Button';
import { Select } from '../../components/ui/Select';
import type { PortalLine } from './usePortalOverview';

const QUICK_AMOUNTS_EGP = [50, 100, 200, 500];

export interface TopUpSheetProps {
  open: boolean;
  onClose: () => void;
  lines: PortalLine[];
  defaultLineId?: number;
}

export function TopUpSheet({ open, onClose, lines, defaultLineId }: TopUpSheetProps) {
  const { t } = useTranslation();
  const { lang } = useTheme();
  const navigate = useNavigate();

  const [selectedLineId, setSelectedLineId] = useState<number>(defaultLineId || lines[0]?.lineId || 0);
  const [amountEgp, setAmountEgp] = useState<string>('100');
  const [submitting, setSubmitting] = useState(false);
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const activeLineId = selectedLineId || lines[0]?.lineId || 0;

  const handleProceed = async () => {
    if (!navigator.onLine) {
      toast.error(t('common.offlineFinancialBlocked'));
      return;
    }
    const numericAmount = Number(amountEgp);
    if (!Number.isFinite(numericAmount) || numericAmount < 5 || numericAmount > 5000) {
      toast.error(lang === 'ar' ? 'المبلغ يجب أن يكون بين 5 و 5000 ج.م' : 'Amount must be between 5 and 5,000 EGP');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiRequest<{ transaction: { transactionId: number } }>('/api/v1/portal/payments/initiate', {
        method: 'POST',
        idempotencyKey,
        isFinancialMutation: true,
        body: {
          lineId: activeLineId,
          purpose: 'Top_Up',
          amountEgp: numericAmount,
          paymentMethod: 'Card',
        },
      });
      onClose();
      navigate(`/checkout/${res.data.transaction.transactionId}`);
    } catch (err) {
      if (err instanceof ApiClientError) {
        toast.error(err.code === 'OFFLINE_BLOCKED' ? t('common.offlineFinancialBlocked') : err.message);
      } else {
        toast.error(t('common.errorGeneric'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={t('topup.title')}
      footer={
        <Button
          variant="primary"
          size="lg"
          loading={submitting}
          onClick={handleProceed}
          className="w-full"
          icon="fa-solid fa-shield-halved"
        >
          {submitting ? t('topup.creating') : t('topup.proceedPay')}
        </Button>
      }
    >
      <div className="space-y-5">
        {lines.length > 1 ? (
          <div>
            <label htmlFor="topup-line" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
              {t('topup.selectLine')}
            </label>
            <Select
              id="topup-line"
              value={String(activeLineId)}
              onChange={(v) => setSelectedLineId(Number(v))}
              ariaLabel={t('topup.selectLine')}
              options={lines.map((l) => ({
                value: String(l.lineId),
                label: `${l.msisdn || `#${l.lineId}`} (${formatCurrencyEgp(l.balancePiasters, lang)})`,
              }))}
            />
          </div>
        ) : null}

        <div>
          <span className="block text-xs font-semibold text-[var(--text-primary)] mb-2">
            {t('topup.quickAmounts')}
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {QUICK_AMOUNTS_EGP.map((amt) => {
              const selected = Number(amountEgp) === amt;
              return (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setAmountEgp(String(amt))}
                  className={`min-h-[44px] px-2 rounded-xl text-sm font-bold tabular-nums border transition-colors ${
                    selected
                      ? 'bg-[var(--brand-primary)] text-white border-[var(--brand-primary)]'
                      : 'bg-[var(--bg-canvas)] text-[var(--text-primary)] border-[var(--border-hairline)] hover:bg-[var(--bg-surface-muted)]'
                  }`}
                >
                  {amt} {t('common.egp')}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label htmlFor="topup-custom" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
            {t('topup.customAmount')}
          </label>
          <input
            id="topup-custom"
            type="number"
            min={5}
            max={5000}
            step="0.5"
            value={amountEgp}
            onChange={(e) => setAmountEgp(e.target.value)}
            className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-base font-bold tabular-nums text-[var(--text-primary)] focus:outline-2 focus:outline-[var(--brand-primary)]"
          />
        </div>
      </div>
    </BottomSheet>
  );
}
