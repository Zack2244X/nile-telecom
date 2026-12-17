import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './ui/Button';

const STORAGE_KEY = 'nile_onboarding_done';

export function OnboardingTour() {
  const { t } = useTranslation();
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      if (typeof window !== 'undefined' && window.location.search.includes('autostart=1')) {
        return true;
      }
      return localStorage.getItem(STORAGE_KEY) === '1';
    } catch {
      return true;
    }
  });
  const [step, setStep] = useState(0);

  if (dismissed) return null;

  const steps = [
    {
      icon: 'fa-solid fa-wallet',
      title: t('onboarding.step1Title'),
      desc: t('onboarding.step1Desc'),
    },
    {
      icon: 'fa-solid fa-chart-pie',
      title: t('onboarding.step2Title'),
      desc: t('onboarding.step2Desc'),
    },
    {
      icon: 'fa-solid fa-bolt',
      title: t('onboarding.step3Title'),
      desc: t('onboarding.step3Desc'),
    },
  ];

  const finish = () => {
    try {
      localStorage.setItem(STORAGE_KEY, '1');
    } catch {
      // ignore
    }
    setDismissed(true);
  };

  const current = steps[step];

  return (
    <div
      role="region"
      aria-label="Onboarding"
      className="mb-5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
    >
      <div className="flex items-start gap-3.5">
        <div className="w-10 h-10 rounded-xl bg-[var(--bg-surface-muted)] text-[var(--brand-primary)] flex items-center justify-center shrink-0">
          <i className={current.icon} aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[var(--brand-primary)] tabular-nums">
            {step + 1} / {steps.length}
          </div>
          <h3 className="text-sm font-bold text-[var(--text-primary)]">{current.title}</h3>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
        <Button variant="ghost" size="sm" onClick={finish}>
          {t('common.skipTour')}
        </Button>
        {step < steps.length - 1 ? (
          <Button variant="primary" size="sm" onClick={() => setStep((s) => s + 1)}>
            {t('common.nextStep')}
          </Button>
        ) : (
          <Button variant="primary" size="sm" onClick={finish}>
            {t('common.finishTour')}
          </Button>
        )}
      </div>
    </div>
  );
}
