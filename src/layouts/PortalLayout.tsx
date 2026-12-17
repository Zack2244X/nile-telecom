import React from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { NileLogo } from '../components/ui/NileLogo';
import { OnboardingTour } from '../components/OnboardingTour';
import { PageErrorBoundary } from '../components/ErrorBoundary';

export function PortalLayout() {
  const { t } = useTranslation();
  const { theme, lang, toggleTheme, toggleLang } = useTheme();
  const { user, isOnline, logout } = useAuth();
  const navigate = useNavigate();

  const navItems = [
    { to: '/', label: t('nav.home'), icon: 'fa-solid fa-house', end: true },
    { to: '/plans', label: t('nav.plans'), icon: 'fa-solid fa-layer-group' },
    { to: '/usage', label: t('nav.usage'), icon: 'fa-solid fa-chart-column' },
    { to: '/transactions', label: t('nav.transactions'), icon: 'fa-solid fa-receipt' },
    { to: '/tickets', label: t('nav.tickets'), icon: 'fa-solid fa-headset' },
    { to: '/profile', label: t('nav.profile'), icon: 'fa-solid fa-user' },
  ];

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    /* App shell: fixed viewport - the top bar (and mobile bottom bar) never
       scroll away; ONLY the <main> content area scrolls. */
    <div className="h-dvh flex flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Compact 3-zone top bar (<= 56px height so mobile chrome stays < 15% viewport) */}
      <header className="shrink-0 z-30 h-14 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-4 sm:gap-8">
          <NavLink to="/" className="shrink-0 focus-visible:outline-2 focus-visible:outline-[var(--brand-primary)] rounded-lg">
            <NileLogo />
          </NavLink>

          <nav className="hidden md:flex items-center gap-5 overflow-x-auto" aria-label="Primary">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `text-sm font-medium whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                    isActive
                      ? 'text-[var(--brand-primary)] border-[var(--brand-primary)]'
                      : 'text-[var(--text-secondary)] border-transparent hover:text-[var(--text-primary)]'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleLang}
              aria-label={t('common.switchLang')}
              className="min-h-[40px] px-2.5 rounded-lg text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-muted)] whitespace-nowrap"
            >
              {lang === 'ar' ? 'EN' : 'عربي'}
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? t('common.switchThemeLight') : t('common.switchThemeDark')}
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-muted)]"
            >
              <i className={theme === 'dark' ? 'fa-solid fa-sun' : 'fa-solid fa-moon'} aria-hidden="true" />
            </button>
            <NavLink
              to="/profile"
              className="hidden sm:inline-flex items-center gap-2 px-2.5 min-h-[40px] rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)] whitespace-nowrap max-w-[160px] truncate"
            >
              <i className="fa-regular fa-circle-user" aria-hidden="true" />
              <span className="truncate">{user?.fullName}</span>
            </NavLink>
            <button
              type="button"
              onClick={handleLogout}
              aria-label={t('common.logout')}
              className="min-w-[40px] min-h-[40px] px-2.5 flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-[var(--status-danger)] hover:bg-red-500/10 whitespace-nowrap"
            >
              <i className="fa-solid fa-arrow-right-from-bracket" aria-hidden="true" />
              <span className="hidden lg:inline">{t('common.logout')}</span>
            </button>
          </div>
        </div>
      </header>

      {!isOnline ? (
        <div
          role="status"
          className="shrink-0 bg-amber-500/15 border-b border-amber-500/30 px-4 py-2 text-xs font-medium text-[var(--status-warning)] flex items-center justify-center gap-2"
        >
          <i className="fa-solid fa-wifi" aria-hidden="true" />
          <span>{t('common.offlineBanner')}</span>
        </div>
      ) : null}

      {/* The only scrolling region of the page */}
      <main className="flex-1 min-h-0 overflow-y-auto w-full">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 pt-5 pb-24 md:pb-10">
          <OnboardingTour />
          <PageErrorBoundary>
            <Outlet />
          </PageErrorBoundary>
        </div>
      </main>

      {/* Mobile Bottom Thumb-Zone Navigation Bar (56px height) */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 h-14 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 backdrop-blur-md grid grid-cols-5 items-center"
      >
        {navItems.slice(0, 5).map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              `min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                isActive ? 'text-[var(--brand-primary)]' : 'text-[var(--text-secondary)]'
              }`
            }
          >
            <i className={`${item.icon} text-base`} aria-hidden="true" />
            <span className="truncate max-w-full px-1">{item.label}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
