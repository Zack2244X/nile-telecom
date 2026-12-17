import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'react-hot-toast';
import './i18n';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { queryClient } from './lib/queryClient';
import { PortalLayout } from './layouts/PortalLayout';
import { AdminLayout } from './layouts/AdminLayout';
import { CardListSkeleton } from './components/ui/Skeleton';

// Lazy-loaded routes for optimal Lighthouse performance
const LoginPage = lazy(() => import('./features/auth/LoginPage').then((m) => ({ default: m.LoginPage })));
const HomePage = lazy(() => import('./features/portal/HomePage').then((m) => ({ default: m.HomePage })));
const PlansPage = lazy(() => import('./features/plans/PlansPage').then((m) => ({ default: m.PlansPage })));
const CheckoutPage = lazy(() => import('./features/payments/CheckoutPage').then((m) => ({ default: m.CheckoutPage })));
const UsagePage = lazy(() => import('./features/usage/UsagePage').then((m) => ({ default: m.UsagePage })));
const TransactionsPage = lazy(() => import('./features/transactions/TransactionsPage').then((m) => ({ default: m.TransactionsPage })));
const TicketsPage = lazy(() => import('./features/tickets/TicketsPage').then((m) => ({ default: m.TicketsPage })));
const ProfilePage = lazy(() => import('./features/profile/ProfilePage').then((m) => ({ default: m.ProfilePage })));

const AdminDashboardPage = lazy(() => import('./features/admin/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage })));
const AdminCustomersPage = lazy(() => import('./features/admin/AdminCustomersPage').then((m) => ({ default: m.AdminCustomersPage })));
const AdminCustomerDetailPage = lazy(() => import('./features/admin/AdminCustomerDetailPage').then((m) => ({ default: m.AdminCustomerDetailPage })));
const AdminInventoryPage = lazy(() => import('./features/admin/AdminInventoryPage').then((m) => ({ default: m.AdminInventoryPage })));
const AdminPlansPage = lazy(() => import('./features/admin/AdminPlansPage').then((m) => ({ default: m.AdminPlansPage })));
const AdminTransactionsPage = lazy(() => import('./features/admin/AdminTransactionsPage').then((m) => ({ default: m.AdminTransactionsPage })));
const AdminTicketsPage = lazy(() => import('./features/admin/AdminTicketsPage').then((m) => ({ default: m.AdminTicketsPage })));
const AdminAuditPage = lazy(() => import('./features/admin/AdminAuditPage').then((m) => ({ default: m.AdminAuditPage })));
const AdminSqlConsolePage = lazy(() => import('./features/admin/AdminSqlConsolePage').then((m) => ({ default: m.AdminSqlConsolePage })));
const SignUpPage = lazy(() => import('./features/auth/SignUpPage').then((m) => ({ default: m.SignUpPage })));
const OwnerAccountsPage = lazy(() => import('./features/admin/OwnerAccountsPage').then((m) => ({ default: m.OwnerAccountsPage })));
const OwnerBranchesPage = lazy(() => import('./features/admin/OwnerBranchesPage').then((m) => ({ default: m.OwnerBranchesPage })));

function BootScreen() {
  return (
    <div className="min-h-dvh flex items-center justify-center p-6 bg-[var(--bg-canvas)]">
      <div className="w-full max-w-md">
        <CardListSkeleton rows={2} />
      </div>
    </div>
  );
}

function RequireCustomer({ children }: { children: React.ReactNode }) {
  const { user, booting } = useAuth();
  const location = useLocation();
  if (booting) return <BootScreen />;
  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  if (user.role === 'ADMIN' || user.role === 'OWNER') return <Navigate to="/admin" replace />;
  return <>{children}</>;
}

function RequireAdmin({ children }: { children: React.ReactNode }) {
  const { user, booting } = useAuth();
  if (booting) return <BootScreen />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== 'ADMIN' && user.role !== 'OWNER') return <Navigate to="/" replace />;
  return <>{children}</>;
}

function RequireOwner({ children }: { children: React.ReactNode }) {
  const { user, booting } = useAuth();
  if (booting) return <BootScreen />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role === 'OWNER') return <>{children}</>;
  return <Navigate to="/admin" replace />;
}

function PublicLoginGuard({ children }: { children: React.ReactNode }) {
  const { user, booting } = useAuth();
  if (booting) return <BootScreen />;
  if (user) return <Navigate to={user.role === 'ADMIN' || user.role === 'OWNER' ? '/admin' : '/'} replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <BrowserRouter>
            <Suspense fallback={<BootScreen />}>
              <Routes>
                <Route
                  path="/login"
                  element={
                    <PublicLoginGuard>
                      <LoginPage />
                    </PublicLoginGuard>
                  }
                />
                <Route
                  path="/signup"
                  element={
                    <PublicLoginGuard>
                      <SignUpPage />
                    </PublicLoginGuard>
                  }
                />

                {/* Customer Portal */}
                <Route
                  path="/"
                  element={
                    <RequireCustomer>
                      <PortalLayout />
                    </RequireCustomer>
                  }
                >
                  <Route index element={<HomePage />} />
                  <Route path="plans" element={<PlansPage />} />
                  <Route path="checkout/:transactionId" element={<CheckoutPage />} />
                  <Route path="usage" element={<UsagePage />} />
                  <Route path="transactions" element={<TransactionsPage />} />
                  <Route path="tickets" element={<TicketsPage />} />
                  <Route path="profile" element={<ProfilePage />} />
                </Route>

                {/* Isolated Admin Console */}
                <Route
                  path="/admin"
                  element={
                    <RequireAdmin>
                      <AdminLayout />
                    </RequireAdmin>
                  }
                >
                  <Route index element={<AdminDashboardPage />} />
                  <Route path="customers" element={<AdminCustomersPage />} />
                  <Route path="customers/:customerId" element={<AdminCustomerDetailPage />} />
                  <Route path="inventory" element={<AdminInventoryPage />} />
                  <Route path="plans" element={<AdminPlansPage />} />
                  <Route path="transactions" element={<AdminTransactionsPage />} />
                  <Route path="tickets" element={<AdminTicketsPage />} />
                  <Route path="audit" element={<AdminAuditPage />} />
                  <Route path="sql" element={<AdminSqlConsolePage />} />
                  {/* Owner-only screens: staff & account management + branches */}
                  <Route
                    path="accounts"
                    element={
                      <RequireOwner>
                        <OwnerAccountsPage />
                      </RequireOwner>
                    }
                  />
                  <Route
                    path="branches"
                    element={
                      <RequireOwner>
                        <OwnerBranchesPage />
                      </RequireOwner>
                    }
                  />
                </Route>

                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </BrowserRouter>
          <Toaster position="top-center" />
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
