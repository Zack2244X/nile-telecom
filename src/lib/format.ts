export function formatCurrencyEgp(piasters: number, lang: string): string {
  const egp = piasters / 100;
  const locale = lang === 'ar' ? 'ar-EG' : 'en-EG';
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'EGP',
    minimumFractionDigits: piasters % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(egp);
}

export function formatNumber(value: number, lang: string): string {
  const locale = lang === 'ar' ? 'ar-EG' : 'en-US';
  return new Intl.NumberFormat(locale).format(value);
}

export function formatCairoDateTime(iso: string | Date, lang: string, withTime = true): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  const locale = lang === 'ar' ? 'ar-EG' : 'en-GB';
  return new Intl.DateTimeFormat(locale, {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  }).format(d);
}

const ALLOWED_INTERNAL_PREFIXES = [
  '/',
  '/plans',
  '/usage',
  '/transactions',
  '/tickets',
  '/profile',
  '/checkout',
  '/admin',
];

/**
 * Whitelist internal navigation targets only (blocks open redirects / javascript: schemes).
 */
export function isSafeInternalPath(candidate: string | null | undefined): string {
  if (!candidate) return '/';
  if (!candidate.startsWith('/') || candidate.startsWith('//') || candidate.includes(':')) {
    return '/';
  }
  const cleanPath = candidate.split('?')[0].split('#')[0];
  const ok = ALLOWED_INTERNAL_PREFIXES.some(
    (prefix) => cleanPath === prefix || cleanPath.startsWith(`${prefix}/`),
  );
  return ok ? candidate : '/';
}

const ARABIC_CHARS = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

/**
 * Detect the rendering direction of free text (plan names, ticket titles...).
 * One name field serves both UI languages: the text itself decides the direction.
 */
export function textDirection(text: string | null | undefined): 'rtl' | 'ltr' {
  if (!text) return 'ltr';
  return ARABIC_CHARS.test(text) ? 'rtl' : 'ltr';
}
