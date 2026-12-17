import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { NileLogo } from '../components/ui/NileLogo';
import { PageErrorBoundary } from '../components/ErrorBoundary';

export function AdminLayout() {
  const { t } = useTranslation();
  const { theme, lang, toggleTheme, toggleLang } = useTheme();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isOwner = user?.role === 'OWNER';

  const navItems = [
    { to: '/admin', label: t('nav.adminOverview'), icon: 'fa-solid fa-gauge-high', end: true },
    { to: '/admin/customers', label: t('nav.adminCustomers'), icon: 'fa-solid fa-users' },
    { to: '/admin/inventory', label: t('nav.adminInventory'), icon: 'fa-solid fa-sim-card' },
    { to: '/admin/plans', label: t('nav.adminPlans'), icon: 'fa-solid fa-cubes' },
    { to: '/admin/transactions', label: t('nav.adminTransactions'), icon: 'fa-solid fa-money-bill-transfer' },
    { to: '/admin/tickets', label: t('nav.adminTickets'), icon: 'fa-solid fa-life-ring' },
    { to: '/admin/audit', label: t('nav.adminAudit'), icon: 'fa-solid fa-shield-halved' },
    { to: '/admin/sql', label: t('nav.adminSql'), icon: 'fa-solid fa-terminal' },
  ];

  // The owner's two extra screens, shown to the owner only.
  const ownerNavItems = [
    { to: '/admin/accounts', label: t('nav.ownerAccounts'), icon: 'fa-solid fa-user-shield' },
    { to: '/admin/branches', label: t('nav.ownerBranches'), icon: 'fa-solid fa-building' },
  ];

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    /* App shell: fixed viewport - the sidebar and header never scroll away;
       ONLY the <main> area below scrolls with its own scrollbar. */
    <div className="h-dvh flex overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Isolated Admin Sidebar (fixed - full height, own scroll if needed) */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col h-full border-e border-[var(--border-hairline)] bg-[var(--bg-surface)] shrink-0">
        <div className="h-16 px-5 flex items-center justify-between border-b border-[var(--border-hairline)] shrink-0">
          <NileLogo />
        </div>

        <div className="px-4 py-3 border-b border-[var(--border-hairline)]">
          <div className="text-[11px] font-bold text-[var(--brand-primary)]">
            {isOwner ? t('admin.ownerBadge') : t('admin.badge')}
          </div>
          <div className="text-xs font-medium text-[var(--text-secondary)] truncate mt-0.5">
            {user?.fullName}
          </div>
        </div>

        <nav className="flex-1 min-h-0 overflow-y-auto p-3 space-y-1" aria-label="Admin Navigation">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-[var(--brand-primary)] text-white'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)] hover:text-[var(--text-primary)]'
                }`
              }
            >
              <i className={`${item.icon} w-4 text-center`} aria-hidden="true" />
              <span>{item.label}</span>
            </NavLink>
          ))}
          {isOwner ? (
            <>
              <div className="pt-3 pb-1 px-3.5 text-[10px] font-bold uppercase tracking-wide text-[var(--text-secondary)]">
                {lang === 'ar' ? 'إدارة المالك' : 'Owner management'}
              </div>
              {ownerNavItems.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) =>
                    `min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-bold transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-[var(--brand-accent-gold)] text-[#1a1523]'
                        : 'text-[var(--brand-accent-gold)] hover:bg-[var(--bg-surface-muted)]'
                    }`
                  }
                >
                  <i className={`${item.icon} w-4 text-center`} aria-hidden="true" />
                  <span>{item.label}</span>
                </NavLink>
              ))}
            </>
          ) : null}
        </nav>

        <div className="p-3 border-t border-[var(--border-hairline)] space-y-2 shrink-0">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-medium text-[var(--status-danger)] hover:bg-red-500/10"
          >
            <i className="fa-solid fa-arrow-right-from-bracket w-4 text-center" aria-hidden="true" />
            <span>{t('common.logout')}</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col h-full">
        <header className="shrink-0 h-14 lg:h-16 px-4 sm:px-6 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 backdrop-blur-md flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="lg:hidden min-w-[44px] min-h-[44px] -ms-2 flex items-center justify-center rounded-xl hover:bg-[var(--bg-surface-muted)]"
            >
              <i className="fa-solid fa-bars" aria-hidden="true" />
            </button>
            <span className="lg:hidden">
              <NileLogo compact />
            </span>
            <span className="text-sm sm:text-base font-bold truncate text-[var(--text-primary)]">
              {isOwner ? t('admin.ownerBadge') : t('admin.badge')}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleLang}
              className="min-h-[40px] px-2.5 rounded-lg text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)]"
            >
              {lang === 'ar' ? 'EN' : 'عربي'}
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? t('common.switchThemeLight') : t('common.switchThemeDark')}
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)]"
            >
              <i className={theme === 'dark' ? 'fa-solid fa-sun' : 'fa-solid fa-moon'} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[var(--status-danger)] hover:bg-red-500/10"
              aria-label={t('common.logout')}
            >
              <i className="fa-solid fa-arrow-right-from-bracket" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* The only scrolling region of the page */}
        <main className="flex-1 min-h-0 overflow-y-auto w-full">
          <div className="max-w-7xl mx-auto p-4 sm:p-6">
            <PageErrorBoundary>
              <Outlet />
            </PageErrorBoundary>
          </div>
        </main>
      </div>

      {/* Mobile Admin Drawer */}
      {mobileMenuOpen ? (
        <div
          className="fixed inset-0 z-50 lg:hidden flex bg-black/50 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileMenuOpen(false);
          }}
        >
          <div className="w-72 max-w-[85vw] bg-[var(--bg-surface)] h-full p-4 flex flex-col border-e border-[var(--border-hairline)]">
            <div className="flex items-center justify-between pb-4 border-b border-[var(--border-hairline)]">
              <NileLogo />
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label={t('common.close')}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl hover:bg-[var(--bg-surface-muted)]"
              >
                <i className="fa-solid fa-xmark" aria-hidden="true" />
              </button>
            </div>
            <nav className="flex-1 py-4 space-y-1">
              {navItems.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setMobileMenuOpen(false)}
                  className={({ isActive }) =>
                    `min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-medium ${
                      isActive
                        ? 'bg-[var(--brand-primary)] text-white'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface-muted)]'
                    }`
                  }
                >
                  <i className={`${item.icon} w-4 text-center`} aria-hidden="true" />
                  <span>{item.label}</span>
                </NavLink>
              ))}
              {isOwner ? (
                <>
                  <div className="pt-3 pb-1 px-3.5 text-[10px] font-bold uppercase tracking-wide text-[var(--text-secondary)]">
                    {lang === 'ar' ? 'إدارة المالك' : 'Owner management'}
                  </div>
                  {ownerNavItems.map((item) => (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      onClick={() => setMobileMenuOpen(false)}
                      className={({ isActive }) =>
                        `min-h-[44px] px-3.5 rounded-xl flex items-center gap-3 text-sm font-bold ${
                          isActive
                            ? 'bg-[var(--brand-accent-gold)] text-[#1a1523]'
                            : 'text-[var(--brand-accent-gold)] hover:bg-[var(--bg-surface-muted)]'
                        }`
                      }
                    >
                      <i className={`${item.icon} w-4 text-center`} aria-hidden="true" />
                      <span>{item.label}</span>
                    </NavLink>
                  ))}
                </>
              ) : null}
            </nav>
          </div>
        </div>
      ) : null}
    </div>
  );
}
