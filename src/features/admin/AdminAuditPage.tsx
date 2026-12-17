import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiRequest } from '../../lib/apiClient';
import { formatCairoDateTime, formatCurrencyEgp } from '../../lib/format';
import { useTheme } from '../../contexts/ThemeContext';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { Card } from '../../components/ui/Card';
import { DataToolbar } from '../../components/ui/DataToolbar';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Pagination } from '../../components/ui/Pagination';
import { CardListSkeleton } from '../../components/ui/Skeleton';
import { StatusLabel } from '../../components/ui/StatusLabel';
import { Select } from '../../components/ui/Select';

interface AuditRow {
  auditId: number;
  actorType: string;
  actorId: number | null;
  actorName: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  beforeSummary: unknown;
  afterSummary: unknown;
  createdAt: string;
}

const ACTION_MAP: Record<string, { ar: string; en: string; tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral' }> = {
  SEED_DATABASE: { ar: 'تهيئة النظام', en: 'System initialized', tone: 'neutral' },
  LOGIN_SUCCESS: { ar: 'تسجيل دخول', en: 'Sign in', tone: 'success' },
  LOGIN_FAILED: { ar: 'دخول غير ناجح', en: 'Failed sign in', tone: 'warning' },
  LOGIN_LOCKED_REJECTED: { ar: 'محاولة دخول لحساب مقيد', en: 'Locked sign in blocked', tone: 'danger' },
  ACCOUNT_TEMP_LOCKED: { ar: 'تقييد مؤقت للحساب', en: 'Account temporarily locked', tone: 'danger' },
  SESSION_LIMIT_EVICTED: { ar: 'إنهاء جلسة قديمة', en: 'Old session closed', tone: 'neutral' },
  REFRESH_TOKEN_REUSE_DETECTED: { ar: 'تنبيه أمان جلسة', en: 'Session alert', tone: 'danger' },
  LOGOUT: { ar: 'تسجيل خروج', en: 'Sign out', tone: 'neutral' },
  CHECKOUT_INITIATED: { ar: 'بدء عملية دفع', en: 'Payment started', tone: 'info' },
  NILEPAY_CHARGE_COMPLETED: { ar: 'اكتمال الدفع', en: 'Payment completed', tone: 'success' },
  NILEPAY_CHARGE_FAILED: { ar: 'فشل الدفع', en: 'Payment failed', tone: 'danger' },
  NILEPAY_CHARGE_PENDING: { ar: 'دفع معلق', en: 'Payment pending', tone: 'warning' },
  NILEPAY_USER_CANCELLED: { ar: 'إلغاء الدفع', en: 'Payment cancelled', tone: 'neutral' },
  PLAN_PURCHASED_WALLET: { ar: 'شراء باقة بالرصيد', en: 'Wallet plan purchase', tone: 'success' },
  CUSTOMER_STATUS_UPDATED: { ar: 'تغيير حالة عميل', en: 'Customer status changed', tone: 'warning' },
  CUSTOMER_LINE_CREATED: { ar: 'إضافة خط للعميل', en: 'Line added for customer', tone: 'success' },
  LINE_STATUS_UPDATED: { ar: 'تغيير حالة خط', en: 'Line status changed', tone: 'warning' },
  NUMBER_UNASSIGNED: { ar: 'فك ربط رقم', en: 'Number released', tone: 'info' },
  ADMIN_SUBSCRIPTION_ADDED: { ar: 'تفعيل باقة للعميل', en: 'Plan activated for customer', tone: 'success' },
  ADMIN_SUBSCRIPTION_CANCELLED: { ar: 'إلغاء باقة عميل', en: 'Customer plan cancelled', tone: 'warning' },
  SUBSCRIPTION_CANCELLED_NO_REFUND: { ar: 'سحب باقة بدون إعادة المال', en: 'Plan withdrawn (no refund)', tone: 'warning' },
  ADMIN_BALANCE_ADJUSTED: { ar: 'شحن رصيد إداري', en: 'Admin balance credit', tone: 'success' },
  NUMBER_ASSIGNED: { ar: 'تعيين رقم', en: 'Number assigned', tone: 'info' },
  SIM_ASSIGNED: { ar: 'تعيين شريحة', en: 'SIM assigned', tone: 'info' },
  PHONE_NUMBER_CREATED: { ar: 'إضافة رقم', en: 'Number added', tone: 'success' },
  SIM_CARD_CREATED: { ar: 'إضافة شريحة', en: 'SIM added', tone: 'success' },
  PLAN_CREATED: { ar: 'إضافة باقة', en: 'Plan created', tone: 'success' },
  PLAN_UPDATED: { ar: 'تحديث باقة', en: 'Plan updated', tone: 'info' },
  PLAN_DELETED: { ar: 'حذف باقة', en: 'Plan deleted', tone: 'danger' },
  TICKET_CREATED_BY_CUSTOMER: { ar: 'تذكرة جديدة من عميل', en: 'New customer ticket', tone: 'warning' },
  REFUND_ISSUED: { ar: 'استرداد مالي', en: 'Refund issued', tone: 'warning' },
  TICKET_UPDATED: { ar: 'تحديث تذكرة', en: 'Ticket updated', tone: 'info' },
  UNAUTHORIZED_ACCESS_DENIED: { ar: 'منع وصول غير مصرح', en: 'Access denied', tone: 'danger' },
  CSRF_VALIDATION_FAILED: { ar: 'تحقق أمان مرفوض', en: 'Security check failed', tone: 'warning' },
  RATE_LIMIT_EXCEEDED: { ar: 'تجاوز حد الطلبات', en: 'Rate limit reached', tone: 'warning' },
};

const FIELD_LABELS: Record<string, { ar: string; en: string }> = {
  status: { ar: 'الحالة', en: 'Status' },
  price: { ar: 'السعر', en: 'Price' },
  amount: { ar: 'المبلغ', en: 'Amount' },
  reason: { ar: 'السبب', en: 'Reason' },
  planCode: { ar: 'كود الباقة', en: 'Plan' },
  planName: { ar: 'الباقة', en: 'Plan' },
  planId: { ar: 'رقم الباقة', en: 'Plan' },
  category: { ar: 'النوع', en: 'Category' },
  subject: { ar: 'العنوان', en: 'Title' },
  purpose: { ar: 'الغرض', en: 'Purpose' },
  coverage: { ar: 'التغطية', en: 'Coverage' },
  version: { ar: 'الإصدار', en: 'Version' },
  msisdn: { ar: 'الرقم', en: 'Number' },
  iccid: { ar: 'الشريحة', en: 'SIM' },
  simType: { ar: 'النوع', en: 'Type' },
  unitsUsed: { ar: 'الوحدات', en: 'Units' },
  role: { ar: 'الدور', en: 'Role' },
  assignedEmployeeId: { ar: 'الموظف', en: 'Agent' },
  customerId: { ar: 'رقم العميل', en: 'Customer' },
  lineId: { ar: 'رقم الخط', en: 'Line' },
  referenceCode: { ar: 'المرجع', en: 'Ref' },
  refundedSubscribers: { ar: 'المشتركون المسترَد لهم', en: 'Refunded subscribers' },
  refundedTotal: { ar: 'إجمالي المسترد', en: 'Total refunded' },
  amountKept: { ar: 'المبلغ المحتجز', en: 'Amount kept' },
  subscriptionId: { ar: 'رقم الاشتراك', en: 'Subscription' },
  originalTransactionId: { ar: 'المعاملة الأصلية', en: 'Original transaction' },
};

const VALUE_LABELS: Record<string, { ar: string; en: string }> = {
  Active: { ar: 'نشط', en: 'Active' },
  Suspended: { ar: 'موقوف', en: 'Suspended' },
  Terminated: { ar: 'ملغى', en: 'Terminated' },
  Deactivated: { ar: 'ملغاة', en: 'Deactivated' },
  Reversed: { ar: 'معكوسة', en: 'Reversed' },
  Recharge: { ar: 'شحن رصيد', en: 'Top-up' },
  Top_Up: { ar: 'شحن رصيد', en: 'Top-up' },
  Plan_Purchase: { ar: 'شراء باقة', en: 'Plan purchase' },
  Usage_Debit: { ar: 'خصم استهلاك', en: 'Usage debit' },
  Basic: { ar: 'أساسية', en: 'Basic' },
  AddOn: { ar: 'إضافية', en: 'Add-on' },
  Domestic: { ar: 'محلية', en: 'Domestic' },
  International: { ar: 'دولية', en: 'International' },
  Expired: { ar: 'منتهية', en: 'Expired' },
  Closed: { ar: 'مغلق', en: 'Closed' },
  Open: { ar: 'مفتوحة', en: 'Open' },
  In_Progress: { ar: 'قيد المتابعة', en: 'In progress' },
  Resolved: { ar: 'محلولة', en: 'Resolved' },
  Completed: { ar: 'مكتملة', en: 'Completed' },
  Failed: { ar: 'فاشلة', en: 'Failed' },
  Pending: { ar: 'معلقة', en: 'Pending' },
  USER_CANCELLED: { ar: 'إلغاء بواسطة المستخدم', en: 'Cancelled by user' },
  ADMIN: { ar: 'مدير', en: 'Admin' },
  CUSTOMER: { ar: 'عميل', en: 'Customer' },
  AGENT: { ar: 'موظف', en: 'Agent' },
  Billing: { ar: 'الرصيد', en: 'Billing' },
  Network: { ar: 'الشبكة', en: 'Network' },
  SIM: { ar: 'الشريحة', en: 'SIM' },
  Plan: { ar: 'الباقات', en: 'Plan' },
  Custom: { ar: 'مخصص', en: 'Custom' },
  missing_or_length_mismatch: { ar: 'جلسة غير مكتملة', en: 'Incomplete session' },
  mismatch: { ar: 'عدم تطابق الجلسة', en: 'Session mismatch' },
  missing_header: { ar: 'طلب غير مكتمل', en: 'Incomplete request' },
};

function formatActor(actorType: string, actorId: number | null, actorName: string | null, lang: string): string {
  if (actorName) return actorName;
  const base =
    actorType === 'CUSTOMER'
      ? lang === 'ar'
        ? 'عميل'
        : 'Customer'
      : actorType === 'EMPLOYEE'
        ? lang === 'ar'
          ? 'موظف'
          : 'Staff'
        : lang === 'ar'
          ? 'النظام'
          : 'System';
  return actorId ? `${base} #${actorId}` : base;
}

function formatEntity(entityType: string, entityId: string | null, lang: string): string {
  const map: Record<string, { ar: string; en: string }> = {
    SYSTEM: { ar: 'النظام', en: 'System' },
    AUTH: { ar: 'الجلسة', en: 'Session' },
    ROUTE: { ar: 'صفحة محمية', en: 'Protected route' },
    CUSTOMER: { ar: 'عميل', en: 'Customer' },
    EMPLOYEE: { ar: 'موظف', en: 'Staff' },
    PLAN: { ar: 'باقة', en: 'Plan' },
    TRANSACTION: { ar: 'معاملة', en: 'Transaction' },
    SUPPORT_TICKET: { ar: 'تذكرة', en: 'Ticket' },
    TICKET: { ar: 'تذكرة', en: 'Ticket' },
    MOBILE_LINE: { ar: 'خط', en: 'Line' },
    PHONE_NUMBER: { ar: 'رقم', en: 'Number' },
    SIM_CARD: { ar: 'شريحة', en: 'SIM' },
    NUMBER_ASSIGNMENT: { ar: 'تعيين رقم', en: 'Number link' },
    SIM_ASSIGNMENT: { ar: 'تعيين شريحة', en: 'SIM link' },
    SUBSCRIPTION: { ar: 'اشتراك', en: 'Subscription' },
    USAGE_RECORD: { ar: 'استهلاك', en: 'Usage' },
  };
  const label = map[entityType]?.[lang === 'ar' ? 'ar' : 'en'] ?? entityType;
  return entityId ? `${label} #${entityId}` : label;
}

function formatDetails(raw: unknown, lang: string): string {
  if (raw === null || raw === undefined || raw === '') return '-';

  // The API may deliver the summary as a JSON string OR an already-parsed
  // object (and legacy rows may hold numbers/booleans) - normalise first.
  let obj: Record<string, unknown> | null = null;
  let text = '';
  if (typeof raw === 'string') {
    text = raw.trim();
    if (!text.startsWith('{')) return text;
    try {
      obj = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return text;
    }
  } else if (typeof raw === 'object') {
    obj = raw as Record<string, unknown>;
  } else {
    return String(raw);
  }
  if (!obj || Array.isArray(obj)) return typeof raw === 'string' ? text : '-';

  try {
    const parts: string[] = [];
    for (const [k, v] of Object.entries(obj)) {
      if (v === null || v === undefined || v === '') continue;
      if (k === 'ip' || k === 'familyId' || k === 'tokenHash') continue;
      const label = FIELD_LABELS[k]?.[lang === 'ar' ? 'ar' : 'en'];
      if (!label) continue;

      let displayVal = typeof v === 'object' ? JSON.stringify(v) : String(v);
      if ((k === 'price' || k === 'amount') && typeof v === 'number') {
        displayVal = formatCurrencyEgp(v, lang);
      } else if (VALUE_LABELS[displayVal]) {
        displayVal = VALUE_LABELS[displayVal][lang === 'ar' ? 'ar' : 'en'];
      }
      parts.push(`${label}: ${displayVal}`);
    }
    return parts.length > 0 ? parts.slice(0, 3).join(' · ') : '-';
  } catch {
    return '-';
  }
}

export function AdminAuditPage() {
  const { t } = useTranslation();
  const { lang } = useTheme();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 200);
  const [actorType, setActorType] = useState('');
  const [action, setAction] = useState('');
  const [group, setGroup] = useState('business');

  const query = useQuery({
    queryKey: ['admin', 'audit', page, debouncedSearch, actorType, action, group],
    queryFn: async () => {
      const sp = new URLSearchParams({ page: String(page), limit: '25' });
      if (debouncedSearch.trim()) sp.set('search', debouncedSearch.trim());
      if (actorType) sp.set('actorType', actorType);
      if (action) sp.set('action', action);
      if (group) sp.set('group', group);
      const res = await apiRequest<AuditRow[]>(`/api/v1/admin/audit-logs?${sp.toString()}`);
      return { items: res.data, meta: res.meta as { page: number; totalPages: number; total: number } };
    },
  });

  const clearFilters = () => {
    setSearch('');
    setActorType('');
    setAction('');
    setGroup('business');
    setPage(1);
  };

  return (
    <div className="space-y-5">
      <h1 className="text-fluid-h1 font-extrabold text-[var(--text-primary)]">{t('admin.auditTitle')}</h1>

      <Card className="space-y-4">
        <DataToolbar
          searchValue={search}
          onSearchChange={(val) => {
            setSearch(val);
            setPage(1);
          }}
          searchPlaceholder={
            lang === 'ar' ? 'بحث بالرقم، العملية، أو التفاصيل...' : 'Search ID, action, or details...'
          }
          totalCount={query.data?.meta.total}
          hasActiveFilters={Boolean(search || actorType || action || group !== 'business')}
          onClearFilters={clearFilters}
          filters={
            <>
              <div className="w-40">
                <Select
                  value={group}
                  onChange={(v) => {
                    setGroup(v);
                    setPage(1);
                  }}
                  ariaLabel={lang === 'ar' ? 'تصفية بالنوع' : 'Filter by group'}
                  options={[
                    { value: 'business', label: lang === 'ar' ? 'الأحداث المهمة' : 'Business events' },
                    { value: 'security', label: lang === 'ar' ? 'الدخول والجلسات' : 'Sign-in & sessions' },
                    { value: '', label: lang === 'ar' ? 'كل الأحداث' : 'All events' },
                  ]}
                />
              </div>
              <div className="w-36">
                <Select
                  value={actorType}
                  onChange={(v) => {
                    setActorType(v);
                    setPage(1);
                  }}
                  ariaLabel={lang === 'ar' ? 'تصفية بالمنفذ' : 'Filter by actor'}
                  options={[
                    { value: '', label: lang === 'ar' ? 'كل المنفذين' : 'All actors' },
                    { value: 'CUSTOMER', label: lang === 'ar' ? 'العملاء' : 'Customers' },
                    { value: 'EMPLOYEE', label: lang === 'ar' ? 'الموظفون' : 'Staff' },
                    { value: 'SYSTEM', label: lang === 'ar' ? 'النظام' : 'System' },
                  ]}
                />
              </div>
              <div className="w-44">
                <Select
                  value={action}
                  onChange={(v) => {
                    setAction(v);
                    setPage(1);
                  }}
                  ariaLabel={lang === 'ar' ? 'تصفية بالإجراء' : 'Filter by action'}
                  options={[
                    { value: '', label: lang === 'ar' ? 'كل الإجراءات' : 'All actions' },
                    ...Object.entries(ACTION_MAP).map(([key, meta]) => ({
                      value: key,
                      label: lang === 'ar' ? meta.ar : meta.en,
                    })),
                  ]}
                />
              </div>
            </>
          }
        />

        {query.isLoading ? (
          <CardListSkeleton rows={5} />
        ) : query.isError || !query.data ? (
          <ErrorState onRetry={() => query.refetch()} />
        ) : query.data.items.length === 0 ? (
          <EmptyState
            title={t('common.noResults')}
            description={t('common.noResultsHint')}
            actionLabel={t('common.clearFilters')}
            onAction={clearFilters}
          />
        ) : (
          <>
            {/* Mobile readable list (< 768px) */}
            <div className="md:hidden divide-y divide-[var(--border-hairline)]">
              {query.data.items.map((row) => {
                const actionMeta = ACTION_MAP[row.action];
                const actionLabel = actionMeta
                  ? lang === 'ar'
                    ? actionMeta.ar
                    : actionMeta.en
                  : row.action.replace(/_/g, ' ');
                return (
                  <div key={row.auditId} className="py-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <StatusLabel tone={actionMeta?.tone ?? 'neutral'} label={actionLabel} />
                      <span className="text-[11px] text-[var(--text-secondary)] tabular-nums">
                        {formatCairoDateTime(row.createdAt, lang)}
                      </span>
                    </div>
                    <div className="text-xs font-semibold text-[var(--text-primary)]">
                      {formatActor(row.actorType, row.actorId, row.actorName, lang)} · {formatEntity(row.entityType, row.entityId, lang)}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)]">
                      {formatDetails(row.afterSummary, lang)}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop table (>= 768px) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs text-start border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border-hairline)] text-[var(--text-secondary)]">
                    <th className="py-2.5 pe-3 text-start">#</th>
                    <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'المنفذ' : 'Actor'}</th>
                    <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'الإجراء' : 'Action'}</th>
                    <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'العنصر' : 'Target'}</th>
                    <th className="py-2.5 px-3 text-start">{lang === 'ar' ? 'التفاصيل' : 'Details'}</th>
                    <th className="py-2.5 ps-3 text-start">{lang === 'ar' ? 'الوقت' : 'Time'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {query.data.items.map((row) => {
                    const actionMeta = ACTION_MAP[row.action];
                    const actionLabel = actionMeta
                      ? lang === 'ar'
                        ? actionMeta.ar
                        : actionMeta.en
                      : row.action.replace(/_/g, ' ');
                    return (
                      <tr key={row.auditId} className="hover:bg-[var(--bg-surface-muted)]/40">
                        <td className="py-2.5 pe-3 tabular-nums">{row.auditId}</td>
                        <td className="py-2.5 px-3 whitespace-nowrap font-medium">
                          {formatActor(row.actorType, row.actorId, row.actorName, lang)}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <StatusLabel tone={actionMeta?.tone ?? 'neutral'} label={actionLabel} />
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {formatEntity(row.entityType, row.entityId, lang)}
                        </td>
                        <td className="py-2.5 px-3 max-w-sm truncate text-[var(--text-secondary)]">
                          {formatDetails(row.afterSummary, lang)}
                        </td>
                        <td className="py-2.5 ps-3 tabular-nums whitespace-nowrap">
                          {formatCairoDateTime(row.createdAt, lang)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination
              page={query.data.meta.page}
              totalPages={query.data.meta.totalPages}
              onPageChange={setPage}
            />
          </>
        )}
      </Card>
    </div>
  );
}
