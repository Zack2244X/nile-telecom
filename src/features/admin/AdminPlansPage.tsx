import React, { useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { apiRequest, ApiClientError } from '../../lib/apiClient';
import { formatCurrencyEgp, formatNumber, textDirection } from '../../lib/format';
import { useTheme } from '../../contexts/ThemeContext';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { DataToolbar } from '../../components/ui/DataToolbar';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { CardListSkeleton } from '../../components/ui/Skeleton';
import { Select } from '../../components/ui/Select';

interface ServiceTypeRow {
  serviceTypeId: number;
  code: string;
  nameAr: string;
  nameEn: string;
  unit: string;
  defaultUnitPrice: number;
}

interface AdminPlanRow {
  planId: number;
  planCode: string;
  version: number;
  nameAr: string;
  nameEn: string;
  planCategory: 'Basic' | 'AddOn';
  planCoverage: 'Domestic' | 'International';
  price: number;
  validityDays: number;
  isActive: boolean;
  allowances: Array<{
    allowanceId: number;
    includedUnits: number;
    serviceType: { serviceTypeId: number; code: string; nameAr: string; nameEn: string; unit: string };
  }>;
  _count: { subscriptions: number };
}

interface CustomerOption {
  customerId: number;
  fullName: string;
  linesCount: number;
}

interface CustomerLineOption {
  lineId: number;
  status: string;
  activeNumber: { msisdn: string } | null;
  activeSubscription: { plan: { nameAr: string } } | null;
}

export function AdminPlansPage() {
  const { t } = useTranslation();
  const { lang } = useTheme();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 200);

  // Edit sheet state
  const [editingPlan, setEditingPlan] = useState<AdminPlanRow | null>(null);
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState('Basic');
  const [editCoverage, setEditCoverage] = useState('Domestic');
  const [editPriceEgp, setEditPriceEgp] = useState('');
  const [editValidity, setEditValidity] = useState('30');
  const [editDataMb, setEditDataMb] = useState('0');
  const [editVoiceMin, setEditVoiceMin] = useState('0');
  const [editSmsMsg, setEditSmsMsg] = useState('0');
  const [saving, setSaving] = useState(false);

  // Create sheet state (plan code is auto-generated server-side and never entered)
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState('Basic');
  const [newCoverage, setNewCoverage] = useState('Domestic');
  const [newPriceEgp, setNewPriceEgp] = useState('120');
  const [newValidity, setNewValidity] = useState('30');
  const [newDataMb, setNewDataMb] = useState('8000');
  const [newVoiceMin, setNewVoiceMin] = useState('400');
  const [newSmsMsg, setNewSmsMsg] = useState('50');
  const [creating, setCreating] = useState(false);

  // Assign-to-customer sheet state
  const [assignPlan, setAssignPlan] = useState<AdminPlanRow | null>(null);
  const [assignCustomerId, setAssignCustomerId] = useState('');
  const [assignLineId, setAssignLineId] = useState('');
  const [assignMethod, setAssignMethod] = useState('Cash');
  const [assignCustomerSearch, setAssignCustomerSearch] = useState('');
  const debouncedAssignSearch = useDebouncedValue(assignCustomerSearch, 250);
  const [assigning, setAssigning] = useState(false);

  // Delete confirmation sheet state
  const [deletingPlan, setDeletingPlan] = useState<AdminPlanRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const query = useQuery({
    queryKey: ['admin', 'plans', debouncedSearch],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const sp = new URLSearchParams({ page: '1', limit: '50' });
      if (debouncedSearch.trim()) sp.set('search', debouncedSearch.trim());
      const res = await apiRequest<{ items: AdminPlanRow[]; serviceTypes: ServiceTypeRow[] }>(
        `/api/v1/admin/plans?${sp.toString()}`,
      );
      return { ...res.data, meta: res.meta as { total?: number } | undefined };
    },
  });

  // Customers + their lines for the renew/charge sheet (fetched when the sheet opens).
  // Uses the dedicated options endpoint so EVERY customer shows up (the paginated
  // list endpoint hides everyone beyond the first page).
  const customersQuery = useQuery({
    queryKey: ['admin', 'plans-assign-customers', assignPlan?.planId, debouncedAssignSearch],
    enabled: Boolean(assignPlan),
    queryFn: async () => {
      const sp = new URLSearchParams();
      if (debouncedAssignSearch.trim()) sp.set('search', debouncedAssignSearch.trim());
      const qs = sp.toString();
      const res = await apiRequest<CustomerOption[]>(
        `/api/v1/admin/customers/options${qs ? `?${qs}` : ''}`,
      );
      return res.data;
    },
  });

  const customerLinesQuery = useQuery({
    queryKey: ['admin', 'plans-assign-lines', assignCustomerId],
    enabled: Boolean(assignPlan) && Boolean(assignCustomerId),
    queryFn: async () => {
      const res = await apiRequest<{ lines: CustomerLineOption[] }>(
        `/api/v1/admin/customers/${assignCustomerId}`,
      );
      return res.data.lines ?? [];
    },
  });

  const resetEditSheet = (plan: AdminPlanRow) => {
    setEditingPlan(plan);
    setEditName(plan.nameAr);
    setEditCategory(plan.planCategory);
    setEditCoverage(plan.planCoverage);
    setEditPriceEgp(String(plan.price / 100));
    setEditValidity(String(plan.validityDays));
    const units = (code: string) => plan.allowances.find((a) => a.serviceType.code === code)?.includedUnits ?? 0;
    setEditDataMb(String(units('DATA_MB')));
    setEditVoiceMin(String(units('VOICE_MIN')));
    setEditSmsMsg(String(units('SMS_MSG')));
  };

  const buildAllowances = (
    dataMb: string,
    voiceMin: string,
    smsMsg: string,
    serviceTypes: ServiceTypeRow[],
  ) => {
    const list: Array<{ serviceTypeId: number; includedUnits: number; extraUnitPrice: number }> = [];
    const dataSvc = serviceTypes.find((s) => s.code === 'DATA_MB');
    const voiceSvc = serviceTypes.find((s) => s.code === 'VOICE_MIN');
    const smsSvc = serviceTypes.find((s) => s.code === 'SMS_MSG');
    if (dataSvc) list.push({ serviceTypeId: dataSvc.serviceTypeId, includedUnits: Number(dataMb) || 0, extraUnitPrice: dataSvc.defaultUnitPrice });
    if (voiceSvc) list.push({ serviceTypeId: voiceSvc.serviceTypeId, includedUnits: Number(voiceMin) || 0, extraUnitPrice: voiceSvc.defaultUnitPrice });
    if (smsSvc) list.push({ serviceTypeId: smsSvc.serviceTypeId, includedUnits: Number(smsMsg) || 0, extraUnitPrice: smsSvc.defaultUnitPrice });
    return list.filter((a) => a.includedUnits > 0);
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const serviceTypes = query.data?.serviceTypes ?? [];
    const allowances = buildAllowances(newDataMb, newVoiceMin, newSmsMsg, serviceTypes);
    if (allowances.length === 0) {
      toast.error(lang === 'ar' ? 'الباقة لازم تحتوي على وحدة واحدة على الأقل' : 'Plan needs at least one allowance');
      return;
    }
    setCreating(true);
    try {
      await apiRequest('/api/v1/admin/plans', {
        method: 'POST',
        body: {
          name: newName.trim(),
          planCategory: newCategory,
          planCoverage: newCoverage,
          priceEgp: Number(newPriceEgp),
          validityDays: Number(newValidity),
          allowances,
        },
      });
      toast.success(lang === 'ar' ? 'تمت إضافة الباقة' : 'Plan added');
      setCreateOpen(false);
      setNewName('');
      setNewCategory('Basic');
      setNewCoverage('Domestic');
      await query.refetch();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    } finally {
      setCreating(false);
    }
  };

  const handleUpdatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPlan) return;
    const serviceTypes = query.data?.serviceTypes ?? [];
    const allowances = buildAllowances(editDataMb, editVoiceMin, editSmsMsg, serviceTypes);
    if (allowances.length === 0) {
      toast.error(lang === 'ar' ? 'الباقة لازم تحتوي على وحدة واحدة على الأقل' : 'Plan needs at least one allowance');
      return;
    }
    setSaving(true);
    try {
      await apiRequest<{ versioned: boolean; plan: AdminPlanRow }>(
        `/api/v1/admin/plans/${editingPlan.planId}`,
        {
          method: 'PATCH',
          body: {
            name: editName.trim(),
            planCategory: editCategory,
            planCoverage: editCoverage,
            priceEgp: Number(editPriceEgp),
            validityDays: Number(editValidity),
            allowances,
          },
        },
      );
      toast.success(
        lang === 'ar'
          ? `تم تحديث الباقة${editingPlan._count.subscriptions > 0 ? ' والتعديل ظاهر الآن لكل المشتركين' : ''}`
          : `Plan updated${editingPlan._count.subscriptions > 0 ? ' and visible to all subscribers' : ''}`,
      );
      setEditingPlan(null);
      await query.refetch();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePlan = async () => {
    if (!deletingPlan) return;
    setDeleting(true);
    try {
      const res = await apiRequest<{ refundedSubscribers: number; refundedTotalPiasters: number }>(
        `/api/v1/admin/plans/${deletingPlan.planId}`,
        { method: 'DELETE' },
      );
      toast.success(
        lang === 'ar'
          ? res.data.refundedSubscribers > 0
            ? `تم حذف الباقة وإرجاع المال لـ ${res.data.refundedSubscribers} مشترك`
            : 'تم حذف الباقة'
          : res.data.refundedSubscribers > 0
            ? `Plan deleted and ${res.data.refundedSubscribers} subscriber(s) refunded`
            : 'Plan deleted',
      );
      setDeletingPlan(null);
      await query.refetch();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
      setDeletingPlan(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignPlan || !assignCustomerId || !assignLineId) return;
    setAssigning(true);
    try {
      await apiRequest(`/api/v1/admin/customers/${assignCustomerId}/lines/${assignLineId}/subscription`, {
        method: 'POST',
        body: { planId: assignPlan.planId, paymentMethod: assignMethod },
      });
      toast.success(
        lang === 'ar'
          ? `تم تفعيل باقة «${assignPlan.nameAr}» للعميل بنجاح`
          : `Plan "${assignPlan.nameEn}" activated for the customer`,
      );
      setAssignPlan(null);
      setAssignCustomerId('');
      setAssignLineId('');
      setAssignMethod('Cash');
      setAssignCustomerSearch('');
      await query.refetch();
      await queryClient.invalidateQueries({ queryKey: ['admin'] });
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    } finally {
      setAssigning(false);
    }
  };

  if (query.isLoading && !query.data) return <CardListSkeleton rows={4} />;
  if (query.isError && !query.data) return <ErrorState onRetry={() => query.refetch()} />;

  const clearFilters = () => setSearch('');
  const plans = query.data?.items ?? [];
  const serviceTypes = query.data?.serviceTypes ?? [];
  const sel = (v: string) => serviceTypes.find((s) => s.code === v);
  const nameDir = textDirection(newName);
  const editDir = textDirection(editName);

  const linesForAssign = customerLinesQuery.data ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-fluid-h1 font-extrabold text-[var(--text-primary)]">{t('admin.plansTitle')}</h1>
        <Button variant="primary" size="md" icon="fa-solid fa-plus" onClick={() => setCreateOpen(true)}>
          {t('admin.createPlan')}
        </Button>
      </div>

      <Card>
        <DataToolbar
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder={lang === 'ar' ? 'بحث باسم الباقة...' : 'Search plan name...'}
          totalCount={plans.length}
          hasActiveFilters={Boolean(search)}
          onClearFilters={clearFilters}
        />
      </Card>

      {plans.length === 0 ? (
        <EmptyState
          title={t('common.noResults')}
          description={t('common.noResultsHint')}
          actionLabel={t('common.clearFilters')}
          onAction={clearFilters}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {plans.map((p) => {
            const name = p.nameAr;
            const dir = textDirection(name);
            return (
              <Card key={p.planId} className="flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded-lg text-[11px] font-bold bg-[var(--brand-primary)]/10 text-[var(--brand-primary)]">
                      {p.planCategory === 'Basic' ? (lang === 'ar' ? 'باقة أساسية' : 'Basic') : lang === 'ar' ? 'باقة إضافية' : 'Add-on'}
                    </span>
                    <span className="px-2 py-0.5 rounded-lg text-[11px] font-bold bg-[var(--bg-surface-muted)] text-[var(--text-secondary)]">
                      {p.planCoverage === 'Domestic' ? (lang === 'ar' ? 'محلية' : 'Domestic') : lang === 'ar' ? 'دولية' : 'International'}
                    </span>
                  </div>
                  <h2 className="text-fluid-h2 font-bold" dir={dir} style={{ textAlign: 'start' }}>
                    {name}
                  </h2>
                  <div className="text-xl font-extrabold tabular-nums text-[var(--brand-primary)]">
                    {formatCurrencyEgp(p.price, lang)}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--bg-surface-muted)] text-[11px] font-bold tabular-nums text-[var(--text-primary)]">
                      <i className="fa-solid fa-users text-[10px] text-[var(--brand-primary)]" aria-hidden="true" />
                      {formatNumber(p._count.subscriptions, lang)} {lang === 'ar' ? 'اشتراك' : p._count.subscriptions === 1 ? 'subscription' : 'subscriptions'}
                    </span>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--bg-surface-muted)] text-[11px] font-bold tabular-nums text-[var(--text-primary)]">
                      <i className="fa-solid fa-calendar-days text-[10px] text-[var(--brand-primary)]" aria-hidden="true" />
                      {lang === 'ar' ? `الصلاحية ${formatNumber(p.validityDays, lang)} يوم` : `${formatNumber(p.validityDays, lang)} days`}
                    </span>
                  </div>
                  <div className="pt-2 border-t border-[var(--border-hairline)] space-y-1.5 text-xs">
                    {p.allowances.map((a) => (
                      <div key={a.allowanceId} className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                          <i
                            className={`fa-solid ${
                              a.serviceType.code === 'DATA_MB'
                                ? 'fa-wifi'
                                : a.serviceType.code === 'VOICE_MIN'
                                  ? 'fa-phone'
                                  : 'fa-comment-dots'
                            } text-[10px] text-[var(--brand-primary)]`}
                            aria-hidden="true"
                          />
                          {lang === 'ar' ? a.serviceType.nameAr : a.serviceType.nameEn}
                        </span>
                        <span className="font-bold tabular-nums">
                          {formatNumber(a.includedUnits, lang)} {a.serviceType.unit}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <Button variant="outline" size="sm" icon="fa-solid fa-pen" onClick={() => resetEditSheet(p)} title={lang === 'ar' ? 'تعديل' : 'Edit'}>
                    <span className="sr-only">{lang === 'ar' ? 'تعديل' : 'Edit'}</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    icon="fa-solid fa-bolt"
                    onClick={() => {
                      setAssignCustomerSearch('');
                      setAssignCustomerId('');
                      setAssignLineId('');
                      setAssignPlan(p);
                    }}
                    title={lang === 'ar' ? 'تجديد الباقة لعميل' : 'Renew plan for customer'}
                  >
                    <span className="sr-only">{lang === 'ar' ? 'تجديد الباقة لعميل' : 'Renew for customer'}</span>
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    icon="fa-solid fa-trash"
                    onClick={() => setDeletingPlan(p)}
                    title={lang === 'ar' ? 'حذف' : 'Delete'}
                    className="text-[var(--status-danger)] hover:bg-red-500/10"
                  >
                    <span className="sr-only">{lang === 'ar' ? 'حذف' : 'Delete'}</span>
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Edit Plan Sheet */}
      <BottomSheet
        open={Boolean(editingPlan)}
        onClose={() => setEditingPlan(null)}
        title={lang === 'ar' ? 'تعديل الباقة' : 'Edit plan'}
        subtitle={editingPlan ? editingPlan.nameAr : ''}
      >
        <form onSubmit={handleUpdatePlan} className="space-y-3.5">
          <div>
            <label htmlFor="edit-plan-name" className="block text-xs font-semibold mb-1">
              {lang === 'ar' ? 'اسم الباقة' : 'Plan name'}
            </label>
            <input
              id="edit-plan-name"
              type="text"
              required
              minLength={2}
              maxLength={80}
              dir={editDir}
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">{lang === 'ar' ? 'نوع الباقة' : 'Plan type'}</label>
              <Select
                value={editCategory}
                onChange={setEditCategory}
                ariaLabel={lang === 'ar' ? 'نوع الباقة' : 'Plan type'}
                options={[
                  { value: 'Basic', label: lang === 'ar' ? 'باقة أساسية' : 'Basic plan' },
                  { value: 'AddOn', label: lang === 'ar' ? 'باقة إضافية' : 'Add-on plan' },
                ]}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">{lang === 'ar' ? 'التغطية' : 'Coverage'}</label>
              <Select
                value={editCoverage}
                onChange={setEditCoverage}
                ariaLabel={lang === 'ar' ? 'التغطية' : 'Coverage'}
                options={[
                  { value: 'Domestic', label: lang === 'ar' ? 'محلية' : 'Domestic' },
                  { value: 'International', label: lang === 'ar' ? 'دولية' : 'International' },
                ]}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="edit-plan-price" className="block text-xs font-semibold mb-1">
                {lang === 'ar' ? 'السعر (ج.م)' : 'Price (EGP)'}
              </label>
              <input
                id="edit-plan-price"
                type="number"
                required
                min={5}
                step="0.5"
                value={editPriceEgp}
                onChange={(e) => setEditPriceEgp(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="edit-plan-days" className="block text-xs font-semibold mb-1">
                {lang === 'ar' ? 'الصلاحية (أيام)' : 'Validity (days)'}
              </label>
              <input
                id="edit-plan-days"
                type="number"
                required
                min={1}
                max={365}
                value={editValidity}
                onChange={(e) => setEditValidity(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm tabular-nums"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label htmlFor="edit-plan-mb" className="block text-xs font-semibold mb-1">
                {t('portal.dataRemaining')} (MB)
              </label>
              <input
                id="edit-plan-mb"
                type="number"
                min={0}
                value={editDataMb}
                onChange={(e) => setEditDataMb(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="edit-plan-min" className="block text-xs font-semibold mb-1">
                {t('portal.voiceRemaining')}
              </label>
              <input
                id="edit-plan-min"
                type="number"
                min={0}
                value={editVoiceMin}
                onChange={(e) => setEditVoiceMin(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="edit-plan-sms" className="block text-xs font-semibold mb-1">
                {t('portal.smsRemaining')}
              </label>
              <input
                id="edit-plan-sms"
                type="number"
                min={0}
                value={editSmsMsg}
                onChange={(e) => setEditSmsMsg(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm tabular-nums"
              />
            </div>
          </div>
          {editingPlan && editingPlan._count.subscriptions > 0 && (
            <p className="text-[11px] text-[var(--text-secondary)] leading-5">
              {lang === 'ar'
                ? `الباقة دي مشتركة في ${editingPlan._count.subscriptions} خط والتعديل هينطبق على كل المشتركين فوراً.`
                : `This plan is active on ${editingPlan._count.subscriptions} line(s) and the change applies to every subscriber immediately.`}
            </p>
          )}
          <Button type="submit" variant="primary" size="lg" loading={saving} className="w-full">
            {t('common.confirm')}
          </Button>
        </form>
      </BottomSheet>

      {/* Create New Plan Sheet */}
      <BottomSheet open={createOpen} onClose={() => setCreateOpen(false)} title={t('admin.createPlan')}>
        <form onSubmit={handleCreatePlan} className="space-y-3.5">
          <div>
            <label htmlFor="new-plan-name" className="block text-xs font-semibold mb-1">
              {lang === 'ar' ? 'اسم الباقة (عربي أو إنجليزي)' : 'Plan name (Arabic or English)'}
            </label>
            <input
              id="new-plan-name"
              type="text"
              required
              minLength={2}
              maxLength={80}
              dir={nameDir}
              placeholder={lang === 'ar' ? 'مثال: باقة نايل سوبر 300' : 'e.g. Nile Super 300'}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">{lang === 'ar' ? 'نوع الباقة' : 'Plan type'}</label>
              <Select
                value={newCategory}
                onChange={setNewCategory}
                ariaLabel={lang === 'ar' ? 'نوع الباقة' : 'Plan type'}
                options={[
                  { value: 'Basic', label: lang === 'ar' ? 'باقة أساسية' : 'Basic plan' },
                  { value: 'AddOn', label: lang === 'ar' ? 'باقة إضافية' : 'Add-on plan' },
                ]}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">{lang === 'ar' ? 'التغطية' : 'Coverage'}</label>
              <Select
                value={newCoverage}
                onChange={setNewCoverage}
                ariaLabel={lang === 'ar' ? 'التغطية' : 'Coverage'}
                options={[
                  { value: 'Domestic', label: lang === 'ar' ? 'محلية' : 'Domestic' },
                  { value: 'International', label: lang === 'ar' ? 'دولية' : 'International' },
                ]}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="new-plan-price" className="block text-xs font-semibold mb-1">
                {lang === 'ar' ? 'السعر (ج.م)' : 'Price (EGP)'}
              </label>
              <input
                id="new-plan-price"
                type="number"
                required
                min={5}
                step="0.5"
                value={newPriceEgp}
                onChange={(e) => setNewPriceEgp(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="new-plan-days" className="block text-xs font-semibold mb-1">
                {lang === 'ar' ? 'الصلاحية (أيام)' : 'Validity (days)'}
              </label>
              <input
                id="new-plan-days"
                type="number"
                required
                min={1}
                max={365}
                value={newValidity}
                onChange={(e) => setNewValidity(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm tabular-nums"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label htmlFor="new-plan-mb" className="block text-xs font-semibold mb-1">
                {t('portal.dataRemaining')} (MB)
              </label>
              <input
                id="new-plan-mb"
                type="number"
                min={0}
                max={1000000}
                value={newDataMb}
                onChange={(e) => setNewDataMb(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="new-plan-min" className="block text-xs font-semibold mb-1">
                {t('portal.voiceRemaining')}
              </label>
              <input
                id="new-plan-min"
                type="number"
                min={0}
                max={100000}
                value={newVoiceMin}
                onChange={(e) => setNewVoiceMin(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="new-plan-sms" className="block text-xs font-semibold mb-1">
                {t('portal.smsRemaining')}
              </label>
              <input
                id="new-plan-sms"
                type="number"
                min={0}
                max={10000}
                value={newSmsMsg}
                onChange={(e) => setNewSmsMsg(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm tabular-nums"
              />
            </div>
          </div>
          <Button type="submit" variant="primary" size="lg" loading={creating} className="w-full">
            {t('common.save')}
          </Button>
        </form>
      </BottomSheet>

      {/* Renew / Charge Plan to Existing Customer Sheet */}
      <BottomSheet
        open={Boolean(assignPlan)}
        onClose={() => setAssignPlan(null)}
        title={lang === 'ar' ? 'تجديد / شحن الباقة لعميل' : 'Renew / charge plan for a customer'}
        subtitle={assignPlan ? `${lang === 'ar' ? 'الباقة' : 'Plan'}: ${assignPlan.nameAr} بسعر ${formatCurrencyEgp(assignPlan.price, lang)}` : ''}
      >
        <form onSubmit={handleAssign} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold mb-1">{lang === 'ar' ? 'العميل' : 'Customer'}</label>
            <input
              type="search"
              value={assignCustomerSearch}
              onChange={(e) => setAssignCustomerSearch(e.target.value)}
              maxLength={80}
              placeholder={lang === 'ar' ? 'ابحث باسم العميل...' : 'Search by customer name...'}
              aria-label={lang === 'ar' ? 'بحث باسم العميل' : 'Search customer'}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm mb-2"
            />
            <Select
              value={assignCustomerId}
              onChange={(v) => {
                setAssignCustomerId(v);
                setAssignLineId('');
              }}
              ariaLabel={lang === 'ar' ? 'اختيار العميل' : 'Select customer'}
              placeholder={lang === 'ar' ? 'اختار العميل...' : 'Choose a customer...'}
              options={(customersQuery.data ?? []).map((c) => ({
                value: String(c.customerId),
                label: c.fullName,
                hint:
                  c.linesCount > 0
                    ? `${formatNumber(c.linesCount, lang)} ${
                        lang === 'ar' ? (c.linesCount === 1 ? 'خط' : 'خطوط') : c.linesCount === 1 ? 'line' : 'lines'
                      }`
                    : lang === 'ar'
                      ? 'بدون خطوط'
                      : 'no lines',
              }))}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">{lang === 'ar' ? 'الخط' : 'Line'}</label>
            <Select
              value={assignLineId}
              onChange={setAssignLineId}
              ariaLabel={lang === 'ar' ? 'اختيار الخط' : 'Select line'}
              placeholder={assignCustomerId ? (lang === 'ar' ? 'اختار الخط...' : 'Choose a line...') : lang === 'ar' ? 'اختار عميل أولاً' : 'Pick a customer first'}
              disabled={!assignCustomerId || customerLinesQuery.isLoading}
              options={linesForAssign.map((l) => ({
                value: String(l.lineId),
                label: l.activeNumber ? `#${l.lineId} · ${l.activeNumber.msisdn}` : `#${l.lineId}`,
                hint:
                  l.status === 'Active'
                    ? lang === 'ar'
                      ? 'نشط'
                      : 'Active'
                    : l.status === 'Suspended'
                      ? lang === 'ar'
                        ? 'موقوف'
                        : 'Suspended'
                      : l.status,
              }))}
            />
            {assignCustomerId && linesForAssign.length === 0 && !customerLinesQuery.isLoading && (
              <p className="text-[11px] text-[var(--status-danger)] mt-1">
                {lang === 'ar' ? 'العميل ده ماعندوش خطوط.' : 'This customer has no lines.'}
              </p>
            )}
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">{lang === 'ar' ? 'طريقة الدفع' : 'Payment method'}</label>
            <Select
              value={assignMethod}
              onChange={setAssignMethod}
              ariaLabel={lang === 'ar' ? 'طريقة الدفع' : 'Payment method'}
              options={[
                { value: 'Cash', label: lang === 'ar' ? 'نقداً (كاش)' : 'Cash' },
                { value: 'Wallet', label: lang === 'ar' ? 'من محفظة الخط' : 'From line wallet' },
              ]}
            />
            {assignMethod === 'Wallet' && (
              <p className="text-[11px] text-[var(--text-secondary)] mt-1">
                {lang === 'ar' ? 'هيتخصم من رصيد محفظة الخط.' : 'Charged from the line wallet balance.'}
              </p>
            )}
          </div>
          <Button type="submit" variant="primary" size="lg" loading={assigning} className="w-full">
            {lang === 'ar' ? 'تجديد / شحن الباقة' : 'Renew / charge plan'}
          </Button>
        </form>
      </BottomSheet>

      {/* Delete Confirmation Sheet */}
      <BottomSheet
        open={Boolean(deletingPlan)}
        onClose={() => setDeletingPlan(null)}
        title={lang === 'ar' ? 'تأكيد حذف الباقة' : 'Confirm plan deletion'}
      >
        {deletingPlan && (
          <div className="space-y-4">
            <p className="text-sm leading-6 text-[var(--text-primary)]">
              {lang === 'ar'
                ? `هتحذف باقة «${deletingPlan.nameAr}» (${formatCurrencyEgp(deletingPlan.price, lang)}) نهائياً.`
                : `You are deleting "${deletingPlan.nameEn}" (${formatCurrencyEgp(deletingPlan.price, lang)}) permanently.`}
            </p>
            {deletingPlan._count.subscriptions > 0 ? (
              <p className="text-xs leading-5 rounded-xl bg-amber-500/10 text-[var(--status-warning)] p-3">
                {lang === 'ar'
                  ? `الباقة دي شغالة على ${deletingPlan._count.subscriptions} خط. عند الحذف: الباقة هتسحب من كل المشتركين والمبلغ اللي دفعوه هيرجع تلقائياً لمحفظة كل خط.`
                  : `This plan is active on ${deletingPlan._count.subscriptions} line(s). On delete: the plan is withdrawn from every subscriber and what they paid is automatically returned to each line wallet.`}
              </p>
            ) : (
              <p className="text-xs leading-5 text-[var(--text-secondary)]">
                {lang === 'ar' ? 'الباقة دي ملوهاش اشتراكات نشطة.' : 'No active subscriptions on this plan.'}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2.5">
              <Button variant="ghost" size="lg" onClick={() => setDeletingPlan(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                size="lg"
                loading={deleting}
                onClick={handleDeletePlan}
                className="bg-[var(--status-danger)]"
              >
                {lang === 'ar' ? (deletingPlan._count.subscriptions > 0 ? 'حذف واسترداد المال' : 'حذف نهائي') : deletingPlan._count.subscriptions > 0 ? 'Delete & refund' : 'Delete'}
              </Button>
            </div>
          </div>
        )}
      </BottomSheet>
    </div>
  );
}
