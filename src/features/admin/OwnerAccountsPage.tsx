import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { apiRequest, ApiClientError } from '../../lib/apiClient';
import { useTheme } from '../../contexts/ThemeContext';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { CardListSkeleton } from '../../components/ui/Skeleton';
import { StatusLabel } from '../../components/ui/StatusLabel';
import { Select } from '../../components/ui/Select';

interface StaffRow {
  employeeId: number;
  branchId: number | null;
  fullName: string;
  phone: string | null;
  jobRole: string;
  hireDate: string | null;
  status: string;
  email: string | null;
  branchName: string | null;
  handledTickets: number;
}

interface BranchOption {
  branchId: number;
  branchName: string;
  city: string;
}

interface CustomerRow {
  customerId: number;
  fullName: string;
  email: string | null;
  nationalId: string | null;
  dateOfBirth: string | null;
  governorate: string | null;
  city: string | null;
  street: string | null;
  homeBranchId: number | null;
  homeBranchName: string | null;
  status: string;
  registrationDate: string | null;
  phone: string | null;
  linesCount: number;
}

const JOB_ROLES = ['Branch Manager', 'Customer Service Agent', 'Sales Representative', 'Technical Support'];

const inputClass =
  'w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm text-[var(--text-primary)] focus:outline-2 focus:outline-[var(--brand-primary)]';

function randomPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%';
  let out = '';
  for (let i = 0; i < 12; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

export function OwnerAccountsPage() {
  const { t } = useTranslation();
  const { lang } = useTheme();
  const qc = useQueryClient();

  const [tab, setTab] = useState<'staff' | 'customers'>('staff');

  // Add admin sheet
  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newBranchId, setNewBranchId] = useState('');
  const [newJobRole, setNewJobRole] = useState('Branch Manager');
  const [newPhone, setNewPhone] = useState('');
  const [busy, setBusy] = useState(false);

  // Edit staff sheet
  const [editStaff, setEditStaff] = useState<StaffRow | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editBranchId, setEditBranchId] = useState('');
  const [editJobRole, setEditJobRole] = useState('');
  const [editStatus, setEditStatus] = useState('');

  // Password sheet
  const [pwStaff, setPwStaff] = useState<StaffRow | null>(null);
  const [pwValue, setPwValue] = useState('');

  // Delete staff confirm
  const [deleteStaffTarget, setDeleteStaffTarget] = useState<StaffRow | null>(null);

  // Edit customer sheet
  const [editCustomer, setEditCustomer] = useState<CustomerRow | null>(null);
  const [custName, setCustName] = useState('');
  const [custEmail, setCustEmail] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custNationalId, setCustNationalId] = useState('');
  const [custDob, setCustDob] = useState('');
  const [custGov, setCustGov] = useState('');
  const [custCity, setCustCity] = useState('');
  const [custStreet, setCustStreet] = useState('');
  const [custBranchId, setCustBranchId] = useState('');
  const [custStatus, setCustStatus] = useState('');

  // Delete customer confirm
  const [deleteCustomerTarget, setDeleteCustomerTarget] = useState<CustomerRow | null>(null);

  const staffQuery = useQuery({
    queryKey: ['owner', 'staff'],
    queryFn: async () => {
      const res = await apiRequest<{ staff: StaffRow[]; branches: BranchOption[] }>('/api/v1/owner/staff');
      return res.data;
    },
  });

  const customersQuery = useQuery({
    queryKey: ['owner', 'customerAccounts'],
    queryFn: async () => {
      const res = await apiRequest<CustomerRow[]>('/api/v1/owner/customers');
      return res.data;
    },
  });

  const branches = staffQuery.data?.branches ?? [];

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

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBranchId) return;
    await runAction(
      () =>
        apiRequest('/api/v1/owner/staff', {
          method: 'POST',
          idempotencyKey: crypto.randomUUID(),
          body: {
            fullName: newName,
            email: newEmail,
            password: newPassword,
            branchId: Number(newBranchId),
            jobRole: newJobRole,
            phone: newPhone || undefined,
          },
        }),
      lang === 'ar' ? 'تم إنشاء حساب الموظف' : 'Staff account created',
    );
    setAddOpen(false);
    setNewName('');
    setNewEmail('');
    setNewPassword('');
    setNewPhone('');
  };

  const handleUpdateStaff = async () => {
    if (!editStaff) return;
    await runAction(
      () =>
        apiRequest(`/api/v1/owner/staff/${editStaff.employeeId}`, {
          method: 'PATCH',
          body: {
            fullName: editName,
            email: editEmail || undefined,
            phone: editPhone || '',
            branchId: editBranchId ? Number(editBranchId) : undefined,
            jobRole: editJobRole || undefined,
            status: editStatus || undefined,
          },
        }),
      lang === 'ar' ? 'تم تحديث بيانات الموظف' : 'Staff account updated',
    );
    setEditStaff(null);
  };

  const handleResetPassword = async () => {
    if (!pwStaff) return;
    await runAction(
      () =>
        apiRequest(`/api/v1/owner/staff/${pwStaff.employeeId}/password`, {
          method: 'POST',
          body: { newPassword: pwValue },
        }),
      lang === 'ar' ? 'تم تغيير كلمة المرور وإبطال الجلسات القديمة' : 'Password changed and old sessions revoked',
    );
    setPwStaff(null);
    setPwValue('');
  };

  const handleDeleteStaff = () => {
    if (!deleteStaffTarget) return;
    const target = deleteStaffTarget;
    setDeleteStaffTarget(null);
    void runAction(
      () => apiRequest(`/api/v1/owner/staff/${target.employeeId}`, { method: 'DELETE' }),
      lang === 'ar' ? 'تم حذف حساب الموظف نهائياً' : 'Staff account deleted',
    );
  };

  const openEditCustomer = (c: CustomerRow) => {
    setEditCustomer(c);
    setCustName(c.fullName);
    setCustEmail(c.email ?? '');
    setCustPhone(c.phone ?? '');
    setCustNationalId(c.nationalId ?? '');
    setCustDob(c.dateOfBirth ?? '');
    setCustGov(c.governorate ?? '');
    setCustCity(c.city ?? '');
    setCustStreet(c.street ?? '');
    setCustBranchId(c.homeBranchId ? String(c.homeBranchId) : '');
    setCustStatus(c.status);
  };

  const handleUpdateCustomer = async () => {
    if (!editCustomer) return;
    await runAction(
      () =>
        apiRequest(`/api/v1/owner/customers/${editCustomer.customerId}`, {
          method: 'PATCH',
          body: {
            fullName: custName,
            email: custEmail || undefined,
            phone: custPhone || '',
            nationalId: custNationalId || '',
            dateOfBirth: custDob || '',
            governorate: custGov || '',
            city: custCity || '',
            street: custStreet || '',
            homeBranchId: custBranchId ? Number(custBranchId) : null,
            status: custStatus,
          },
        }),
      lang === 'ar' ? 'تم تحديث بيانات العميل' : 'Customer account updated',
    );
    setEditCustomer(null);
  };

  const handleDeleteCustomer = () => {
    if (!deleteCustomerTarget) return;
    const target = deleteCustomerTarget;
    setDeleteCustomerTarget(null);
    void runAction(
      () => apiRequest(`/api/v1/owner/customers/${target.customerId}`, { method: 'DELETE' }),
      lang === 'ar' ? 'تم حذف حساب العميل وكل بياناته نهائياً' : 'Customer account and all its data deleted',
    );
  };

  const statusLabel = (s: string) => {
    if (lang !== 'ar') return s;
    const m: Record<string, string> = {
      Active: 'نشط',
      On_Leave: 'في إجازة',
      Terminated: 'منتهي',
      Suspended: 'موقوف',
      Closed: 'مغلق',
    };
    return m[s] ?? s;
  };

  const statusTone = (s: string) =>
    s === 'Active' ? 'success' : s === 'Terminated' || s === 'Closed' || s === 'Suspended' ? 'danger' : 'warning';

  const jobRoleAr = (r: string) => {
    const m: Record<string, string> = {
      Owner: 'المالك',
      'Branch Manager': 'مدير فرع',
      'Customer Service Agent': 'خدمة عملاء',
      'Sales Representative': 'مبيعات',
      'Technical Support': 'دعم فني',
    };
    return m[r] ?? r;
  };

  if (staffQuery.isLoading) return <CardListSkeleton rows={4} />;
  if (staffQuery.isError || !staffQuery.data) return <ErrorState onRetry={() => staffQuery.refetch()} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-[var(--text-primary)]">
          {lang === 'ar' ? 'الحسابات والموظفين' : 'Accounts & Staff'}
        </h1>
        <Button
          variant="primary"
          size="md"
          icon="fa-solid fa-user-plus"
          onClick={() => {
            setNewPassword(randomPassword());
            setAddOpen(true);
          }}
        >
          {lang === 'ar' ? 'إضافة ادمن جديد' : 'Add new admin'}
        </Button>
      </div>

      <div className="inline-flex p-1 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
        <button
          type="button"
          onClick={() => setTab('staff')}
          className={`min-h-[36px] px-4 rounded-lg text-xs font-bold transition-colors ${
            tab === 'staff' ? 'bg-[var(--brand-primary)] text-white' : 'text-[var(--text-secondary)]'
          }`}
        >
          {lang === 'ar' ? 'الموظفين والادمنز' : 'Staff & admins'}
        </button>
        <button
          type="button"
          onClick={() => setTab('customers')}
          className={`min-h-[36px] px-4 rounded-lg text-xs font-bold transition-colors ${
            tab === 'customers' ? 'bg-[var(--brand-primary)] text-white' : 'text-[var(--text-secondary)]'
          }`}
        >
          {lang === 'ar' ? 'حسابات العملاء' : 'Customer accounts'}
        </button>
      </div>

      {/* ------------------------------ staff ------------------------------ */}
      {tab === 'staff' ? (
        <Card className="space-y-1" padding="none">
          <div className="divide-y divide-[var(--border-hairline)]">
            {staffQuery.data.staff.map((s) => {
              const isOwnerRow = s.jobRole === 'Owner';
              return (
                <div key={s.employeeId} className="py-3 px-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                      {s.fullName}
                      {isOwnerRow ? (
                        <StatusLabel tone="warning" label={lang === 'ar' ? 'المالك' : 'Owner'} />
                      ) : null}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)] mt-0.5 truncate">
                      {s.email ?? ''}
                      {s.branchName ? (lang === 'ar' ? ` في ${s.branchName}` : ` at ${s.branchName}`) : ''}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                      {lang === 'ar' ? jobRoleAr(s.jobRole) : s.jobRole}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <StatusLabel tone={statusTone(s.status) as 'success' | 'warning' | 'danger'} label={statusLabel(s.status)} />
                    {isOwnerRow ? null : (
                      <>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setEditStaff(s);
                            setEditName(s.fullName);
                            setEditEmail(s.email ?? '');
                            setEditPhone(s.phone ?? '');
                            setEditBranchId(s.branchId ? String(s.branchId) : '');
                            setEditJobRole(s.jobRole);
                            setEditStatus(s.status);
                          }}
                        >
                          {lang === 'ar' ? 'تعديل' : 'Edit'}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setPwStaff(s);
                            setPwValue(randomPassword());
                          }}
                        >
                          {lang === 'ar' ? 'كلمة المرور' : 'Password'}
                        </Button>
                        <Button variant="danger" size="sm" onClick={() => setDeleteStaffTarget(s)}>
                          {lang === 'ar' ? 'حذف نهائي' : 'Delete'}
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      ) : null}

      {/* ---------------------------- customers ----------------------------- */}
      {tab === 'customers' ? (
        customersQuery.isLoading ? (
          <CardListSkeleton rows={4} />
        ) : customersQuery.isError || !customersQuery.data ? (
          <ErrorState onRetry={() => customersQuery.refetch()} />
        ) : customersQuery.data.length === 0 ? (
          <EmptyState
            icon="fa-solid fa-users"
            title={t('common.noResults')}
            description={t('common.noResultsHint')}
          />
        ) : (
          <Card className="space-y-1" padding="none">
            <div className="divide-y divide-[var(--border-hairline)]">
              {customersQuery.data.map((c) => (
                <div key={c.customerId} className="py-3 px-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[var(--text-primary)]">{c.fullName}</div>
                    <div className="text-xs text-[var(--text-secondary)] mt-0.5 truncate">{c.email ?? ''}</div>
                    <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                      {lang === 'ar'
                        ? `${c.linesCount} خط ${c.homeBranchName ? `وفرعه ${c.homeBranchName}` : 'وبدون فرع رئيسي'}`
                        : `${c.linesCount} line(s)${c.homeBranchName ? ` at ${c.homeBranchName}` : ''}`}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <StatusLabel tone={statusTone(c.status) as 'success' | 'warning' | 'danger'} label={statusLabel(c.status)} />
                    <Button variant="outline" size="sm" onClick={() => openEditCustomer(c)}>
                      {lang === 'ar' ? 'تعديل البيانات' : 'Edit'}
                    </Button>
                    <Button variant="danger" size="sm" onClick={() => setDeleteCustomerTarget(c)}>
                      {lang === 'ar' ? 'حذف الحساب' : 'Delete account'}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )
      ) : null}

      {/* Add admin sheet */}
      <BottomSheet open={addOpen} onClose={() => setAddOpen(false)} title={lang === 'ar' ? 'إضافة ادمن جديد' : 'Add new admin'}>
        <form onSubmit={handleAddStaff} className="space-y-4">
          <p className="text-xs text-[var(--text-secondary)]">
            {lang === 'ar'
              ? 'بريد الادمن وكلمة المرور بتتولد من عندك أنت فقط كمالك للمنصة.'
              : 'The admin email and initial password are decided by you as the platform owner only.'}
          </p>
          <div>
            <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'الاسم الكامل' : 'Full name'}</label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={120}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'البريد الإلكتروني' : 'Email'}</label>
            <input
              type="email"
              required
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="ahmed.hassan@niletelecom.eg"
              className={inputClass}
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold">{lang === 'ar' ? 'كلمة المرور' : 'Password'}</label>
              <button
                type="button"
                onClick={() => setNewPassword(randomPassword())}
                className="text-xs font-semibold text-[var(--brand-primary)] hover:underline"
              >
                {lang === 'ar' ? 'توليد تلقائي' : 'Auto-generate'}
              </button>
            </div>
            <input
              type="text"
              required
              minLength={6}
              maxLength={128}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'الفرع' : 'Branch'}</label>
            <Select
              value={newBranchId}
              onChange={setNewBranchId}
              ariaLabel={lang === 'ar' ? 'اختيار الفرع' : 'Select branch'}
              placeholder={lang === 'ar' ? 'اختر الفرع...' : 'Select branch...'}
              options={branches.map((b) => ({ value: String(b.branchId), label: `${b.branchName} (${b.city})` }))}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'المسمى الوظيفي' : 'Job role'}</label>
            <Select
              value={newJobRole}
              onChange={setNewJobRole}
              ariaLabel={lang === 'ar' ? 'المسمى الوظيفي' : 'Job role'}
              options={JOB_ROLES.map((r) => ({
                value: r,
                label: lang === 'ar' ? `${jobRoleAr(r)}${r === 'Branch Manager' ? ' (صلاحيات ادمن)' : ''}` : r,
              }))}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">
              {lang === 'ar' ? 'رقم الموبايل (اختياري)' : 'Mobile (optional)'}
            </label>
            <input
              type="tel"
              inputMode="numeric"
              maxLength={11}
              pattern="01[0125][0-9]{8}"
              value={newPhone}
              onChange={(e) => setNewPhone(e.target.value)}
              placeholder="01012345678"
              className={inputClass}
            />
          </div>
          <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full" disabled={!newBranchId}>
            {t('common.save')}
          </Button>
        </form>
      </BottomSheet>

      {/* Edit staff sheet */}
      <BottomSheet open={Boolean(editStaff)} onClose={() => setEditStaff(null)} title={lang === 'ar' ? 'تعديل بيانات الموظف' : 'Edit staff account'}>
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'الاسم الكامل' : 'Full name'}</label>
            <input type="text" value={editName} onChange={(e) => setEditName(e.target.value)} className={inputClass} />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'البريد الإلكتروني' : 'Email'}</label>
            <input type="email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} className={inputClass} />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'رقم الموبايل' : 'Mobile'}</label>
            <input
              type="tel"
              inputMode="numeric"
              maxLength={11}
              value={editPhone}
              onChange={(e) => setEditPhone(e.target.value)}
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'نقل إلى فرع' : 'Branch transfer'}</label>
            <Select
              value={editBranchId}
              onChange={setEditBranchId}
              ariaLabel={lang === 'ar' ? 'اختيار الفرع' : 'Select branch'}
              options={branches.map((b) => ({ value: String(b.branchId), label: `${b.branchName} (${b.city})` }))}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'المسمى الوظيفي' : 'Job role'}</label>
            <Select
              value={editJobRole}
              onChange={setEditJobRole}
              ariaLabel={lang === 'ar' ? 'المسمى الوظيفي' : 'Job role'}
              options={JOB_ROLES.map((r) => ({ value: r, label: lang === 'ar' ? jobRoleAr(r) : r }))}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'الحالة' : 'Status'}</label>
            <Select
              value={editStatus}
              onChange={setEditStatus}
              ariaLabel={lang === 'ar' ? 'الحالة' : 'Status'}
              options={[
                { value: 'Active', label: lang === 'ar' ? 'نشط' : 'Active' },
                { value: 'On_Leave', label: lang === 'ar' ? 'في إجازة' : 'On leave' },
                { value: 'Terminated', label: lang === 'ar' ? 'منتهي' : 'Terminated' },
              ]}
            />
          </div>
          <Button variant="primary" size="lg" loading={busy} className="w-full" onClick={handleUpdateStaff}>
            {t('common.save')}
          </Button>
        </div>
      </BottomSheet>

      {/* Password sheet */}
      <BottomSheet open={Boolean(pwStaff)} onClose={() => setPwStaff(null)} title={lang === 'ar' ? 'تغيير كلمة المرور' : 'Change password'}>
        <div className="space-y-4">
          <p className="text-xs text-[var(--text-secondary)]">
            {lang === 'ar'
              ? 'سيتم تغيير كلمة مرور حساب الموظف وإبطال كل الجلسات القديمة فوراً.'
              : 'The staff password will be changed and all their old sessions revoked immediately.'}
          </p>
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold">{lang === 'ar' ? 'كلمة المرور الجديدة' : 'New password'}</label>
              <button
                type="button"
                onClick={() => setPwValue(randomPassword())}
                className="text-xs font-semibold text-[var(--brand-primary)] hover:underline"
              >
                {lang === 'ar' ? 'توليد تلقائي' : 'Auto-generate'}
              </button>
            </div>
            <input
              type="text"
              required
              minLength={6}
              maxLength={128}
              value={pwValue}
              onChange={(e) => setPwValue(e.target.value)}
              className={inputClass}
            />
          </div>
          <Button variant="primary" size="lg" loading={busy} className="w-full" onClick={handleResetPassword}>
            {lang === 'ar' ? 'تغيير كلمة المرور' : 'Change password'}
          </Button>
        </div>
      </BottomSheet>

      {/* Delete staff confirm */}
      <BottomSheet
        open={Boolean(deleteStaffTarget)}
        onClose={() => setDeleteStaffTarget(null)}
        title={lang === 'ar' ? 'تأكيد حذف حساب الموظف' : 'Confirm staff deletion'}
      >
        <div className="space-y-4">
          <p className="text-sm text-[var(--text-secondary)]">
            {lang === 'ar'
              ? `سيتم حذف حساب ${deleteStaffTarget?.fullName ?? ''} وحذف بريده وكلمة مروره نهائياً من قاعدة البيانات. لا يمكن التراجع عن هذه العملية.`
              : `The account of ${deleteStaffTarget?.fullName ?? ''} with its email and password will be permanently deleted. This cannot be undone.`}
          </p>
          <div className="flex gap-2">
            <Button variant="danger" size="lg" loading={busy} className="flex-1" onClick={handleDeleteStaff}>
              {lang === 'ar' ? 'حذف نهائي' : 'Delete permanently'}
            </Button>
            <Button variant="outline" size="lg" onClick={() => setDeleteStaffTarget(null)}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      </BottomSheet>

      {/* Edit customer sheet */}
      <BottomSheet
        open={Boolean(editCustomer)}
        onClose={() => setEditCustomer(null)}
        title={lang === 'ar' ? 'تعديل بيانات العميل' : 'Edit customer account'}
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'الاسم الكامل' : 'Full name'}</label>
              <input type="text" value={custName} onChange={(e) => setCustName(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'البريد الإلكتروني' : 'Email'}</label>
              <input type="email" value={custEmail} onChange={(e) => setCustEmail(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'رقم الموبايل' : 'Mobile'}</label>
              <input
                type="tel"
                inputMode="numeric"
                maxLength={11}
                value={custPhone}
                onChange={(e) => setCustPhone(e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'الرقم القومي' : 'National ID'}</label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={14}
                value={custNationalId}
                onChange={(e) => setCustNationalId(e.target.value)}
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'تاريخ الميلاد' : 'Date of birth'}</label>
              <input type="date" value={custDob} onChange={(e) => setCustDob(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'المحافظة' : 'Governorate'}</label>
              <input type="text" maxLength={60} value={custGov} onChange={(e) => setCustGov(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'المدينة' : 'City'}</label>
              <input type="text" maxLength={60} value={custCity} onChange={(e) => setCustCity(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'العنوان' : 'Address'}</label>
              <input type="text" maxLength={120} value={custStreet} onChange={(e) => setCustStreet(e.target.value)} className={inputClass} />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'الفرع الرئيسي' : 'Home branch'}</label>
              <Select
                value={custBranchId}
                onChange={setCustBranchId}
                ariaLabel={lang === 'ar' ? 'الفرع الرئيسي' : 'Home branch'}
                placeholder={lang === 'ar' ? 'بدون فرع' : 'None'}
                options={branches.map((b) => ({ value: String(b.branchId), label: `${b.branchName} (${b.city})` }))}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5">{lang === 'ar' ? 'حالة الحساب' : 'Account status'}</label>
              <Select
                value={custStatus}
                onChange={setCustStatus}
                ariaLabel={lang === 'ar' ? 'حالة الحساب' : 'Account status'}
                options={[
                  { value: 'Active', label: lang === 'ar' ? 'نشط' : 'Active' },
                  { value: 'Suspended', label: lang === 'ar' ? 'موقوف' : 'Suspended' },
                  { value: 'Closed', label: lang === 'ar' ? 'مغلق' : 'Closed' },
                ]}
              />
            </div>
          </div>
          <Button variant="primary" size="lg" loading={busy} className="w-full" onClick={handleUpdateCustomer}>
            {t('common.save')}
          </Button>
        </div>
      </BottomSheet>

      {/* Delete customer confirm */}
      <BottomSheet
        open={Boolean(deleteCustomerTarget)}
        onClose={() => setDeleteCustomerTarget(null)}
        title={lang === 'ar' ? 'تأكيد حذف حساب العميل' : 'Confirm customer deletion'}
      >
        <div className="space-y-4">
          <p className="text-sm text-[var(--text-secondary)]">
            {lang === 'ar'
              ? `سيتم حذف حساب ${deleteCustomerTarget?.fullName ?? ''} نهائياً مع كل خطوطه وأرقامه وشرائحه ورصيده ومعاملاته وتذاكرة. لا يمكن التراجع عن هذه العملية.`
              : `The account of ${deleteCustomerTarget?.fullName ?? ''} will be permanently deleted with every line, number, SIM, balance, transaction and ticket. This cannot be undone.`}
          </p>
          <div className="flex gap-2">
            <Button variant="danger" size="lg" loading={busy} className="flex-1" onClick={handleDeleteCustomer}>
              {lang === 'ar' ? 'حذف نهائي' : 'Delete permanently'}
            </Button>
            <Button variant="outline" size="lg" onClick={() => setDeleteCustomerTarget(null)}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
