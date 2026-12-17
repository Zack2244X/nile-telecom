import React from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: string;
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon,
  children,
  disabled,
  className = '',
  ...rest
}: ButtonProps) {
  const base =
    'inline-flex items-center justify-center gap-2 rounded-xl font-medium transition-all duration-150 max-w-full whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand-primary)] disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.98]';

  const sizes: Record<ButtonSize, string> = {
    sm: 'min-h-[38px] px-3 sm:px-3.5 py-1.5 text-xs',
    md: 'min-h-[44px] px-4 sm:px-5 py-2.5 text-xs sm:text-sm',
    lg: 'min-h-[48px] px-5 sm:px-6 py-3 text-sm sm:text-base',
  };

  const variants: Record<ButtonVariant, string> = {
    primary:
      'bg-[var(--brand-primary)] text-white hover:bg-[var(--brand-primary-hover)] shadow-sm',
    secondary:
      'bg-[var(--bg-surface-muted)] text-[var(--text-primary)] hover:opacity-90 border border-[var(--border-hairline)]',
    outline:
      'bg-transparent text-[var(--text-primary)] border border-[var(--border-hairline)] hover:bg-[var(--bg-surface-muted)]',
    ghost:
      'bg-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-muted)]',
    danger:
      'bg-[var(--status-danger)] text-white hover:opacity-90',
  };

  return (
    <button
      disabled={disabled || loading}
      className={`${base} ${sizes[size]} ${variants[variant]} ${className}`}
      {...rest}
    >
      {loading ? (
        <i className="fa-solid fa-circle-notch fa-spin text-current" aria-hidden="true" />
      ) : icon ? (
        <i className={`${icon} text-current`} aria-hidden="true" />
      ) : null}
      <span>{children}</span>
    </button>
  );
}
