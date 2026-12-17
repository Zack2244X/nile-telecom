import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { apiRequest, ApiClientError } from '../../lib/apiClient';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { NileLogo } from '../../components/ui/NileLogo';

interface PublicBranch {
  branchId: number;
  branchName: string;
  city: string;
}

const GOVERNORATES = [
  'القاهرة', 'الجيزة', 'الإسكندرية', 'القليوبية', 'الشرقية', 'الدقهلية', 'الغربية',
  'المنوفية', 'البحيرة', 'كفر الشيخ', 'دمياط', 'بورسعيد', 'الإسماعيلية', 'السويس',
  'شمال سيناء', 'جنوب سيناء', 'الفيوم', 'بني سويف', 'المنيا', 'أسيوط', 'سوهاج',
  'قنا', 'الأقصر', 'أسوان', 'البحر الأحمر', 'الوادي الجديد', 'مطروح',
];

export function SignUpPage() {
  const { t } = useTranslation();
  const { lang, toggleTheme, toggleLang, theme } = useTheme();
  const { register } = useAuth();
  const navigate = useNavigate();

  // Required
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // Optional: everything below can stay empty for an easy sign-up.
  const [nationalId, setNationalId] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [phone, setPhone] = useState('');
  const [governorate, setGovernorate] = useState('');
  const [city, setCity] = useState('');
  const [street, setStreet] = useState('');
  const [homeBranchId, setHomeBranchId] = useState('');

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const branchesQuery = useQuery({
    queryKey: ['public', 'branches'],
    queryFn: async () => {
      const res = await apiRequest<PublicBranch[]>('/api/v1/auth/branches');
      return res.data;
    },
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await register({
        fullName,
        email,
        password,
        nationalId: nationalId || undefined,
        dateOfBirth: dateOfBirth || undefined,
        phone: phone || undefined,
        governorate: governorate || undefined,
        city: city || undefined,
        street: street || undefined,
        homeBranchId: homeBranchId ? Number(homeBranchId) : undefined,
      });
      navigate('/', { replace: true });
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError(t('common.errorGeneric'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    'w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)] focus:outline-2 focus:outline-[var(--brand-primary)]';

  return (
    <div className="min-h-dvh flex flex-col bg-[var(--bg-canvas)] nile-hero-mesh">
      <header className="h-16 px-4 sm:px-8 max-w-6xl w-full mx-auto flex items-center justify-between">
        <NileLogo />
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleLang}
            className="min-h-[44px] px-3 rounded-xl text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]"
          >
            {lang === 'ar' ? 'English' : 'العربية'}
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? t('common.switchThemeLight') : t('common.switchThemeDark')}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]"
          >
            <i className={theme === 'dark' ? 'fa-solid fa-sun' : 'fa-solid fa-moon'} aria-hidden="true" />
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-start justify-center px-4 py-8">
        <div className="w-full max-w-2xl space-y-6">
          <div className="text-center space-y-1.5">
            <h1 className="text-fluid-h1 font-extrabold text-[var(--text-primary)] tracking-tight">
              {t('auth.signUpTitle')}
            </h1>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)]">{t('auth.signUpIntro')}</p>
          </div>

          <Card padding="lg">
            <form onSubmit={handleSubmit} className="space-y-4">
              {error ? (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-xs font-medium text-[var(--status-danger)] flex items-center gap-2"
                >
                  <i className="fa-solid fa-circle-exclamation" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              ) : null}

              {/* Required trio */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label htmlFor="su-name" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                    {t('auth.fullName')}
                  </label>
                  <input
                    id="su-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder={lang === 'ar' ? 'الاسم رباعي كما في البطاقة' : 'Full name'}
                    className={inputClass}
                  />
                </div>

                <div>
                  <label htmlFor="su-email" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                    {t('auth.email')}
                  </label>
                  <input
                    id="su-email"
                    type="email"
                    required
                    maxLength={255}
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label htmlFor="su-password" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                    {t('auth.password')}
                  </label>
                  <input
                    id="su-password"
                    type="password"
                    required
                    minLength={6}
                    maxLength={128}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className={inputClass}
                  />
                </div>
              </div>

              {/* Optional details, all skippable */}
              <div className="pt-3 border-t border-[var(--border-hairline)]">
                <p className="text-[11px] font-bold text-[var(--text-secondary)] mb-3 flex items-center gap-1.5">
                  <i className="fa-solid fa-circle-info text-[var(--brand-primary)]" aria-hidden="true" />
                  {t('auth.optionalSection')}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="su-phone" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                      {t('auth.phone')}
                    </label>
                    <input
                      id="su-phone"
                      type="tel"
                      inputMode="numeric"
                      maxLength={11}
                      pattern="01[0125][0-9]{8}"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="01012345678"
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label htmlFor="su-nid" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                      {t('auth.nationalId')}
                    </label>
                    <input
                      id="su-nid"
                      type="text"
                      inputMode="numeric"
                      maxLength={14}
                      pattern="[0-9]{14}"
                      value={nationalId}
                      onChange={(e) => setNationalId(e.target.value)}
                      placeholder="29010123456789"
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label htmlFor="su-dob" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                      {t('auth.dob')}
                    </label>
                    <input
                      id="su-dob"
                      type="date"
                      value={dateOfBirth}
                      onChange={(e) => setDateOfBirth(e.target.value)}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label htmlFor="su-gov" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                      {t('auth.governorate')}
                    </label>
                    <input
                      id="su-gov"
                      type="text"
                      maxLength={60}
                      list="governorates-list"
                      value={governorate}
                      onChange={(e) => setGovernorate(e.target.value)}
                      className={inputClass}
                    />
                    <datalist id="governorates-list">
                      {GOVERNORATES.map((g) => (
                        <option key={g} value={g} />
                      ))}
                    </datalist>
                  </div>

                  <div>
                    <label htmlFor="su-city" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                      {t('auth.city')}
                    </label>
                    <input
                      id="su-city"
                      type="text"
                      maxLength={60}
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label htmlFor="su-street" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                      {t('auth.street')}
                    </label>
                    <input
                      id="su-street"
                      type="text"
                      maxLength={120}
                      value={street}
                      onChange={(e) => setStreet(e.target.value)}
                      className={inputClass}
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label htmlFor="su-branch" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                      {t('auth.homeBranch')}
                    </label>
                    <select
                      id="su-branch"
                      value={homeBranchId}
                      onChange={(e) => setHomeBranchId(e.target.value)}
                      className={inputClass}
                    >
                      <option value="">{lang === 'ar' ? 'بدون فرع' : 'No branch'}</option>
                      {(branchesQuery.data ?? []).map((b) => (
                        <option key={b.branchId} value={b.branchId}>
                          {b.branchName} {lang === 'ar' ? `في ${b.city}` : b.city}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                loading={submitting}
                className="w-full"
              >
                {submitting ? t('auth.signingUp') : t('auth.signUp')}
              </Button>

              <p className="text-center text-xs text-[var(--text-secondary)]">
                {t('auth.haveAccount')}{' '}
                <button
                  type="button"
                  onClick={() => navigate('/login')}
                  className="font-bold text-[var(--brand-primary)] hover:underline"
                >
                  {t('auth.signIn')}
                </button>
              </p>
            </form>
          </Card>
        </div>
      </main>
    </div>
  );
}
