import React, { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { ApiClientError } from '../../lib/apiClient';
import { isSafeInternalPath } from '../../lib/format';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { NileLogo } from '../../components/ui/NileLogo';

export function LoginPage() {
  const { t } = useTranslation();
  const { theme, lang, toggleTheme, toggleLang } = useTheme();
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const user = await login(email, password);
      const nextParam = new URLSearchParams(location.search).get('next');
      if (user.role === 'ADMIN' || user.role === 'OWNER') {
        navigate('/admin', { replace: true });
      } else {
        const safeNext = isSafeInternalPath(nextParam);
        navigate(safeNext.startsWith('/admin') ? '/' : safeNext, { replace: true });
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError(t('auth.invalidCredentials'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const fillDemo = (demoEmail: string, demoPassword: string) => {
    setEmail(demoEmail);
    setPassword(demoPassword);
    setError(null);
  };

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

      <main className="flex-1 flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-md space-y-6">
          {/* Screen Blueprint #1: Brand & 1-line value proposition above login form */}
          <div className="text-center space-y-1.5">
            <h1 className="text-fluid-h1 font-extrabold text-[var(--text-primary)] tracking-tight">
              {t('brand')}
            </h1>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)]">{t('tagline')}</p>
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

              <div>
                <label htmlFor="login-email" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                  {t('auth.email')}
                </label>
                <input
                  id="login-email"
                  type="email"
                  required
                  maxLength={255}
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="ahmed.sabry@example.com"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)] focus:outline-2 focus:outline-[var(--brand-primary)]"
                />
              </div>

              <div>
                <label htmlFor="login-password" className="block text-xs font-semibold text-[var(--text-primary)] mb-1.5">
                  {t('auth.password')}
                </label>
                <input
                  id="login-password"
                  type="password"
                  required
                  maxLength={128}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)] focus:outline-2 focus:outline-[var(--brand-primary)]"
                />
              </div>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                loading={submitting}
                className="w-full"
              >
                {submitting ? t('auth.signingIn') : t('auth.signIn')}
              </Button>

              <p className="text-center text-xs text-[var(--text-secondary)]">
                {t('auth.noAccount')}{' '}
                <button
                  type="button"
                  onClick={() => navigate('/signup')}
                  className="font-bold text-[var(--brand-primary)] hover:underline"
                >
                  {t('auth.signUp')}
                </button>
              </p>
            </form>

            {/* Demo accounts below the primary form */}
            <div className="mt-6 pt-5 border-t border-[var(--border-hairline)] space-y-2.5">
              <p className="text-xs font-semibold text-[var(--text-secondary)]">
                {t('auth.demoAccounts')}
              </p>
              <div className="grid grid-cols-1 gap-2">
                <button
                  type="button"
                  onClick={() => fillDemo('ahmed.sabry@example.com', 'NileDemo@2026!')}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface-muted)] text-start transition-colors flex items-center justify-between gap-2"
                >
                  <span className="text-xs font-medium text-[var(--text-primary)]">{t('auth.demoCustomer')}</span>
                  <span className="text-[11px] text-[var(--brand-primary)] font-semibold">CUSTOMER</span>
                </button>
                <button
                  type="button"
                  onClick={() => fillDemo('mona.elsayed@example.com', 'NileDemo@2026!')}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface-muted)] text-start transition-colors flex items-center justify-between gap-2"
                >
                  <span className="text-xs font-medium text-[var(--text-primary)]">{t('auth.demoCustomer2')}</span>
                  <span className="text-[11px] text-[var(--brand-primary)] font-semibold">CUSTOMER</span>
                </button>
                <button
                  type="button"
                  onClick={() => fillDemo('hoda.abdel.rahman.fathy@niletelecom.eg', 'NileAdmin@2026!')}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface-muted)] text-start transition-colors flex items-center justify-between gap-2"
                >
                  <span className="text-xs font-medium text-[var(--text-primary)]">{t('auth.demoOwner')}</span>
                  <span className="text-[11px] text-[var(--brand-accent-gold)] font-semibold">OWNER</span>
                </button>
                <button
                  type="button"
                  onClick={() => fillDemo('mostafa.adel.kamal@niletelecom.eg', 'NileAdmin@2026!')}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-surface-muted)] text-start transition-colors flex items-center justify-between gap-2"
                >
                  <span className="text-xs font-medium text-[var(--text-primary)]">{t('auth.demoAdmin')}</span>
                  <span className="text-[11px] text-[var(--brand-accent-gold)] font-semibold">ADMIN</span>
                </button>
              </div>
            </div>
          </Card>
        </div>
      </main>
    </div>
  );
}
