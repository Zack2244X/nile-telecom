import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { useTheme } from '../../contexts/ThemeContext';
import { apiRequest, ApiClientError } from '../../lib/apiClient';
import { formatCairoDateTime, formatCurrencyEgp, formatNumber } from '../../lib/format';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { ErrorState } from '../../components/ui/ErrorState';
import { CardListSkeleton } from '../../components/ui/Skeleton';
import { StatusLabel } from '../../components/ui/StatusLabel';
import { usePortalOverview } from '../portal/usePortalOverview';

function InfoRow({
  icon,
  label,
  value,
  mono = false,
  ltr = false,
}: {
  icon: string;
  label: string;
  value: React.ReactNode;
  mono?: boolean;
  ltr?: boolean;
}) {
  return (
    <div className="flex items-start gap-2.5 py-2.5 border-b border-[var(--border-hairline)] last:border-b-0">
      <i className={`${icon} text-[var(--brand-primary)] text-xs mt-1 w-4 text-center shrink-0`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="text-[11px] text-[var(--text-secondary)]">{label}</div>
        <div
          className={`text-sm font-semibold text-[var(--text-primary)] break-words ${mono ? 'tabular-nums' : ''}`}
          dir={ltr && value ? 'ltr' : undefined}
          style={ltr && value ? { textAlign: 'start' } : undefined}
        >
          {value || <span className="text-[var(--text-secondary)] font-normal">—</span>}
        </div>
      </div>
    </div>
  );
}

export function ProfilePage() {
  const { t } = useTranslation();
  const { theme, lang, toggleTheme, toggleLang } = useTheme();
  const qc = useQueryClient();
  const { data, isLoading, isError, refetch } = usePortalOverview();
  const ar = lang === 'ar';

  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (data?.customer) {
      setCity(data.customer.city);
      setAddress(data.customer.address);
    }
  }, [data]);

  if (isLoading) return <CardListSkeleton rows={2} />;
  if (isError || !data) return <ErrorState onRetry={() => refetch()} />;

  const primaryPhone = data.customer.contactNumbers.find((c) => c.isPrimary)?.contactNumber
    ?? data.customer.contactNumbers[0]?.contactNumber
    ?? '';
  const isActive = data.customer.status === 'Active';

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/v1/portal/profile', {
        method: 'PATCH',
        body: { city, address },
      });
      toast.success(t('common.save'));
      await qc.invalidateQueries({ queryKey: ['portal'] });
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    } finally {
      setSaving(false);
    }
  };

  return (
    /* Full-width layout: the page uses the whole content area (max-w-7xl from
       the portal shell) instead of a narrow centered column. */
    <div className="space-y-6">
      {/* Page header: title + language/theme quick actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-fluid-h1 font-extrabold text-[var(--text-primary)]">{t('profile.title')}</h1>
          <p className="text-xs text-[var(--text-secondary)] mt-1">
            {ar ? 'بياناتك المسجلة و خطوطك و فروعنا و أرقام التواصل' : 'Your registration data, lines, branches & contact numbers'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="md" onClick={toggleLang} icon="fa-solid fa-language">
            {t('common.switchLang')}
          </Button>
          <Button
            variant="outline"
            size="md"
            onClick={toggleTheme}
            icon={theme === 'dark' ? 'fa-solid fa-sun' : 'fa-solid fa-moon'}
          >
            {theme === 'dark' ? t('common.switchThemeLight') : t('common.switchThemeDark')}
          </Button>
        </div>
      </div>

      {/* Row 1: registration data (wide) + balance & lines */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Identity card — everything the customer entered at sign-up */}
        <Card className="lg:col-span-7">
          <div className="flex flex-wrap items-center gap-3 pb-4 border-b border-[var(--border-hairline)]">
            <div className="w-12 h-12 rounded-full bg-[var(--brand-primary)]/10 flex items-center justify-center shrink-0">
              <i className="fa-solid fa-user text-[var(--brand-primary)] text-lg" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-base font-bold text-[var(--text-primary)] truncate">{data.customer.fullName}</div>
              <div className="text-xs text-[var(--text-secondary)] mt-0.5 truncate" dir="ltr" style={{ textAlign: 'start' }}>
                {data.customer.email}
              </div>
            </div>
            <StatusLabel
              tone={isActive ? 'success' : 'warning'}
              label={ar ? (isActive ? 'حساب نشط' : 'الحساب موقوف') : (isActive ? 'Active account' : 'Suspended')}
            />
          </div>

          {/* Data captured at registration — two columns to use the card width */}
          <div className="grid grid-cols-1 sm:grid-cols-2 sm:gap-x-8 pt-2">
            <div>
              <InfoRow
                icon="fa-solid fa-phone"
                label={ar ? 'رقم الموبايل' : 'Mobile number'}
                value={primaryPhone}
                mono
                ltr
              />
              <InfoRow
                icon="fa-solid fa-id-card-clipart"
                label={ar ? 'الرقم القومي' : 'National ID'}
                value={data.customer.nationalId ?? ''}
                mono
                ltr
              />
              <InfoRow
                icon="fa-solid fa-cake-candles"
                label={ar ? 'تاريخ الميلاد' : 'Date of birth'}
                value={data.customer.dateOfBirth ? formatCairoDateTime(data.customer.dateOfBirth, lang, false) : ''}
                mono
              />
              <InfoRow
                icon="fa-solid fa-location-dot"
                label={t('profile.governorate')}
                value={data.customer.governorate}
              />
            </div>
            <div>
              <InfoRow
                icon="fa-solid fa-city"
                label={t('profile.city')}
                value={data.customer.city}
              />
              <InfoRow
                icon="fa-solid fa-road"
                label={t('profile.address')}
                value={data.customer.address}
              />
              <InfoRow
                icon="fa-solid fa-building-user"
                label={ar ? 'الفرع المسجل به' : 'Home branch'}
                value={
                  data.customer.homeBranch
                    ? `${data.customer.homeBranch.branchName} ${ar ? `في ${data.customer.homeBranch.city}` : data.customer.homeBranch.city}`
                    : ''
                }
              />
              <InfoRow
                icon="fa-solid fa-calendar-check"
                label={ar ? 'تاريخ التسجيل' : 'Registration date'}
                value={data.customer.createdAt ? formatCairoDateTime(data.customer.createdAt, lang, false) : ''}
                mono
              />
            </div>
          </div>
        </Card>

        {/* Balance + lines summary */}
        <Card className="lg:col-span-5 flex flex-col">
          <h2 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
            <i className="fa-solid fa-wallet text-[var(--brand-primary)]" aria-hidden="true" />
            {ar ? 'خطوطي و الرصيد' : 'My lines & balance'}
          </h2>

          <div className="mt-3 rounded-xl bg-[var(--bg-surface-muted)] p-4 flex items-center justify-between gap-3">
            <div>
              <div className="text-[11px] text-[var(--text-secondary)]">{ar ? 'إجمالي الرصيد' : 'Total balance'}</div>
              <div className="text-2xl font-extrabold tabular-nums text-[var(--brand-primary)]">
                {formatCurrencyEgp(data.totalBalancePiasters, lang)}
              </div>
            </div>
            <div className="text-center px-3 py-1.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)]">
              <div className="text-lg font-extrabold tabular-nums text-[var(--text-primary)]">
                {formatNumber(data.lines.length, lang)}
              </div>
              <div className="text-[10px] text-[var(--text-secondary)]">{ar ? 'رقم نشط' : 'Active lines'}</div>
            </div>
          </div>

          <div className="mt-2 flex-1 divide-y divide-[var(--border-hairline)]">
            {data.lines.map((l) => (
              <div key={l.lineId} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-bold tabular-nums text-[var(--text-primary)] truncate">
                    {l.msisdn || `#${l.lineId}`}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] tabular-nums truncate">
                    {l.simType || 'SIM'} · {l.iccid || '-'}
                  </div>
                </div>
                <div className="text-end shrink-0">
                  <div className="text-sm font-extrabold tabular-nums text-[var(--brand-primary)]">
                    {formatCurrencyEgp(l.balancePiasters, lang)}
                  </div>
                  <StatusLabel
                    tone={l.status === 'Active' ? 'success' : 'warning'}
                    label={ar ? (l.status === 'Active' ? 'نشط' : 'موقوف') : l.status}
                  />
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* Row 2: editable address + branches directory */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Editable city + street + preferences */}
        <Card className="lg:col-span-4">
          <h2 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2 mb-3">
            <i className="fa-solid fa-pen-to-square text-[var(--brand-primary)]" aria-hidden="true" />
            {ar ? 'تحديث بيانات السكن' : 'Update home address'}
          </h2>
          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label htmlFor="prof-city" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                {t('profile.city')}
              </label>
              <input
                id="prof-city"
                type="text"
                required
                maxLength={60}
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)]"
              />
            </div>

            <div>
              <label htmlFor="prof-addr" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                {t('profile.address')}
              </label>
              <input
                id="prof-addr"
                type="text"
                required
                maxLength={160}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)]"
              />
            </div>

            <Button type="submit" variant="primary" size="md" loading={saving} className="w-full">
              {t('common.save')}
            </Button>
          </form>
        </Card>

        {/* Branches directory: names, locations and contact numbers */}
        <Card className="lg:col-span-8 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <i className="fa-solid fa-building-user text-[var(--brand-primary)]" aria-hidden="true" />
              <h2 className="text-sm font-bold text-[var(--text-primary)]">
                {ar ? 'فروعنا و أرقام التواصل' : 'Our branches & contact numbers'}
              </h2>
            </div>
            <span className="px-2.5 py-1 rounded-lg bg-[var(--bg-surface-muted)] text-[11px] font-bold text-[var(--text-secondary)] tabular-nums">
              {formatNumber(data.branches.length, lang)} {ar ? 'فرع' : 'branches'}
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {data.branches.map((b) => (
              <div
                key={b.branchId}
                className="p-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-muted)] space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="text-sm font-bold text-[var(--text-primary)]">{b.branchName}</div>
                  <span className="px-2 py-0.5 rounded-lg bg-[var(--bg-surface)] text-[11px] font-semibold text-[var(--text-secondary)] whitespace-nowrap">
                    {b.city}
                  </span>
                </div>
                <div className="flex items-start gap-1.5 text-xs text-[var(--text-secondary)]">
                  <i className="fa-solid fa-location-dot mt-0.5" aria-hidden="true" />
                  <span>{b.addressLine}</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  {b.phoneNumber ? (
                    <a
                      href={`tel:${b.phoneNumber}`}
                      className="inline-flex items-center gap-1.5 font-bold tabular-nums text-[var(--brand-primary)] hover:underline"
                    >
                      <i className="fa-solid fa-phone" aria-hidden="true" />
                      <span dir="ltr">{b.phoneNumber}</span>
                    </a>
                  ) : null}
                  {b.hotline ? (
                    <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)] tabular-nums">
                      <i className="fa-solid fa-headset" aria-hidden="true" />
                      <span dir="ltr">{b.hotline}</span>
                    </span>
                  ) : null}
                </div>
                {b.openTime && b.closeTime ? (
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] tabular-nums">
                    <i className="fa-regular fa-clock" aria-hidden="true" />
                    <span dir="ltr">{b.openTime} - {b.closeTime}</span>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
