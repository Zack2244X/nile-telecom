export type SemanticTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export interface StatusLabelProps {
  tone: SemanticTone;
  label: string;
  icon?: string;
}

export function StatusLabel({ tone, label, icon }: StatusLabelProps) {
  const styles: Record<SemanticTone, { color: string; defaultIcon: string }> = {
    success: { color: 'text-[var(--status-success)]', defaultIcon: 'fa-solid fa-circle-check' },
    warning: { color: 'text-[var(--status-warning)]', defaultIcon: 'fa-solid fa-clock' },
    danger: { color: 'text-[var(--status-danger)]', defaultIcon: 'fa-solid fa-circle-exclamation' },
    info: { color: 'text-[var(--status-info)]', defaultIcon: 'fa-solid fa-circle-info' },
    neutral: { color: 'text-[var(--text-secondary)]', defaultIcon: 'fa-solid fa-circle-dot' },
  };

  const cfg = styles[tone];
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${cfg.color}`}>
      <i className={icon ?? cfg.defaultIcon} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
