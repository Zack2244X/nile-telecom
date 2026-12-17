import React from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../contexts/ThemeContext';
import { formatNumber } from '../../lib/format';

export interface DataToolbarProps {
  searchValue: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder?: string;
  leading?: React.ReactNode;
  filters?: React.ReactNode;
  totalCount?: number;
  hasActiveFilters?: boolean;
  onClearFilters?: () => void;
}

export function DataToolbar({
  searchValue,
  onSearchChange,
  searchPlaceholder,
  leading,
  filters,
  totalCount,
  hasActiveFilters,
  onClearFilters,
}: DataToolbarProps) {
  const { t } = useTranslation();
  const { lang } = useTheme();

  return (
    <div className="space-y-2.5">
      <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
        {leading ? <div className="shrink-0">{leading}</div> : null}

        <div className="relative flex-1 min-w-0">
          <i
            className="fa-solid fa-magnifying-glass absolute top-1/2 -translate-y-1/2 start-3.5 text-xs text-[var(--text-secondary)] pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            inputMode="search"
            maxLength={80}
            value={searchValue}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder || t('common.search')}
            aria-label={t('common.search')}
            className="w-full min-h-[42px] ps-9 pe-9 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)] focus:outline-2 focus:outline-[var(--brand-primary)]"
          />
          {searchValue ? (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label={t('common.clearFilters')}
              className="absolute top-1/2 -translate-y-1/2 end-2 w-7 h-7 rounded-lg flex items-center justify-center text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-muted)]"
            >
              <i className="fa-solid fa-xmark" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        {filters ? (
          <div className="flex flex-wrap items-center gap-2 shrink-0">{filters}</div>
        ) : null}
      </div>

      {(typeof totalCount === 'number' || (hasActiveFilters && onClearFilters)) ? (
        <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
          {typeof totalCount === 'number' ? (
            <span className="tabular-nums font-medium">
              {lang === 'ar'
                ? `${formatNumber(totalCount, lang)} نتيجة`
                : `${formatNumber(totalCount, lang)} results`}
            </span>
          ) : (
            <span />
          )}
          {hasActiveFilters && onClearFilters ? (
            <button
              type="button"
              onClick={onClearFilters}
              className="inline-flex items-center gap-1.5 font-semibold text-[var(--brand-primary)] hover:underline"
            >
              <i className="fa-solid fa-rotate-left text-[11px]" aria-hidden="true" />
              <span>{t('common.clearFilters')}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
