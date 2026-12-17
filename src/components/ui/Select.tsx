import { useEffect, useId, useRef, useState } from 'react';

export interface SelectOption {
  value: string;
  label: string;
  hint?: string;
}

interface SelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  ariaLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
}

/**
 * Custom dropdown matching the site design system (replaces the native <select>
 * which renders with browser styling). Keyboard accessible + RTL friendly.
 */
export function Select({ value, onChange, options, ariaLabel, placeholder, disabled, id, className = '' }: SelectProps) {
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const autoId = useId();
  const selectId = id ?? autoId;

  const selected = options.find((o) => o.value === value) ?? null;

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  useEffect(() => {
    if (open) {
      const idx = options.findIndex((o) => o.value === value);
      setHighlight(idx >= 0 ? idx : 0);
      // scroll highlighted option into view on open
      requestAnimationFrame(() => {
        listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
      });
    }
  }, [open, options, value]);

  const commit = (option: SelectOption) => {
    onChange(option.value);
    setOpen(false);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, options.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const option = options[highlight];
      if (option) commit(option);
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div ref={wrapRef} className={`relative ${className}`}>
      <button
        type="button"
        id={selectId}
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => !disabled && setOpen((o) => !o)}
        onKeyDown={onKeyDown}
        className={`w-full min-h-[44px] px-3.5 rounded-xl border flex items-center justify-between gap-2 text-sm text-start transition-colors ${
          open
            ? 'border-[var(--brand-primary)] ring-2 ring-[var(--brand-primary)]/20'
            : 'border-[var(--border-hairline)]'
        } bg-[var(--bg-canvas)] text-[var(--text-primary)] disabled:opacity-50 disabled:cursor-not-allowed`}
      >
        <span className={`truncate ${selected ? '' : 'text-[var(--text-secondary)]'}`}>
          {selected ? selected.label : placeholder ?? '—'}
        </span>
        <i
          className={`fa-solid fa-chevron-down text-[10px] text-[var(--text-secondary)] transition-transform shrink-0 ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <ul
          ref={listRef}
          role="listbox"
          aria-labelledby={selectId}
          className="absolute z-40 mt-1.5 w-full max-h-60 overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-lg shadow-black/10 py-1"
        >
          {options.map((option, idx) => {
            const active = option.value === value;
            return (
              <li
                key={option.value}
                role="option"
                aria-selected={active}
                data-active={active}
                onMouseEnter={() => setHighlight(idx)}
                onClick={() => commit(option)}
                className={`min-h-[40px] px-3.5 py-2 flex items-center gap-2 cursor-pointer text-sm ${
                  idx === highlight ? 'bg-[var(--bg-surface-muted)]' : ''
                } ${active ? 'font-bold text-[var(--brand-primary)]' : 'text-[var(--text-primary)]'}`}
              >
                <span className="truncate flex-1">{option.label}</span>
                {option.hint && <span className="text-[11px] text-[var(--text-secondary)] shrink-0">{option.hint}</span>}
                {active && <i className="fa-solid fa-check text-[10px] shrink-0" aria-hidden="true" />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
