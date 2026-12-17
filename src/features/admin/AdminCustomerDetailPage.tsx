import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { apiRequest, ApiClientError } from '../../lib/apiClient';
import { formatCairoDateTime, formatCurrencyEgp } from '../../lib/format';
import { useTheme } from '../../contexts/ThemeContext';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { ErrorState } from '../../components/ui/ErrorState';
import { CardListSkeleton } from '../../components/ui/Skeleton';
import { StatusLabel } from '../../components/ui/StatusLabel';
import { Select } from '../../components/ui/Select';

interface CustomerDetailResponse {
  customer: {
    customerId: number;
    fullName: string;
    email: string;
    nationalId: string;
    governorate: string;
    city: string;
    address: string;
    status: 'Active' | 'Suspended' | 'Closed';
    createdAt: string;
    contactNumbers: Array<{ contactId: number; contactNumber: string; isPrimary: boolean }>;
  };
  maxLinesPerCustomer?: number;
  activeLinesCount?: number;
  lines: Array<{
    lineId: number;
    status: 'Active' | 'Suspended' | 'Deactivated';
    lineType: string;
    activatedAt: string;
    balancePiasters: number;
    activeNumber: { assignmentId: number; phoneNumberId: number; msisdn: string } | null;
    activeSim: { assignmentId: number; simId: number; iccid: string; simType: string } | null;
    activeSubscription: {
      subscriptionId: number;
      planId: number;
      startDate: string;
      endDate: string;
      status: string;
      /** How the plan was paid: 'Wallet' means the price WAS deducted from
       *  the line balance and can be refunded; 'Cash' means it was a direct
       *  admin activation with nothing deducted. */
      purchasePaymentMethod: 'Cash' | 'Wallet' | null;
      purchaseAmountPiasters: number | null;
      plan: { planId: number; nameAr: string; nameEn: string; price: number };
    } | null;
  }>;
  availablePlans: Array<{
    planId: number;
    planCode: string;
    nameAr: string;
    nameEn: string;
    price: number;
    validityDays: number;
  }>;
  availableNumbers: Array<{ phoneNumberId: number; msisdn: string }>;
  availableSims: Array<{ simId: number; iccid: string; simType: string }>;
  branches: Array<{ branchId: number; branchName: string }>;
  recentTransactions: Array<{
    transactionId: number;
    referenceCode: string;
    transactionType: string;
    amount: number;
    status: string;
    description: string;
    createdAt: string;
  }>;
}

export function AdminCustomerDetailPage() {
  const { customerId } = useParams();
  const { t } = useTranslation();
  const { lang } = useTheme();
  const qc = useQueryClient();

  const [busy, setBusy] = useState(false);

  // Add Line / Number modal
  const [addLineOpen, setAddLineOpen] = useState(false);
  const [newNumberId, setNewNumberId] = useState('');
  const [newSimId, setNewSimId] = useState('');

  // Add / Change Plan modal
  const [planTargetLineId, setPlanTargetLineId] = useState<number | null>(null);
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [planPaymentMethod, setPlanPaymentMethod] = useState<'Cash' | 'Wallet'>('Cash');

  // Top up / Credit Balance modal
  const [balanceLineId, setBalanceLineId] = useState<number | null>(null);
  const [amountEgp, setAmountEgp] = useState('100');
  const [balanceReason, setBalanceReason] = useState('');

  // Terminate (hard-delete) Line confirm modal — merged "delete line & number"
  const [deleteLineId, setDeleteLineId] = useState<number | null>(null);

  // Remove-plan options modal (refund / no refund)
  const [removePlanLineId, setRemovePlanLineId] = useState<number | null>(null);

  // Inline quick link dropdown state per line
  const [linkNumByLine, setLinkNumByLine] = useState<Record<number, string>>({});
  const [linkSimByLine, setLinkSimByLine] = useState<Record<number, string>>({});

  const query = useQuery({
    queryKey: ['admin', 'customer-detail', customerId],
    enabled: Boolean(customerId),
    queryFn: async () => {
      const res = await apiRequest<CustomerDetailResponse>(`/api/v1/admin/customers/${customerId}`);
      return res.data;
    },
  });

  if (query.isLoading) return <CardListSkeleton rows={4} />;
  if (query.isError || !query.data) return <ErrorState onRetry={() => query.refetch()} />;

  const { customer, lines, availablePlans, availableNumbers, availableSims, branches, recentTransactions } = query.data;
  const maxLines = query.data.maxLinesPerCustomer ?? 2;
  const activeLinesCount = query.data.activeLinesCount ?? lines.filter((l) => l.status !== 'Deactivated').length;
  const atMaxLines = activeLinesCount >= maxLines;
  const activeNumbersCount = lines.filter((l) => l.status !== 'Deactivated' && l.activeNumber).length;
  const atMaxNumbers = activeNumbersCount >= maxLines;

  const translateAccountStatus = (s: string) => {
    if (lang !== 'ar') return s;
    if (s === 'Active') return 'نشط';
    if (s === 'Suspended') return 'موقوف';
    return 'مغلق';
  };

  const translateLineStatus = (s: string) => {
    if (lang !== 'ar') return s;
    if (s === 'Active') return 'نشط';
    if (s === 'Suspended') return 'موقوف';
    return 'ملغى';
  };

  const runAction = async (fn: () => Promise<void>, successMsg: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(successMsg);
      await query.refetch();
      // Refresh every admin view (inventory counters, customer lists, transactions…)
      // so cards like "خطوط بانتظار الربط" update immediately after line changes.
      await qc.invalidateQueries({ queryKey: ['admin'] });
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  const handleCustomerStatus = (status: 'Active' | 'Suspended' | 'Closed') =>
    runAction(
      () =>
        apiRequest(`/api/v1/admin/customers/${customer.customerId}/status`, {
          method: 'PATCH',
          body: { status },
        }).then(() => undefined),
      lang === 'ar' ? 'تم تحديث حالة الحساب' : 'Account status updated',
    );

  const handleAddLine = (e: React.FormEvent) => {
    e.preventDefault();
    if (atMaxLines) {
      toast.error(lang === 'ar' ? 'الحد الأقصى للعميل خطان فقط' : 'Maximum 2 lines per customer');
      return;
    }
    if (!newNumberId) return;
    runAction(async () => {
      await apiRequest(`/api/v1/admin/customers/${customer.customerId}/lines`, {
        method: 'POST',
        body: {
          phoneNumberId: Number(newNumberId),
          simId: newSimId ? Number(newSimId) : null,
        },
      });
      setAddLineOpen(false);
      setNewNumberId('');
      setNewSimId('');
    }, lang === 'ar' ? 'تمت إضافة الخط والرقم' : 'Line & number added');
  };

  const handleLineStatus = (lineId: number, status: 'Active' | 'Suspended' | 'Deactivated') =>
    runAction(async () => {
      await apiRequest(`/api/v1/admin/customers/${customer.customerId}/lines/${lineId}/status`, {
        method: 'PATCH',
        body: { status },
      });
      setDeleteLineId(null);
    }, lang === 'ar' ? 'تم تحديث حالة الخط' : 'Line status updated');

  /** Merged hard delete: line + its number + its SIM + its whole balance. */
  const handleDeleteLine = (lineId: number) =>
    runAction(async () => {
      await apiRequest(`/api/v1/admin/customers/${customer.customerId}/lines/${lineId}`, {
        method: 'DELETE',
      });
      setDeleteLineId(null);
    }, lang === 'ar' ? 'تم حذف الخط ورقمه وشريحته ورصيده نهائياً' : 'Line, number, SIM and balance permanently deleted');

  const handleAssignNumber = (lineId: number) => {
    const pnId = linkNumByLine[lineId];
    if (!pnId) return;
    runAction(async () => {
      await apiRequest('/api/v1/admin/inventory/assign-number', {
        method: 'POST',
        body: { lineId, phoneNumberId: Number(pnId) },
      });
      setLinkNumByLine((prev) => ({ ...prev, [lineId]: '' }));
    }, lang === 'ar' ? 'تم ربط الرقم' : 'Number linked');
  };

  const handleAssignSim = (lineId: number) => {
    const sId = linkSimByLine[lineId];
    if (!sId) return;
    runAction(async () => {
      await apiRequest('/api/v1/admin/inventory/assign-sim', {
        method: 'POST',
        body: { lineId, simId: Number(sId) },
      });
      setLinkSimByLine((prev) => ({ ...prev, [lineId]: '' }));
    }, lang === 'ar' ? 'تم ربط الشريحة' : 'SIM linked');
  };

  const handleAssignPlan = (e: React.FormEvent) => {
    e.preventDefault();
    if (!planTargetLineId || !selectedPlanId) return;
    runAction(async () => {
      await apiRequest(
        `/api/v1/admin/customers/${customer.customerId}/lines/${planTargetLineId}/subscription`,
        {
          method: 'POST',
          body: { planId: Number(selectedPlanId), paymentMethod: planPaymentMethod },
        },
      );
      setPlanTargetLineId(null);
      setSelectedPlanId('');
    }, lang === 'ar' ? 'تم تفعيل الباقة' : 'Plan activated');
  };

  /** Remove the active plan — with refunding the deducted amount, or without. */
  const handleRemovePlan = async (lineId: number, refund: boolean) => {
    setBusy(true);
    try {
      const res = await apiRequest<{ refundAmountPiasters: number }>(
        `/api/v1/admin/customers/${customer.customerId}/lines/${lineId}/subscription`,
        { method: 'DELETE', body: { refund } },
      );
      setRemovePlanLineId(null);
      if (refund && res.data.refundAmountPiasters > 0) {
        toast.success(
          lang === 'ar'
            ? `تم إزالة الباقة واسترداد ${formatCurrencyEgp(res.data.refundAmountPiasters, lang)} لرصيد الخط`
            : `Plan removed and ${formatCurrencyEgp(res.data.refundAmountPiasters, lang)} refunded to the line balance`,
        );
      } else {
        toast.success(lang === 'ar' ? 'تم إزالة الباقة بدون استرداد' : 'Plan removed without refund');
      }
      await query.refetch();
      await qc.invalidateQueries({ queryKey: ['admin'] });
    } catch (err) {
      toast.error(err instanceof ApiClientError ? err.message : t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  const handleAdjustBalance = (e: React.FormEvent) => {
    e.preventDefault();
    if (!balanceLineId) return;
    runAction(async () => {
      await apiRequest(
        `/api/v1/admin/customers/${customer.customerId}/lines/${balanceLineId}/balance`,
        {
          method: 'POST',
          body: { amountEgp: Number(amountEgp), reason: balanceReason.trim() || undefined },
        },
      );
      setBalanceLineId(null);
      setBalanceReason('');
    }, lang === 'ar' ? 'تم شحن الرصيد' : 'Balance credited');
  };

  return (
    <div className="space-y-5">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <Link
            to="/admin/customers"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--brand-primary)] hover:underline"
          >
            <i className={lang === 'ar' ? 'fa-solid fa-arrow-right' : 'fa-solid fa-arrow-left'} aria-hidden="true" />
            <span>{t('admin.customersTitle')}</span>
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-fluid-h1 font-extrabold text-[var(--text-primary)]">{customer.fullName}</h1>
            <StatusLabel
              tone={customer.status === 'Active' ? 'success' : 'danger'}
              label={translateAccountStatus(customer.status)}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {customer.status !== 'Active' ? (
            <Button variant="primary" size="sm" loading={busy} onClick={() => handleCustomerStatus('Active')}>
              {lang === 'ar' ? 'تفعيل الحساب' : 'Activate account'}
            </Button>
          ) : (
            <Button variant="outline" size="sm" loading={busy} onClick={() => handleCustomerStatus('Suspended')}>
              {lang === 'ar' ? 'إيقاف الحساب' : 'Suspend account'}
            </Button>
          )}
          <Button
            variant="primary"
            size="sm"
            icon="fa-solid fa-plus"
            disabled={atMaxLines}
            onClick={() => {
              setAddLineOpen(true);
            }}
          >
            {atMaxLines
              ? lang === 'ar'
                ? `الحد الأقصى (${activeLinesCount}/${maxLines})`
                : `Max reached (${activeLinesCount}/${maxLines})`
              : lang === 'ar'
                ? 'إضافة خط / رقم'
                : 'Add line / number'}
          </Button>
        </div>
      </div>

      {/* Customer Info Summary */}
      <Card>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <div className="text-[var(--text-secondary)]">{t('auth.email')}</div>
            <div className="font-semibold text-[var(--text-primary)] mt-0.5 truncate">{customer.email}</div>
          </div>
          <div>
            <div className="text-[var(--text-secondary)]">{lang === 'ar' ? 'الرقم القومي' : 'National ID'}</div>
            <div className="font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">{customer.nationalId}</div>
          </div>
          <div>
            <div className="text-[var(--text-secondary)]">{t('profile.governorate')}</div>
            <div className="font-semibold text-[var(--text-primary)] mt-0.5">
              {customer.governorate} · {customer.city}
            </div>
          </div>
          <div>
            <div className="text-[var(--text-secondary)]">{lang === 'ar' ? 'رقم التواصل' : 'Contact'}</div>
            <div className="font-semibold tabular-nums text-[var(--text-primary)] mt-0.5">
              {customer.contactNumbers[0]?.contactNumber || '-'}
            </div>
          </div>
        </div>
      </Card>

      {/* Lines & Numbers Control Cards */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-fluid-h2 font-bold text-[var(--text-primary)]">
            {lang === 'ar'
              ? `الخطوط والأرقام (${activeLinesCount}/${maxLines})`
              : `Lines & Numbers (${activeLinesCount}/${maxLines})`}
          </h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {lines.map((line) => (
            <Card key={line.lineId} className="space-y-4">
              {/* Line Header */}
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="text-xs text-[var(--text-secondary)]">
                    #{line.lineId}
                  </div>
                  <div className="text-lg font-extrabold tabular-nums text-[var(--text-primary)] mt-0.5">
                    {line.activeNumber ? line.activeNumber.msisdn : lang === 'ar' ? 'بدون رقم' : 'No number'}
                  </div>
                </div>
                <StatusLabel
                  tone={line.status === 'Active' ? 'success' : line.status === 'Suspended' ? 'warning' : 'danger'}
                  label={translateLineStatus(line.status)}
                />
              </div>

              {/* Balance & Credit */}
              <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                <div>
                  <div className="text-[11px] text-[var(--text-secondary)]">{t('portal.balanceLabel')}</div>
                  <div className="text-base font-extrabold tabular-nums text-[var(--brand-primary)]">
                    {formatCurrencyEgp(line.balancePiasters, lang)}
                  </div>
                </div>
                {line.status !== 'Deactivated' ? (
                  <Button
                    variant="outline"
                    size="sm"
                    icon="fa-solid fa-coins"
                    onClick={() => setBalanceLineId(line.lineId)}
                  >
                    {lang === 'ar' ? 'شحن رصيد' : 'Credit'}
                  </Button>
                ) : null}
              </div>

              {/* Number & SIM Pairing */}
              <div className="space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[var(--text-secondary)]">{lang === 'ar' ? 'الشريحة:' : 'SIM:'}</span>
                  <span className="font-mono font-semibold tabular-nums">
                    {line.activeSim
                      ? `${line.activeSim.iccid} (${line.activeSim.simType})`
                      : lang === 'ar'
                        ? 'بدون شريحة'
                        : 'No SIM'}
                  </span>
                </div>

                {line.status !== 'Deactivated' && !line.activeNumber ? (
                  <div className="flex flex-col sm:flex-row gap-2 pt-1">
                    <Select
                      disabled={atMaxNumbers}
                      value={linkNumByLine[line.lineId] || ''}
                      onChange={(v) => setLinkNumByLine((prev) => ({ ...prev, [line.lineId]: v }))}
                      ariaLabel={lang === 'ar' ? 'اختيار رقم' : 'Pick number'}
                      placeholder={
                        atMaxNumbers
                          ? lang === 'ar' ? 'الحد الأقصى رقمان للعميل' : 'Max 2 numbers reached'
                          : lang === 'ar' ? 'اختر رقم متاح...' : 'Pick number...'
                      }
                      options={availableNumbers.map((n) => ({ value: String(n.phoneNumberId), label: n.msisdn }))}
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      loading={busy}
                      disabled={atMaxNumbers || !linkNumByLine[line.lineId]}
                      onClick={() => handleAssignNumber(line.lineId)}
                    >
                      {t('admin.assignNumber')}
                    </Button>
                  </div>
                ) : null}

                {line.status !== 'Deactivated' && !line.activeSim ? (
                  <div className="flex flex-col sm:flex-row gap-2 pt-1">
                    <Select
                      value={linkSimByLine[line.lineId] || ''}
                      onChange={(v) => setLinkSimByLine((prev) => ({ ...prev, [line.lineId]: v }))}
                      ariaLabel={lang === 'ar' ? 'اختيار شريحة' : 'Pick SIM'}
                      placeholder={lang === 'ar' ? 'اختر شريحة متاحة...' : 'Pick SIM...'}
                      options={availableSims.map((s) => ({ value: String(s.simId), label: `${s.iccid} (${s.simType})` }))}
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      loading={busy}
                      disabled={!linkSimByLine[line.lineId]}
                      onClick={() => handleAssignSim(line.lineId)}
                    >
                      {t('admin.assignSim')}
                    </Button>
                  </div>
                ) : null}
              </div>

              {/* Active Plan Control */}
              <div className="p-3 rounded-xl bg-[var(--bg-surface-muted)] border border-[var(--border-hairline)] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--text-secondary)]">
                    {lang === 'ar' ? 'الباقة الحالية' : 'Current Plan'}
                  </span>
                  {line.activeSubscription ? (
                    <span className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                      {t('portal.validUntil', { date: formatCairoDateTime(line.activeSubscription.endDate, lang) })}
                    </span>
                  ) : null}
                </div>

                {line.activeSubscription ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-bold text-sm text-[var(--text-primary)]">
                      {lang === 'ar' ? line.activeSubscription.plan.nameAr : line.activeSubscription.plan.nameEn}
                    </div>
                    {line.status !== 'Deactivated' ? (
                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setPlanTargetLineId(line.lineId);
                            setSelectedPlanId(String(availablePlans[0]?.planId || ''));
                          }}
                        >
                          {lang === 'ar' ? 'تغيير' : 'Change'}
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => setRemovePlanLineId(line.lineId)}
                        >
                          {lang === 'ar' ? 'إزالة الباقة' : 'Remove plan'}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-[var(--text-secondary)]">{t('portal.noActivePlan')}</span>
                    {line.status === 'Active' ? (
                      <Button
                        variant="primary"
                        size="sm"
                        icon="fa-solid fa-plus"
                        onClick={() => {
                          setPlanTargetLineId(line.lineId);
                          setSelectedPlanId(String(availablePlans[0]?.planId || ''));
                        }}
                      >
                        {lang === 'ar' ? 'إضافة باقة' : 'Add plan'}
                      </Button>
                    ) : null}
                  </div>
                )}
              </div>

              {/* Line / Number Lifecycle Controls — ONE merged delete button
                  for the line + its number (plus SIM, balance, transactions) */}
              {line.status !== 'Deactivated' ? (
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[var(--border-hairline)]">
                  {line.status === 'Active' ? (
                    <Button
                      variant="outline"
                      size="sm"
                      loading={busy}
                      onClick={() => handleLineStatus(line.lineId, 'Suspended')}
                    >
                      {lang === 'ar' ? 'إيقاف الخط' : 'Suspend line'}
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      loading={busy}
                      onClick={() => handleLineStatus(line.lineId, 'Active')}
                    >
                      {lang === 'ar' ? 'تفعيل الخط' : 'Activate line'}
                    </Button>
                  )}

                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => setDeleteLineId(line.lineId)}
                  >
                    {lang === 'ar' ? 'حذف الخط والرقم' : 'Delete line & number'}
                  </Button>
                </div>
              ) : null}
            </Card>
          ))}
        </div>
      </div>

      {/* Recent Transactions */}
      {recentTransactions.length > 0 ? (
        <Card className="space-y-3">
          <h2 className="text-fluid-h2 font-bold">{t('portal.recentTransactions')}</h2>
          <div className="divide-y divide-[var(--border-hairline)]">
            {recentTransactions.map((tx) => (
              <div key={tx.transactionId} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-[var(--text-primary)] truncate">{tx.description}</div>
                  <div className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                    {tx.referenceCode} · {formatCairoDateTime(tx.createdAt, lang)}
                  </div>
                </div>
                <div className="text-end shrink-0">
                  <div className="font-bold tabular-nums">{formatCurrencyEgp(tx.amount, lang)}</div>
                  <StatusLabel
                    tone={tx.status === 'Completed' ? 'success' : tx.status === 'Pending' ? 'warning' : 'danger'}
                    label={t(`transactions.status.${tx.status}`, { defaultValue: tx.status })}
                  />
                </div>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {/* Add New Line & Number Sheet */}
      <BottomSheet
        open={addLineOpen}
        onClose={() => setAddLineOpen(false)}
        title={lang === 'ar' ? 'إضافة خط ورقم جديد للعميل' : 'Add line & number'}
      >
        <form onSubmit={handleAddLine} className="space-y-4">
          <div>
            <label htmlFor="line-number" className="block text-xs font-semibold mb-1.5">
              {lang === 'ar' ? 'الرقم المتاح' : 'Available number'}
            </label>
            <Select
              value={newNumberId}
              onChange={setNewNumberId}
              ariaLabel={lang === 'ar' ? 'اختيار الرقم' : 'Select number'}
              placeholder={lang === 'ar' ? 'اختر الرقم...' : 'Select number...'}
              options={availableNumbers.map((n) => ({ value: String(n.phoneNumberId), label: n.msisdn }))}
            />
          </div>
          <div>
            <label htmlFor="line-sim" className="block text-xs font-semibold mb-1.5">
              {lang === 'ar' ? 'الشريحة (اختياري)' : 'SIM Card (optional)'}
            </label>
            <Select
              value={newSimId}
              onChange={setNewSimId}
              ariaLabel={lang === 'ar' ? 'اختيار الشريحة' : 'Select SIM'}
              placeholder={lang === 'ar' ? 'بدون شريحة الآن' : 'None for now'}
              options={availableSims.map((s) => ({ value: String(s.simId), label: `${s.iccid} (${s.simType})` }))}
            />
          </div>
          <Button type="submit" variant="primary" size="lg" loading={busy} disabled={atMaxLines} className="w-full">
            {atMaxLines ? (lang === 'ar' ? 'الحد الأقصى خطان' : 'Max 2 lines') : t('common.save')}
          </Button>
        </form>
      </BottomSheet>

      {/* Add / Change Plan Sheet */}
      <BottomSheet
        open={Boolean(planTargetLineId)}
        onClose={() => setPlanTargetLineId(null)}
        title={lang === 'ar' ? 'تفعيل باقة للخط' : 'Activate plan'}
      >
        <form onSubmit={handleAssignPlan} className="space-y-4">
          <div>
            <label htmlFor="select-plan" className="block text-xs font-semibold mb-1.5">
              {lang === 'ar' ? 'الباقة' : 'Plan'}
            </label>
            <Select
              value={selectedPlanId}
              onChange={setSelectedPlanId}
              ariaLabel={lang === 'ar' ? 'اختيار الباقة' : 'Select plan'}
              placeholder={lang === 'ar' ? 'اختر الباقة...' : 'Select plan...'}
              options={availablePlans.map((pl) => ({
                value: String(pl.planId),
                label: `${pl.nameAr} · ${formatCurrencyEgp(pl.price, lang)}`,
              }))}
            />
          </div>
          <div>
            <label htmlFor="plan-pay-method" className="block text-xs font-semibold mb-1.5">
              {lang === 'ar' ? 'طريقة التفعيل' : 'Billing mode'}
            </label>
            <Select
              value={planPaymentMethod}
              onChange={(v) => setPlanPaymentMethod(v as 'Cash' | 'Wallet')}
              ariaLabel={lang === 'ar' ? 'طريقة التفعيل' : 'Billing mode'}
              options={[
                { value: 'Cash', label: lang === 'ar' ? 'تفعيل إداري مباشر (بدون خصم من الرصيد)' : 'Direct activation' },
                { value: 'Wallet', label: lang === 'ar' ? 'خصم من رصيد الخط' : 'Deduct from line balance' },
              ]}
            />
          </div>
          <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full">
            {t('common.confirm')}
          </Button>
        </form>
      </BottomSheet>

      {/* Credit Balance Sheet */}
      <BottomSheet
        open={Boolean(balanceLineId)}
        onClose={() => setBalanceLineId(null)}
        title={lang === 'ar' ? 'شحن رصيد للخط' : 'Credit line balance'}
      >
        <form onSubmit={handleAdjustBalance} className="space-y-4">
          <div>
            <label htmlFor="credit-amount" className="block text-xs font-semibold mb-1.5">
              {lang === 'ar' ? 'المبلغ (ج.م)' : 'Amount (EGP)'}
            </label>
            <input
              id="credit-amount"
              type="number"
              required
              min={5}
              max={5000}
              step="1"
              value={amountEgp}
              onChange={(e) => setAmountEgp(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm font-bold tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="credit-reason" className="block text-xs font-semibold mb-1.5">
              {lang === 'ar' ? 'ملاحظة (اختياري)' : 'Note (optional)'}
            </label>
            <input
              id="credit-reason"
              type="text"
              maxLength={160}
              value={balanceReason}
              onChange={(e) => setBalanceReason(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-sm"
            />
          </div>
          <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full">
            {t('common.confirm')}
          </Button>
        </form>
      </BottomSheet>

      {/* Remove Plan Options Sheet: refund or no refund */}
      <BottomSheet
        open={Boolean(removePlanLineId)}
        onClose={() => setRemovePlanLineId(null)}
        title={lang === 'ar' ? 'إزالة الباقة' : 'Remove plan'}
      >
        {(() => {
          const targetLine = lines.find((l) => l.lineId === removePlanLineId);
          const sub = targetLine?.activeSubscription ?? null;
          const refundable = sub?.purchasePaymentMethod === 'Wallet' && (sub?.purchaseAmountPiasters ?? 0) > 0;
          return (
            <div className="space-y-4">
              <p className="text-sm text-[var(--text-secondary)]">
                {lang === 'ar'
                  ? `اختر طريقة إزالة باقة «${sub ? (lang === 'ar' ? sub.plan.nameAr : sub.plan.nameEn) : ''}» من الخط:`
                  : `Choose how to remove the plan from this line:`}
              </p>

              <div className="space-y-2">
                <button
                  type="button"
                  disabled={!refundable || busy}
                  onClick={() => removePlanLineId && handleRemovePlan(removePlanLineId, true)}
                  className={`w-full text-start rounded-xl border p-3.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                    refundable
                      ? 'border-[var(--status-success)]/40 bg-[var(--status-success)]/5 hover:bg-[var(--status-success)]/10'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)]'
                  }`}
                >
                  <div className="flex items-center gap-2 text-sm font-bold text-[var(--status-success)]">
                    <i className="fa-solid fa-rotate-left" aria-hidden="true" />
                    {lang === 'ar' ? 'إزالة مع استرداد الرصيد' : 'Remove & refund balance'}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] mt-1">
                    {refundable
                      ? lang === 'ar'
                        ? `سيتم إرجاع المبلغ المخصوم من رصيد الخط (${formatCurrencyEgp(sub?.purchaseAmountPiasters ?? 0, lang)}) كعملية شحن موثقة`
                        : `The deducted amount (${formatCurrencyEgp(sub?.purchaseAmountPiasters ?? 0, lang)}) will be credited back to the line balance`
                      : lang === 'ar'
                        ? 'الباقة دي اتفعلت بدون خصم من الرصيد ومفيش مبلغ يترجع للعميل'
                        : 'This plan was a direct activation so no amount was deducted and there is nothing to refund'}
                  </div>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => removePlanLineId && handleRemovePlan(removePlanLineId, false)}
                  className="w-full text-start rounded-xl border p-3.5 transition-colors border-[var(--status-danger)]/40 bg-[var(--status-danger)]/5 hover:bg-[var(--status-danger)]/10 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <div className="flex items-center gap-2 text-sm font-bold text-[var(--status-danger)]">
                    <i className="fa-solid fa-ban" aria-hidden="true" />
                    {lang === 'ar' ? 'إزالة بدون استرداد' : 'Remove without refund'}
                  </div>
                  <div className="text-xs text-[var(--text-secondary)] mt-1">
                    {lang === 'ar'
                      ? 'يتم إلغاء الباقة فقط والرصيد يفضل زي ما هو بدون أي استرداد'
                      : 'Only the plan is cancelled and the balance stays as-is with no refund'}
                  </div>
                </button>
              </div>

              <Button variant="outline" size="lg" className="w-full" onClick={() => setRemovePlanLineId(null)}>
                {t('common.cancel')}
              </Button>
            </div>
          );
        })()}
      </BottomSheet>

      {/* Merged Delete Line & Number Confirmation Sheet */}
      <BottomSheet
        open={Boolean(deleteLineId)}
        onClose={() => setDeleteLineId(null)}
        title={lang === 'ar' ? 'تأكيد حذف الخط والرقم' : 'Confirm line & number deletion'}
      >
        <div className="space-y-4">
          <p className="text-sm text-[var(--text-secondary)]">
            {lang === 'ar'
              ? 'سيتم حذف الخط ورقمه وشريحته ورصيده وكل معاملاته واشتراكاته نهائياً من قاعدة البيانات ويحذف الرقم والشريحة من المخزون أيضاً. سيبقى العميل باسمه وبياناته الشخصية فقط كأنه جديد في المنصة.'
              : 'The line, its number, its SIM, its balance, transactions and subscriptions are permanently deleted from the database and the number and SIM are removed from inventory too. The customer keeps only their name and personal data, like a brand-new user.'}
          </p>
          <div className="flex gap-2">
            <Button
              variant="danger"
              size="lg"
              loading={busy}
              className="flex-1"
              onClick={() => deleteLineId && handleDeleteLine(deleteLineId)}
            >
              {lang === 'ar' ? 'حذف نهائي' : 'Delete permanently'}
            </Button>
            <Button variant="outline" size="lg" onClick={() => setDeleteLineId(null)}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
