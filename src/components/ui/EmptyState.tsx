import { Button } from './Button';

export interface EmptyStateProps {
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: string;
}

export function EmptyState({ title, description, actionLabel, onAction }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-6 rounded-2xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-surface)]">
      {/* Custom geometric Royal Purple & Gold illustration */}
      <svg
        width="88"
        height="88"
        viewBox="0 0 88 88"
        fill="none"
        className="mb-4 text-[var(--brand-primary)]"
        aria-hidden="true"
      >
        <circle cx="44" cy="44" r="40" fill="currentColor" fillOpacity="0.08" />
        <rect x="24" y="28" width="40" height="32" rx="8" stroke="currentColor" strokeWidth="2.2" />
        <path d="M32 40H56M32 48H46" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        <circle cx="62" cy="28" r="6" fill="var(--brand-accent-gold)" fillOpacity="0.85" />
      </svg>
      <h3 className="text-base font-bold text-[var(--text-primary)] mb-1.5">{title}</h3>
      {description ? (
        <p className="text-sm text-[var(--text-secondary)] max-w-md mb-5 leading-relaxed">{description}</p>
      ) : null}
      {actionLabel && onAction ? (
        <Button variant="primary" size="md" onClick={onAction}>
          {actionLabel}
        </Button>
      ) : null}
    </div>
  );
}
