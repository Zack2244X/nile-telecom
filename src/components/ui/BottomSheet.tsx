import React, { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

export interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

/**
 * Responsive dialog: renders as a thumb-friendly Bottom Sheet on mobile (< 768px)
 * and a clean centered dialog on tablet/desktop (>= 768px).
 */
export function BottomSheet({ open, onClose, title, subtitle, children, footer }: BottomSheetProps) {
  const { t } = useTranslation();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/50 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sheet-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        data-testid="responsive-sheet"
        className="w-full md:max-w-lg max-h-[88dvh] flex flex-col bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-t-3xl md:rounded-2xl shadow-2xl overflow-hidden"
      >
        {/* Mobile drag handle */}
        <div className="md:hidden pt-3 pb-1 flex justify-center">
          <div className="w-10 h-1.5 rounded-full bg-[var(--border-hairline)]" />
        </div>

        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-[var(--border-hairline)]">
          <div className="min-w-0">
            <h2 id="sheet-title" className="text-base font-bold text-[var(--text-primary)] truncate">
              {title}
            </h2>
            {subtitle ? (
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">{subtitle}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="min-w-[44px] min-h-[44px] -me-2 -mt-2 flex items-center justify-center rounded-xl text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-muted)]"
          >
            <i className="fa-solid fa-xmark text-base" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>

        {footer ? (
          <div className="px-5 py-4 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
