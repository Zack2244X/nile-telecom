import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { apiRequest, ApiClientError } from '../../lib/apiClient';
import { formatCurrencyEgp, formatNumber } from '../../lib/format';
import { useTheme } from '../../contexts/ThemeContext';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { CardListSkeleton } from '../../components/ui/Skeleton';
import { ErrorState } from '../../components/ui/ErrorState';
import { StatusLabel } from '../../components/ui/StatusLabel';
import { Select } from '../../components/ui/Select';

interface BranchEmployee {
  employeeId: number;
  branchId: number | null;
  fullName: string;
  jobRole: string;
  status: string;
  email: string | null;
}

interface BranchRow {
  branchId: number;
  branchName: string;
  city: string;
  addressLine: string | null;
  phoneNumber: string | null;
  hotline: string | null;
  openTime: string | null;
  closeTime: string | null;
  employees: BranchEmployee[];
  customersCount: number;
  visits30: number;
  visitsTotal: number;
  visits30Online: number;
  revenue30: number;
  losses30: number;
  failedCount30: number;
  revenueByMonth: Array<{ month: string; revenue: number }>;
}

interface VisitCustomerOption {
  customerId: number;
  fullName: string;
}

const inputClass =
  'w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)] focus:outline-2 focus:outline-[var(--brand-primary)]';

const JOB_ROLES_AR: Record<string, string> = {
  Owner: 'المالك',
  'Branch Manager': 'مدير فرع',
  'Customer Service Agent': 'خدمة عملاء',
  'Sales Representative': 'مبيعات',
  'Technical Support': 'دعم فني',
};

export function OwnerBranchesPage() {
  const { t } = useTranslation();
  const { lang } = useTheme();
  const qc = useQueryClient();

  const [busy, setBusy] = useState(false);

  // Edit branch sheet
  const [editBranch, setEditBranch] = useState<BranchRow | null>(null);
  const [bName, setBName] = useState('');
  const [bCity, setBCity] = useState('');
  const [bAddress, setBAddress] = useState('');
  const [bPhone, setBPhone] = useState('');
  const [bHotline, setBHotline] = useState('');
  const [bOpen, setBOpen] = useState('');
  const [bClose, setBClose] = useState('');

  // Transfer employee sheet
  const [transferEmployee, setTransferEmployee] = useState<BranchEmployee | null>(null);
  const [transferBranchId, setTransferBranchId] = useState('');

  // Record visit sheet
  const [visitBranch, setVisitBranch] = useState<BranchRow | null>(null);
  const [visitCustomerId, setVisitCustomerId] = useState('');
  const [visitType, setVisitType] = useState<'Walk_In' | 'Online'>('Walk_In');

  const branchesQuery = useQuery({
    queryKey: ['owner', 'branches'],
    queryFn: async () => {
      const res = await apiRequest<{ branches: BranchRow[] }>('/api/v1/owner/branches');
      return res.data;
    },
  });

  const customersQuery = useQuery({
    queryKey: ['owner', 'customerAccounts'],
    queryFn: async () => {
      const res = await apiRequest<VisitCustomerOption[]>('/api/v1/owner/customers');
      return res.data;
    },
  });

  const runAction = async (fn: () => Promise<unknown>, successMsg: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(successMsg);
      await qc.invalidateQueries({ queryKey: ['owner'] });
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  const openEditBranch = (b: BranchRow) => {
    setEditBranch(b);
    setBName(b.branchName);
    setBCity(b.city);
    setBAddress(b.addressLine ?? '');
    setBPhone(b.phoneNumber ?? '');
    setBHotline(b.hotline ?? '');
    setBOpen(b.openTime ?? '');
    setBClose(b.closeTime ?? '');
  };

  const handleUpdateBranch = async () => {
    if (!editBranch) return;
    await runAction(
      () =>
        apiRequest(`/api/v1/owner/branches/${editBranch.branchId}`, {
          method: 'PATCH',
          body: {
            branchName: bName,
            city: bCity,
            addressLine: bAddress || '',
            phoneNumber: bPhone || '',
            hotline: bHotline || '',
            openTime: bOpen || '',
            closeTime: bClose || '',
          },
        }),
      lang === 'ar' ? 'تم تحديث بيانات الفرع' : 'Branch updated',
    );
    setEditBranch(null);
  };

  const handleTransfer = async () => {
    if (!transferEmployee || !transferBranchId) return;
    await runAction(
      () =>
        apiRequest(`/api/v1/owner/staff/${transferEmployee.employeeId}`, {
          method: 'PATCH',
          body: { branchId: Number(transferBranchId) },
        }),
      lang === 'ar'
        ? `تم نقل ${transferEmployee.fullName} إلى الفرع الجديد`
        : `${transferEmployee.fullName} moved to the new branch`,
    );
    setTransferEmployee(null);
    setTransferBranchId('');
  };

  const handleRecordVisit = async () => {
    if (!visitBranch) return;
    await runAction(
      () =>
        apiRequest(`/api/v1/owner/branches/${visitBranch.branchId}/visits`, {
          method: 'POST',
          body: {
            customerId: visitCustomerId ? Number(visitCustomerId) : undefined,
            visitType,
          },
        }),
      lang === 'ar' ? 'تم تسجيل الزيارة' : 'Visit recorded',
    );
    setVisitBranch(null);
    setVisitCustomerId('');
  };

  if (branchesQuery.isLoading) return <CardListSkeleton rows={4} />;
  if (branchesQuery.isError || !branchesQuery.data) return <ErrorState onRetry={() => branchesQuery.refetch()} />;

  const branches = [...branchesQuery.data.branches].sort((a, b) => b.visits30 - a.visits30);
  const branchNameOf = (branchId: number | null | undefined) =>
    branchesQuery.data?.branches.find((x) => x.branchId === branchId)?.branchName ?? null;
  const maxMonthly = Math.max(
    1,
    ...branches.flatMap((b) => b.revenueByMonth.map((m) => m.revenue)),
  );
  const totalVisits30 = branches.reduce((sum, b) => sum + b.visits30, 0);
  const totalRevenue30 = branches.reduce((sum, b) => sum + b.revenue30, 0);
  const totalLosses30 = branches.reduce((sum, b) => sum + b.losses30, 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-[var(--text-primary)]">
          {lang === 'ar' ? 'إدارة الفروع' : 'Branch management'}
        </h1>
        <div className="text-xs text-[var(--text-secondary)] tabular-nums">
          {lang === 'ar' ? 'مرتبة حسب الزيارات في آخر 30 يوم' : 'Sorted by visits in the last 30 days'}
        </div>
      </div>

      {/* Company-wide strip */}
      <div className="grid grid-cols-3 gap-3">
        <Card padding="sm" className="text-center">
          <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
            {lang === 'ar' ? 'زيارات كل الفروع في 30 يوم' : 'All-branch visits in 30 days'}
          </div>
          <div className="text-fluid-h2 font-extrabold text-[var(--text-primary)] mt-1 tabular-nums">
            {formatNumber(totalVisits30, lang)}
          </div>
        </Card>
        <Card padding="sm" className="text-center">
          <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
            {lang === 'ar' ? 'إيرادات 30 يوم' : 'Revenue in 30 days'}
          </div>
          <div className="text-fluid-h2 font-extrabold text-[var(--status-success)] mt-1 tabular-nums">
            {formatCurrencyEgp(totalRevenue30, lang)}
          </div>
        </Card>
        <Card padding="sm" className="text-center">
          <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
            {lang === 'ar' ? 'خسائر 30 يوم' : 'Losses in 30 days'}
          </div>
          <div className="text-fluid-h2 font-extrabold text-[var(--status-danger)] mt-1 tabular-nums">
            {formatCurrencyEgp(totalLosses30, lang)}
          </div>
        </Card>
      </div>

      {/* Branch cards */}
      <div className="space-y-4">
        {branches.map((b, idx) => (
          <Card key={b.branchId} className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  {idx === 0 && b.visits30 > 0 ? (
                    <i className="fa-solid fa-crown text-[var(--brand-accent-gold)] text-xs" aria-hidden="true" title={lang === 'ar' ? 'الأكثر زيارة' : 'Most visited'} />
                  ) : null}
                  <h2 className="text-fluid-h3 font-extrabold text-[var(--text-primary)] truncate">
                    {b.branchName}
                  </h2>
                </div>
                <div className="text-xs text-[var(--text-secondary)] mt-1">
                  {b.city}
                  {b.addressLine ? ` ${lang === 'ar' ? 'عند' : 'at'} ${b.addressLine}` : ''}
                </div>
                <div className="text-xs text-[var(--text-secondary)] mt-0.5 tabular-nums" dir="ltr">
                  {lang === 'ar' ? 'الخط الساخن' : 'Hotline'} {b.hotline || (lang === 'ar' ? 'غير متوفر' : 'N/A')}
                  {' '}
                  {lang === 'ar' ? 'وهاتف الفرع' : 'and branch phone'} {b.phoneNumber || (lang === 'ar' ? 'غير متوفر' : 'N/A')}
                </div>
                <div className="text-xs text-[var(--text-secondary)] mt-0.5 tabular-nums">
                  {lang === 'ar'
                    ? `مواعيد العمل من ${b.openTime || 'غير محددة'} إلى ${b.closeTime || 'غير محددة'}`
                    : `Working hours ${b.openTime || 'N/A'} to ${b.closeTime || 'N/A'}`}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  variant="outline"
                  size="sm"
                  icon="fa-solid fa-clipboard-user"
                  onClick={() => setVisitBranch(b)}
                >
                  {lang === 'ar' ? 'تسجيل زيارة' : 'Record visit'}
                </Button>
                <Button variant="primary" size="sm" icon="fa-solid fa-pen" onClick={() => openEditBranch(b)}>
                  {lang === 'ar' ? 'تعديل البيانات' : 'Edit'}
                </Button>
              </div>
            </div>

            {/* KPI row */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
                <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  {lang === 'ar' ? 'زيارات 30 يوم' : 'Visits in 30 days'}
                </div>
                <div className="text-lg font-extrabold text-[var(--text-primary)] mt-0.5 tabular-nums">
                  {formatNumber(b.visits30, lang)}
                </div>
                <div className="text-[10px] text-[var(--text-secondary)] tabular-nums">
                  {lang === 'ar'
                    ? `${formatNumber(b.visits30Online, lang)} أونلاين و${formatNumber(Math.max(0, b.visits30 - b.visits30Online), lang)} بالفرع`
                    : `${formatNumber(b.visits30Online, lang)} online and ${formatNumber(Math.max(0, b.visits30 - b.visits30Online), lang)} walk-in`}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
                <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  {lang === 'ar' ? 'إيرادات 30 يوم' : 'Revenue in 30 days'}
                </div>
                <div className="text-lg font-extrabold text-[var(--status-success)] mt-0.5 tabular-nums">
                  {formatCurrencyEgp(b.revenue30, lang)}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
                <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  {lang === 'ar' ? 'خسائر 30 يوم' : 'Losses in 30 days'}
                </div>
                <div className="text-lg font-extrabold text-[var(--status-danger)] mt-0.5 tabular-nums">
                  {formatCurrencyEgp(b.losses30, lang)}
                </div>
                <div className="text-[10px] text-[var(--text-secondary)] tabular-nums">
                  {lang === 'ar'
                    ? `${formatNumber(b.failedCount30, lang)} عملية فاشلة أو مستردة`
                    : `${formatNumber(b.failedCount30, lang)} failed or reversed operations`}
                </div>
              </div>
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3">
                <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                  {lang === 'ar' ? 'عملاء الفرع' : 'Branch customers'}
                </div>
                <div className="text-lg font-extrabold text-[var(--text-primary)] mt-0.5 tabular-nums">
                  {formatNumber(b.customersCount, lang)}
                </div>
                <div className="text-[10px] text-[var(--text-secondary)] tabular-nums">
                  {lang === 'ar'
                    ? `${formatNumber(b.employees.length, lang)} موظف عامل`
                    : `${formatNumber(b.employees.length, lang)} working employees`}
                </div>
              </div>
            </div>

            {/* Monthly revenue mini bars */}
            <div>
              <div className="text-[11px] font-semibold text-[var(--text-secondary)] mb-2">
                {lang === 'ar' ? 'الإيرادات الشهرية في آخر 6 أشهر' : 'Monthly revenue over the last 6 months'}
              </div>
              <div className="flex items-end gap-2 h-24" dir="ltr">
                {b.revenueByMonth.map((m) => (
                  <div key={m.month} className="flex-1 flex flex-col items-center gap-1 min-w-0">
                    <div className="text-[9px] font-bold text-[var(--text-secondary)] tabular-nums">
                      {Math.round(m.revenue)}
                    </div>
                    <div
                      className="w-full rounded-t-md bg-[var(--brand-primary)]/80"
                      style={{ height: `${Math.max(4, (m.revenue / maxMonthly) * 64)}px` }}
                      aria-hidden="true"
                    />
                    <div className="text-[9px] text-[var(--text-secondary)] tabular-nums truncate w-full text-center">
                      {m.month.slice(5)}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Employees */}
            <div>
              <div className="text-[11px] font-semibold text-[var(--text-secondary)] mb-2">
                {lang === 'ar' ? 'موظفو الفرع' : 'Branch employees'}
              </div>
              {b.employees.length === 0 ? (
                <div className="text-xs text-[var(--text-secondary)]">
                  {lang === 'ar' ? 'لا يوجد موظفون عاملون في هذا الفرع' : 'No working employees in this branch'}
                </div>
              ) : (
                <div className="space-y-2">
                  {b.employees.map((e) => (
                    <div key={e.employeeId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-3 py-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                          {e.fullName}
                          {e.jobRole === 'Owner' ? (
                            <span className="ms-2 text-[10px] font-bold text-[var(--brand-accent-gold)]">
                              {lang === 'ar' ? 'المالك' : 'Owner'}
                            </span>
                          ) : null}
                        </div>
                        <div className="text-[10px] text-[var(--text-secondary)] truncate">
                          {lang === 'ar' ? JOB_ROLES_AR[e.jobRole] ?? e.jobRole : e.jobRole}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <StatusLabel
                          tone={e.status === 'Active' ? 'success' : 'warning'}
                          label={
                            lang === 'ar'
                              ? e.status === 'Active'
                                ? 'نشط'
                                : e.status === 'On_Leave'
                                  ? 'في إجازة'
                                  : e.status
                              : e.status
                          }
                        />
                        {e.jobRole === 'Owner' ? null : (
                          <Button
                            variant="outline"
                            size="sm"
                            icon="fa-solid fa-right-left"
                            onClick={() => {
                              setTransferEmployee(e);
                              setTransferBranchId('');
                            }}
                          >
                            {lang === 'ar' ? 'نقل' : 'Transfer'}
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>
        ))}
      </div>

      {/* Edit branch sheet */}
      <BottomSheet
        open={Boolean(editBranch)}
        onClose={() => setEditBranch(null)}
        title={lang === 'ar' ? 'تعديل بيانات الفرع' : 'Edit branch data'}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'اسم الفرع' : 'Branch name'}</label>
              <input type="text" maxLength={100} value={bName} onChange={(e) => setBName(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'المدينة' : 'City'}</label>
              <input type="text" maxLength={60} value={bCity} onChange={(e) => setBCity(e.target.value)} className={inputClass} />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'العنوان' : 'Address'}</label>
              <input type="text" maxLength={150} value={bAddress} onChange={(e) => setBAddress(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'الخط الساخن' : 'Hotline'}</label>
              <input type="text" maxLength={30} value={bHotline} onChange={(e) => setBHotline(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'هاتف الفرع' : 'Branch phone'}</label>
              <input type="text" maxLength={30} value={bPhone} onChange={(e) => setBPhone(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'بداية العمل' : 'Opens at'}</label>
              <input type="time" value={bOpen} onChange={(e) => setBOpen(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'نهاية العمل' : 'Closes at'}</label>
              <input type="time" value={bClose} onChange={(e) => setBClose(e.target.value)} className={inputClass} />
            </div>
          </div>
          <Button variant="primary" size="lg" loading={busy} className="w-full" onClick={handleUpdateBranch}>
            {t('common.save')}
          </Button>
        </div>
      </BottomSheet>

      {/* Transfer employee sheet */}
      <BottomSheet
        open={Boolean(transferEmployee)}
        onClose={() => setTransferEmployee(null)}
        title={lang === 'ar' ? 'نقل موظف لفرع آخر' : 'Transfer employee'}
      >
        <div className="space-y-4">
          <p className="text-xs text-[var(--text-secondary)]">
            {lang === 'ar'
              ? `سيتم نقل ${transferEmployee?.fullName ?? ''} من فرع ${branchNameOf(transferEmployee?.branchId) ?? ''} إلى الفرع الذي تختاره.`
              : `${transferEmployee?.fullName ?? ''} will move from ${branchNameOf(transferEmployee?.branchId) ?? ''} to the branch you pick.`}
          </p>
          <div>
            <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'الفرع الجديد' : 'New branch'}</label>
            <Select
              value={transferBranchId}
              onChange={setTransferBranchId}
              ariaLabel={lang === 'ar' ? 'اختيار الفرع الجديد' : 'Select new branch'}
              placeholder={lang === 'ar' ? 'اختر الفرع...' : 'Select branch...'}
              options={(branchesQuery.data?.branches ?? [])
                .filter((x) => x.branchId !== transferEmployee?.branchId)
                .map((x) => ({ value: String(x.branchId), label: `${x.branchName} (${x.city})` }))}
            />
          </div>
          <Button
            variant="primary"
            size="lg"
            loading={busy}
            className="w-full"
            disabled={!transferBranchId}
            onClick={handleTransfer}
          >
            {lang === 'ar' ? 'نقل الموظف' : 'Transfer employee'}
          </Button>
        </div>
      </BottomSheet>

      {/* Record visit sheet */}
      <BottomSheet
        open={Boolean(visitBranch)}
        onClose={() => setVisitBranch(null)}
        title={lang === 'ar' ? 'تسجيل زيارة للفرع' : 'Record a branch visit'}
      >
        <div className="space-y-4">
          <p className="text-xs text-[var(--text-secondary)]">
            {lang === 'ar'
              ? `تسجيل زيارة عميل في ${visitBranch?.branchName ?? ''}. اختيار العميل اختياري.`
              : `Record a customer visit at ${visitBranch?.branchName ?? ''}. Picking the customer is optional.`}
          </p>
          <div>
            <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'العميل (اختياري)' : 'Customer (optional)'}</label>
            <Select
              value={visitCustomerId}
              onChange={setVisitCustomerId}
              ariaLabel={lang === 'ar' ? 'اختيار العميل' : 'Select customer'}
              placeholder={lang === 'ar' ? 'زائر بدون حساب' : 'Anonymous visitor'}
              options={(customersQuery.data ?? []).map((c) => ({
                value: String(c.customerId),
                label: c.fullName,
              }))}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'نوع الزيارة' : 'Visit type'}</label>
            <Select
              value={visitType}
              onChange={(v) => setVisitType(v as 'Walk_In' | 'Online')}
              ariaLabel={lang === 'ar' ? 'نوع الزيارة' : 'Visit type'}
              options={[
                { value: 'Walk_In', label: lang === 'ar' ? 'زيارة بالفرع' : 'Walk-in' },
                { value: 'Online', label: lang === 'ar' ? 'زيارة أونلاين' : 'Online' },
              ]}
            />
          </div>
          <Button variant="primary" size="lg" loading={busy} className="w-full" onClick={handleRecordVisit}>
            {lang === 'ar' ? 'تسجيل الزيارة' : 'Record visit'}
          </Button>
        </div>
      </BottomSheet>
    </div>
  );
}
