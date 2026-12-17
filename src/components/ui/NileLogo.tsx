export function NileLogo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0">
      <svg
        width="32"
        height="32"
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect width="32" height="32" rx="9" fill="var(--brand-primary)" />
        <path
          d="M9 22V10L23 22V10"
          stroke="#FFFFFF"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="23" cy="10" r="2.2" fill="var(--brand-accent-gold)" />
      </svg>
      {!compact ? (
        <span className="font-display font-extrabold text-lg tracking-tight text-[var(--text-primary)]">
          Nile Telecom
        </span>
      ) : null}
    </span>
  );
}
