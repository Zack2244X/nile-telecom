import { useTranslation } from 'react-i18next';
import { Button } from './Button';

export interface ErrorStateProps {
  message?: string;
  onRetry?: () => void;
}

export function ErrorState({ message, onRetry }: ErrorStateProps) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center text-center py-10 px-6 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
    >
      <div className="w-12 h-12 rounded-full bg-red-500/10 text-[var(--status-danger)] flex items-center justify-center mb-3">
        <i className="fa-solid fa-triangle-exclamation text-lg" aria-hidden="true" />
      </div>
      <p className="text-sm font-medium text-[var(--text-primary)] mb-4 max-w-md">
        {message || t('common.errorGeneric')}
      </p>
      {onRetry ? (
        <Button variant="outline" size="sm" icon="fa-solid fa-rotate-right" onClick={onRetry}>
          {t('common.retry')}
        </Button>
      ) : null}
    </div>
  );
}
