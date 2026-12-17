import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { apiRequest, ApiClientError } from '../../lib/apiClient';
import { useTheme } from '../../contexts/ThemeContext';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { DataToolbar } from '../../components/ui/DataToolbar';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Pagination } from '../../components/ui/Pagination';
import { CardListSkeleton } from '../../components/ui/Skeleton';
import { StatusLabel } from '../../components/ui/StatusLabel';
import { Select } from '../../components/ui/Select';

interface InventoryResponse {
  phoneNumbers: Array<{
    phoneNumberId: number;
    msisdn: string;
    status: string;
    assignments: Array<{ lineId: number; line: { customer: { fullName: string }; status?: string } }>;
  }>;
  numbersMeta: { page: number; totalPages: number; total?: number };
  simCards: Array<{
    simId: number;
    iccid: string;
    imsi: string | null;
    simType: 'Physical' | 'eSIM';
    status: string;
    assignments: Array<{ lineId: number; line: { customer: { fullName: string }; status?: string } }>;
  }>;
  simsMeta: { page: number; totalPages: number; total?: number };
  availableNumbers: Array<{ phoneNumberId: number; msisdn: string }>;
  availableSims: Array<{ simId: number; iccid: string; simType: string }>;
  unassignedLines: Array<{
    lineId: number;
    customer: { fullName: string };
    numberAssignments: unknown[];
    simAssignments: unknown[];
  }>;
  maxLinesPerCustomer?: number;
  customers: Array<{
    customerId: number;
    fullName: string;
    activeLinesCount: number;
  }>;
  branches: Array<{ branchId: number; branchName: string }>;
  counts: {
    availableNumbers: number;
    availableSims: number;
    unassignedLines: number;
    suspendedLines: number;
    pendingSims: number;
  };
}

export function AdminInventoryPage() {
  const { t } = useTranslation();
  const { lang } = useTheme();
  const qc = useQueryClient();

  const [tab, setTab] = useState<'numbers' | 'sims'>('numbers');
  const [assignMode, setAssignMode] = useState<'newCustomerLine' | 'incompleteLine'>('newCustomerLine');
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 200);

  // Assign new line + number to ANY customer
  const [targetCustomerId, setTargetCustomerId] = useState('');
  const [custNumberId, setCustNumberId] = useState('');
  const [custSimId, setCustSimId] = useState('');

  // Complete an existing incomplete line
  const [lineId, setLineId] = useState('');
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [simId, setSimId] = useState('');
  const [busy, setBusy] = useState(false);

  const [addNumberOpen, setAddNumberOpen] = useState(false);
  const [newMsisdn, setNewMsisdn] = useState('');

  // Confirmation sheets. customerName is set when the number or SIM belongs
  // to a customer, and the sheet then explains the cascade of the action.
  const [deleteNumberId, setDeleteNumberId] = useState<{ id: number; msisdn: string; customerName: string | null } | null>(null);
  const [deleteSimId, setDeleteSimId] = useState<{ id: number; iccid: string; customerName: string | null } | null>(null);
  const [suspendNumberId, setSuspendNumberId] = useState<{ id: number; msisdn: string; customerName: string } | null>(null);
  const [suspendSimId, setSuspendSimId] = useState<{ id: number; iccid: string; customerName: string } | null>(null);

  const [addSimOpen, setAddSimOpen] = useState(false);
  const [newIccid, setNewIccid] = useState('');
  const [newSimType, setNewSimType] = useState<'Physical' | 'eSIM'>('Physical');

  const query = useQuery({
    queryKey: ['admin', 'inventory', page, statusFilter, debouncedSearch],
    queryFn: async () => {
      const sp = new URLSearchParams({ page: String(page), limit: '15' });
      if (statusFilter) sp.set('status', statusFilter);
      if (debouncedSearch.trim()) sp.set('search', debouncedSearch.trim());
      const res = await apiRequest<InventoryResponse>(`/api/v1/admin/inventory?${sp.toString()}`);
      return res.data;
    },
  });

  const invalidateAll = async () => {
    await query.refetch();
    await qc.invalidateQueries({ queryKey: ['admin'] });
  };

  const runMutationAction = async (fn: () => Promise<unknown>, successMsg: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(successMsg);
      await invalidateAll();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  const handleAddNumber = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/api/v1/admin/inventory/numbers', {
        method: 'POST',
        body: { msisdn: newMsisdn.trim() },
      });
      toast.success(lang === 'ar' ? 'تمت إضافة الرقم' : 'Number added');
      setNewMsisdn('');
      setAddNumberOpen(false);
      setTab('numbers');
      setPage(1);
      await invalidateAll();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  const handleAddSim = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiRequest('/api/v1/admin/inventory/sims', {
        method: 'POST',
        body: { iccid: newIccid.trim(), simType: newSimType },
      });
      toast.success(lang === 'ar' ? 'تمت إضافة الشريحة' : 'SIM added');
      setNewIccid('');
      setAddSimOpen(false);
      setTab('sims');
      setPage(1);
      await invalidateAll();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateLineForCustomer = async () => {
    const defaultBranchId = query.data?.branches[0]?.branchId;
    const maxLines = query.data?.maxLinesPerCustomer ?? 2;
    const selectedCust = query.data?.customers.find((c) => String(c.customerId) === targetCustomerId);
    if (selectedCust && selectedCust.activeLinesCount >= maxLines) {
      toast.error(lang === 'ar' ? 'الحد الأقصى للعميل هو خطان فقط' : 'Maximum 2 lines per customer');
      return;
    }
    if (!targetCustomerId || !custNumberId || !defaultBranchId) return;
    setBusy(true);
    try {
      await apiRequest(`/api/v1/admin/customers/${targetCustomerId}/lines`, {
        method: 'POST',
        body: {
          branchId: defaultBranchId,
          phoneNumberId: Number(custNumberId),
          simId: custSimId ? Number(custSimId) : null,
        },
      });
      toast.success(lang === 'ar' ? 'تم تفعيل الخط والرقم للعميل' : 'Line and number activated for the customer');
      if (selectedCust && selectedCust.activeLinesCount + 1 >= maxLines) {
        setTargetCustomerId('');
      }
      setCustNumberId('');
      setCustSimId('');
      await invalidateAll();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  const handleAssignNumber = async () => {
    if (!lineId || !phoneNumberId) return;
    setBusy(true);
    try {
      await apiRequest('/api/v1/admin/inventory/assign-number', {
        method: 'POST',
        body: { lineId: Number(lineId), phoneNumberId: Number(phoneNumberId) },
      });
      toast.success(lang === 'ar' ? 'تم ربط الرقم' : 'Number linked');
      setPhoneNumberId('');
      await invalidateAll();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  const handleAssignSim = async () => {
    if (!lineId || !simId) return;
    setBusy(true);
    try {
      await apiRequest('/api/v1/admin/inventory/assign-sim', {
        method: 'POST',
        body: { lineId: Number(lineId), simId: Number(simId) },
      });
      toast.success(lang === 'ar' ? 'تم ربط الشريحة' : 'SIM linked');
      setSimId('');
      await invalidateAll();
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  const translateStatus = (s: string) => {
    if (lang !== 'ar') return s;
    const m: Record<string, string> = {
      Available: 'متاح',
      Assigned: 'يعمل',
      Active: 'يعمل',
      Suspended: 'موقوف',
      Reserved: 'متاح',
      Retired: 'موقوف',
      Deactivated: 'ملغاة',
    };
    return m[s] ?? s;
  };

  const generateSampleIccid = () => {
    const suffix = String(Math.floor(100000 + Math.random() * 899999));
    setNewIccid(`8920010000000${suffix}`);
  };

  if (query.isLoading) return <CardListSkeleton rows={4} />;
  if (query.isError || !query.data) return <ErrorState onRetry={() => query.refetch()} />;

  const { unassignedLines, availableNumbers, availableSims, phoneNumbers, simCards, customers } = query.data;
  const maxLines = query.data.maxLinesPerCustomer ?? 2;
  const selectedCustomer = customers.find((c) => String(c.customerId) === targetCustomerId);
  const selectedCustomerAtMax = Boolean(selectedCustomer && selectedCustomer.activeLinesCount >= maxLines);
  const activeMeta = tab === 'numbers' ? query.data.numbersMeta : query.data.simsMeta;

  return (
    <div className="space-y-5">
      {/* Header + Direct Add Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-fluid-h1 font-extrabold text-[var(--text-primary)]">
          {t('admin.inventoryTitle')}
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" size="md" icon="fa-solid fa-plus" onClick={() => setAddNumberOpen(true)}>
            {t('admin.addNumber')}
          </Button>
          <Button variant="outline" size="md" icon="fa-solid fa-sim-card" onClick={() => setAddSimOpen(true)}>
            {t('admin.addSim')}
          </Button>
        </div>
      </div>

      {/* Direct Customer Line Activation + Incomplete Line Completion */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex p-1 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
            <button
              type="button"
              onClick={() => setAssignMode('newCustomerLine')}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-bold transition-colors ${
                assignMode === 'newCustomerLine'
                  ? 'bg-[var(--brand-primary)] text-white'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {lang === 'ar' ? 'تفعيل خط ورقم لعميل' : 'Assign line to customer'}
            </button>
            {unassignedLines.length > 0 ? (
              <button
                type="button"
                onClick={() => setAssignMode('incompleteLine')}
                className={`min-h-[36px] px-3 rounded-lg text-xs font-bold transition-colors ${
                  assignMode === 'incompleteLine'
                    ? 'bg-[var(--brand-primary)] text-white'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {lang === 'ar' ? `خطوط غير مكتملة (${unassignedLines.length})` : `Incomplete (${unassignedLines.length})`}
              </button>
            ) : null}
          </div>
        </div>

        {assignMode === 'newCustomerLine' ? (
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div>
              <label htmlFor="inv-customer" className="block text-xs font-semibold mb-1">
                {lang === 'ar' ? 'العميل' : 'Customer'}
              </label>
              <Select
                id="inv-customer"
                value={targetCustomerId}
                onChange={setTargetCustomerId}
                ariaLabel={lang === 'ar' ? 'اختيار العميل' : 'Select customer'}
                placeholder={lang === 'ar' ? 'اختر العميل...' : 'Select customer...'}
                options={customers.map((c) => {
                  const full = c.activeLinesCount >= maxLines;
                  return {
                    value: String(c.customerId),
                    label: `${c.fullName} (${c.activeLinesCount}/${maxLines}${full ? (lang === 'ar' ? ' مكتمل' : ' full') : ''})`,
                  };
                })}
              />
            </div>

            <div>
              <label htmlFor="inv-cust-num" className="block text-xs font-semibold mb-1">
                {lang === 'ar' ? 'الرقم المتاح' : 'Available number'}
              </label>
              <Select
                id="inv-cust-num"
                value={custNumberId}
                onChange={setCustNumberId}
                ariaLabel={lang === 'ar' ? 'اختيار الرقم' : 'Select number'}
                placeholder={lang === 'ar' ? 'اختر الرقم...' : 'Select number...'}
                options={availableNumbers.map((pn) => ({ value: String(pn.phoneNumberId), label: pn.msisdn }))}
              />
            </div>

            <div>
              <label htmlFor="inv-cust-sim" className="block text-xs font-semibold mb-1">
                {lang === 'ar' ? 'الشريحة (اختياري)' : 'SIM (optional)'}
              </label>
              <Select
                id="inv-cust-sim"
                value={custSimId}
                onChange={setCustSimId}
                ariaLabel={lang === 'ar' ? 'اختيار الشريحة' : 'Select SIM'}
                placeholder={lang === 'ar' ? 'بدون شريحة' : 'None'}
                options={availableSims.map((s) => ({ value: String(s.simId), label: `${s.iccid} (${s.simType})` }))}
              />
            </div>

            <Button
              variant="primary"
              size="md"
              loading={busy}
              disabled={!targetCustomerId || !custNumberId || selectedCustomerAtMax}
              onClick={handleCreateLineForCustomer}
              className="w-full"
            >
              {selectedCustomerAtMax
                ? lang === 'ar'
                  ? 'الحد الأقصى خطان'
                  : 'Max 2 lines'
                : lang === 'ar'
                  ? 'إضافة وتفعيل للعميل'
                  : 'Activate for customer'}
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
            <div>
              <label htmlFor="assign-line" className="block text-xs font-semibold mb-1">
                {lang === 'ar' ? 'الخط' : 'Line'}
              </label>
              <Select
                id="assign-line"
                value={lineId}
                onChange={setLineId}
                ariaLabel={lang === 'ar' ? 'اختيار الخط' : 'Select line'}
                placeholder={lang === 'ar' ? 'اختر الخط...' : 'Select line...'}
                options={unassignedLines.map((l) => {
                  const needsNum = l.numberAssignments.length === 0;
                  const needsSim = l.simAssignments.length === 0;
                  const tag =
                    lang === 'ar'
                      ? needsNum && needsSim
                        ? 'بدون رقم وشريحة'
                        : needsNum
                          ? 'بدون رقم'
                          : 'بدون شريحة'
                      : needsNum && needsSim
                        ? 'No number and SIM'
                        : needsNum
                          ? 'No number'
                          : 'No SIM';
                  return {
                    value: String(l.lineId),
                    label: `#${l.lineId} ${l.customer.fullName} (${tag})`,
                  };
                })}
              />
            </div>

            <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
              <div className="flex-1 min-w-0">
                <label htmlFor="assign-number" className="block text-xs font-semibold mb-1">
                  {lang === 'ar' ? 'رقم متاح' : 'Available number'}
                </label>
                <Select
                  id="assign-number"
                  value={phoneNumberId}
                  onChange={setPhoneNumberId}
                  ariaLabel={lang === 'ar' ? 'اختيار الرقم' : 'Select number'}
                  placeholder={lang === 'ar' ? 'اختر الرقم...' : 'Select number...'}
                  options={availableNumbers.map((pn) => ({ value: String(pn.phoneNumberId), label: pn.msisdn }))}
                />
              </div>
              <Button
                variant="primary"
                size="md"
                loading={busy}
                disabled={!lineId || !phoneNumberId}
                onClick={handleAssignNumber}
                className="w-full sm:w-auto"
              >
                {t('admin.assignNumber')}
              </Button>
            </div>

            <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
              <div className="flex-1 min-w-0">
                <label htmlFor="assign-sim" className="block text-xs font-semibold mb-1">
                  {lang === 'ar' ? 'شريحة متاحة' : 'Available SIM'}
                </label>
                <Select
                  id="assign-sim"
                  value={simId}
                  onChange={setSimId}
                  ariaLabel={lang === 'ar' ? 'اختيار الشريحة' : 'Select SIM'}
                  placeholder={lang === 'ar' ? 'اختر الشريحة...' : 'Select SIM...'}
                  options={availableSims.map((s) => ({ value: String(s.simId), label: `${s.iccid} (${s.simType})` }))}
                />
              </div>
              <Button
                variant="outline"
                size="md"
                loading={busy}
                disabled={!lineId || !simId}
                onClick={handleAssignSim}
                className="w-full sm:w-auto"
              >
                {t('admin.assignSim')}
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Tabbed Inventory List. EVERY number and EVERY SIM has lifecycle
          buttons (suspend / activate / delete), even when it belongs to a
          customer — a warning sheet explains the effect first. */}
      <Card className="space-y-4">
        <DataToolbar
          searchValue={search}
          onSearchChange={(val) => {
            setSearch(val);
            setPage(1);
          }}
          searchPlaceholder={
            tab === 'numbers'
              ? lang === 'ar'
                ? 'بحث برقم الموبايل...'
                : 'Search mobile number...'
              : lang === 'ar'
                ? 'بحث برقم الشريحة (ICCID)...'
                : 'Search ICCID...'
          }
          totalCount={activeMeta.total}
          hasActiveFilters={Boolean(search || statusFilter)}
          onClearFilters={() => {
            setSearch('');
            setStatusFilter('');
            setPage(1);
          }}
          leading={
            <div className="inline-flex p-1 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
              <button
                type="button"
                onClick={() => {
                  setTab('numbers');
                  setPage(1);
                }}
                className={`min-h-[34px] px-4 rounded-lg text-xs font-bold transition-colors ${
                  tab === 'numbers'
                    ? 'bg-[var(--brand-primary)] text-white'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {lang === 'ar' ? 'الأرقام' : 'Numbers'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('sims');
                  setPage(1);
                }}
                className={`min-h-[34px] px-4 rounded-lg text-xs font-bold transition-colors ${
                  tab === 'sims'
                    ? 'bg-[var(--brand-primary)] text-white'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {lang === 'ar' ? 'الشرائح' : 'SIM Cards'}
              </button>
            </div>
          }
          filters={
            <div className="w-40">
              <Select
                value={statusFilter}
                onChange={(v) => {
                  setStatusFilter(v);
                  setPage(1);
                }}
                ariaLabel={lang === 'ar' ? 'تصفية بالحالة' : 'Filter by status'}
                options={[
                  { value: '', label: lang === 'ar' ? 'كل الحالات' : 'All statuses' },
                  { value: 'Available', label: translateStatus('Available') },
                  { value: 'Assigned', label: translateStatus('Assigned') },
                  { value: 'Active', label: translateStatus('Active') },
                  { value: 'Suspended', label: translateStatus('Suspended') },
                  { value: 'Retired', label: translateStatus('Retired') },
                ]}
              />
            </div>
          }
        />

        {tab === 'numbers' ? (
          phoneNumbers.length === 0 ? (
            <EmptyState
              icon="fa-solid fa-phone"
              title={t('common.noResults')}
              description={t('common.noResultsHint')}
              actionLabel={t('common.clearFilters')}
              onAction={() => {
                setSearch('');
                setStatusFilter('');
                setPage(1);
              }}
            />
          ) : (
            <div className="divide-y divide-[var(--border-hairline)]">
              {phoneNumbers.map((pn) => {
                const inUse = pn.assignments.length > 0;
                const lineStatus = inUse ? pn.assignments[0].line.status : undefined;
                const customerName = inUse ? pn.assignments[0].line.customer.fullName : null;
                const canSuspendFree = !inUse && (pn.status === 'Available' || pn.status === 'Reserved');
                const canActivateFree = !inUse && pn.status === 'Retired';
                const canSuspendForCustomer = inUse && lineStatus === 'Active';
                const canActivateForCustomer = inUse && (lineStatus === 'Suspended' || pn.status === 'Retired');
                return (
                  <div key={pn.phoneNumberId} className="py-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-bold tabular-nums text-[var(--text-primary)]">
                        {pn.msisdn}
                      </div>
                      <div className="text-xs text-[var(--text-secondary)] truncate">
                        {customerName
                          ? lang === 'ar'
                            ? `تابع للعميل ${customerName}`
                            : `Belongs to ${customerName}`
                          : lang === 'ar'
                            ? 'غير مرتبط بخط'
                            : 'Unassigned'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <StatusLabel
                        tone={pn.status === 'Available' ? 'success' : pn.status === 'Retired' ? 'warning' : 'info'}
                        label={translateStatus(pn.status)}
                      />
                      {canSuspendFree ? (
                        <Button
                          variant="outline"
                          size="sm"
                          loading={busy}
                          onClick={() =>
                            runMutationAction(
                              () =>
                                apiRequest(`/api/v1/admin/inventory/numbers/${pn.phoneNumberId}/status`, {
                                  method: 'PATCH',
                                  body: { status: 'Retired' },
                                }),
                              lang === 'ar' ? `تم إيقاف الرقم ${pn.msisdn}` : `Number ${pn.msisdn} suspended`,
                            )
                          }
                        >
                          {lang === 'ar' ? 'إيقاف' : 'Suspend'}
                        </Button>
                      ) : null}
                      {canSuspendForCustomer ? (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            setSuspendNumberId({
                              id: pn.phoneNumberId,
                              msisdn: pn.msisdn,
                              customerName: customerName ?? '',
                            })
                          }
                        >
                          {lang === 'ar' ? 'إيقاف' : 'Suspend'}
                        </Button>
                      ) : null}
                      {canActivateFree ? (
                        <Button
                          variant="primary"
                          size="sm"
                          loading={busy}
                          onClick={() =>
                            runMutationAction(
                              () =>
                                apiRequest(`/api/v1/admin/inventory/numbers/${pn.phoneNumberId}/status`, {
                                  method: 'PATCH',
                                  body: { status: 'Available' },
                                }),
                              lang === 'ar' ? `تم تفعيل الرقم ${pn.msisdn}` : `Number ${pn.msisdn} activated`,
                            )
                          }
                        >
                          {lang === 'ar' ? 'تفعيل' : 'Activate'}
                        </Button>
                      ) : null}
                      {canActivateForCustomer ? (
                        <Button
                          variant="primary"
                          size="sm"
                          loading={busy}
                          onClick={() =>
                            runMutationAction(
                              () =>
                                apiRequest(`/api/v1/admin/inventory/numbers/${pn.phoneNumberId}/status`, {
                                  method: 'PATCH',
                                  body: { status: 'Available' },
                                }),
                              lang === 'ar' ? 'تم تفعيل خط العميل ورقمه وشريحته' : 'The customer line number and SIM are working again',
                            )
                          }
                        >
                          {lang === 'ar' ? 'تفعيل' : 'Activate'}
                        </Button>
                      ) : null}
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() =>
                          setDeleteNumberId({ id: pn.phoneNumberId, msisdn: pn.msisdn, customerName })
                        }
                      >
                        {lang === 'ar' ? 'حذف نهائي' : 'Delete permanently'}
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : simCards.length === 0 ? (
          <EmptyState
            icon="fa-solid fa-sim-card"
            title={t('common.noResults')}
            description={t('common.noResultsHint')}
            actionLabel={t('common.clearFilters')}
            onAction={() => {
              setSearch('');
              setStatusFilter('');
              setPage(1);
            }}
          />
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]">
            {simCards.map((sim) => {
              const inUse = sim.assignments.length > 0;
              const lineStatus = inUse ? sim.assignments[0].line.status : undefined;
              const customerName = inUse ? sim.assignments[0].line.customer.fullName : null;
              const canSuspendFree = !inUse && sim.status === 'Available';
              const canActivateFree = !inUse && (sim.status === 'Suspended' || sim.status === 'Retired');
              const canSuspendForCustomer = inUse && lineStatus === 'Active';
              const canActivateForCustomer = inUse && (lineStatus === 'Suspended' || sim.status === 'Suspended');
              return (
                <div key={sim.simId} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-bold tabular-nums text-[var(--text-primary)] truncate">
                      {sim.iccid}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)] truncate">
                      {sim.simType}
                      {customerName
                        ? lang === 'ar'
                          ? ` تابع للعميل ${customerName}`
                          : ` belongs to ${customerName}`
                        : lang === 'ar'
                          ? ' غير مرتبطة بخط'
                          : ' Unassigned'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <StatusLabel
                      tone={sim.status === 'Available' || sim.status === 'Active' ? 'success' : sim.status === 'Retired' || sim.status === 'Suspended' ? 'warning' : 'info'}
                      label={translateStatus(sim.status)}
                    />
                    {canSuspendFree ? (
                      <Button
                        variant="outline"
                        size="sm"
                        loading={busy}
                        onClick={() =>
                          runMutationAction(
                            () =>
                              apiRequest(`/api/v1/admin/inventory/sims/${sim.simId}/status`, {
                                method: 'PATCH',
                                body: { status: 'Suspended' },
                              }),
                            lang === 'ar' ? 'تم إيقاف الشريحة' : 'SIM suspended',
                          )
                        }
                      >
                        {lang === 'ar' ? 'إيقاف' : 'Suspend'}
                      </Button>
                    ) : null}
                    {canSuspendForCustomer ? (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setSuspendSimId({
                            id: sim.simId,
                            iccid: sim.iccid,
                            customerName: customerName ?? '',
                          })
                        }
                      >
                        {lang === 'ar' ? 'إيقاف' : 'Suspend'}
                      </Button>
                    ) : null}
                    {canActivateFree ? (
                      <Button
                        variant="primary"
                        size="sm"
                        loading={busy}
                        onClick={() =>
                          runMutationAction(
                            () =>
                              apiRequest(`/api/v1/admin/inventory/sims/${sim.simId}/status`, {
                                method: 'PATCH',
                                body: { status: 'Available' },
                              }),
                            lang === 'ar' ? 'تم تفعيل الشريحة' : 'SIM activated',
                          )
                        }
                      >
                        {lang === 'ar' ? 'تفعيل' : 'Activate'}
                      </Button>
                    ) : null}
                    {canActivateForCustomer ? (
                      <Button
                        variant="primary"
                        size="sm"
                        loading={busy}
                        onClick={() =>
                          runMutationAction(
                            () =>
                              apiRequest(`/api/v1/admin/inventory/sims/${sim.simId}/status`, {
                                method: 'PATCH',
                                body: { status: 'Available' },
                              }),
                            lang === 'ar' ? 'تم تفعيل خط العميل وشريحته' : 'The customer line and SIM are working again',
                          )
                        }
                      >
                        {lang === 'ar' ? 'تفعيل' : 'Activate'}
                      </Button>
                    ) : null}
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => setDeleteSimId({ id: sim.simId, iccid: sim.iccid, customerName })}
                    >
                      {lang === 'ar' ? 'حذف نهائي' : 'Delete permanently'}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <Pagination
          page={activeMeta.page}
          totalPages={activeMeta.totalPages}
          onPageChange={setPage}
        />
      </Card>

      {/* Add Number Modal */}
      <BottomSheet
        open={addNumberOpen}
        onClose={() => setAddNumberOpen(false)}
        title={t('admin.addNumber')}
      >
        <form onSubmit={handleAddNumber} className="space-y-4">
          <div>
            <label htmlFor="new-msisdn" className="block text-xs font-semibold mb-1.5">
              {lang === 'ar' ? 'رقم الموبايل' : 'Mobile number'}
            </label>
            <input
              id="new-msisdn"
              type="text"
              required
              inputMode="numeric"
              maxLength={11}
              pattern="01[0125][0-9]{7,8}"
              placeholder="01012345678"
              value={newMsisdn}
              onChange={(e) => setNewMsisdn(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm font-bold tabular-nums"
            />
          </div>
          <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full">
            {t('common.save')}
          </Button>
        </form>
      </BottomSheet>

      {/* Add SIM Modal */}
      <BottomSheet
        open={addSimOpen}
        onClose={() => setAddSimOpen(false)}
        title={t('admin.addSim')}
      >
        <form onSubmit={handleAddSim} className="space-y-4">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="new-iccid" className="text-xs font-semibold">
                {lang === 'ar' ? 'رقم الشريحة (ICCID)' : 'SIM ICCID'}
              </label>
              <button
                type="button"
                onClick={generateSampleIccid}
                className="text-xs font-semibold text-[var(--brand-primary)] hover:underline"
              >
                {lang === 'ar' ? 'توليد تلقائي' : 'Auto-generate'}
              </button>
            </div>
            <input
              id="new-iccid"
              type="text"
              required
              inputMode="numeric"
              maxLength={22}
              pattern="[0-9]{15,22}"
              placeholder="8920010000000100999"
              value={newIccid}
              onChange={(e) => setNewIccid(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm font-bold tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1.5">
              {lang === 'ar' ? 'النوع' : 'Type'}
            </label>
            <Select
              value={newSimType}
              onChange={(v) => setNewSimType(v as 'Physical' | 'eSIM')}
              ariaLabel={lang === 'ar' ? 'نوع الشريحة' : 'SIM type'}
              options={[
                { value: 'Physical', label: lang === 'ar' ? 'شريحة عادية (Physical)' : 'Physical' },
                { value: 'eSIM', label: lang === 'ar' ? 'شريحة إلكترونية (eSIM)' : 'eSIM' },
              ]}
            />
          </div>
          <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full">
            {t('common.save')}
          </Button>
        </form>
      </BottomSheet>

      {/* Suspend a number that belongs to a customer: warning first */}
      <BottomSheet
        open={Boolean(suspendNumberId)}
        onClose={() => setSuspendNumberId(null)}
        title={lang === 'ar' ? 'تأكيد إيقاف الرقم' : 'Confirm number suspension'}
      >
        <div className="space-y-4">
          <p className="text-sm text-[var(--text-secondary)]">
            {lang === 'ar'
              ? `الرقم ${suspendNumberId?.msisdn ?? ''} تابع للعميل ${suspendNumberId?.customerName ?? ''}. سيتم إيقاف الرقم وسيتم إيقاف الشريحة التابعة له أيضاً.`
              : `Number ${suspendNumberId?.msisdn ?? ''} belongs to ${suspendNumberId?.customerName ?? ''}. The number will be suspended and its SIM will be suspended too.`}
          </p>
          <div className="flex gap-2">
            <Button
              variant="danger"
              size="lg"
              loading={busy}
              className="flex-1"
              onClick={() => {
                const target = suspendNumberId;
                setSuspendNumberId(null);
                if (!target) return;
                void runMutationAction(
                  () =>
                    apiRequest(`/api/v1/admin/inventory/numbers/${target.id}/status`, {
                      method: 'PATCH',
                      body: { status: 'Retired' },
                    }),
                  lang === 'ar' ? 'تم إيقاف الرقم وتم إيقاف شريحة العميل أيضاً' : 'Number suspended and the customer SIM was suspended too',
                );
              }}
            >
              {lang === 'ar' ? 'إيقاف' : 'Suspend'}
            </Button>
            <Button variant="outline" size="lg" onClick={() => setSuspendNumberId(null)}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      </BottomSheet>

      {/* Suspend a SIM that belongs to a customer: warning first */}
      <BottomSheet
        open={Boolean(suspendSimId)}
        onClose={() => setSuspendSimId(null)}
        title={lang === 'ar' ? 'تأكيد إيقاف الشريحة' : 'Confirm SIM suspension'}
      >
        <div className="space-y-4">
          <p className="text-sm text-[var(--text-secondary)]">
            {lang === 'ar'
              ? `الشريحة ${suspendSimId?.iccid ?? ''} تابعة للعميل ${suspendSimId?.customerName ?? ''}. سيتم إيقاف الشريحة وسيتم إيقاف خط العميل أيضاً.`
              : `SIM ${suspendSimId?.iccid ?? ''} belongs to ${suspendSimId?.customerName ?? ''}. The SIM will be suspended and the customer line will be suspended too.`}
          </p>
          <div className="flex gap-2">
            <Button
              variant="danger"
              size="lg"
              loading={busy}
              className="flex-1"
              onClick={() => {
                const target = suspendSimId;
                setSuspendSimId(null);
                if (!target) return;
                void runMutationAction(
                  () =>
                    apiRequest(`/api/v1/admin/inventory/sims/${target.id}/status`, {
                      method: 'PATCH',
                      body: { status: 'Suspended' },
                    }),
                  lang === 'ar' ? 'تم إيقاف الشريحة وتم إيقاف خط العميل أيضاً' : 'SIM suspended and the customer line was suspended too',
                );
              }}
            >
              {lang === 'ar' ? 'إيقاف' : 'Suspend'}
            </Button>
            <Button variant="outline" size="lg" onClick={() => setSuspendSimId(null)}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      </BottomSheet>

      {/* Permanently delete number confirmation */}
      <BottomSheet
        open={Boolean(deleteNumberId)}
        onClose={() => setDeleteNumberId(null)}
        title={lang === 'ar' ? 'تأكيد الحذف النهائي للرقم' : 'Confirm permanent number deletion'}
      >
        <div className="space-y-4">
          <p className="text-sm text-[var(--text-secondary)]">
            {deleteNumberId?.customerName
              ? lang === 'ar'
                ? `الرقم ${deleteNumberId.msisdn} تابع للعميل ${deleteNumberId.customerName}. سيتم حذف خط العميل ورقمه وشريحته ورصيده نهائياً من قاعدة البيانات وسيبقى العميل باسمه وبياناته الشخصية فقط. لا يمكن التراجع عن هذه العملية.`
                : `Number ${deleteNumberId.msisdn} belongs to ${deleteNumberId.customerName}. The customer line with its number, SIM and balance will be permanently deleted and the customer keeps only their name and personal data. This cannot be undone.`
              : lang === 'ar'
                ? `سيتم حذف الرقم ${deleteNumberId?.msisdn ?? ''} نهائياً من قاعدة البيانات ومن كل الشاشات. لا يمكن التراجع عن هذه العملية.`
                : `Number ${deleteNumberId?.msisdn ?? ''} will be permanently deleted from the database and every screen. This cannot be undone.`}
          </p>
          <div className="flex gap-2">
            <Button
              variant="danger"
              size="lg"
              loading={busy}
              className="flex-1"
              onClick={() => {
                const target = deleteNumberId;
                setDeleteNumberId(null);
                if (!target) return;
                void runMutationAction(
                  () => apiRequest(`/api/v1/admin/inventory/numbers/${target.id}`, { method: 'DELETE' }),
                  target.customerName
                    ? lang === 'ar'
                      ? `تم حذف الرقم ${target.msisdn} وحذف خط العميل نهائياً`
                      : `Number ${target.msisdn} and the customer line were permanently deleted`
                    : lang === 'ar'
                      ? `تم حذف الرقم ${target.msisdn} نهائياً`
                      : `Number ${target.msisdn} permanently deleted`,
                );
              }}
            >
              {lang === 'ar' ? 'حذف نهائي' : 'Delete permanently'}
            </Button>
            <Button variant="outline" size="lg" onClick={() => setDeleteNumberId(null)}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      </BottomSheet>

      {/* Permanently delete SIM confirmation */}
      <BottomSheet
        open={Boolean(deleteSimId)}
        onClose={() => setDeleteSimId(null)}
        title={lang === 'ar' ? 'تأكيد الحذف النهائي للشريحة' : 'Confirm permanent SIM deletion'}
      >
        <div className="space-y-4">
          <p className="text-sm text-[var(--text-secondary)]">
            {deleteSimId?.customerName
              ? lang === 'ar'
                ? `الشريحة ${deleteSimId.iccid} تابعة للعميل ${deleteSimId.customerName}. سيتم حذف خط العميل ورقمه وشريحته ورصيده نهائياً من قاعدة البيانات وسيبقى العميل باسمه وبياناته الشخصية فقط. لا يمكن التراجع عن هذه العملية.`
                : `SIM ${deleteSimId.iccid} belongs to ${deleteSimId.customerName}. The customer line with its number, SIM and balance will be permanently deleted and the customer keeps only their name and personal data. This cannot be undone.`
              : lang === 'ar'
                ? `سيتم حذف الشريحة ${deleteSimId?.iccid ?? ''} نهائياً من قاعدة البيانات ومن كل الشاشات. لا يمكن التراجع عن هذه العملية.`
                : `SIM ${deleteSimId?.iccid ?? ''} will be permanently deleted from the database and every screen. This cannot be undone.`}
          </p>
          <div className="flex gap-2">
            <Button
              variant="danger"
              size="lg"
              loading={busy}
              className="flex-1"
              onClick={() => {
                const target = deleteSimId;
                setDeleteSimId(null);
                if (!target) return;
                void runMutationAction(
                  () => apiRequest(`/api/v1/admin/inventory/sims/${target.id}`, { method: 'DELETE' }),
                  target.customerName
                    ? lang === 'ar'
                      ? 'تم حذف الشريحة وحذف خط العميل نهائياً'
                      : 'SIM and the customer line were permanently deleted'
                    : lang === 'ar'
                      ? 'تم حذف الشريحة نهائياً'
                      : 'SIM permanently deleted',
                );
              }}
            >
              {lang === 'ar' ? 'حذف نهائي' : 'Delete permanently'}
            </Button>
            <Button variant="outline" size="lg" onClick={() => setDeleteSimId(null)}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
