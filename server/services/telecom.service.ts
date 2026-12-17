import {
  addDaysSql,
  isoDate,
  isoDateTime,
  nowSqlDateTime,
  query,
  queryOne,
  execute,
  withTransaction,
} from '../db/sqlite.js';
import {
  egpToPiasters,
  generateRefCode,
  mapTxRow,
  piastersToEgp,
  roundPiasters,
  serviceCodeOf,
  serviceNameAr,
  TX_SELECT,
  TX_SELECT_WITH_MSISDN,
  type TxRow,
} from '../db/mapping.js';
import { AppError } from '../utils/errors.js';
import { buildPaginationMeta } from '../utils/pagination.js';
import { computeRemainingAllowance, getLineBalancePiasters, getLineBalancesBatch } from './balance.service.js';
import { executeIdempotent } from './idempotency.service.js';
import { writeAuditLog } from './audit.service.js';

/* ------------------------------------------------------------------ */
/* Shared shape builders                                               */
/* ------------------------------------------------------------------ */

interface ServiceTypeRow {
  Service_Type_ID: number;
  Service_Name: string;
  Unit_Label: string;
  Default_Unit_Price: number;
  Is_Active: number;
}

export function mapServiceTypeRow(st: ServiceTypeRow) {
  return {
    serviceTypeId: st.Service_Type_ID,
    code: serviceCodeOf(st.Service_Name),
    nameAr: serviceNameAr(st.Service_Name),
    nameEn: st.Service_Name,
    unit: st.Unit_Label,
    defaultUnitPrice: roundPiasters(egpToPiasters(st.Default_Unit_Price)),
    isActive: Number(st.Is_Active) === 1,
  };
}

interface AllowanceRow {
  Service_Type_ID: number;
  Included_Units: number;
  Extra_Unit_Price: number;
  Service_Name: string;
  Unit_Label: string;
}

function mapAllowanceRow(a: AllowanceRow, usedUnits: number) {
  const includedUnits = Number(a.Included_Units);
  const serviceType = {
    code: serviceCodeOf(a.Service_Name),
    nameAr: serviceNameAr(a.Service_Name),
    nameEn: a.Service_Name,
    unit: a.Unit_Label,
  };
  return {
    serviceTypeId: a.Service_Type_ID,
    ...serviceType,
    serviceType: { serviceTypeId: a.Service_Type_ID, ...serviceType },
    includedUnits,
    usedUnits,
    remainingUnits: computeRemainingAllowance(includedUnits, usedUnits),
    extraUnitPrice: roundPiasters(egpToPiasters(a.Extra_Unit_Price)),
  };
}

export function allowancesForPlan(planId: number, usageKeyToUsed?: Map<string, number>) {
  const rows = query<AllowanceRow>(
    `SELECT pa.Service_Type_ID, pa.Included_Units, pa.Extra_Unit_Price,
            st.Service_Name, st.Unit_Label
     FROM PLAN_ALLOWANCES pa
     JOIN SERVICE_TYPES st ON st.Service_Type_ID = pa.Service_Type_ID
     WHERE pa.Plan_ID = ?
     ORDER BY st.Service_Type_ID`,
    [planId],
  );
  return rows.map((a) => {
    const used = usageKeyToUsed?.get(`${planId}:${a.Service_Type_ID}`) ?? 0;
    return mapAllowanceRow(a, used);
  });
}

export interface PlanRow {
  Plan_ID: number;
  Plan_Code: string;
  Plan_Name: string;
  Plan_Category: string;
  Plan_Coverage: string;
  Plan_Type: string;
  Plan_Price: number;
  Validity_Days: number;
  Is_Active: number;
  version?: number;
  subscriptions_count?: number;
}

export function planVersionOf(planName: string): number {
  const row = queryOne<{ c: number }>('SELECT COUNT(*) AS c FROM PLANS WHERE Plan_Name = ?', [planName]);
  return row?.c ?? 1;
}

export function mapPlanRow(p: PlanRow) {
  return {
    planId: p.Plan_ID,
    planCode: p.Plan_Code,
    version: p.version ?? planVersionOf(p.Plan_Name),
    nameAr: p.Plan_Name,
    nameEn: p.Plan_Name,
    descriptionAr: '',
    descriptionEn: '',
    planType: p.Plan_Type,
    planCategory: p.Plan_Category ?? 'Basic',
    planCoverage: p.Plan_Coverage ?? 'Domestic',
    price: Math.round(Number(p.Plan_Price) * 100),
    validityDays: p.Validity_Days,
    isActive: Number(p.Is_Active) === 1,
    createdAt: null,
    allowances: allowancesForPlan(p.Plan_ID),
    _count: { subscriptions: p.subscriptions_count ?? 0 },
  };
}

const SUB_SELECT = `
  SELECT s.Subscription_ID, s.Line_ID, s.Plan_ID, s.Purchase_Transaction_ID,
         s.Start_Date, s.End_Date, s.Subscription_Status,
         p.Plan_Name, p.Plan_Code, p.Plan_Type, p.Plan_Price, p.Validity_Days, p.Is_Active AS Plan_Is_Active
  FROM SUBSCRIPTIONS s
  JOIN PLANS p ON p.Plan_ID = s.Plan_ID
`;

export interface SubscriptionRow {
  Subscription_ID: number;
  Line_ID: number;
  Plan_ID: number;
  Purchase_Transaction_ID: number;
  Start_Date: string;
  End_Date: string;
  Subscription_Status: string;
  Plan_Name: string;
  Plan_Code: string;
  Plan_Type: string;
  Plan_Price: number;
  Validity_Days: number;
  Plan_Is_Active: number;
}

function mapSubscriptionRow(s: SubscriptionRow, withAllowances = false) {
  const base = {
    subscriptionId: s.Subscription_ID,
    lineId: s.Line_ID,
    planId: s.Plan_ID,
    transactionId: s.Purchase_Transaction_ID,
    startDate: isoDate(s.Start_Date),
    endDate: isoDate(s.End_Date),
    status: s.Subscription_Status,
    createdAt: isoDate(s.Start_Date),
    plan: {
      planId: s.Plan_ID,
      planCode: s.Plan_Code,
      nameAr: s.Plan_Name,
      nameEn: s.Plan_Name,
      price: Math.round(Number(s.Plan_Price) * 100),
      validityDays: s.Validity_Days,
      isActive: Number(s.Plan_Is_Active) === 1,
    },
  };
  if (!withAllowances) return base;
  return { ...base, allowances: allowancesForPlan(s.Plan_ID) };
}

/* ------------------------------------------------------------------ */
/* Usage aggregation helpers                                           */
/* ------------------------------------------------------------------ */

function usageTotalsBySubscription(subscriptionIds: number[]): Map<string, number> {
  const map = new Map<string, number>();
  if (subscriptionIds.length === 0) return map;
  const placeholders = subscriptionIds.map(() => '?').join(', ');
  const rows = query<{ Subscription_ID: number; Service_Type_ID: number; total: number | null }>(
    `SELECT Subscription_ID, Service_Type_ID, SUM(Consumed_Units) AS total
     FROM USAGE_RECORDS
     WHERE Subscription_ID IN (${placeholders})
     GROUP BY Subscription_ID, Service_Type_ID`,
    subscriptionIds,
  );
  for (const r of rows) {
    const sub = r.Subscription_ID;
    if (sub === null) continue;
    const planIdRow = queryOne<{ Plan_ID: number }>(
      'SELECT Plan_ID FROM SUBSCRIPTIONS WHERE Subscription_ID = ?',
      [sub],
    );
    if (!planIdRow) continue;
    map.set(`${planIdRow.Plan_ID}:${r.Service_Type_ID}`, Number(r.total ?? 0));
  }
  return map;
}

/* ------------------------------------------------------------------ */
/* Customer overview                                                   */
/* ------------------------------------------------------------------ */

export function getCustomerOverview(customerId: number) {
  const customer = queryOne<{
    Customer_ID: number;
    Full_Name: string;
    Email: string;
    National_ID: string | null;
    Governorate: string;
    City: string;
    Street: string | null;
    Customer_Status: string;
    Registration_Date: string;
    Date_Of_Birth: string;
    Home_Branch_ID: number | null;
  }>(
    `SELECT Customer_ID, Full_Name, Email, National_ID, Governorate, City, Street,
            Customer_Status, Registration_Date, Date_Of_Birth, Home_Branch_ID
     FROM CUSTOMERS WHERE Customer_ID = ?`,
    [customerId],
  );
  if (!customer) {
    throw new AppError(404, 'NOT_FOUND', 'Customer not found');
  }

  const contactRows = query<{ Contact_Number: string }>(
    'SELECT Contact_Number FROM CUSTOMER_CONTACT_NUMBERS WHERE Customer_ID = ? ORDER BY rowid',
    [customerId],
  );

  // Full branch directory (name, location, contact phone) — shown on the profile page.
  // SELECT * keeps this safe for both DB variants (with/without Hotline & opening-hours columns).
  const branchRows = query<Record<string, unknown>>(
    'SELECT * FROM BRANCHES ORDER BY Branch_ID ASC',
  );
  const branches = branchRows.map((b) => ({
    branchId: Number(b.Branch_ID),
    branchName: String(b.Branch_Name),
    city: String(b.City),
    addressLine: String(b.Address_Line),
    phoneNumber: b.Phone_Number ? String(b.Phone_Number) : '',
    hotline: b.Hotline ? String(b.Hotline) : null,
    openTime: b.Open_Time ? String(b.Open_Time) : null,
    closeTime: b.Close_Time ? String(b.Close_Time) : null,
  }));
  const homeBranchRow = customer.Home_Branch_ID
    ? branchRows.find((b) => Number(b.Branch_ID) === customer.Home_Branch_ID) ?? null
    : null;
  const homeBranch = homeBranchRow
    ? {
        branchId: Number(homeBranchRow.Branch_ID),
        branchName: String(homeBranchRow.Branch_Name),
        city: String(homeBranchRow.City),
      }
    : null;

  const lineRows = query<LineRow>(
    `SELECT l.Line_ID, l.Customer_ID, l.Line_Status, l.Activation_Date, l.Deactivation_Date,
            pn.Phone_Number AS msisdn, sc.ICCID AS iccid, sc.SIM_Type AS simType, sc.SIM_Status AS simStatus
     FROM MOBILE_LINES l
     LEFT JOIN NUMBER_ASSIGNMENTS na ON na.Line_ID = l.Line_ID AND na.End_Date IS NULL
     LEFT JOIN PHONE_NUMBERS pn ON pn.Number_ID = na.Number_ID
     LEFT JOIN SIM_ASSIGNMENTS sa ON sa.Line_ID = l.Line_ID AND sa.End_Date IS NULL
     LEFT JOIN SIM_CARDS sc ON sc.SIM_ID = sa.SIM_ID
     WHERE l.Customer_ID = ? AND l.Line_Status <> 'Deactivated'
     ORDER BY l.Line_ID`,
    [customerId],
  );

  const lineIds = [...new Set(lineRows.map((l) => l.Line_ID))];
  const balancesMap = getLineBalancesBatch(lineIds);

  const activeSubs = lineIds.length
    ? query<SubscriptionRow>(
        `${SUB_SELECT} WHERE s.Line_ID IN (${lineIds.map(() => '?').join(', ')}) AND s.Subscription_Status = 'Active'
         ORDER BY s.Line_ID, s.Start_Date DESC`,
        lineIds,
      )
    : [];
  const activeSubByLine = new Map<number, SubscriptionRow>();
  for (const sub of activeSubs) {
    if (!activeSubByLine.has(sub.Line_ID)) activeSubByLine.set(sub.Line_ID, sub);
  }

  const usageMap = usageTotalsBySubscription(activeSubs.map((s) => s.Subscription_ID));

  const enrichedLines = lineIds.map((lineId) => {
    const line = lineRows.find((l) => l.Line_ID === lineId)!;
    const activeSub = activeSubByLine.get(lineId) ?? null;
    return {
      lineId,
      lineType: 'Prepaid',
      status: line.Line_Status,
      activatedAt: isoDate(line.Activation_Date),
      branchName: null,
      msisdn: line.msisdn ?? null,
      iccid: line.iccid ?? null,
      simType: line.simType ?? null,
      balancePiasters: balancesMap.get(lineId) ?? 0,
      activeSubscription: activeSub
        ? {
            ...mapSubscriptionRow(activeSub),
            allowances: allowancesForPlan(activeSub.Plan_ID, usageMap),
          }
        : null,
    };
  });

  const recentTxRows = query<TxRow>(
    `${TX_SELECT_WITH_MSISDN}
     JOIN MOBILE_LINES l ON l.Line_ID = t.Line_ID
     WHERE l.Customer_ID = ?
     ORDER BY t.Transaction_Datetime DESC, t.Transaction_ID DESC
     LIMIT 3`,
    [customerId],
  );

  const sevenDaysAgo = addDaysSql(nowSqlDateTime(), -7);
  const weeklyRows = lineIds.length
    ? query<{ Service_Type_ID: number; total: number | null }>(
        `SELECT Service_Type_ID, SUM(Consumed_Units) AS total
         FROM USAGE_RECORDS
         WHERE Line_ID IN (${lineIds.map(() => '?').join(', ')}) AND Usage_Datetime >= ?
         GROUP BY Service_Type_ID`,
        [...lineIds, sevenDaysAgo],
      )
    : [];
  const serviceTypes = query<ServiceTypeRow>('SELECT * FROM SERVICE_TYPES ORDER BY Service_Type_ID');
  const weeklySummary = serviceTypes.map((st) => ({
    code: serviceCodeOf(st.Service_Name),
    nameAr: serviceNameAr(st.Service_Name),
    nameEn: st.Service_Name,
    unit: st.Unit_Label,
    unitsUsed: Number(weeklyRows.find((w) => w.Service_Type_ID === st.Service_Type_ID)?.total ?? 0),
  }));

  const totalBalancePiasters = enrichedLines.reduce((sum, l) => sum + l.balancePiasters, 0);

  return {
    customer: {
      customerId: customer.Customer_ID,
      fullName: customer.Full_Name,
      email: customer.Email,
      nationalId: customer.National_ID ?? null,
      governorate: customer.Governorate ?? '',
      city: customer.City ?? '',
      address: customer.Street ?? '',
      status: customer.Customer_Status,
      createdAt: isoDate(customer.Registration_Date),
      dateOfBirth: customer.Date_Of_Birth ? isoDate(customer.Date_Of_Birth) : null,
      homeBranch,
      contactNumbers: contactRows.map((c, idx) => ({
        contactId: idx + 1,
        customerId,
        contactNumber: c.Contact_Number,
        isPrimary: idx === 0,
        createdAt: isoDate(customer.Registration_Date),
      })),
    },
    branches,
    totalBalancePiasters,
    lines: enrichedLines,
    recentTransactions: recentTxRows.map((t) => mapTxRow(t)),
    weeklySummary,
  };
}

interface LineRow {
  Line_ID: number;
  Customer_ID: number;
  Line_Status: string;
  Activation_Date: string | null;
  Deactivation_Date: string | null;
  msisdn?: string | null;
  iccid?: string | null;
  simType?: string | null;
  simStatus?: string | null;
}

/* ------------------------------------------------------------------ */
/* Plans catalog with B8-based recommendation                          */
/* ------------------------------------------------------------------ */

export function listPlansForCustomer(customerId: number) {
  const planRows = query<PlanRow & { subscriptions_count?: number }>(
    `SELECT p.*, (SELECT COUNT(*) FROM SUBSCRIPTIONS s WHERE s.Plan_ID = p.Plan_ID) AS subscriptions_count
     FROM PLANS p
     WHERE p.Is_Active = 1
     ORDER BY p.Plan_Price ASC`,
  );

  const lineRows = query<{ Line_ID: number }>(
    'SELECT Line_ID FROM MOBILE_LINES WHERE Customer_ID = ?',
    [customerId],
  );
  const lineIds = lineRows.map((l) => l.Line_ID);

  const thirtyDaysAgo = addDaysSql(nowSqlDateTime(), -30);
  const usageRows = lineIds.length
    ? query<{ Service_Type_ID: number; total: number | null }>(
        `SELECT Service_Type_ID, SUM(Consumed_Units) AS total
         FROM USAGE_RECORDS
         WHERE Line_ID IN (${lineIds.map(() => '?').join(', ')}) AND Usage_Datetime >= ?
         GROUP BY Service_Type_ID`,
        [...lineIds, thirtyDaysAgo],
      )
    : [];

  const dataService = queryOne<ServiceTypeRow>('SELECT * FROM SERVICE_TYPES WHERE Service_Name = ?', ['Data MB']);
  const voiceService = queryOne<ServiceTypeRow>('SELECT * FROM SERVICE_TYPES WHERE Service_Name = ?', ['Voice Minutes']);
  const monthlyDataMb =
    (dataService && Number(usageRows.find((u) => u.Service_Type_ID === dataService.Service_Type_ID)?.total ?? 0)) || 2500;
  const monthlyVoiceMin =
    (voiceService && Number(usageRows.find((u) => u.Service_Type_ID === voiceService.Service_Type_ID)?.total ?? 0)) || 200;

  const activePlanIds = new Set(
    lineIds.length
      ? query<{ Plan_ID: number }>(
          `SELECT DISTINCT s.Plan_ID FROM SUBSCRIPTIONS s
           WHERE s.Subscription_Status = 'Active' AND s.Line_ID IN (${lineIds.map(() => '?').join(', ')})`,
          lineIds,
        ).map((r) => r.Plan_ID)
      : [],
  );

  const scored = planRows.map((plan) => {
    const mapped = mapPlanRow(plan);
    const dataAllow = mapped.allowances.find((a) => a.code === 'DATA_MB')?.includedUnits ?? 0;
    const voiceAllow = mapped.allowances.find((a) => a.code === 'VOICE_MIN')?.includedUnits ?? 0;

    // Proximity score: penalize under-provisioned plans more heavily than slight headroom
    const dataDiff = dataAllow >= monthlyDataMb ? (dataAllow - monthlyDataMb) * 0.4 : (monthlyDataMb - dataAllow) * 2.5;
    const voiceDiff =
      voiceAllow >= monthlyVoiceMin ? (voiceAllow - monthlyVoiceMin) * 4 : (monthlyVoiceMin - voiceAllow) * 15;
    const fitDistance = Math.round(dataDiff + voiceDiff);

    return {
      ...mapped,
      isCurrentActive: activePlanIds.has(plan.Plan_ID),
      fitDistance,
      recommendationReasonAr:
        dataAllow >= monthlyDataMb
          ? `تغطي استهلاكك الشهري (${monthlyDataMb.toLocaleString('en-US')} ميجابايت) مع هامش أمان يمنع خصم الرصيد.`
          : `مناسبة للاستخدام الخفيف، لكنها أقل من استهلاكك الأخير (${monthlyDataMb.toLocaleString('en-US')} ميجابايت).`,
      recommendationReasonEn:
        dataAllow >= monthlyDataMb
          ? `Covers your recent 30-day usage (${monthlyDataMb.toLocaleString('en-US')} MB) with comfortable headroom.`
          : `Built for lighter usage; below your recent 30-day data consumption (${monthlyDataMb.toLocaleString('en-US')} MB).`,
    };
  });

  scored.sort((a, b) => a.fitDistance - b.fitDistance);
  if (scored.length > 0) {
    (scored[0] as typeof scored[0] & { isBestMatch?: boolean }).isBestMatch = true;
  }

  return {
    plans: scored,
    observedMonthlyDataMb: monthlyDataMb,
    observedMonthlyVoiceMin: monthlyVoiceMin,
  };
}

/* ------------------------------------------------------------------ */
/* Wallet plan purchase (B4, B6, B8 + Idempotency)                     */
/* ------------------------------------------------------------------ */

export function purchasePlanWithWallet(params: {
  customerId: number;
  lineId: number;
  planId: number;
  expectedPricePiasters?: number;
  idempotencyKey: string;
  endpoint: string;
  ipAddress: string | null;
}) {
  return executeIdempotent({
    key: params.idempotencyKey,
    userScope: `CUSTOMER:${params.customerId}`,
    endpoint: params.endpoint,
    requestPayload: {
      lineId: params.lineId,
      planId: params.planId,
      expectedPricePiasters: params.expectedPricePiasters ?? null,
    },
    statusCode: 201,
    handler: () => {
      const line = queryOne<{ Line_ID: number; Line_Status: string }>(
        'SELECT Line_ID, Line_Status FROM MOBILE_LINES WHERE Line_ID = ? AND Customer_ID = ?',
        [params.lineId, params.customerId],
      );
      if (!line) {
        throw new AppError(404, 'NOT_FOUND', 'Line not found');
      }
      if (line.Line_Status !== 'Active') {
        throw new AppError(409, 'CONFLICT', 'Line must be active to purchase a plan');
      }

      const plan = queryOne<PlanRow>('SELECT * FROM PLANS WHERE Plan_ID = ?', [params.planId]);
      if (!plan) {
        throw new AppError(404, 'NOT_FOUND', 'Plan not found');
      }
      if (Number(plan.Is_Active) !== 1) {
        throw new AppError(409, 'PRICE_VERSION_CONFLICT', 'تم تحديث هذه الباقة، يرجى اختيار الإصدار النشط');
      }
      const pricePiasters = Math.round(Number(plan.Plan_Price) * 100);
      if (params.expectedPricePiasters !== undefined && params.expectedPricePiasters !== pricePiasters) {
        throw new AppError(409, 'PRICE_VERSION_CONFLICT', 'تغير سعر الباقة عن السعر المعروض');
      }
      const allowanceCount = queryOne<{ c: number }>(
        'SELECT COUNT(*) AS c FROM PLAN_ALLOWANCES WHERE Plan_ID = ?',
        [plan.Plan_ID],
      )?.c ?? 0;
      if (allowanceCount === 0) {
        throw new AppError(409, 'CONFLICT', 'Plan has no configured allowances');
      }

      // B8 computed wallet balance inside same transaction
      const balance = getLineBalancePiasters(line.Line_ID);
      if (balance < pricePiasters) {
        throw new AppError(409, 'CONFLICT', 'رصيد المحفظة غير كافٍ لشراء الباقة');
      }

      const refCode = generateRefCode();
      const now = nowSqlDateTime();
      const txResult = execute(
        `INSERT INTO TRANSACTIONS
           (Line_ID, Transaction_Type, Amount, Transaction_Datetime, Payment_Method, Transaction_Status, Recharge_Serial)
         VALUES (?, 'Plan_Purchase', ?, ?, 'Wallet', 'Completed', NULL)`,
        [line.Line_ID, piastersToEgp(pricePiasters), now],
      );
      const transactionId = Number(txResult.lastInsertRowid);
      execute(
        `INSERT INTO APP_TRANSACTION_META
           (Transaction_ID, Reference_Code, Customer_ID, Description)
         VALUES (?, ?, ?, ?)`,
        [transactionId, refCode, params.customerId, `شراء ${plan.Plan_Name} من رصيد الخط`],
      );

      execute(
        "UPDATE SUBSCRIPTIONS SET Subscription_Status = 'Expired' WHERE Line_ID = ? AND Subscription_Status = 'Active'",
        [line.Line_ID],
      );

      const today = now.slice(0, 10);
      const endDate = addDaysSql(today, plan.Validity_Days).slice(0, 10);
      const subResult = execute(
        `INSERT INTO SUBSCRIPTIONS
           (Line_ID, Plan_ID, Purchase_Transaction_ID, Start_Date, End_Date, Subscription_Status)
         VALUES (?, ?, ?, ?, ?, 'Active')`,
        [line.Line_ID, plan.Plan_ID, transactionId, today, endDate],
      );
      const subscriptionId = Number(subResult.lastInsertRowid);

      writeAuditLog({
        actorType: 'CUSTOMER',
        actorId: params.customerId,
        action: 'PLAN_PURCHASED_WALLET',
        entityType: 'SUBSCRIPTION',
        entityId: subscriptionId,
        afterSummary: {
          planId: plan.Plan_ID,
          planName: plan.Plan_Name,
          price: pricePiasters,
          lineId: line.Line_ID,
          transactionId,
        },
        ipAddress: params.ipAddress,
      });

      const txRow = queryOne<TxRow>(`${TX_SELECT} WHERE t.Transaction_ID = ?`, [transactionId])!;
      const subRow = queryOne<SubscriptionRow>(`${SUB_SELECT} WHERE s.Subscription_ID = ?`, [subscriptionId])!;

      return {
        transaction: mapTxRow(txRow),
        subscription: mapSubscriptionRow(subRow),
        newBalancePiasters: balance - pricePiasters,
      };
    },
  });
}

/* ------------------------------------------------------------------ */
/* Usage recording (B1, B2, B7, B8)                                    */
/* ------------------------------------------------------------------ */

/**
 * Pure B7 out-of-bundle unit price resolver (piasters).
 */
export function resolveOutOfBundleUnitPrice(
  activeAllowanceExtraUnitPrice: number | null | undefined,
  serviceDefaultUnitPrice: number,
): number {
  if (typeof activeAllowanceExtraUnitPrice === 'number' && activeAllowanceExtraUnitPrice >= 0) {
    return activeAllowanceExtraUnitPrice;
  }
  return serviceDefaultUnitPrice;
}

export function recordLineUsage(params: {
  customerId: number;
  lineId: number;
  serviceTypeCode: string;
  unitsUsed: number;
  ipAddress: string | null;
}) {
  if (params.unitsUsed <= 0) {
    throw new AppError(422, 'VALIDATION_ERROR', 'unitsUsed must be positive');
  }

  return withTransaction(() => {
    const line = queryOne<{ Line_ID: number; Line_Status: string }>(
      'SELECT Line_ID, Line_Status FROM MOBILE_LINES WHERE Line_ID = ? AND Customer_ID = ?',
      [params.lineId, params.customerId],
    );
    if (!line) {
      throw new AppError(404, 'NOT_FOUND', 'Line not found');
    }

    const serviceType = queryOne<ServiceTypeRow>(
      'SELECT * FROM SERVICE_TYPES WHERE Service_Name = ?',
      [Object.entries({ VOICE_MIN: 'Voice Minutes', SMS_MSG: 'SMS', DATA_MB: 'Data MB', INTL_MIN: 'International Minutes' })
        .find(([code]) => code === params.serviceTypeCode)?.[1] ?? params.serviceTypeCode],
    );
    if (!serviceType) {
      throw new AppError(404, 'NOT_FOUND', 'Service type not found');
    }

    const now = nowSqlDateTime();
    const today = now.slice(0, 10);
    const activeSub = queryOne<SubscriptionRow>(
      `${SUB_SELECT}
       WHERE s.Line_ID = ? AND s.Subscription_Status = 'Active' AND s.End_Date >= ?
       ORDER BY s.Start_Date DESC
       LIMIT 1`,
      [line.Line_ID, today],
    );

    let subAllowance: AllowanceRow | null = null;
    let remainingInSub = 0;
    if (activeSub) {
      subAllowance = queryOne<AllowanceRow>(
        `SELECT pa.Service_Type_ID, pa.Included_Units, pa.Extra_Unit_Price,
                st.Service_Name, st.Unit_Label
         FROM PLAN_ALLOWANCES pa
         JOIN SERVICE_TYPES st ON st.Service_Type_ID = pa.Service_Type_ID
         WHERE pa.Plan_ID = ? AND pa.Service_Type_ID = ?`,
        [activeSub.Plan_ID, serviceType.Service_Type_ID],
      );
      if (subAllowance) {
        const usedAgg = queryOne<{ total: number | null }>(
          `SELECT SUM(Consumed_Units) AS total FROM USAGE_RECORDS
           WHERE Subscription_ID = ? AND Service_Type_ID = ?`,
          [activeSub.Subscription_ID, serviceType.Service_Type_ID],
        );
        remainingInSub = computeRemainingAllowance(
          Number(subAllowance.Included_Units),
          Number(usedAgg?.total ?? 0),
        );
      }
    }

    const createdRecords: Array<Record<string, unknown>> = [];
    const coveredUnits = Math.min(params.unitsUsed, remainingInSub);
    const overageUnits = params.unitsUsed - coveredUnits;

    // Part 1: Covered by active subscription allowance (B1: Subscription_ID set, NO USAGE_CHARGES row)
    if (coveredUnits > 0 && activeSub && subAllowance) {
      const eventRef = `EVT-${now.replace(/[-: ]/g, '').slice(0, 14)}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const res = execute(
        `INSERT INTO USAGE_RECORDS
           (Line_ID, Service_Type_ID, Subscription_ID, Usage_Event_Ref, Usage_Datetime, Consumed_Units, Network_Type)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`,
        [line.Line_ID, serviceType.Service_Type_ID, activeSub.Subscription_ID, eventRef, now, coveredUnits],
      );
      const usageId = Number(res.lastInsertRowid);
      createdRecords.push({
        usageRecord: {
          usageId,
          lineId: line.Line_ID,
          serviceTypeId: serviceType.Service_Type_ID,
          subscriptionId: activeSub.Subscription_ID,
          unitsUsed: coveredUnits,
          usageTimestamp: isoDateTime(now),
        },
        payer: 'SUBSCRIPTION',
        charge: null,
      });
    }

    // Part 2: Out-of-bundle usage paid via USAGE_CHARGES + Usage_Debit transaction (B1, B2, B7)
    if (overageUnits > 0) {
      const unitPriceApplied = resolveOutOfBundleUnitPrice(
        subAllowance ? roundPiasters(egpToPiasters(subAllowance.Extra_Unit_Price)) : null,
        roundPiasters(egpToPiasters(serviceType.Default_Unit_Price)),
      );
      const totalAmount = roundPiasters(overageUnits * unitPriceApplied);

      const walletBalance = getLineBalancePiasters(line.Line_ID);
      if (walletBalance < totalAmount) {
        throw new AppError(409, 'CONFLICT', 'الرصيد غير كافٍ لتغطية الاستهلاك خارج الباقة');
      }

      const refCode = generateRefCode();
      const txResult = execute(
        `INSERT INTO TRANSACTIONS
           (Line_ID, Transaction_Type, Amount, Transaction_Datetime, Payment_Method, Transaction_Status, Recharge_Serial)
         VALUES (?, 'Usage_Debit', ?, ?, NULL, 'Completed', NULL)`,
        [line.Line_ID, piastersToEgp(totalAmount), now],
      );
      const transactionId = Number(txResult.lastInsertRowid);
      execute(
        `INSERT INTO APP_TRANSACTION_META (Transaction_ID, Reference_Code, Customer_ID, Description)
         VALUES (?, ?, ?, ?)`,
        [transactionId, refCode, params.customerId, `خصم ${overageUnits} ${serviceType.Unit_Label} خارج الباقة`],
      );

      const eventRef = `EVT-${now.replace(/[-: ]/g, '').slice(0, 14)}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const usageResult = execute(
        `INSERT INTO USAGE_RECORDS
           (Line_ID, Service_Type_ID, Subscription_ID, Usage_Event_Ref, Usage_Datetime, Consumed_Units, Network_Type)
         VALUES (?, ?, NULL, ?, ?, ?, NULL)`,
        [line.Line_ID, serviceType.Service_Type_ID, eventRef, now, overageUnits],
      );
      const usageId = Number(usageResult.lastInsertRowid);

      // B1: exactly one USAGE_CHARGES row for a balance-paid usage record
      execute('INSERT INTO USAGE_CHARGES (Usage_ID, Transaction_ID) VALUES (?, ?)', [usageId, transactionId]);

      createdRecords.push({
        usageRecord: {
          usageId,
          lineId: line.Line_ID,
          serviceTypeId: serviceType.Service_Type_ID,
          subscriptionId: null,
          unitsUsed: overageUnits,
          usageTimestamp: isoDateTime(now),
        },
        payer: 'USAGE_CHARGE',
        charge: {
          chargeId: usageId,
          usageId,
          transactionId,
          unitPriceApplied,
          totalAmount,
        },
        transaction: { transactionId, referenceCode: refCode, amount: totalAmount, status: 'Completed' },
      });
    }

    return { records: createdRecords };
  });
}

/* ------------------------------------------------------------------ */
/* Customer transactions                                               */
/* ------------------------------------------------------------------ */

export function listCustomerTransactions(
  customerId: number,
  params: {
    page: number;
    limit: number;
    skip: number;
    status?: string;
    type?: string;
    lineId?: number;
    search?: string;
  },
) {
  const where: string[] = ['l.Customer_ID = ?'];
  const values: unknown[] = [customerId];
  if (params.status) {
    where.push('t.Transaction_Status = ?');
    values.push(params.status);
  }
  if (params.type) {
    if (params.type === 'Adjustment') {
      where.push("t.Transaction_Type = 'Recharge' AND t.Recharge_Serial LIKE 'ADJ-%'");
    } else if (params.type === 'Top_Up') {
      where.push("t.Transaction_Type = 'Recharge' AND (t.Recharge_Serial IS NULL OR t.Recharge_Serial NOT LIKE 'ADJ-%')");
    } else if (params.type === 'Usage_Deduction') {
      where.push("t.Transaction_Type = 'Usage_Debit'");
    } else {
      where.push('t.Transaction_Type = ?');
      values.push(params.type);
    }
  }
  if (params.lineId) {
    where.push('t.Line_ID = ?');
    values.push(params.lineId);
  }
  if (params.search && params.search.trim()) {
    const q = `%${params.search.trim()}%`;
    where.push('(m.Reference_Code LIKE ? OR t.Recharge_Serial LIKE ? OR m.Description LIKE ?)');
    values.push(q, q, q);
  }

  const whereSql = where.join(' AND ');
  const total = queryOne<{ c: number }>(
    `SELECT COUNT(*) AS c
     FROM TRANSACTIONS t
     LEFT JOIN APP_TRANSACTION_META m ON m.Transaction_ID = t.Transaction_ID
     JOIN MOBILE_LINES l ON l.Line_ID = t.Line_ID
     WHERE ${whereSql}`,
    values,
  )?.c ?? 0;

  const rows = query<TxRow>(
    `${TX_SELECT_WITH_MSISDN}
     JOIN MOBILE_LINES l ON l.Line_ID = t.Line_ID
     WHERE ${whereSql}
     ORDER BY t.Transaction_Datetime DESC, t.Transaction_ID DESC
     LIMIT ? OFFSET ?`,
    [...values, params.limit, params.skip],
  );

  return {
    items: rows.map((t) => mapTxRow(t)),
    meta: buildPaginationMeta(params.page, params.limit, total),
  };
}

export function getCustomerTransactionById(customerId: number, transactionId: number) {
  const tx = queryOne<TxRow & { sub_Plan_ID: number | null }>(
    `SELECT q.*, (SELECT s.Plan_ID FROM SUBSCRIPTIONS s WHERE s.Purchase_Transaction_ID = q.Transaction_ID LIMIT 1) AS sub_Plan_ID
     FROM (
       ${TX_SELECT}
     ) AS q
     JOIN MOBILE_LINES l ON l.Line_ID = q.Line_ID
     WHERE q.Transaction_ID = ? AND l.Customer_ID = ?`,
    [transactionId, customerId],
  );
  if (!tx) {
    throw new AppError(404, 'NOT_FOUND', 'Transaction not found');
  }

  const base = mapTxRow(tx);
  let subscription = null;
  if (tx.sub_Plan_ID) {
    const subRow = queryOne<SubscriptionRow>(`${SUB_SELECT} WHERE s.Purchase_Transaction_ID = ?`, [transactionId]);
    if (subRow) subscription = mapSubscriptionRow(subRow);
  }

  const chargeRow = queryOne<{
    Usage_ID: number;
    Transaction_ID: number;
    Consumed_Units: number;
    Service_Name: string;
    Unit_Label: string;
  }>(
    `SELECT uc.Usage_ID, uc.Transaction_ID, u.Consumed_Units, st.Service_Name, st.Unit_Label
     FROM USAGE_CHARGES uc
     JOIN USAGE_RECORDS u ON u.Usage_ID = uc.Usage_ID
     JOIN SERVICE_TYPES st ON st.Service_Type_ID = u.Service_Type_ID
     WHERE uc.Transaction_ID = ?`,
    [transactionId],
  );
  let usageCharge = null;
  if (chargeRow) {
    const units = Number(chargeRow.Consumed_Units);
    const totalAmount = Math.round(Number(tx.Amount ?? 0) * 100);
    usageCharge = {
      chargeId: chargeRow.Usage_ID,
      usageId: chargeRow.Usage_ID,
      transactionId: chargeRow.Transaction_ID,
      unitPriceApplied: units > 0 ? Math.round((totalAmount / units) * 1000) / 1000 : 0,
      totalAmount,
      usageRecord: {
        usageId: chargeRow.Usage_ID,
        unitsUsed: units,
        serviceType: {
          code: serviceCodeOf(chargeRow.Service_Name),
          nameAr: serviceNameAr(chargeRow.Service_Name),
          nameEn: chargeRow.Service_Name,
          unit: chargeRow.Unit_Label,
        },
      },
    };
  }

  return { ...base, subscription, usageCharge };
}

/* ------------------------------------------------------------------ */
/* Customer usage analytics                                            */
/* ------------------------------------------------------------------ */

export function getCustomerUsage(
  customerId: number,
  params: {
    page: number;
    limit: number;
    skip: number;
    lineId?: number;
    serviceCode?: string;
    payer?: 'SUBSCRIPTION' | 'USAGE_CHARGE';
    search?: string;
  },
) {
  const lineRows = query<{ Line_ID: number }>(
    'SELECT Line_ID FROM MOBILE_LINES WHERE Customer_ID = ?',
    [customerId],
  );
  const ownedLineIds = lineRows.map((l) => l.Line_ID);

  if (params.lineId && !ownedLineIds.includes(params.lineId)) {
    throw new AppError(404, 'NOT_FOUND', 'Line not found');
  }

  const targetLineIds = params.lineId ? [params.lineId] : ownedLineIds;
  if (targetLineIds.length === 0) {
    return {
      items: [],
      meta: buildPaginationMeta(params.page, params.limit, 0),
      summary: {
        monthDataMb: 0,
        monthVoiceMin: 0,
        monthOveragePiasters: 0,
        monthlySeries: [],
        hourlySeries: Array.from({ length: 24 }, (_, h) => ({ hour: h, units: 0 })),
      },
    };
  }

  const where: string[] = [`u.Line_ID IN (${targetLineIds.map(() => '?').join(', ')})`];
  const values: unknown[] = [...targetLineIds];
  if (params.serviceCode) {
    where.push('st.Service_Name = ?');
    values.push(
      params.serviceCode === 'DATA_MB'
        ? 'Data MB'
        : params.serviceCode === 'VOICE_MIN'
          ? 'Voice Minutes'
          : params.serviceCode === 'SMS_MSG'
            ? 'SMS'
            : params.serviceCode,
    );
  }
  if (params.payer === 'SUBSCRIPTION') {
    where.push('u.Subscription_ID IS NOT NULL');
  } else if (params.payer === 'USAGE_CHARGE') {
    where.push('u.Subscription_ID IS NULL');
  }
  if (params.search && params.search.trim()) {
    const q = `%${params.search.trim()}%`;
    where.push(`(
      p.Plan_Name LIKE ? OR m.Reference_Code LIKE ? OR t.Recharge_Serial LIKE ? OR pn.Phone_Number LIKE ?
    )`);
    values.push(q, q, q, q);
  }

  const whereSql = where.join(' AND ');

  const total = queryOne<{ c: number }>(
    `SELECT COUNT(*) AS c
     FROM USAGE_RECORDS u
     JOIN SERVICE_TYPES st ON st.Service_Type_ID = u.Service_Type_ID
     LEFT JOIN SUBSCRIPTIONS s ON s.Subscription_ID = u.Subscription_ID
     LEFT JOIN PLANS p ON p.Plan_ID = s.Plan_ID
     LEFT JOIN USAGE_CHARGES uc ON uc.Usage_ID = u.Usage_ID
     LEFT JOIN APP_TRANSACTION_META m ON m.Transaction_ID = uc.Transaction_ID
     LEFT JOIN TRANSACTIONS t ON t.Transaction_ID = uc.Transaction_ID
     LEFT JOIN NUMBER_ASSIGNMENTS na ON na.Line_ID = u.Line_ID AND na.End_Date IS NULL
     LEFT JOIN PHONE_NUMBERS pn ON pn.Number_ID = na.Number_ID
     WHERE ${whereSql}`,
    values,
  )?.c ?? 0;

  const rows = query<{
    Usage_ID: number;
    Line_ID: number;
    Subscription_ID: number | null;
    Consumed_Units: number;
    Usage_Datetime: string;
    Service_Name: string;
    Unit_Label: string;
    Plan_Name: string | null;
    Charge_Transaction_ID: number | null;
    Charge_Amount: number | null;
    Reference_Code: string | null;
    Recharge_Serial: string | null;
    msisdn: string | null;
  }>(
    `SELECT u.Usage_ID, u.Line_ID, u.Subscription_ID, u.Consumed_Units, u.Usage_Datetime,
            st.Service_Name, st.Unit_Label, p.Plan_Name,
            uc.Transaction_ID AS Charge_Transaction_ID, t.Amount AS Charge_Amount,
            m.Reference_Code, t.Recharge_Serial, pn.Phone_Number AS msisdn
     FROM USAGE_RECORDS u
     JOIN SERVICE_TYPES st ON st.Service_Type_ID = u.Service_Type_ID
     LEFT JOIN SUBSCRIPTIONS s ON s.Subscription_ID = u.Subscription_ID
     LEFT JOIN PLANS p ON p.Plan_ID = s.Plan_ID
     LEFT JOIN USAGE_CHARGES uc ON uc.Usage_ID = u.Usage_ID
     LEFT JOIN TRANSACTIONS t ON t.Transaction_ID = uc.Transaction_ID
     LEFT JOIN APP_TRANSACTION_META m ON m.Transaction_ID = uc.Transaction_ID
     LEFT JOIN NUMBER_ASSIGNMENTS na ON na.Line_ID = u.Line_ID AND na.End_Date IS NULL
     LEFT JOIN PHONE_NUMBERS pn ON pn.Number_ID = na.Number_ID
     WHERE ${whereSql}
     ORDER BY u.Usage_Datetime DESC, u.Usage_ID DESC
     LIMIT ? OFFSET ?`,
    [...values, params.limit, params.skip],
  );

  const sixMonthsAgo = addDaysSql(nowSqlDateTime(), -180);
  const thirtyDaysAgo = addDaysSql(nowSqlDateTime(), -30);
  const chartRows = query<{
    Usage_Datetime: string;
    Consumed_Units: number;
    Service_Name: string;
  }>(
    `SELECT u.Usage_Datetime, u.Consumed_Units, st.Service_Name
     FROM USAGE_RECORDS u
     JOIN SERVICE_TYPES st ON st.Service_Type_ID = u.Service_Type_ID
     WHERE u.Line_ID IN (${targetLineIds.map(() => '?').join(', ')}) AND u.Usage_Datetime >= ?
     ORDER BY u.Usage_Datetime ASC`,
    [...targetLineIds, sixMonthsAgo],
  );

  const overageAgg = queryOne<{ total: number | null }>(
    `SELECT SUM(t.Amount) AS total
     FROM USAGE_CHARGES uc
     JOIN TRANSACTIONS t ON t.Transaction_ID = uc.Transaction_ID
     WHERE uc.Usage_ID IN (
       SELECT u2.Usage_ID FROM USAGE_RECORDS u2 WHERE u2.Line_ID IN (${targetLineIds.map(() => '?').join(', ')})
     ) AND t.Transaction_Datetime >= ?`,
    [...targetLineIds, thirtyDaysAgo],
  );

  // Monthly series for ApexCharts
  const monthlyMap = new Map<string, { month: string; dataMb: number; voiceMin: number; smsCount: number }>();
  const hourlyBuckets = Array.from({ length: 24 }, (_, h) => ({ hour: h, units: 0 }));
  let monthDataMb = 0;
  let monthVoiceMin = 0;

  for (const r of chartRows) {
    const d = new Date(r.Usage_Datetime.replace(' ', 'T') + 'Z');
    const monthKey = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const bucket = monthlyMap.get(monthKey) ?? { month: monthKey, dataMb: 0, voiceMin: 0, smsCount: 0 };
    const units = Number(r.Consumed_Units);
    if (r.Service_Name === 'Data MB') bucket.dataMb += units;
    else if (r.Service_Name === 'Voice Minutes') bucket.voiceMin += units;
    else bucket.smsCount += units;
    monthlyMap.set(monthKey, bucket);

    // Cairo UTC+2
    const cairoHour = (d.getUTCHours() + 2) % 24;
    hourlyBuckets[cairoHour].units += units;

    if (d.getTime() >= new Date(thirtyDaysAgo.replace(' ', 'T') + 'Z').getTime()) {
      if (r.Service_Name === 'Data MB') monthDataMb += units;
      if (r.Service_Name === 'Voice Minutes') monthVoiceMin += units;
    }
  }

  return {
    items: rows.map((r) => ({
      usageId: r.Usage_ID,
      lineId: r.Line_ID,
      msisdn: r.msisdn ?? null,
      serviceType: {
        code: serviceCodeOf(r.Service_Name),
        nameAr: serviceNameAr(r.Service_Name),
        nameEn: r.Service_Name,
        unit: r.Unit_Label,
      },
      unitsUsed: Number(r.Consumed_Units),
      usageTimestamp: isoDateTime(r.Usage_Datetime),
      payerType: r.Subscription_ID !== null ? ('SUBSCRIPTION' as const) : ('USAGE_CHARGE' as const),
      subscription: r.Plan_Name
        ? { subscriptionId: r.Subscription_ID, planNameAr: r.Plan_Name, planNameEn: r.Plan_Name }
        : null,
      usageCharge: r.Charge_Transaction_ID
        ? {
            chargeId: r.Usage_ID,
            unitPriceApplied:
              Number(r.Consumed_Units) > 0
                ? Math.round((Math.round(Number(r.Charge_Amount ?? 0) * 100) / Number(r.Consumed_Units)) * 1000) / 1000
                : 0,
            totalAmount: Math.round(Number(r.Charge_Amount ?? 0) * 100),
            transactionRef: r.Reference_Code ?? r.Recharge_Serial ?? `TXN-${r.Charge_Transaction_ID}`,
          }
        : null,
    })),
    meta: buildPaginationMeta(params.page, params.limit, total),
    summary: {
      monthDataMb,
      monthVoiceMin,
      monthOveragePiasters: Math.round(Number(overageAgg?.total ?? 0) * 100),
      monthlySeries: Array.from(monthlyMap.values()),
      hourlySeries: hourlyBuckets,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Tickets                                                             */
/* ------------------------------------------------------------------ */

export interface TicketUpdateRow {
  Ticket_ID: number;
  Update_No: number;
  Employee_ID: number;
  Update_Datetime: string;
  Old_Status: string | null;
  New_Status: string;
  Description: string;
  Employee_Name?: string | null;
}

export interface TicketReplyRow {
  Reply_ID: number;
  Ticket_ID: number;
  Customer_ID: number;
  Message: string;
  Created_At: string;
  Customer_Name?: string | null;
}

export function ticketThread(ticketId: number): Array<Record<string, unknown>> {
  const updates = query<TicketUpdateRow>(
    `SELECT tu.*, e.Full_Name AS Employee_Name
     FROM TICKET_UPDATES tu
     LEFT JOIN EMPLOYEES e ON e.Employee_ID = tu.Employee_ID
     WHERE tu.Ticket_ID = ?
     ORDER BY tu.Update_Datetime ASC, tu.Update_No ASC`,
    [ticketId],
  );
  const replies = query<TicketReplyRow>(
    `SELECT r.*, c.Full_Name AS Customer_Name
     FROM APP_TICKET_REPLIES r
     LEFT JOIN CUSTOMERS c ON c.Customer_ID = r.Customer_ID
     WHERE r.Ticket_ID = ?
     ORDER BY r.Created_At ASC, r.Reply_ID ASC`,
    [ticketId],
  );

  const thread: Array<Record<string, unknown>> = [
    ...updates.map((u) => ({
      updateId: u.Update_No,
      ticketId: u.Ticket_ID,
      authorType: 'EMPLOYEE',
      authorCustomerId: null,
      authorEmployeeId: u.Employee_ID,
      message: u.Description,
      newStatus: u.New_Status,
      createdAt: isoDateTime(u.Update_Datetime),
      authorEmployee: u.Employee_Name ? { fullName: u.Employee_Name } : null,
      authorCustomer: null,
    })),
    ...replies.map((r) => ({
      updateId: 100000 + r.Reply_ID,
      ticketId: r.Ticket_ID,
      authorType: 'CUSTOMER',
      authorCustomerId: r.Customer_ID,
      authorEmployeeId: null,
      message: r.Message,
      newStatus: null,
      createdAt: isoDateTime(r.Created_At),
      authorEmployee: null,
      authorCustomer: r.Customer_Name ? { fullName: r.Customer_Name } : null,
    })),
  ];
  thread.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  return thread;
}

export function listCustomerTickets(
  customerId: number,
  params: { page: number; limit: number; skip: number; status?: string; search?: string },
) {
  const where: string[] = ['t.Customer_ID = ?'];
  const values: unknown[] = [customerId];
  if (params.status) {
    where.push('t.Ticket_Status = ?');
    values.push(params.status);
  }
  if (params.search && params.search.trim()) {
    const raw = params.search.trim().replace(/^#/, '');
    const q = `%${raw}%`;
    const clause = ['t.Subject LIKE ?', 't.Description LIKE ?'];
    const searchValues: unknown[] = [q, q];
    if (/^\d+$/.test(raw)) {
      clause.push('t.Ticket_ID = ?');
      searchValues.push(Number(raw));
    }
    where.push(`(${clause.join(' OR ')})`);
    values.push(...searchValues);
  }

  const whereSql = where.join(' AND ');
  const total = queryOne<{ c: number }>(
    `SELECT COUNT(*) AS c FROM SUPPORT_TICKETS t WHERE ${whereSql}`,
    values,
  )?.c ?? 0;

  const rows = query<{
    Ticket_ID: number;
    Customer_ID: number;
    Line_ID: number | null;
    Employee_ID: number | null;
    Category: string;
    Priority: string;
    Ticket_Status: string;
    Subject: string;
    Description: string;
    Created_Datetime: string;
    Closed_Datetime: string | null;
    Employee_Name: string | null;
  }>(
    `SELECT t.*, e.Full_Name AS Employee_Name
     FROM SUPPORT_TICKETS t
     LEFT JOIN EMPLOYEES e ON e.Employee_ID = t.Employee_ID
     WHERE ${whereSql}
     ORDER BY t.Created_Datetime DESC, t.Ticket_ID DESC
     LIMIT ? OFFSET ?`,
    [...values, params.limit, params.skip],
  );

  const items = rows.map((t) => ({
    ticketId: t.Ticket_ID,
    customerId: t.Customer_ID,
    lineId: t.Line_ID,
    assignedEmployeeId: t.Employee_ID,
    assignedEmployee: t.Employee_ID ? { employeeId: t.Employee_ID, fullName: t.Employee_Name ?? '' } : null,
    category: t.Category,
    subject: t.Subject,
    description: t.Description,
    priority: t.Priority,
    status: t.Ticket_Status,
    createdAt: isoDateTime(t.Created_Datetime),
    updatedAt: isoDateTime(t.Closed_Datetime ?? t.Created_Datetime),
    updates: ticketThread(t.Ticket_ID),
  }));

  return { items, meta: buildPaginationMeta(params.page, params.limit, total) };
}

export function getCustomerTicketById(customerId: number, ticketId: number) {
  const row = queryOne<{
    Ticket_ID: number;
    Customer_ID: number;
    Line_ID: number | null;
    Employee_ID: number | null;
    Category: string;
    Priority: string;
    Ticket_Status: string;
    Subject: string;
    Description: string;
    Created_Datetime: string;
    Closed_Datetime: string | null;
    Employee_Name: string | null;
  }>(
    `SELECT t.*, e.Full_Name AS Employee_Name
     FROM SUPPORT_TICKETS t
     LEFT JOIN EMPLOYEES e ON e.Employee_ID = t.Employee_ID
     WHERE t.Ticket_ID = ? AND t.Customer_ID = ?`,
    [ticketId, customerId],
  );
  if (!row) {
    throw new AppError(404, 'NOT_FOUND', 'Ticket not found');
  }
  return {
    ticketId: row.Ticket_ID,
    customerId: row.Customer_ID,
    lineId: row.Line_ID,
    assignedEmployeeId: row.Employee_ID,
    assignedEmployee: row.Employee_ID ? { employeeId: row.Employee_ID, fullName: row.Employee_Name ?? '' } : null,
    category: row.Category,
    subject: row.Subject,
    description: row.Description,
    priority: row.Priority,
    status: row.Ticket_Status,
    createdAt: isoDateTime(row.Created_Datetime),
    updatedAt: isoDateTime(row.Closed_Datetime ?? row.Created_Datetime),
    updates: ticketThread(row.Ticket_ID),
  };
}

export function createCustomerTicket(params: {
  customerId: number;
  lineId?: number | null;
  category: string;
  subject: string;
  description: string;
  priority?: string;
}) {
  if (params.lineId) {
    const ownedLine = queryOne<{ Line_ID: number }>(
      'SELECT Line_ID FROM MOBILE_LINES WHERE Line_ID = ? AND Customer_ID = ?',
      [params.lineId, params.customerId],
    );
    if (!ownedLine) {
      throw new AppError(404, 'NOT_FOUND', 'Line not found');
    }
  }

  return withTransaction(() => {
    const now = nowSqlDateTime();
    const res = execute(
      `INSERT INTO SUPPORT_TICKETS
         (Customer_ID, Line_ID, Employee_ID, Category, Priority, Ticket_Status, Subject, Description, Created_Datetime, Closed_Datetime)
       VALUES (?, ?, NULL, ?, ?, 'Open', ?, ?, ?, NULL)`,
      [
        params.customerId,
        params.lineId ?? null,
        params.category,
        params.priority ?? 'Medium',
        params.subject.trim(),
        params.description.trim(),
        now,
      ],
    );
    const ticketId = Number(res.lastInsertRowid);

    // ERD TICKET_UPDATES rows are employee-authored; customer messages live in APP_TICKET_REPLIES
    execute(
      'INSERT INTO APP_TICKET_REPLIES (Ticket_ID, Customer_ID, Message, Created_At) VALUES (?, ?, ?, ?)',
      [ticketId, params.customerId, params.description.trim(), now],
    );

    writeAuditLog({
      actorType: 'CUSTOMER',
      actorId: params.customerId,
      action: 'TICKET_CREATED_BY_CUSTOMER',
      entityType: 'TICKET',
      entityId: ticketId,
      afterSummary: {
        category: params.category,
        subject: params.subject.trim().slice(0, 80),
        priority: params.priority ?? 'Medium',
      },
    });

    return {
      ticketId,
      customerId: params.customerId,
      lineId: params.lineId ?? null,
      assignedEmployeeId: null,
      category: params.category,
      subject: params.subject.trim(),
      description: params.description.trim(),
      priority: params.priority ?? 'Medium',
      status: 'Open',
      createdAt: isoDateTime(now),
      updatedAt: isoDateTime(now),
    };
  });
}

export function replyCustomerTicket(params: { customerId: number; ticketId: number; message: string }) {
  return withTransaction(() => {
    const ticket = queryOne<{ Ticket_ID: number; Ticket_Status: string }>(
      'SELECT Ticket_ID, Ticket_Status FROM SUPPORT_TICKETS WHERE Ticket_ID = ? AND Customer_ID = ?',
      [params.ticketId, params.customerId],
    );
    if (!ticket) {
      throw new AppError(404, 'NOT_FOUND', 'Ticket not found');
    }
    const now = nowSqlDateTime();
    const res = execute(
      'INSERT INTO APP_TICKET_REPLIES (Ticket_ID, Customer_ID, Message, Created_At) VALUES (?, ?, ?, ?)',
      [params.ticketId, params.customerId, params.message.trim(), now],
    );
    if (ticket.Ticket_Status === 'Resolved') {
      execute("UPDATE SUPPORT_TICKETS SET Ticket_Status = 'Open' WHERE Ticket_ID = ?", [params.ticketId]);
    }
    return {
      updateId: 100000 + Number(res.lastInsertRowid),
      ticketId: params.ticketId,
      authorType: 'CUSTOMER',
      authorCustomerId: params.customerId,
      authorEmployeeId: null,
      message: params.message.trim(),
      newStatus: null,
      createdAt: isoDateTime(now),
    };
  });
}

/* ------------------------------------------------------------------ */
/* Line & subscription detail                                          */
/* ------------------------------------------------------------------ */

export function getCustomerLineById(customerId: number, lineId: number) {
  const line = queryOne<LineRow & { msisdn: string | null; iccid: string | null; simType: string | null }>(
    `SELECT l.*, pn.Phone_Number AS msisdn, sc.ICCID AS iccid, sc.SIM_Type AS simType
     FROM MOBILE_LINES l
     LEFT JOIN NUMBER_ASSIGNMENTS na ON na.Line_ID = l.Line_ID AND na.End_Date IS NULL
     LEFT JOIN PHONE_NUMBERS pn ON pn.Number_ID = na.Number_ID
     LEFT JOIN SIM_ASSIGNMENTS sa ON sa.Line_ID = l.Line_ID AND sa.End_Date IS NULL
     LEFT JOIN SIM_CARDS sc ON sc.SIM_ID = sa.SIM_ID
     WHERE l.Line_ID = ? AND l.Customer_ID = ?`,
    [lineId, customerId],
  );
  if (!line) {
    throw new AppError(404, 'NOT_FOUND', 'Line not found');
  }
  const balancePiasters = getLineBalancePiasters(line.Line_ID);

  const subRow = queryOne<SubscriptionRow>(
    `${SUB_SELECT} WHERE s.Line_ID = ? AND s.Subscription_Status = 'Active' ORDER BY s.Start_Date DESC LIMIT 1`,
    [lineId],
  );

  return {
    lineId: line.Line_ID,
    customerId: line.Customer_ID,
    lineType: 'Prepaid',
    status: line.Line_Status,
    activatedAt: isoDate(line.Activation_Date),
    deactivationDate: isoDate(line.Deactivation_Date),
    branch: null,
    branchId: null,
    msisdn: line.msisdn ?? null,
    iccid: line.iccid ?? null,
    simType: line.simType ?? null,
    activeSubscription: subRow ? mapSubscriptionRow(subRow) : null,
    balancePiasters,
  };
}

export function getCustomerSubscriptionById(customerId: number, subscriptionId: number) {
  const sub = queryOne<SubscriptionRow>(
    `${SUB_SELECT}
     JOIN MOBILE_LINES l ON l.Line_ID = s.Line_ID
     WHERE s.Subscription_ID = ? AND l.Customer_ID = ?`,
    [subscriptionId, customerId],
  );
  if (!sub) {
    throw new AppError(404, 'NOT_FOUND', 'Subscription not found');
  }

  const txRow = queryOne<TxRow>(`${TX_SELECT} WHERE t.Transaction_ID = ?`, [sub.Purchase_Transaction_ID]);

  return {
    ...mapSubscriptionRow(sub, true),
    transaction: txRow ? mapTxRow(txRow) : null,
  };
}
