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
  TX_SELECT,
  TX_SELECT_WITH_MSISDN,
  type TxRow,
} from '../db/mapping.js';
import { AppError } from '../utils/errors.js';
import { buildPaginationMeta } from '../utils/pagination.js';
import { writeAuditLog } from './audit.service.js';
import { getLineBalancePiasters, getLineBalancesBatch } from './balance.service.js';
import { executeIdempotent } from './idempotency.service.js';
import { nilePayProvider } from './nilepay.service.js';
import { allowancesForPlan, mapPlanRow, mapServiceTypeRow, ticketThread, type PlanRow, type SubscriptionRow } from './telecom.service.js';
import { translateMySQLToSQLite } from '../db/mysql2sqlite.js';
import { getDb } from '../db/sqlite.js';

export const MAX_LINES_PER_CUSTOMER = 2;

export function canCustomerAddLine(
  activeLineCount: number,
  maxLines = MAX_LINES_PER_CUSTOMER,
): boolean {
  return activeLineCount < maxLines;
}

/* ------------------------------------------------------------------ */
/* Admin executive insights                                            */
/* ------------------------------------------------------------------ */

interface TicketRow {
  Ticket_ID: number;
  Subject: string;
  Customer_Name: string;
}

export function getAdminInsights() {
  const now = nowSqlDateTime();
  const fortyEightHoursAgo = addDaysSql(now, -2);
  const sevenDaysAgo = addDaysSql(now, -7);
  const thirtyDaysAgo = addDaysSql(now, -30);

  const totalCustomers = queryOne<{ c: number }>("SELECT COUNT(*) AS c FROM CUSTOMERS WHERE Customer_Status = 'Active'")?.c ?? 0;
  const activeLines = queryOne<{ c: number }>("SELECT COUNT(*) AS c FROM MOBILE_LINES WHERE Line_Status = 'Active'")?.c ?? 0;
  const openTickets = queryOne<{ c: number }>(
    "SELECT COUNT(*) AS c FROM SUPPORT_TICKETS WHERE Ticket_Status IN ('Open', 'In_Progress')",
  )?.c ?? 0;

  const overdueTickets = query<TicketRow>(
    `SELECT t.Ticket_ID, t.Subject, c.Full_Name AS Customer_Name
     FROM SUPPORT_TICKETS t
     JOIN CUSTOMERS c ON c.Customer_ID = t.Customer_ID
     WHERE t.Ticket_Status IN ('Open', 'In_Progress') AND t.Created_Datetime < ?
     ORDER BY t.Created_Datetime ASC
     LIMIT 10`,
    [fortyEightHoursAgo],
  );

  const unassignedLines = query<{ Line_ID: number; Customer_Name: string }>(
    `SELECT l.Line_ID, c.Full_Name AS Customer_Name
     FROM MOBILE_LINES l
     JOIN CUSTOMERS c ON c.Customer_ID = l.Customer_ID
     WHERE l.Line_Status = 'Active'
       AND (NOT EXISTS (SELECT 1 FROM NUMBER_ASSIGNMENTS na WHERE na.Line_ID = l.Line_ID AND na.End_Date IS NULL)
            OR NOT EXISTS (SELECT 1 FROM SIM_ASSIGNMENTS sa WHERE sa.Line_ID = l.Line_ID AND sa.End_Date IS NULL))
     LIMIT 10`,
  );

  const revenueAgg = queryOne<{ total: number | null }>(
    `SELECT SUM(t.Amount) AS total
     FROM TRANSACTIONS t
     WHERE t.Transaction_Status = 'Completed'
       AND t.Transaction_Type IN ('Recharge', 'Plan_Purchase')
       AND (t.Recharge_Serial IS NULL OR t.Recharge_Serial NOT LIKE 'ADJ-%')
       AND t.Transaction_Datetime >= ?`,
    [thirtyDaysAgo],
  );

  const failedTxCount = queryOne<{ c: number }>(
    "SELECT COUNT(*) AS c FROM TRANSACTIONS WHERE Transaction_Status = 'Failed' AND Transaction_Datetime >= ?",
    [thirtyDaysAgo],
  )?.c ?? 0;
  const totalTxCount30d = queryOne<{ c: number }>(
    'SELECT COUNT(*) AS c FROM TRANSACTIONS WHERE Transaction_Datetime >= ?',
    [thirtyDaysAgo],
  )?.c ?? 0;

  const recentUsage7d = query<{ Line_ID: number; total: number | null }>(
    `SELECT Line_ID, SUM(Consumed_Units) AS total
     FROM USAGE_RECORDS
     WHERE Usage_Datetime >= ?
     GROUP BY Line_ID
     ORDER BY total DESC
     LIMIT 5`,
    [sevenDaysAgo],
  );

  const monthlyTx = query<{
    Transaction_Datetime: string;
    Amount: number | null;
    Transaction_Type: string;
    Recharge_Serial: string | null;
  }>(
    `SELECT Transaction_Datetime, Amount, Transaction_Type, Recharge_Serial
     FROM TRANSACTIONS
     WHERE Transaction_Status = 'Completed'
       AND Transaction_Type IN ('Recharge', 'Plan_Purchase', 'Usage_Debit')
     ORDER BY Transaction_Datetime ASC`,
  );

  const planPopularity = query<{ Plan_ID: number; c: number }>(
    `SELECT Plan_ID, COUNT(*) AS c FROM SUBSCRIPTIONS GROUP BY Plan_ID ORDER BY c DESC LIMIT 5`,
  );

  // Average 7d usage to detect anomalies cleanly
  const avg7d =
    recentUsage7d.length > 0
      ? recentUsage7d.reduce((acc, r) => acc + Number(r.total ?? 0), 0) / recentUsage7d.length
      : 0;
  const anomalousRows = recentUsage7d.filter((r) => Number(r.total ?? 0) > Math.max(5000, avg7d * 1.5));

  const anomalousLineIds = anomalousRows.map((a) => a.Line_ID);
  const anomalousLines =
    anomalousLineIds.length > 0
      ? query<{ Line_ID: number; msisdn: string | null }>(
          `SELECT l.Line_ID, pn.Phone_Number AS msisdn
           FROM MOBILE_LINES l
           LEFT JOIN NUMBER_ASSIGNMENTS na ON na.Line_ID = l.Line_ID AND na.End_Date IS NULL
           LEFT JOIN PHONE_NUMBERS pn ON pn.Number_ID = na.Number_ID
           WHERE l.Line_ID IN (${anomalousLineIds.map(() => '?').join(', ')})`,
          anomalousLineIds,
        )
      : [];

  // Revenue by month for ApexCharts
  const revenueByMonth = new Map<string, { month: string; topUps: number; plans: number; overage: number }>();
  for (const t of monthlyTx) {
    const key = t.Transaction_Datetime.slice(0, 7);
    const entry = revenueByMonth.get(key) ?? { month: key, topUps: 0, plans: 0, overage: 0 };
    const amountPiasters = Math.round(Number(t.Amount ?? 0) * 100);
    if (t.Transaction_Type === 'Recharge' && t.Recharge_Serial && t.Recharge_Serial.startsWith('ADJ-')) {
      entry.topUps += amountPiasters;
    } else if (t.Transaction_Type === 'Recharge') entry.topUps += amountPiasters;
    else if (t.Transaction_Type === 'Plan_Purchase') entry.plans += amountPiasters;
    else if (t.Transaction_Type === 'Usage_Debit') entry.overage += amountPiasters;
    revenueByMonth.set(key, entry);
  }

  const popularPlanDetails =
    planPopularity.length > 0
      ? query<{ Plan_ID: number; Plan_Name: string }>(
          `SELECT Plan_ID, Plan_Name FROM PLANS WHERE Plan_ID IN (${planPopularity.map(() => '?').join(', ')})`,
          planPopularity.map((p) => p.Plan_ID),
        )
      : [];

  const insights = [];
  if (overdueTickets.length > 0) {
    insights.push({
      id: 'overdue-tickets',
      severity: 'high' as const,
      count: overdueTickets.length,
      ruleCode: 'OVERDUE',
      tagAr: 'تذاكر متأخرة',
      tagEn: 'Overdue',
      titleAr: `${overdueTickets.length} تذاكر مفتوحة منذ أكثر من 48 ساعة`,
      titleEn: `${overdueTickets.length} tickets open over 48h`,
      ruleDescriptionAr: '',
      ruleDescriptionEn: '',
      actionPath: '/admin/tickets?status=Open',
      items: overdueTickets.map((t) => ({
        id: t.Ticket_ID,
        label: `#${t.Ticket_ID} · ${t.Subject}`,
      })),
    });
  }

  if (unassignedLines.length > 0) {
    insights.push({
      id: 'unassigned-lines',
      severity: 'medium' as const,
      count: unassignedLines.length,
      ruleCode: 'UNASSIGNED',
      tagAr: 'بلا تعيين',
      tagEn: 'Unassigned',
      titleAr: `${unassignedLines.length} خطوط بلا رقم أو شريحة`,
      titleEn: `${unassignedLines.length} lines missing number or SIM`,
      ruleDescriptionAr: '',
      ruleDescriptionEn: '',
      actionPath: '/admin/inventory',
      items: unassignedLines.map((l) => ({
        id: l.Line_ID,
        label: `#${l.Line_ID} · ${l.Customer_Name}`,
      })),
    });
  }

  if (anomalousRows.length > 0) {
    insights.push({
      id: 'usage-anomalies',
      severity: 'medium' as const,
      count: anomalousRows.length,
      ruleCode: 'HIGH_USAGE',
      tagAr: 'استهلاك مرتفع',
      tagEn: 'High usage',
      titleAr: `${anomalousRows.length} خطوط باستهلاك مرتفع آخر 7 أيام`,
      titleEn: `${anomalousRows.length} lines with high 7d usage`,
      ruleDescriptionAr: '',
      ruleDescriptionEn: '',
      actionPath: '/admin/customers',
      items: anomalousRows.map((a) => {
        const lineObj = anomalousLines.find((l) => l.Line_ID === a.Line_ID);
        const msisdn = lineObj?.msisdn ?? `#${a.Line_ID}`;
        return {
          id: a.Line_ID,
          label: `${msisdn} · ${Number(a.total ?? 0).toLocaleString('en-US')}`,
        };
      }),
    });
  }

  return {
    kpis: {
      totalCustomers,
      activeLines,
      openTickets,
      overdueTicketsCount: overdueTickets.length,
      revenue30dPiasters: Math.round(Number(revenueAgg?.total ?? 0) * 100),
      failedRatePercent:
        totalTxCount30d > 0 ? Math.round((failedTxCount / totalTxCount30d) * 1000) / 10 : 0,
    },
    insights,
    revenueSeries: Array.from(revenueByMonth.values()),
    topPlans: planPopularity.map((p) => {
      const detail = popularPlanDetails.find((d) => d.Plan_ID === p.Plan_ID);
      return {
        planId: p.Plan_ID,
        nameAr: detail?.Plan_Name ?? `Plan #${p.Plan_ID}`,
        nameEn: detail?.Plan_Name ?? `Plan #${p.Plan_ID}`,
        subscriptionsCount: p.c,
      };
    }),
  };
}

/* ------------------------------------------------------------------ */
/* Customers                                                           */
/* ------------------------------------------------------------------ */

export function listCustomersAdmin(
  params: { page: number; limit: number; skip: number; search?: string; status?: string },
) {
  const where: string[] = [];
  const values: unknown[] = [];
  if (params.status) {
    where.push('c.Customer_Status = ?');
    values.push(params.status);
  }
  if (params.search && params.search.trim()) {
    const q = `%${params.search.trim()}%`;
    where.push(`(
      c.Full_Name LIKE ? OR c.Email LIKE ? OR c.National_ID LIKE ?
      OR EXISTS (
        SELECT 1 FROM MOBILE_LINES l2
        JOIN NUMBER_ASSIGNMENTS na2 ON na2.Line_ID = l2.Line_ID AND na2.End_Date IS NULL
        JOIN PHONE_NUMBERS pn2 ON pn2.Number_ID = na2.Number_ID
        WHERE l2.Customer_ID = c.Customer_ID AND pn2.Phone_Number LIKE ?
      )
    )`);
    values.push(q, q, q, q);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const total = queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM CUSTOMERS c ${whereSql}`, values)?.c ?? 0;

  const rows = query<{
    Customer_ID: number;
    Full_Name: string;
    Email: string;
    National_ID: string;
    Governorate: string;
    City: string;
    Customer_Status: string;
    Registration_Date: string;
  }>(
    `SELECT c.Customer_ID, c.Full_Name, c.Email, c.National_ID, c.Governorate, c.City,
            c.Customer_Status, c.Registration_Date
     FROM CUSTOMERS c ${whereSql}
     ORDER BY c.Customer_ID ASC
     LIMIT ? OFFSET ?`,
    [...values, params.limit, params.skip],
  );

  const customerIds = rows.map((r) => r.Customer_ID);
  const linesByCustomer = new Map<number, Array<{ lineId: number; status: string; msisdn: string | null }>>();
  const countsByCustomer = new Map<number, { lines: number; tickets: number; transactions: number }>();

  if (customerIds.length > 0) {
    const ph = customerIds.map(() => '?').join(', ');
    const lineRows = query<{ Customer_ID: number; Line_ID: number; Line_Status: string; msisdn: string | null }>(
      `SELECT l.Customer_ID, l.Line_ID, l.Line_Status, pn.Phone_Number AS msisdn
       FROM MOBILE_LINES l
       LEFT JOIN NUMBER_ASSIGNMENTS na ON na.Line_ID = l.Line_ID AND na.End_Date IS NULL
       LEFT JOIN PHONE_NUMBERS pn ON pn.Number_ID = na.Number_ID
       WHERE l.Customer_ID IN (${ph}) AND l.Line_Status <> 'Deactivated'
       ORDER BY l.Line_ID`,
      customerIds,
    );
    for (const row of lineRows) {
      const arr = linesByCustomer.get(row.Customer_ID) ?? [];
      arr.push({ lineId: row.Line_ID, status: row.Line_Status, msisdn: row.msisdn });
      linesByCustomer.set(row.Customer_ID, arr);
    }

    const countRows = query<{
      Customer_ID: number;
      lines: number;
      tickets: number;
      transactions: number;
    }>(
      `SELECT c.Customer_ID,
              (SELECT COUNT(*) FROM MOBILE_LINES l WHERE l.Customer_ID = c.Customer_ID AND l.Line_Status <> 'Deactivated') AS lines,
              (SELECT COUNT(*) FROM SUPPORT_TICKETS t WHERE t.Customer_ID = c.Customer_ID) AS tickets,
              (SELECT COUNT(*) FROM TRANSACTIONS t2
               JOIN MOBILE_LINES l3 ON l3.Line_ID = t2.Line_ID
               WHERE l3.Customer_ID = c.Customer_ID) AS transactions
       FROM CUSTOMERS c WHERE c.Customer_ID IN (${ph})`,
      customerIds,
    );
    for (const row of countRows) {
      countsByCustomer.set(row.Customer_ID, {
        lines: row.lines,
        tickets: row.tickets,
        transactions: row.transactions,
      });
    }
  }

  const items = rows.map((r) => ({
    customerId: r.Customer_ID,
    fullName: r.Full_Name,
    email: r.Email,
    nationalId: r.National_ID,
    governorate: r.Governorate,
    city: r.City,
    status: r.Customer_Status,
    createdAt: isoDate(r.Registration_Date),
    lines: (linesByCustomer.get(r.Customer_ID) ?? []).map((l) => ({
      lineId: l.lineId,
      status: l.status,
      numberAssignments: l.msisdn ? [{ phoneNumber: { msisdn: l.msisdn } }] : [],
    })),
    _count: countsByCustomer.get(r.Customer_ID) ?? { lines: 0, tickets: 0, transactions: 0 },
  }));

  return { items, meta: buildPaginationMeta(params.page, params.limit, total) };
}

/**
 * Lightweight customer list for pickers (plan renew/charge sheet).
 * Returns ALL non-closed customers with their line count, optionally filtered
 * by name — unlike the paginated list endpoint this never hides customers.
 */
export function listCustomerOptionsAdmin(search?: string) {
  const where: string[] = ["c.Customer_Status <> 'Closed'"];
  const values: unknown[] = [];
  if (search && search.trim()) {
    where.push('c.Full_Name LIKE ?');
    values.push(`%${search.trim()}%`);
  }

  const rows = query<{ Customer_ID: number; Full_Name: string; lines: number }>(
    `SELECT c.Customer_ID, c.Full_Name,
            (SELECT COUNT(*) FROM MOBILE_LINES l
              WHERE l.Customer_ID = c.Customer_ID AND l.Line_Status <> 'Deactivated') AS lines
     FROM CUSTOMERS c
     WHERE ${where.join(' AND ')}
     ORDER BY c.Full_Name COLLATE NOCASE ASC
     LIMIT 500`,
    values,
  );

  return rows.map((r) => ({
    customerId: r.Customer_ID,
    fullName: r.Full_Name,
    linesCount: r.lines,
  }));
}

interface LineDetailRow {
  Line_ID: number;
  Customer_ID: number;
  Line_Status: string;
  Activation_Date: string | null;
  Deactivation_Date: string | null;
  msisdn: string | null;
  iccid: string | null;
  simType: string | null;
  Number_Assignment_ID: number | null;
  Number_ID: number | null;
  Number_Start: string | null;
  Sim_Assignment_ID: number | null;
  SIM_ID: number | null;
  Sim_Start: string | null;
}

export function getCustomerDetailAdmin(customerId: number) {
  const customer = queryOne<{
    Customer_ID: number;
    Full_Name: string;
    Email: string;
    National_ID: string;
    Governorate: string;
    City: string;
    Street: string | null;
    Customer_Status: string;
    Registration_Date: string;
    Date_Of_Birth: string;
  }>(
    `SELECT Customer_ID, Full_Name, Email, National_ID, Governorate, City, Street,
            Customer_Status, Registration_Date, Date_Of_Birth
     FROM CUSTOMERS WHERE Customer_ID = ?`,
    [customerId],
  );
  if (!customer) throw new AppError(404, 'NOT_FOUND', 'Customer not found');

  const lines = query<LineDetailRow>(
    `SELECT l.Line_ID, l.Customer_ID, l.Line_Status, l.Activation_Date, l.Deactivation_Date,
            pn.Phone_Number AS msisdn, sc.ICCID AS iccid, sc.SIM_Type AS simType,
            na.Assignment_ID AS Number_Assignment_ID, na.Number_ID, na.Start_Date AS Number_Start,
            sa.Assignment_ID AS Sim_Assignment_ID, sa.SIM_ID, sa.Start_Date AS Sim_Start
     FROM MOBILE_LINES l
     LEFT JOIN NUMBER_ASSIGNMENTS na ON na.Line_ID = l.Line_ID AND na.End_Date IS NULL
     LEFT JOIN PHONE_NUMBERS pn ON pn.Number_ID = na.Number_ID
     LEFT JOIN SIM_ASSIGNMENTS sa ON sa.Line_ID = l.Line_ID AND sa.End_Date IS NULL
     LEFT JOIN SIM_CARDS sc ON sc.SIM_ID = sa.SIM_ID
     WHERE l.Customer_ID = ?
     ORDER BY l.Line_ID`,
    [customerId],
  );

  const availablePlans = query<PlanRow>('SELECT * FROM PLANS WHERE Is_Active = 1 ORDER BY Plan_Price ASC').map(mapPlanRow);
  const availableNumbers = query<{ phoneNumberId: number; msisdn: string }>(
    `SELECT Number_ID AS phoneNumberId, Phone_Number AS msisdn FROM PHONE_NUMBERS
     WHERE Number_Status = 'Available' ORDER BY Number_ID DESC LIMIT 100`,
  );
  const availableSims = query<{ simId: number; iccid: string; simType: string }>(
    `SELECT SIM_ID AS simId, ICCID AS iccid, SIM_Type AS simType FROM SIM_CARDS
     WHERE SIM_Status = 'Available' ORDER BY SIM_ID DESC LIMIT 100`,
  );
  const branches = query<{ Branch_ID: number; Branch_Name: string }>(
    'SELECT Branch_ID, Branch_Name FROM BRANCHES ORDER BY Branch_ID ASC',
  );
  const recentTxRows = query<TxRow>(
    `${TX_SELECT}
     JOIN MOBILE_LINES l ON l.Line_ID = t.Line_ID
     WHERE l.Customer_ID = ?
     ORDER BY t.Transaction_Datetime DESC, t.Transaction_ID DESC
     LIMIT 12`,
    [customerId],
  );

  const balancesMap = getLineBalancesBatch(lines.map((l) => l.Line_ID));

  const lineIds = [...new Set(lines.map((l) => l.Line_ID))];
  const activeSubs = lineIds.length
    ? query<SubscriptionRow & { Purchase_Payment_Method: string | null; Purchase_Amount: number }>(
        `SELECT s.*, p.Plan_Name, p.Plan_Type, p.Plan_Price, p.Validity_Days, p.Is_Active AS Plan_Is_Active,
                t.Payment_Method AS Purchase_Payment_Method, t.Amount AS Purchase_Amount
         FROM SUBSCRIPTIONS s
         JOIN PLANS p ON p.Plan_ID = s.Plan_ID
         LEFT JOIN TRANSACTIONS t ON t.Transaction_ID = s.Purchase_Transaction_ID
         WHERE s.Line_ID IN (${lineIds.map(() => '?').join(', ')}) AND s.Subscription_Status = 'Active'
         ORDER BY s.Line_ID, s.Start_Date DESC`,
        lineIds,
      )
    : [];
  const subByLine = new Map<number, SubscriptionRow>();
  for (const sub of activeSubs) if (!subByLine.has(sub.Line_ID)) subByLine.set(sub.Line_ID, sub);

  const activeLinesCount = lines.filter((l) => l.Line_Status !== 'Deactivated').length;

  return {
    customer: {
      customerId: customer.Customer_ID,
      fullName: customer.Full_Name,
      email: customer.Email,
      nationalId: customer.National_ID,
      governorate: customer.Governorate,
      city: customer.City,
      address: customer.Street ?? '',
      status: customer.Customer_Status,
      createdAt: isoDate(customer.Registration_Date),
      dateOfBirth: isoDate(customer.Date_Of_Birth),
      contactNumbers: query<{ Contact_Number: string }>(
        'SELECT Contact_Number FROM CUSTOMER_CONTACT_NUMBERS WHERE Customer_ID = ? ORDER BY rowid',
        [customerId],
      ).map((c, idx) => ({
        contactId: idx + 1,
        customerId,
        contactNumber: c.Contact_Number,
        isPrimary: idx === 0,
        createdAt: isoDate(customer.Registration_Date),
      })),
    },
    maxLinesPerCustomer: MAX_LINES_PER_CUSTOMER,
    activeLinesCount,
    lines: lineIds.map((lineId) => {
      const l = lines.find((x) => x.Line_ID === lineId)!;
      const sub = subByLine.get(lineId) ?? null;
      return {
        lineId,
        status: l.Line_Status,
        lineType: 'Prepaid',
        activatedAt: isoDate(l.Activation_Date),
        branch: null,
        balancePiasters: balancesMap.get(lineId) ?? 0,
        activeNumber: l.Number_Assignment_ID
          ? {
              assignmentId: l.Number_Assignment_ID,
              phoneNumberId: l.Number_ID,
              msisdn: l.msisdn,
              startDate: isoDate(l.Number_Start),
            }
          : null,
        activeSim: l.Sim_Assignment_ID
          ? {
              assignmentId: l.Sim_Assignment_ID,
              simId: l.SIM_ID,
              iccid: l.iccid,
              simType: l.simType,
              startDate: isoDate(l.Sim_Start),
            }
          : null,
        activeSubscription: sub
          ? {
              subscriptionId: sub.Subscription_ID,
              lineId: sub.Line_ID,
              planId: sub.Plan_ID,
              transactionId: sub.Purchase_Transaction_ID,
              purchasePaymentMethod: (sub as SubscriptionRow & { Purchase_Payment_Method: string | null }).Purchase_Payment_Method ?? null,
              purchaseAmountPiasters: (sub as SubscriptionRow & { Purchase_Amount: number | null }).Purchase_Amount != null
                ? egpToPiasters(Number((sub as SubscriptionRow & { Purchase_Amount: number }).Purchase_Amount))
                : null,
              startDate: isoDate(sub.Start_Date),
              endDate: isoDate(sub.End_Date),
              status: sub.Subscription_Status,
              createdAt: isoDate(sub.Start_Date),
              plan: {
                planId: sub.Plan_ID,
                planCode: sub.Plan_Type,
                nameAr: sub.Plan_Name,
                nameEn: sub.Plan_Name,
                price: Math.round(Number(sub.Plan_Price) * 100),
                validityDays: sub.Validity_Days,
                isActive: Number(sub.Plan_Is_Active) === 1,
                allowances: allowancesForPlan(sub.Plan_ID),
              },
            }
          : null,
      };
    }),
    availablePlans,
    availableNumbers,
    availableSims,
    branches,
    recentTransactions: recentTxRows.map((t) => mapTxRow(t)),
  };
}

/* ------------------------------------------------------------------ */
/* Line lifecycle                                                      */
/* ------------------------------------------------------------------ */

export function createCustomerLineAdmin(params: {
  employeeId: number;
  customerId: number;
  phoneNumberId: number;
  simId?: number | null;
  ipAddress: string | null;
}) {
  return withTransaction(() => {
    const customer = queryOne<{ Customer_ID: number; Customer_Status: string }>(
      'SELECT Customer_ID, Customer_Status FROM CUSTOMERS WHERE Customer_ID = ?',
      [params.customerId],
    );
    if (!customer) throw new AppError(404, 'NOT_FOUND', 'Customer not found');
    if (customer.Customer_Status === 'Closed') throw new AppError(409, 'CONFLICT', 'Customer account is closed');

    const activeLinesCount = queryOne<{ c: number }>(
      "SELECT COUNT(*) AS c FROM MOBILE_LINES WHERE Customer_ID = ? AND Line_Status <> 'Deactivated'",
      [params.customerId],
    )?.c ?? 0;
    if (!canCustomerAddLine(activeLinesCount)) {
      throw new AppError(409, 'MAX_LINES_REACHED', 'الحد الأقصى للعميل هو خطان (رقمان) فقط');
    }

    const phone = queryOne<{ Number_ID: number; Phone_Number: string; Number_Status: string }>(
      'SELECT Number_ID, Phone_Number, Number_Status FROM PHONE_NUMBERS WHERE Number_ID = ?',
      [params.phoneNumberId],
    );
    if (!phone || phone.Number_Status !== 'Available') {
      throw new AppError(409, 'ASSIGNMENT_CONFLICT', 'Phone number is not available');
    }

    const openPhone = queryOne<{ Assignment_ID: number }>(
      'SELECT Assignment_ID FROM NUMBER_ASSIGNMENTS WHERE Number_ID = ? AND End_Date IS NULL',
      [params.phoneNumberId],
    );
    if (openPhone) {
      throw new AppError(409, 'ASSIGNMENT_CONFLICT', 'Phone number already assigned');
    }

    if (params.simId) {
      const sim = queryOne<{ SIM_ID: number; SIM_Status: string }>(
        'SELECT SIM_ID, SIM_Status FROM SIM_CARDS WHERE SIM_ID = ?',
        [params.simId],
      );
      if (!sim || sim.SIM_Status !== 'Available') {
        throw new AppError(409, 'ASSIGNMENT_CONFLICT', 'SIM card is not available');
      }
      const openSim = queryOne<{ Assignment_ID: number }>(
        'SELECT Assignment_ID FROM SIM_ASSIGNMENTS WHERE SIM_ID = ? AND End_Date IS NULL',
        [params.simId],
      );
      if (openSim) {
        throw new AppError(409, 'ASSIGNMENT_CONFLICT', 'SIM card already assigned');
      }
    }

    const today = nowSqlDateTime().slice(0, 10);
    const lineResult = execute(
      `INSERT INTO MOBILE_LINES (Customer_ID, Line_Status, Activation_Date, Deactivation_Date)
       VALUES (?, 'Active', ?, NULL)`,
      [params.customerId, today],
    );
    const lineId = Number(lineResult.lastInsertRowid);

    execute(
      'INSERT INTO NUMBER_ASSIGNMENTS (Line_ID, Number_ID, Start_Date, End_Date) VALUES (?, ?, ?, NULL)',
      [lineId, params.phoneNumberId, today],
    );
    execute("UPDATE PHONE_NUMBERS SET Number_Status = 'Assigned' WHERE Number_ID = ?", [params.phoneNumberId]);

    if (params.simId) {
      execute(
        'INSERT INTO SIM_ASSIGNMENTS (Line_ID, SIM_ID, Start_Date, End_Date) VALUES (?, ?, ?, NULL)',
        [lineId, params.simId, today],
      );
      execute("UPDATE SIM_CARDS SET SIM_Status = 'Active' WHERE SIM_ID = ?", [params.simId]);
    }

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.employeeId,
      action: 'CUSTOMER_LINE_CREATED',
      entityType: 'MOBILE_LINE',
      entityId: lineId,
      afterSummary: {
        customerId: params.customerId,
        msisdn: phone.Phone_Number,
        lineId,
      },
      ipAddress: params.ipAddress,
    });

    return { lineId, customerId: params.customerId, status: 'Active', lineType: 'Prepaid' };
  });
}

export function updateLineStatusAdmin(params: {
  employeeId: number;
  customerId: number;
  lineId: number;
  status: 'Active' | 'Suspended' | 'Deactivated';
  ipAddress: string | null;
}) {
  return withTransaction(() => {
    const line = queryOne<{ Line_ID: number; Line_Status: string }>(
      'SELECT Line_ID, Line_Status FROM MOBILE_LINES WHERE Line_ID = ? AND Customer_ID = ?',
      [params.lineId, params.customerId],
    );
    if (!line) throw new AppError(404, 'NOT_FOUND', 'Line not found');
    if (line.Line_Status === 'Deactivated' && params.status !== 'Deactivated') {
      throw new AppError(409, 'CONFLICT', 'Terminated line cannot be reactivated');
    }

    const today = nowSqlDateTime().slice(0, 10);
    if (params.status === 'Deactivated') {
      const openNums = query<{ Assignment_ID: number; Number_ID: number }>(
        'SELECT Assignment_ID, Number_ID FROM NUMBER_ASSIGNMENTS WHERE Line_ID = ? AND End_Date IS NULL',
        [params.lineId],
      );
      for (const na of openNums) {
        execute('UPDATE NUMBER_ASSIGNMENTS SET End_Date = ? WHERE Assignment_ID = ?', [today, na.Assignment_ID]);
        execute("UPDATE PHONE_NUMBERS SET Number_Status = 'Available' WHERE Number_ID = ?", [na.Number_ID]);
      }

      const openSims = query<{ Assignment_ID: number; SIM_ID: number }>(
        'SELECT Assignment_ID, SIM_ID FROM SIM_ASSIGNMENTS WHERE Line_ID = ? AND End_Date IS NULL',
        [params.lineId],
      );
      for (const sa of openSims) {
        execute('UPDATE SIM_ASSIGNMENTS SET End_Date = ? WHERE Assignment_ID = ?', [today, sa.Assignment_ID]);
        execute("UPDATE SIM_CARDS SET SIM_Status = 'Available' WHERE SIM_ID = ?", [sa.SIM_ID]);
      }

      execute(
        "UPDATE SUBSCRIPTIONS SET Subscription_Status = 'Cancelled', End_Date = ? WHERE Line_ID = ? AND Subscription_Status = 'Active'",
        [today, params.lineId],
      );
      execute('UPDATE MOBILE_LINES SET Deactivation_Date = ? WHERE Line_ID = ?', [today, params.lineId]);
    }

    execute('UPDATE MOBILE_LINES SET Line_Status = ? WHERE Line_ID = ?', [params.status, params.lineId]);

    // Suspending a line also suspends its linked SIM (they appear together as
    // "stopped for this customer" in the inventory suspended-lines card);
    // re-activating the line restores the SIM.
    if (params.status === 'Suspended') {
      execute(
        "UPDATE SIM_CARDS SET SIM_Status = 'Suspended' WHERE SIM_ID IN (SELECT SIM_ID FROM SIM_ASSIGNMENTS WHERE Line_ID = ? AND End_Date IS NULL)",
        [params.lineId],
      );
    } else if (params.status === 'Active') {
      execute(
        "UPDATE SIM_CARDS SET SIM_Status = 'Active' WHERE SIM_Status = 'Suspended' AND SIM_ID IN (SELECT SIM_ID FROM SIM_ASSIGNMENTS WHERE Line_ID = ? AND End_Date IS NULL)",
        [params.lineId],
      );
    }

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.employeeId,
      action: 'LINE_STATUS_UPDATED',
      entityType: 'MOBILE_LINE',
      entityId: params.lineId,
      beforeSummary: { status: line.Line_Status },
      afterSummary: { status: params.status, lineId: params.lineId },
      ipAddress: params.ipAddress,
    });

    return { lineId: params.lineId, customerId: params.customerId, status: params.status };
  });
}

export function unassignLineNumberAdmin(params: {
  employeeId: number;
  customerId: number;
  lineId: number;
  ipAddress: string | null;
}) {
  return withTransaction(() => {
    const line = queryOne<{ Line_ID: number }>(
      'SELECT Line_ID FROM MOBILE_LINES WHERE Line_ID = ? AND Customer_ID = ?',
      [params.lineId, params.customerId],
    );
    if (!line) throw new AppError(404, 'NOT_FOUND', 'Line not found');

    const openNum = queryOne<{ Assignment_ID: number; Number_ID: number; Phone_Number: string }>(
      `SELECT na.Assignment_ID, na.Number_ID, pn.Phone_Number
       FROM NUMBER_ASSIGNMENTS na
       JOIN PHONE_NUMBERS pn ON pn.Number_ID = na.Number_ID
       WHERE na.Line_ID = ? AND na.End_Date IS NULL`,
      [params.lineId],
    );
    if (!openNum) throw new AppError(404, 'NOT_FOUND', 'No active number assigned to this line');

    execute('UPDATE NUMBER_ASSIGNMENTS SET End_Date = ? WHERE Assignment_ID = ?', [
      nowSqlDateTime().slice(0, 10),
      openNum.Assignment_ID,
    ]);
    execute("UPDATE PHONE_NUMBERS SET Number_Status = 'Available' WHERE Number_ID = ?", [openNum.Number_ID]);

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.employeeId,
      action: 'NUMBER_UNASSIGNED',
      entityType: 'MOBILE_LINE',
      entityId: params.lineId,
      afterSummary: { msisdn: openNum.Phone_Number, lineId: params.lineId },
      ipAddress: params.ipAddress,
    });

    return { releasedMsisdn: openNum.Phone_Number };
  });
}

/**
 * Shared hard-delete core used by the customer screen AND by the inventory
 * screen (when a number or SIM that belongs to a customer is deleted there),
 * AND by the owner screen when a whole customer account is deleted.
 * Removes the line with EVERYTHING attached to it: the line itself, its
 * phone number rows, its SIM card rows, its balance/transactions,
 * subscriptions and usage history.
 */
export function hardDeleteLineCore(lineId: number): {
  customerId: number;
  removedNumbers: string[];
  removedSims: string[];
} {
  const line = queryOne<{ Line_ID: number; Customer_ID: number }>(
    'SELECT Line_ID, Customer_ID FROM MOBILE_LINES WHERE Line_ID = ?',
    [lineId],
  );
  if (!line) throw new AppError(404, 'NOT_FOUND', 'Line not found');

  const openNums = query<{ Number_ID: number }>(
    'SELECT Number_ID FROM NUMBER_ASSIGNMENTS WHERE Line_ID = ? AND End_Date IS NULL',
    [lineId],
  );
  const openSims = query<{ SIM_ID: number }>(
    'SELECT SIM_ID FROM SIM_ASSIGNMENTS WHERE Line_ID = ? AND End_Date IS NULL',
    [lineId],
  );
  const numberIds = openNums.map((n) => n.Number_ID);
  const simIds = openSims.map((s) => s.SIM_ID);

  // Remember what is being removed, for the audit trail and the response.
  const removedNumbers = numberIds.length
    ? query<{ Phone_Number: string }>(
        `SELECT Phone_Number FROM PHONE_NUMBERS WHERE Number_ID IN (${numberIds.map(() => '?').join(', ')})`,
        numberIds,
      ).map((r) => r.Phone_Number)
    : [];
  const removedSims = simIds.length
    ? query<{ ICCID: string }>(
        `SELECT ICCID FROM SIM_CARDS WHERE SIM_ID IN (${simIds.map(() => '?').join(', ')})`,
        simIds,
      ).map((r) => r.ICCID)
    : [];

  // Children first (foreign_keys = ON): usage charges, usage records,
  // subscriptions (they reference the purchase transaction), then the
  // transactions themselves (APP_TRANSACTION_META rows cascade).
  execute(
    `DELETE FROM USAGE_CHARGES
     WHERE Usage_ID IN (SELECT Usage_ID FROM USAGE_RECORDS WHERE Line_ID = ?)
        OR Transaction_ID IN (SELECT Transaction_ID FROM TRANSACTIONS WHERE Line_ID = ?)`,
    [lineId, lineId],
  );
  execute('DELETE FROM USAGE_RECORDS WHERE Line_ID = ?', [lineId]);
  execute('DELETE FROM SUBSCRIPTIONS WHERE Line_ID = ?', [lineId]);
  execute('DELETE FROM TRANSACTIONS WHERE Line_ID = ?', [lineId]);
  // Tickets belong to the customer — only the line link is removed.
  execute('UPDATE SUPPORT_TICKETS SET Line_ID = NULL WHERE Line_ID = ?', [lineId]);
  execute('DELETE FROM NUMBER_ASSIGNMENTS WHERE Line_ID = ?', [lineId]);
  execute('DELETE FROM SIM_ASSIGNMENTS WHERE Line_ID = ?', [lineId]);
  execute('DELETE FROM MOBILE_LINES WHERE Line_ID = ?', [lineId]);

  // The number rows and SIM card rows themselves are deleted permanently
  // (also wiping their historical assignment rows so no orphans remain).
  for (const numberId of numberIds) {
    execute('DELETE FROM NUMBER_ASSIGNMENTS WHERE Number_ID = ?', [numberId]);
    execute('DELETE FROM PHONE_NUMBERS WHERE Number_ID = ?', [numberId]);
  }
  for (const simId of simIds) {
    execute('DELETE FROM SIM_ASSIGNMENTS WHERE SIM_ID = ?', [simId]);
    execute('DELETE FROM SIM_CARDS WHERE SIM_ID = ?', [simId]);
  }

  return { customerId: line.Customer_ID, removedNumbers, removedSims };
}

export function deleteLineCascadeAdmin(params: {
  employeeId: number;
  customerId: number;
  lineId: number;
  ipAddress: string | null;
}) {
  return withTransaction(() => {
    const line = queryOne<{ Line_ID: number }>(
      'SELECT Line_ID FROM MOBILE_LINES WHERE Line_ID = ? AND Customer_ID = ?',
      [params.lineId, params.customerId],
    );
    if (!line) throw new AppError(404, 'NOT_FOUND', 'Line not found');

    const { removedNumbers, removedSims } = hardDeleteLineCore(params.lineId);

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.employeeId,
      action: 'LINE_DELETED_PERMANENTLY',
      entityType: 'MOBILE_LINE',
      entityId: params.lineId,
      afterSummary: {
        lineId: params.lineId,
        customerId: params.customerId,
        numbers: removedNumbers,
        sims: removedSims,
        customerId_kept: true,
      },
      ipAddress: params.ipAddress,
    });

    return {
      lineId: params.lineId,
      deletedNumbers: removedNumbers,
      deletedSims: removedSims,
    };
  });
}

export function assignPlanToLineAdmin(params: {
  employeeId: number;
  customerId: number;
  lineId: number;
  planId: number;
  paymentMethod: 'Cash' | 'Wallet';
  ipAddress: string | null;
}) {
  return withTransaction(() => {
    const line = queryOne<{ Line_ID: number; Line_Status: string }>(
      'SELECT Line_ID, Line_Status FROM MOBILE_LINES WHERE Line_ID = ? AND Customer_ID = ?',
      [params.lineId, params.customerId],
    );
    const plan = queryOne<PlanRow>('SELECT * FROM PLANS WHERE Plan_ID = ?', [params.planId]);
    if (!line) throw new AppError(404, 'NOT_FOUND', 'Line not found');
    if (line.Line_Status !== 'Active') {
      throw new AppError(409, 'CONFLICT', 'Line must be active to activate a plan');
    }
    if (!plan || Number(plan.Is_Active) !== 1) {
      throw new AppError(404, 'NOT_FOUND', 'Active plan not found');
    }

    const pricePiasters = Math.round(Number(plan.Plan_Price) * 100);
    if (params.paymentMethod === 'Wallet') {
      const balance = getLineBalancePiasters(params.lineId);
      if (balance < pricePiasters) {
        throw new AppError(409, 'CONFLICT', 'Insufficient line wallet balance');
      }
    }

    const now = nowSqlDateTime();
    const today = now.slice(0, 10);
    execute(
      "UPDATE SUBSCRIPTIONS SET Subscription_Status = 'Cancelled', End_Date = ? WHERE Line_ID = ? AND Subscription_Status = 'Active'",
      [today, params.lineId],
    );

    const refCode = `ADM-${generateRefCode()}`;
    const txResult = execute(
      `INSERT INTO TRANSACTIONS
         (Line_ID, Transaction_Type, Amount, Transaction_Datetime, Payment_Method, Transaction_Status, Recharge_Serial)
       VALUES (?, 'Plan_Purchase', ?, ?, ?, 'Completed', NULL)`,
      [params.lineId, plan.Plan_Price, now, params.paymentMethod],
    );
    const transactionId = Number(txResult.lastInsertRowid);
    execute(
      'INSERT INTO APP_TRANSACTION_META (Transaction_ID, Reference_Code, Customer_ID, Description) VALUES (?, ?, ?, ?)',
      [transactionId, refCode, params.customerId, `تفعيل باقة ${plan.Plan_Name}`],
    );

    const endDate = addDaysSql(today, plan.Validity_Days).slice(0, 10);
    const subResult = execute(
      `INSERT INTO SUBSCRIPTIONS
         (Line_ID, Plan_ID, Purchase_Transaction_ID, Start_Date, End_Date, Subscription_Status)
       VALUES (?, ?, ?, ?, ?, 'Active')`,
      [params.lineId, params.planId, transactionId, today, endDate],
    );
    const subscriptionId = Number(subResult.lastInsertRowid);

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.employeeId,
      action: 'ADMIN_SUBSCRIPTION_ADDED',
      entityType: 'SUBSCRIPTION',
      entityId: subscriptionId,
      afterSummary: {
        planType: plan.Plan_Type,
        lineId: params.lineId,
        price: pricePiasters,
      },
      ipAddress: params.ipAddress,
    });

    const subRow = queryOne<SubscriptionRow>(
      `SELECT s.*, p.Plan_Name, p.Plan_Type, p.Plan_Price, p.Validity_Days, p.Is_Active AS Plan_Is_Active
       FROM SUBSCRIPTIONS s JOIN PLANS p ON p.Plan_ID = s.Plan_ID
       WHERE s.Subscription_ID = ?`,
      [subscriptionId],
    )!;
    return {
      subscriptionId: subRow.Subscription_ID,
      lineId: subRow.Line_ID,
      planId: subRow.Plan_ID,
      transactionId: subRow.Purchase_Transaction_ID,
      startDate: isoDate(subRow.Start_Date),
      endDate: isoDate(subRow.End_Date),
      status: subRow.Subscription_Status,
      createdAt: isoDate(subRow.Start_Date),
      plan: {
        planId: subRow.Plan_ID,
        planCode: subRow.Plan_Type,
        nameAr: subRow.Plan_Name,
        nameEn: subRow.Plan_Name,
        price: Math.round(Number(subRow.Plan_Price) * 100),
        validityDays: subRow.Validity_Days,
        isActive: Number(subRow.Plan_Is_Active) === 1,
      },
    };
  });
}

export function cancelLineSubscriptionAdmin(params: {
  employeeId: number;
  customerId: number;
  lineId: number;
  /** When true, the amount actually deducted from the wallet (Wallet-paid
   *  purchase) is credited back to the line balance. */
  refund?: boolean;
  ipAddress: string | null;
}) {
  return withTransaction(() => {
    const line = queryOne<{ Line_ID: number }>(
      'SELECT Line_ID FROM MOBILE_LINES WHERE Line_ID = ? AND Customer_ID = ?',
      [params.lineId, params.customerId],
    );
    if (!line) throw new AppError(404, 'NOT_FOUND', 'Line not found');

    const activeSub = queryOne<SubscriptionRow>(
      `SELECT s.*, p.Plan_Name, p.Plan_Type, p.Plan_Price, p.Validity_Days, p.Is_Active AS Plan_Is_Active
       FROM SUBSCRIPTIONS s JOIN PLANS p ON p.Plan_ID = s.Plan_ID
       WHERE s.Line_ID = ? AND s.Subscription_Status = 'Active'`,
      [params.lineId],
    );
    if (!activeSub) throw new AppError(404, 'NOT_FOUND', 'No active subscription on this line');

    execute(
      "UPDATE SUBSCRIPTIONS SET Subscription_Status = 'Cancelled', End_Date = ? WHERE Subscription_ID = ?",
      [nowSqlDateTime().slice(0, 10), activeSub.Subscription_ID],
    );

    // Optional refund: only the amount that was ACTUALLY deducted from the
    // line wallet (a Wallet-paid Plan_Purchase) can be refunded. Cash
    // activations never touched the balance, so there is nothing to refund.
    let refundTransactionId: number | null = null;
    let refundAmountPiasters = 0;
    if (params.refund) {
      const purchase = queryOne<{ Payment_Method: string | null; Amount: number }>(
        'SELECT Payment_Method, Amount FROM TRANSACTIONS WHERE Transaction_ID = ?',
        [activeSub.Purchase_Transaction_ID],
      );
      if (!purchase || purchase.Payment_Method !== 'Wallet') {
        throw new AppError(
          409,
          'CONFLICT',
          'Nothing to refund because this plan was activated directly and no amount was deducted from the line wallet',
        );
      }
      const refCode = `RFD-${generateRefCode()}`;
      const txResult = execute(
        `INSERT INTO TRANSACTIONS
           (Line_ID, Transaction_Type, Amount, Transaction_Datetime, Payment_Method, Transaction_Status, Recharge_Serial)
         VALUES (?, 'Recharge', ?, ?, 'Cash', 'Completed', ?)`,
        [params.lineId, purchase.Amount, nowSqlDateTime(), refCode],
      );
      refundTransactionId = Number(txResult.lastInsertRowid);
      refundAmountPiasters = egpToPiasters(Number(purchase.Amount));
      execute(
        'INSERT INTO APP_TRANSACTION_META (Transaction_ID, Reference_Code, Customer_ID, Description) VALUES (?, ?, ?, ?)',
        [refundTransactionId, refCode, params.customerId, `استرداد قيمة باقة ${activeSub.Plan_Name}`],
      );
    }

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.employeeId,
      action: 'ADMIN_SUBSCRIPTION_CANCELLED',
      entityType: 'SUBSCRIPTION',
      entityId: activeSub.Subscription_ID,
      afterSummary: {
        planType: activeSub.Plan_Type,
        lineId: params.lineId,
        refunded: params.refund === true,
        refundAmountPiasters,
      },
      ipAddress: params.ipAddress,
    });

    return {
      subscriptionId: activeSub.Subscription_ID,
      lineId: activeSub.Line_ID,
      planId: activeSub.Plan_ID,
      transactionId: activeSub.Purchase_Transaction_ID,
      refundTransactionId,
      refundAmountPiasters,
      startDate: isoDate(activeSub.Start_Date),
      endDate: nowSqlDateTime().slice(0, 10),
      status: 'Cancelled',
      createdAt: isoDate(activeSub.Start_Date),
    };
  });
}

export function adjustLineBalanceAdmin(params: {
  employeeId: number;
  customerId: number;
  lineId: number;
  amountPiasters: number;
  reason?: string;
  ipAddress: string | null;
}) {
  return withTransaction(() => {
    const line = queryOne<{ Line_ID: number; Line_Status: string }>(
      'SELECT Line_ID, Line_Status FROM MOBILE_LINES WHERE Line_ID = ? AND Customer_ID = ?',
      [params.lineId, params.customerId],
    );
    if (!line) throw new AppError(404, 'NOT_FOUND', 'Line not found');
    if (line.Line_Status === 'Deactivated') {
      throw new AppError(409, 'CONFLICT', 'Cannot credit a terminated line');
    }

    // ERD has no 'Adjustment' type: an administrative credit is stored as a
    // Recharge row with a unique ADJ- serial (B8 treats Recharge as +balance).
    const refCode = `ADJ-${generateRefCode()}`;
    const now = nowSqlDateTime();
    const txResult = execute(
      `INSERT INTO TRANSACTIONS
         (Line_ID, Transaction_Type, Amount, Transaction_Datetime, Payment_Method, Transaction_Status, Recharge_Serial)
       VALUES (?, 'Recharge', ?, ?, 'Cash', 'Completed', ?)`,
      [params.lineId, piastersToEgp(params.amountPiasters), now, refCode],
    );
    const transactionId = Number(txResult.lastInsertRowid);
    execute(
      'INSERT INTO APP_TRANSACTION_META (Transaction_ID, Reference_Code, Customer_ID, Description) VALUES (?, ?, ?, ?)',
      [transactionId, refCode, params.customerId, params.reason?.trim() || 'إضافة رصيد إدارية'],
    );

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.employeeId,
      action: 'ADMIN_BALANCE_ADJUSTED',
      entityType: 'TRANSACTION',
      entityId: transactionId,
      afterSummary: {
        amount: params.amountPiasters,
        lineId: params.lineId,
        referenceCode: refCode,
      },
      ipAddress: params.ipAddress,
    });

    const txRow = queryOne<TxRow>(`${TX_SELECT} WHERE t.Transaction_ID = ?`, [transactionId])!;
    return mapTxRow(txRow);
  });
}

export function updateCustomerStatusAdmin(params: {
  employeeId: number;
  customerId: number;
  status: 'Active' | 'Suspended' | 'Closed';
  ipAddress: string | null;
}) {
  return withTransaction(() => {
    const existing = queryOne<{ Customer_ID: number; Customer_Status: string; Full_Name: string; Email: string }>(
      'SELECT Customer_ID, Customer_Status, Full_Name, Email FROM CUSTOMERS WHERE Customer_ID = ?',
      [params.customerId],
    );
    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Customer not found');

    execute('UPDATE CUSTOMERS SET Customer_Status = ? WHERE Customer_ID = ?', [params.status, params.customerId]);

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.employeeId,
      action: 'CUSTOMER_STATUS_UPDATED',
      entityType: 'CUSTOMER',
      entityId: params.customerId,
      beforeSummary: { status: existing.Customer_Status },
      afterSummary: { status: params.status },
      ipAddress: params.ipAddress,
    });
    return {
      customerId: existing.Customer_ID,
      fullName: existing.Full_Name,
      email: existing.Email,
      status: params.status,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Inventory & B3 assignment lifecycle                                 */
/* ------------------------------------------------------------------ */

export function getInventoryAdmin(
  params: { page: number; limit: number; skip: number; status?: string; search?: string },
) {
  const numberWhere: string[] = [];
  const numberValues: unknown[] = [];
  const simWhere: string[] = [];
  const simValues: unknown[] = [];

  if (params.status) {
    numberWhere.push('pn.Number_Status = ?');
    numberValues.push(params.status);
    simWhere.push('sc.SIM_Status = ?');
    simValues.push(params.status);
  }
  if (params.search && params.search.trim()) {
    const q = `%${params.search.trim()}%`;
    numberWhere.push('pn.Phone_Number LIKE ?');
    numberValues.push(q);
    simWhere.push('sc.ICCID LIKE ?');
    simValues.push(q);
  }
  const numberWhereSql = numberWhere.length ? `WHERE ${numberWhere.join(' AND ')}` : '';
  const simWhereSql = simWhere.length ? `WHERE ${simWhere.join(' AND ')}` : '';

  const phoneNumbers = query<Record<string, unknown>>(
    `SELECT pn.Number_ID AS phoneNumberId, pn.Phone_Number AS msisdn, pn.Number_Status AS status,
            na.Assignment_ID AS openAssignmentId, l.Line_ID AS openLineId, c.Full_Name AS openCustomerName,
            l.Line_Status AS openLineStatus
     FROM PHONE_NUMBERS pn
     LEFT JOIN NUMBER_ASSIGNMENTS na ON na.Number_ID = pn.Number_ID AND na.End_Date IS NULL
     LEFT JOIN MOBILE_LINES l ON l.Line_ID = na.Line_ID
     LEFT JOIN CUSTOMERS c ON c.Customer_ID = l.Customer_ID
     ${numberWhereSql}
     ORDER BY pn.Number_ID DESC
     LIMIT ? OFFSET ?`,
    [...numberValues, params.limit, params.skip],
  ).map((p) => ({
    phoneNumberId: p.phoneNumberId,
    msisdn: p.msisdn,
    status: p.status,
    imsi: null,
    createdAt: null,
    assignments: p.openAssignmentId
      ? [
          {
            assignmentId: p.openAssignmentId,
            lineId: p.openLineId,
            line: { customer: { fullName: p.openCustomerName }, status: p.openLineStatus },
          },
        ]
      : [],
  }));

  const numbersTotal = queryOne<{ c: number }>(
    `SELECT COUNT(*) AS c FROM PHONE_NUMBERS pn ${numberWhereSql}`,
    numberValues,
  )?.c ?? 0;

  const simCards = query<Record<string, unknown>>(
    `SELECT sc.SIM_ID AS simId, sc.ICCID AS iccid, sc.SIM_Type AS simType, sc.SIM_Status AS status,
            sc.Activation_Date, sa.Assignment_ID AS openAssignmentId, l.Line_ID AS openLineId,
            c.Full_Name AS openCustomerName, l.Line_Status AS openLineStatus
     FROM SIM_CARDS sc
     LEFT JOIN SIM_ASSIGNMENTS sa ON sa.SIM_ID = sc.SIM_ID AND sa.End_Date IS NULL
     LEFT JOIN MOBILE_LINES l ON l.Line_ID = sa.Line_ID
     LEFT JOIN CUSTOMERS c ON c.Customer_ID = l.Customer_ID
     ${simWhereSql}
     ORDER BY sc.SIM_ID DESC
     LIMIT ? OFFSET ?`,
    [...simValues, params.limit, params.skip],
  ).map((s) => ({
    simId: s.simId,
    iccid: s.iccid,
    simType: s.simType,
    status: s.status,
    imsi: null,
    createdAt: isoDate(s.Activation_Date as string | null),
    assignments: s.openAssignmentId
      ? [
          {
            assignmentId: s.openAssignmentId,
            lineId: s.openLineId,
            line: { customer: { fullName: s.openCustomerName }, status: s.openLineStatus },
          },
        ]
      : [],
  }));

  const simsTotal = queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM SIM_CARDS sc ${simWhereSql}`, simValues)?.c ?? 0;
  const pendingSimsCount = queryOne<{ c: number }>(
    `SELECT COUNT(*) AS c FROM SIM_CARDS WHERE SIM_Status = 'Suspended'`,
  )?.c ?? 0;
  const suspendedLinesCount = queryOne<{ c: number }>(
    `SELECT COUNT(*) AS c FROM MOBILE_LINES WHERE Line_Status = 'Suspended'`,
  )?.c ?? 0;

  const availableNumbers = query<{ phoneNumberId: number; msisdn: string }>(
    `SELECT Number_ID AS phoneNumberId, Phone_Number AS msisdn FROM PHONE_NUMBERS
     WHERE Number_Status = 'Available' ORDER BY Number_ID DESC LIMIT 100`,
  );
  const availableSims = query<{ simId: number; iccid: string; simType: string }>(
    `SELECT SIM_ID AS simId, ICCID AS iccid, SIM_Type AS simType FROM SIM_CARDS
     WHERE SIM_Status = 'Available' ORDER BY SIM_ID DESC LIMIT 100`,
  );

  const unassignedLines = query<{
    lineId: number;
    customerId: number;
    fullName: string;
    hasNumber: number;
    hasSim: number;
  }>(
    `SELECT l.Line_ID AS lineId, l.Customer_ID AS customerId, c.Full_Name AS fullName,
            EXISTS (SELECT 1 FROM NUMBER_ASSIGNMENTS na WHERE na.Line_ID = l.Line_ID AND na.End_Date IS NULL) AS hasNumber,
            EXISTS (SELECT 1 FROM SIM_ASSIGNMENTS sa WHERE sa.Line_ID = l.Line_ID AND sa.End_Date IS NULL) AS hasSim
     FROM MOBILE_LINES l
     JOIN CUSTOMERS c ON c.Customer_ID = l.Customer_ID
     WHERE l.Line_Status = 'Active'
       AND (NOT EXISTS (SELECT 1 FROM NUMBER_ASSIGNMENTS na2 WHERE na2.Line_ID = l.Line_ID AND na2.End_Date IS NULL)
            OR NOT EXISTS (SELECT 1 FROM SIM_ASSIGNMENTS sa2 WHERE sa2.Line_ID = l.Line_ID AND sa2.End_Date IS NULL))`,
  ).map((l) => ({
    lineId: l.lineId,
    customer: { customerId: l.customerId, fullName: l.fullName },
    numberAssignments: l.hasNumber ? [{ assignmentId: 1 }] : [],
    simAssignments: l.hasSim ? [{ assignmentId: 1 }] : [],
  }));

  const customers = query<{ Customer_ID: number; Full_Name: string; activeLines: number }>(
    `SELECT c.Customer_ID, c.Full_Name,
            (SELECT COUNT(*) FROM MOBILE_LINES l WHERE l.Customer_ID = c.Customer_ID AND l.Line_Status <> 'Deactivated') AS activeLines
     FROM CUSTOMERS c WHERE c.Customer_Status <> 'Closed' ORDER BY c.Customer_ID ASC LIMIT 100`,
  ).map((c) => ({
    customerId: c.Customer_ID,
    fullName: c.Full_Name,
    activeLinesCount: c.activeLines,
  }));

  const branches = query<{ branchId: number; branchName: string }>(
    'SELECT Branch_ID AS branchId, Branch_Name AS branchName FROM BRANCHES ORDER BY Branch_ID ASC',
  );

  return {
    phoneNumbers,
    numbersMeta: buildPaginationMeta(params.page, params.limit, numbersTotal),
    simCards,
    simsMeta: buildPaginationMeta(params.page, params.limit, simsTotal),
    availableNumbers,
    availableSims,
    unassignedLines,
    maxLinesPerCustomer: MAX_LINES_PER_CUSTOMER,
    customers,
    branches,
    counts: {
      availableNumbers: availableNumbers.length,
      availableSims: availableSims.length,
      unassignedLines: unassignedLines.length,
      suspendedLines: suspendedLinesCount,
      pendingSims: pendingSimsCount,
    },
  };
}

export function createPhoneNumberAdmin(params: {
  employeeId: number;
  msisdn: string;
  ipAddress: string | null;
}) {
  return withTransaction(() => {
    const cleanMsisdn = params.msisdn.trim();
    const existing = queryOne<{ Number_ID: number }>(
      'SELECT Number_ID FROM PHONE_NUMBERS WHERE Phone_Number = ?',
      [cleanMsisdn],
    );
    if (existing) {
      throw new AppError(409, 'CONFLICT', 'Phone number already exists');
    }

    const res = execute(
      "INSERT INTO PHONE_NUMBERS (Phone_Number, Number_Status) VALUES (?, 'Available')",
      [cleanMsisdn],
    );
    const created = {
      phoneNumberId: Number(res.lastInsertRowid),
      msisdn: cleanMsisdn,
      status: 'Available',
    };

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.employeeId,
      action: 'PHONE_NUMBER_CREATED',
      entityType: 'PHONE_NUMBER',
      entityId: created.phoneNumberId,
      afterSummary: { msisdn: created.msisdn },
      ipAddress: params.ipAddress,
    });

    return created;
  });
}

export function createSimCardAdmin(params: {
  employeeId: number;
  iccid: string;
  imsi?: string;
  simType: 'Physical' | 'eSIM';
  ipAddress: string | null;
}) {
  return withTransaction(() => {
    const cleanIccid = params.iccid.trim();
    const existing = queryOne<{ SIM_ID: number }>('SELECT SIM_ID FROM SIM_CARDS WHERE ICCID = ?', [cleanIccid]);
    if (existing) {
      throw new AppError(409, 'CONFLICT', 'SIM ICCID or IMSI already exists');
    }

    const res = execute(
      "INSERT INTO SIM_CARDS (ICCID, SIM_Type, SIM_Status, Activation_Date) VALUES (?, ?, 'Available', NULL)",
      [cleanIccid, params.simType],
    );
    const created = {
      simId: Number(res.lastInsertRowid),
      iccid: cleanIccid,
      simType: params.simType,
      status: 'Available',
    };

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.employeeId,
      action: 'SIM_CARD_CREATED',
      entityType: 'SIM_CARD',
      entityId: created.simId,
      afterSummary: { iccid: created.iccid, simType: created.simType },
      ipAddress: params.ipAddress,
    });

    return created;
  });
}

/* ------------------------------------------------------------------ */
/* Inventory item lifecycle: suspend / activate / permanently delete   */
/* ------------------------------------------------------------------ */

/**
 * Suspend or re-activate an inventory PHONE NUMBER — works for ANY number,
 * even one that belongs to a customer line.
 *  - 'Retired'   = suspended (stopped), not usable until re-activated.
 *  - 'Available' = back in the free pool.
 * When the number belongs to a customer line, suspending it also suspends
 * the customer's line AND the SIM assigned to that line (they stop together).
 * Re-activating brings the line, the number and its SIM back to work.
 */
export function setPhoneNumberStatusAdmin(params: {
  employeeId: number;
  numberId: number;
  status: 'Available' | 'Retired';
  ipAddress: string | null;
}) {
  return withTransaction(() => {
    const number = queryOne<{ Number_ID: number; Phone_Number: string; Number_Status: string }>(
      'SELECT Number_ID, Phone_Number, Number_Status FROM PHONE_NUMBERS WHERE Number_ID = ?',
      [params.numberId],
    );
    if (!number) throw new AppError(404, 'NOT_FOUND', 'Phone number not found');

    const openAssignment = queryOne<{ Assignment_ID: number; Line_ID: number }>(
      'SELECT Assignment_ID, Line_ID FROM NUMBER_ASSIGNMENTS WHERE Number_ID = ? AND End_Date IS NULL',
      [params.numberId],
    );

    if (openAssignment) {
      const line = queryOne<{ Line_ID: number; Customer_ID: number; Line_Status: string }>(
        'SELECT Line_ID, Customer_ID, Line_Status FROM MOBILE_LINES WHERE Line_ID = ?',
        [openAssignment.Line_ID],
      );
      if (!line) throw new AppError(404, 'NOT_FOUND', 'Line not found');

      if (params.status === 'Retired') {
        // Stop the number together with its customer line and its SIM.
        if (line.Line_Status === 'Suspended' && number.Number_Status === 'Retired') {
          throw new AppError(409, 'CONFLICT', 'الرقم موقوف بالفعل لهذا العميل');
        }
        execute("UPDATE MOBILE_LINES SET Line_Status = 'Suspended' WHERE Line_ID = ?", [line.Line_ID]);
        execute(
          "UPDATE SIM_CARDS SET SIM_Status = 'Suspended' WHERE SIM_ID IN (SELECT SIM_ID FROM SIM_ASSIGNMENTS WHERE Line_ID = ? AND End_Date IS NULL)",
          [line.Line_ID],
        );
        execute("UPDATE PHONE_NUMBERS SET Number_Status = 'Retired' WHERE Number_ID = ?", [params.numberId]);

        writeAuditLog({
          actorType: 'EMPLOYEE',
          actorId: params.employeeId,
          action: 'NUMBER_STATUS_CHANGED',
          entityType: 'PHONE_NUMBER',
          entityId: params.numberId,
          beforeSummary: { status: number.Number_Status, lineStatus: line.Line_Status },
          afterSummary: {
            status: 'Retired',
            msisdn: number.Phone_Number,
            lineId: line.Line_ID,
            customerId: line.Customer_ID,
            lineSuspended: true,
            simSuspended: true,
          },
          ipAddress: params.ipAddress,
        });

        return {
          numberId: params.numberId,
          msisdn: number.Phone_Number,
          status: 'Retired',
          lineId: line.Line_ID,
          customerId: line.Customer_ID,
          lineSuspended: true,
        };
      }

      // status === 'Available': bring the customer line back to work with its
      // number and SIM (the number itself goes back to its in-use state).
      if (line.Line_Status === 'Active' && number.Number_Status !== 'Retired') {
        throw new AppError(409, 'CONFLICT', 'الرقم شغال بالفعل لهذا العميل');
      }
      execute("UPDATE MOBILE_LINES SET Line_Status = 'Active' WHERE Line_ID = ?", [line.Line_ID]);
      execute(
        "UPDATE SIM_CARDS SET SIM_Status = 'Active' WHERE SIM_Status = 'Suspended' AND SIM_ID IN (SELECT SIM_ID FROM SIM_ASSIGNMENTS WHERE Line_ID = ? AND End_Date IS NULL)",
        [line.Line_ID],
      );
      execute("UPDATE PHONE_NUMBERS SET Number_Status = 'Assigned' WHERE Number_ID = ?", [params.numberId]);

      writeAuditLog({
        actorType: 'EMPLOYEE',
        actorId: params.employeeId,
        action: 'NUMBER_STATUS_CHANGED',
        entityType: 'PHONE_NUMBER',
        entityId: params.numberId,
        beforeSummary: { status: number.Number_Status, lineStatus: line.Line_Status },
        afterSummary: {
          status: 'Assigned',
          msisdn: number.Phone_Number,
          lineId: line.Line_ID,
          customerId: line.Customer_ID,
          lineReactivated: true,
        },
        ipAddress: params.ipAddress,
      });

      return {
        numberId: params.numberId,
        msisdn: number.Phone_Number,
        status: 'Assigned',
        lineId: line.Line_ID,
        customerId: line.Customer_ID,
        lineReactivated: true,
      };
    }

    if (number.Number_Status === params.status) {
      throw new AppError(409, 'CONFLICT', `Number is already ${params.status === 'Retired' ? 'suspended' : 'available'}`);
    }

    execute('UPDATE PHONE_NUMBERS SET Number_Status = ? WHERE Number_ID = ?', [params.status, params.numberId]);

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.employeeId,
      action: 'NUMBER_STATUS_CHANGED',
      entityType: 'PHONE_NUMBER',
      entityId: params.numberId,
      beforeSummary: { status: number.Number_Status },
      afterSummary: { status: params.status, msisdn: number.Phone_Number },
      ipAddress: params.ipAddress,
    });

    return { numberId: params.numberId, msisdn: number.Phone_Number, status: params.status };
  });
}

/**
 * PERMANENTLY delete an inventory phone number: the row disappears from the
 * database and from every screen. Works for ANY number. When the number
 * belongs to a customer line, the whole line is removed with everything
 * attached to it (number + SIM + balance + transactions); the customer keeps
 * only their name and personal data, like a brand-new user.
 */
export function deletePhoneNumberPermanentAdmin(params: {
  employeeId: number;
  numberId: number;
  ipAddress: string | null;
}) {
  return withTransaction(() => {
    const number = queryOne<{ Number_ID: number; Phone_Number: string }>(
      'SELECT Number_ID, Phone_Number FROM PHONE_NUMBERS WHERE Number_ID = ?',
      [params.numberId],
    );
    if (!number) throw new AppError(404, 'NOT_FOUND', 'Phone number not found');

    const openAssignment = queryOne<{ Assignment_ID: number; Line_ID: number }>(
      'SELECT Assignment_ID, Line_ID FROM NUMBER_ASSIGNMENTS WHERE Number_ID = ? AND End_Date IS NULL',
      [params.numberId],
    );

    if (openAssignment) {
      // The number belongs to a customer: hard-delete the whole line with
      // everything attached to it (shared cascade core).
      const core = hardDeleteLineCore(openAssignment.Line_ID);

      writeAuditLog({
        actorType: 'EMPLOYEE',
        actorId: params.employeeId,
        action: 'NUMBER_DELETED_PERMANENTLY',
        entityType: 'PHONE_NUMBER',
        entityId: params.numberId,
        afterSummary: {
          msisdn: number.Phone_Number,
          cascade: true,
          lineId: openAssignment.Line_ID,
          customerId: core.customerId,
          numbers: core.removedNumbers,
          sims: core.removedSims,
          customerId_kept: true,
        },
        ipAddress: params.ipAddress,
      });

      return {
        numberId: params.numberId,
        msisdn: number.Phone_Number,
        deleted: true,
        cascade: true,
        lineId: openAssignment.Line_ID,
        customerId: core.customerId,
        deletedNumbers: core.removedNumbers,
        deletedSims: core.removedSims,
      };
    }

    execute('DELETE FROM NUMBER_ASSIGNMENTS WHERE Number_ID = ?', [params.numberId]);
    execute('DELETE FROM PHONE_NUMBERS WHERE Number_ID = ?', [params.numberId]);

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.employeeId,
      action: 'NUMBER_DELETED_PERMANENTLY',
      entityType: 'PHONE_NUMBER',
      entityId: params.numberId,
      afterSummary: { msisdn: number.Phone_Number },
      ipAddress: params.ipAddress,
    });

    return { numberId: params.numberId, msisdn: number.Phone_Number, deleted: true };
  });
}

/**
 * Suspend or re-activate an inventory SIM CARD — works for ANY SIM, even one
 * that belongs to a customer line.
 *  - 'Suspended' = stopped (also set automatically when its line is suspended).
 *  - 'Available' = back in the free pool (also from 'Retired').
 * When the SIM belongs to a customer line, suspending it also suspends the
 * customer's line; re-activating brings the line and its SIMs back to work.
 */
export function setSimCardStatusAdmin(params: {
  employeeId: number;
  simId: number;
  status: 'Available' | 'Suspended';
  ipAddress: string | null;
}) {
  return withTransaction(() => {
    const sim = queryOne<{ SIM_ID: number; ICCID: string; SIM_Status: string }>(
      'SELECT SIM_ID, ICCID, SIM_Status FROM SIM_CARDS WHERE SIM_ID = ?',
      [params.simId],
    );
    if (!sim) throw new AppError(404, 'NOT_FOUND', 'SIM card not found');

    const openAssignment = queryOne<{ Assignment_ID: number; Line_ID: number }>(
      'SELECT Assignment_ID, Line_ID FROM SIM_ASSIGNMENTS WHERE SIM_ID = ? AND End_Date IS NULL',
      [params.simId],
    );

    if (openAssignment) {
      const line = queryOne<{ Line_ID: number; Customer_ID: number; Line_Status: string }>(
        'SELECT Line_ID, Customer_ID, Line_Status FROM MOBILE_LINES WHERE Line_ID = ?',
        [openAssignment.Line_ID],
      );
      if (!line) throw new AppError(404, 'NOT_FOUND', 'Line not found');

      if (params.status === 'Suspended') {
        // Stop the SIM together with its customer line.
        if (line.Line_Status === 'Suspended' && sim.SIM_Status === 'Suspended') {
          throw new AppError(409, 'CONFLICT', 'الشريحة موقوفة بالفعل لهذا العميل');
        }
        execute("UPDATE MOBILE_LINES SET Line_Status = 'Suspended' WHERE Line_ID = ?", [line.Line_ID]);
        execute(
          "UPDATE SIM_CARDS SET SIM_Status = 'Suspended' WHERE SIM_ID IN (SELECT SIM_ID FROM SIM_ASSIGNMENTS WHERE Line_ID = ? AND End_Date IS NULL)",
          [line.Line_ID],
        );

        writeAuditLog({
          actorType: 'EMPLOYEE',
          actorId: params.employeeId,
          action: 'SIM_STATUS_CHANGED',
          entityType: 'SIM_CARD',
          entityId: params.simId,
          beforeSummary: { status: sim.SIM_Status, lineStatus: line.Line_Status },
          afterSummary: {
            status: 'Suspended',
            iccid: sim.ICCID,
            lineId: line.Line_ID,
            customerId: line.Customer_ID,
            lineSuspended: true,
          },
          ipAddress: params.ipAddress,
        });

        return {
          simId: params.simId,
          iccid: sim.ICCID,
          status: 'Suspended',
          lineId: line.Line_ID,
          customerId: line.Customer_ID,
          lineSuspended: true,
        };
      }

      // status === 'Available': bring the customer line back to work with its
      // SIMs (the SIM itself goes back to its in-use working state).
      if (line.Line_Status === 'Active' && sim.SIM_Status !== 'Suspended') {
        throw new AppError(409, 'CONFLICT', 'الشريحة شغالة بالفعل لهذا العميل');
      }
      execute("UPDATE MOBILE_LINES SET Line_Status = 'Active' WHERE Line_ID = ?", [line.Line_ID]);
      execute(
        "UPDATE SIM_CARDS SET SIM_Status = 'Active' WHERE SIM_Status = 'Suspended' AND SIM_ID IN (SELECT SIM_ID FROM SIM_ASSIGNMENTS WHERE Line_ID = ? AND End_Date IS NULL)",
        [line.Line_ID],
      );
      execute("UPDATE SIM_CARDS SET SIM_Status = 'Active' WHERE SIM_ID = ?", [params.simId]);

      writeAuditLog({
        actorType: 'EMPLOYEE',
        actorId: params.employeeId,
        action: 'SIM_STATUS_CHANGED',
        entityType: 'SIM_CARD',
        entityId: params.simId,
        beforeSummary: { status: sim.SIM_Status, lineStatus: line.Line_Status },
        afterSummary: {
          status: 'Active',
          iccid: sim.ICCID,
          lineId: line.Line_ID,
          customerId: line.Customer_ID,
          lineReactivated: true,
        },
        ipAddress: params.ipAddress,
      });

      return {
        simId: params.simId,
        iccid: sim.ICCID,
        status: 'Active',
        lineId: line.Line_ID,
        customerId: line.Customer_ID,
        lineReactivated: true,
      };
    }

    if (sim.SIM_Status === params.status) {
      throw new AppError(409, 'CONFLICT', `SIM is already ${params.status === 'Suspended' ? 'suspended' : 'available'}`);
    }

    execute('UPDATE SIM_CARDS SET SIM_Status = ? WHERE SIM_ID = ?', [params.status, params.simId]);

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.employeeId,
      action: 'SIM_STATUS_CHANGED',
      entityType: 'SIM_CARD',
      entityId: params.simId,
      beforeSummary: { status: sim.SIM_Status },
      afterSummary: { status: params.status, iccid: sim.ICCID },
      ipAddress: params.ipAddress,
    });

    return { simId: params.simId, iccid: sim.ICCID, status: params.status };
  });
}

/**
 * PERMANENTLY delete an inventory SIM card: the row disappears from the
 * database and from every screen. Works for ANY SIM. When the SIM belongs to
 * a customer line, the whole line is removed with everything attached to it
 * (number + SIM + balance + transactions); the customer keeps only their
 * name and personal data, like a brand-new user.
 */
export function deleteSimCardPermanentAdmin(params: {
  employeeId: number;
  simId: number;
  ipAddress: string | null;
}) {
  return withTransaction(() => {
    const sim = queryOne<{ SIM_ID: number; ICCID: string }>(
      'SELECT SIM_ID, ICCID FROM SIM_CARDS WHERE SIM_ID = ?',
      [params.simId],
    );
    if (!sim) throw new AppError(404, 'NOT_FOUND', 'SIM card not found');

    const openAssignment = queryOne<{ Assignment_ID: number; Line_ID: number }>(
      'SELECT Assignment_ID, Line_ID FROM SIM_ASSIGNMENTS WHERE SIM_ID = ? AND End_Date IS NULL',
      [params.simId],
    );

    if (openAssignment) {
      // The SIM belongs to a customer: hard-delete the whole line with
      // everything attached to it (shared cascade core).
      const core = hardDeleteLineCore(openAssignment.Line_ID);

      writeAuditLog({
        actorType: 'EMPLOYEE',
        actorId: params.employeeId,
        action: 'SIM_DELETED_PERMANENTLY',
        entityType: 'SIM_CARD',
        entityId: params.simId,
        afterSummary: {
          iccid: sim.ICCID,
          cascade: true,
          lineId: openAssignment.Line_ID,
          customerId: core.customerId,
          numbers: core.removedNumbers,
          sims: core.removedSims,
          customerId_kept: true,
        },
        ipAddress: params.ipAddress,
      });

      return {
        simId: params.simId,
        iccid: sim.ICCID,
        deleted: true,
        cascade: true,
        lineId: openAssignment.Line_ID,
        customerId: core.customerId,
        deletedNumbers: core.removedNumbers,
        deletedSims: core.removedSims,
      };
    }

    execute('DELETE FROM SIM_ASSIGNMENTS WHERE SIM_ID = ?', [params.simId]);
    execute('DELETE FROM SIM_CARDS WHERE SIM_ID = ?', [params.simId]);

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.employeeId,
      action: 'SIM_DELETED_PERMANENTLY',
      entityType: 'SIM_CARD',
      entityId: params.simId,
      afterSummary: { iccid: sim.ICCID },
      ipAddress: params.ipAddress,
    });

    return { simId: params.simId, iccid: sim.ICCID, deleted: true };
  });
}

/**
 * B3: Assign a PhoneNumber to a MobileLine (at most 1 open assignment per line AND per phone number).
 */
export function assignPhoneNumberToLine(params: {
  employeeId: number;
  lineId: number;
  phoneNumberId: number;
  replaceExisting?: boolean;
  ipAddress: string | null;
}) {
  return withTransaction(() => {
    const line = queryOne<{ Line_ID: number; Customer_ID: number }>(
      'SELECT Line_ID, Customer_ID FROM MOBILE_LINES WHERE Line_ID = ?',
      [params.lineId],
    );
    const phone = queryOne<{ Number_ID: number; Phone_Number: string }>(
      'SELECT Number_ID, Phone_Number FROM PHONE_NUMBERS WHERE Number_ID = ?',
      [params.phoneNumberId],
    );
    if (!line || !phone) throw new AppError(404, 'NOT_FOUND', 'Line or phone number not found');

    const openForPhone = queryOne<{ Assignment_ID: number }>(
      'SELECT Assignment_ID FROM NUMBER_ASSIGNMENTS WHERE Number_ID = ? AND End_Date IS NULL',
      [params.phoneNumberId],
    );
    if (openForPhone) {
      throw new AppError(409, 'ASSIGNMENT_CONFLICT', 'Phone number already has an open assignment (B3)');
    }

    const openForLine = queryOne<{ Assignment_ID: number; Number_ID: number }>(
      'SELECT Assignment_ID, Number_ID FROM NUMBER_ASSIGNMENTS WHERE Line_ID = ? AND End_Date IS NULL',
      [params.lineId],
    );
    if (openForLine) {
      if (!params.replaceExisting) {
        throw new AppError(409, 'ASSIGNMENT_CONFLICT', 'Line already has an active phone number assignment (B3)');
      }
      const today = nowSqlDateTime().slice(0, 10);
      execute('UPDATE NUMBER_ASSIGNMENTS SET End_Date = ? WHERE Assignment_ID = ?', [today, openForLine.Assignment_ID]);
      execute("UPDATE PHONE_NUMBERS SET Number_Status = 'Available' WHERE Number_ID = ?", [openForLine.Number_ID]);
    } else {
      const activeAssignedNumbersCount = queryOne<{ c: number }>(
        `SELECT COUNT(*) AS c
         FROM NUMBER_ASSIGNMENTS na
         JOIN MOBILE_LINES l ON l.Line_ID = na.Line_ID
         WHERE na.End_Date IS NULL AND l.Customer_ID = ? AND l.Line_Status <> 'Deactivated'`,
        [line.Customer_ID],
      )?.c ?? 0;
      if (!canCustomerAddLine(activeAssignedNumbersCount)) {
        throw new AppError(409, 'MAX_LINES_REACHED', 'الحد الأقصى للعميل هو خطان (رقمان) فقط');
      }
    }

    const today = nowSqlDateTime().slice(0, 10);
    const res = execute(
      'INSERT INTO NUMBER_ASSIGNMENTS (Line_ID, Number_ID, Start_Date, End_Date) VALUES (?, ?, ?, NULL)',
      [params.lineId, params.phoneNumberId, today],
    );
    execute("UPDATE PHONE_NUMBERS SET Number_Status = 'Assigned' WHERE Number_ID = ?", [params.phoneNumberId]);

    const assignmentId = Number(res.lastInsertRowid);
    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.employeeId,
      action: 'NUMBER_ASSIGNED',
      entityType: 'NUMBER_ASSIGNMENT',
      entityId: assignmentId,
      afterSummary: { lineId: params.lineId, phoneNumberId: params.phoneNumberId },
      ipAddress: params.ipAddress,
    });

    return {
      assignmentId,
      lineId: params.lineId,
      numberId: params.phoneNumberId,
      startDate: today,
      endDate: null,
    };
  });
}

/**
 * B3: Assign a SIM Card to a MobileLine (at most 1 open assignment per line AND per SIM).
 */
export function assignSimToLine(params: {
  employeeId: number;
  lineId: number;
  simId: number;
  replaceExisting?: boolean;
  ipAddress: string | null;
}) {
  return withTransaction(() => {
    const line = queryOne<{ Line_ID: number }>('SELECT Line_ID FROM MOBILE_LINES WHERE Line_ID = ?', [params.lineId]);
    const sim = queryOne<{ SIM_ID: number; SIM_Status: string }>(
      'SELECT SIM_ID, SIM_Status FROM SIM_CARDS WHERE SIM_ID = ?',
      [params.simId],
    );
    if (!line || !sim) throw new AppError(404, 'NOT_FOUND', 'Line or SIM card not found');
    if (sim.SIM_Status === 'Retired') {
      throw new AppError(409, 'CONFLICT', 'SIM card is damaged or retired');
    }

    const openForSim = queryOne<{ Assignment_ID: number }>(
      'SELECT Assignment_ID FROM SIM_ASSIGNMENTS WHERE SIM_ID = ? AND End_Date IS NULL',
      [params.simId],
    );
    if (openForSim) {
      throw new AppError(409, 'ASSIGNMENT_CONFLICT', 'SIM card already has an open assignment (B3)');
    }

    const openForLine = queryOne<{ Assignment_ID: number; SIM_ID: number }>(
      'SELECT Assignment_ID, SIM_ID FROM SIM_ASSIGNMENTS WHERE Line_ID = ? AND End_Date IS NULL',
      [params.lineId],
    );
    if (openForLine) {
      if (!params.replaceExisting) {
        throw new AppError(409, 'ASSIGNMENT_CONFLICT', 'Line already has an active SIM assignment (B3)');
      }
      const today = nowSqlDateTime().slice(0, 10);
      execute('UPDATE SIM_ASSIGNMENTS SET End_Date = ? WHERE Assignment_ID = ?', [today, openForLine.Assignment_ID]);
      execute("UPDATE SIM_CARDS SET SIM_Status = 'Available' WHERE SIM_ID = ?", [openForLine.SIM_ID]);
    }

    const today = nowSqlDateTime().slice(0, 10);
    const res = execute(
      'INSERT INTO SIM_ASSIGNMENTS (Line_ID, SIM_ID, Start_Date, End_Date) VALUES (?, ?, ?, NULL)',
      [params.lineId, params.simId, today],
    );
    execute(
      "UPDATE SIM_CARDS SET SIM_Status = 'Active', Activation_Date = COALESCE(Activation_Date, ?) WHERE SIM_ID = ?",
      [today, params.simId],
    );

    const assignmentId = Number(res.lastInsertRowid);
    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.employeeId,
      action: 'SIM_ASSIGNED',
      entityType: 'SIM_ASSIGNMENT',
      entityId: assignmentId,
      afterSummary: { lineId: params.lineId, simId: params.simId },
      ipAddress: params.ipAddress,
    });

    return { assignmentId, lineId: params.lineId, simId: params.simId, startDate: today, endDate: null };
  });
}

/* ------------------------------------------------------------------ */
/* Plans (B5, B6)                                                      */
/* ------------------------------------------------------------------ */

export function listPlansAdmin(
  params: { page: number; limit: number; skip: number; status?: string; search?: string },
) {
  const where: string[] = ['p.Is_Active = 1'];
  const values: unknown[] = [];

  if (params.search && params.search.trim()) {
    const q = `%${params.search.trim()}%`;
    where.push('(p.Plan_Name LIKE ? OR p.Plan_Code LIKE ?)');
    values.push(q, q);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;

  const total = queryOne<{ c: number }>(`SELECT COUNT(*) AS c FROM PLANS p ${whereSql}`, values)?.c ?? 0;

  const rows = query<PlanRow & { subscriptions_count: number }>(
    `SELECT p.*, (SELECT COUNT(*) FROM SUBSCRIPTIONS s WHERE s.Plan_ID = p.Plan_ID) AS subscriptions_count
     FROM PLANS p ${whereSql}
     ORDER BY p.Plan_ID DESC
     LIMIT ? OFFSET ?`,
    [...values, params.limit, params.skip],
  );

  const serviceTypeRows = query<{ Service_Type_ID: number; Service_Name: string; Unit_Label: string; Default_Unit_Price: number; Is_Active: number }>(
    'SELECT Service_Type_ID, Service_Name, Unit_Label, Default_Unit_Price, Is_Active FROM SERVICE_TYPES ORDER BY Service_Type_ID ASC',
  );

  return {
    items: rows.map((p) => ({ ...mapPlanRow(p), _count: { subscriptions: p.subscriptions_count } })),
    meta: buildPaginationMeta(params.page, params.limit, total),
    serviceTypes: serviceTypeRows.map(mapServiceTypeRow),
  };
}

/** Auto-generate a unique internal plan code (stored in DB only, never entered in the UI). */
function generatePlanCode(): string {
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = `PLN-${Date.now().toString(36).toUpperCase()}${attempt > 0 ? `-${attempt}` : ''}${Math.floor(Math.random() * 36).toString(36).toUpperCase()}`;
    const exists = queryOne<{ c: number }>('SELECT COUNT(*) AS c FROM PLANS WHERE Plan_Code = ?', [code])?.c ?? 0;
    if (exists === 0) return code;
  }
  throw new AppError(409, 'CONFLICT', 'Could not generate a unique plan code');
}

export function createPlanAdmin(params: {
  employeeId: number;
  name: string;
  planCategory: 'Basic' | 'AddOn';
  planCoverage: 'Domestic' | 'International';
  pricePiasters: number;
  validityDays: number;
  allowances: Array<{ serviceTypeId: number; includedUnits: number; extraUnitPrice: number }>;
  ipAddress: string | null;
}) {
  if (params.allowances.length === 0) {
    throw new AppError(422, 'VALIDATION_ERROR', 'B5 violation: Plan must contain at least one allowance');
  }
  const name = params.name.trim();
  if (name.length < 2 || name.length > 80) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Plan name must be 2-80 characters');
  }

  return withTransaction(() => {
    const planCode = generatePlanCode();
    // Plan_Type keeps the ERD service-mix label derived from the selected allowances
    const serviceTypeIds = params.allowances.map((a) => a.serviceTypeId).sort((a, b) => a - b);
    const hasData = serviceTypeIds.includes(3);
    const hasVoice = serviceTypeIds.includes(1) || serviceTypeIds.includes(4);
    const hasSms = serviceTypeIds.includes(2);
    const planType = hasData && (hasVoice || hasSms) ? 'Bundle' : hasData ? 'Data' : 'Voice';

    const res = execute(
      `INSERT INTO PLANS (Plan_Code, Plan_Name, Plan_Category, Plan_Coverage, Plan_Type, Plan_Price, Validity_Days, Is_Active)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
      [planCode, name, params.planCategory, params.planCoverage, planType, piastersToEgp(params.pricePiasters), params.validityDays],
    );
    const planId = Number(res.lastInsertRowid);

    for (const a of params.allowances) {
      execute(
        'INSERT INTO PLAN_ALLOWANCES (Plan_ID, Service_Type_ID, Included_Units, Extra_Unit_Price) VALUES (?, ?, ?, ?)',
        [planId, a.serviceTypeId, a.includedUnits, piastersToEgp(a.extraUnitPrice)],
      );
    }

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.employeeId,
      action: 'PLAN_CREATED',
      entityType: 'PLAN',
      entityId: planId,
      afterSummary: { planName: name, planCode, category: params.planCategory, coverage: params.planCoverage, price: params.pricePiasters, version: 1 },
      ipAddress: params.ipAddress,
    });

    const planRow = queryOne<PlanRow>('SELECT * FROM PLANS WHERE Plan_ID = ?', [planId])!;
    return mapPlanRow(planRow);
  });
}

/**
 * Update a plan IN PLACE. The plan keeps its Plan_ID, so every subscriber sees
 * the change (including the name) immediately after saving.
 */
export function updatePlanAdmin(params: {
  employeeId: number;
  planId: number;
  name?: string;
  planCategory?: 'Basic' | 'AddOn';
  planCoverage?: 'Domestic' | 'International';
  pricePiasters?: number;
  validityDays?: number;
  allowances?: Array<{ serviceTypeId: number; includedUnits: number; extraUnitPrice: number }>;
  ipAddress: string | null;
}) {
  if (params.allowances && params.allowances.length === 0) {
    throw new AppError(422, 'VALIDATION_ERROR', 'B5 violation: Plan must contain at least one allowance');
  }
  if (params.name !== undefined) {
    const name = params.name.trim();
    if (name.length < 2 || name.length > 80) {
      throw new AppError(422, 'VALIDATION_ERROR', 'Plan name must be 2-80 characters');
    }
  }

  return withTransaction(() => {
    const existing = queryOne<PlanRow & { subscriptions_count: number }>(
      `SELECT p.*, (SELECT COUNT(*) FROM SUBSCRIPTIONS s WHERE s.Plan_ID = p.Plan_ID) AS subscriptions_count
       FROM PLANS p WHERE p.Plan_ID = ?`,
      [params.planId],
    );
    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Plan not found');

    if (params.allowances) {
      execute('DELETE FROM PLAN_ALLOWANCES WHERE Plan_ID = ?', [existing.Plan_ID]);
      for (const a of params.allowances) {
        execute(
          'INSERT INTO PLAN_ALLOWANCES (Plan_ID, Service_Type_ID, Included_Units, Extra_Unit_Price) VALUES (?, ?, ?, ?)',
          [existing.Plan_ID, a.serviceTypeId, a.includedUnits, piastersToEgp(a.extraUnitPrice)],
        );
      }
    }
    execute(
      `UPDATE PLANS SET Plan_Name = ?, Plan_Category = ?, Plan_Coverage = ?, Plan_Price = ?, Validity_Days = ? WHERE Plan_ID = ?`,
      [
        params.name?.trim() || existing.Plan_Name,
        params.planCategory ?? existing.Plan_Category,
        params.planCoverage ?? existing.Plan_Coverage,
        params.pricePiasters !== undefined ? piastersToEgp(params.pricePiasters) : existing.Plan_Price,
        params.validityDays ?? existing.Validity_Days,
        existing.Plan_ID,
      ],
    );

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.employeeId,
      action: 'PLAN_UPDATED',
      entityType: 'PLAN',
      entityId: existing.Plan_ID,
      beforeSummary: {
        planName: existing.Plan_Name,
        price: existing.Plan_Price,
        subscribers: existing.subscriptions_count,
      },
      afterSummary: {
        planName: params.name?.trim() || existing.Plan_Name,
        price: params.pricePiasters ?? existing.Plan_Price,
        subscribers: existing.subscriptions_count,
      },
      ipAddress: params.ipAddress,
    });

    const planRow = queryOne<PlanRow>('SELECT * FROM PLANS WHERE Plan_ID = ?', [existing.Plan_ID])!;
    return { plan: mapPlanRow(planRow), versioned: false };
  });
}

/**
 * Delete a plan card entirely — allowed even when the plan has subscribers.
 * Every ACTIVE subscriber gets the plan withdrawn and the money they paid is
 * returned to their line wallet automatically (the purchase transaction is
 * reversed, which removes its B8 debit effect). The plan row is archived
 * (Is_Active = 0) so subscription/usage history keeps its foreign keys.
 */
export function deletePlanAdmin(params: {
  employeeId: number;
  planId: number;
  ipAddress: string | null;
}) {
  return withTransaction(() => {
    const existing = queryOne<PlanRow & { subscriptions_count: number }>(
      `SELECT p.*, (SELECT COUNT(*) FROM SUBSCRIPTIONS s WHERE s.Plan_ID = p.Plan_ID) AS subscriptions_count
       FROM PLANS p WHERE p.Plan_ID = ?`,
      [params.planId],
    );
    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Plan not found');

    // 1) Withdraw the plan from every active subscriber + refund what they paid
    const activeSubs = query<{
      Subscription_ID: number;
      Line_ID: number;
      Purchase_Transaction_ID: number;
      Amount: number;
      Customer_ID: number;
    }>(
      `SELECT s.Subscription_ID, s.Line_ID, s.Purchase_Transaction_ID,
              CAST(ROUND(t.Amount * 100) AS INTEGER) AS Amount,
              l.Customer_ID
       FROM SUBSCRIPTIONS s
       JOIN TRANSACTIONS t ON t.Transaction_ID = s.Purchase_Transaction_ID
       JOIN MOBILE_LINES l ON l.Line_ID = s.Line_ID
       WHERE s.Plan_ID = ? AND s.Subscription_Status = 'Active'`,
      [existing.Plan_ID],
    );

    const today = nowSqlDateTime().slice(0, 10);
    let refundedSubscribers = 0;
    let refundedTotalPiasters = 0;
    for (const sub of activeSubs) {
      execute(
        "UPDATE SUBSCRIPTIONS SET Subscription_Status = 'Cancelled', End_Date = ? WHERE Subscription_ID = ?",
        [today, sub.Subscription_ID],
      );
      if (sub.Amount > 0) {
        execute("UPDATE TRANSACTIONS SET Transaction_Status = 'Reversed' WHERE Transaction_ID = ? AND Transaction_Status = 'Completed'", [
          sub.Purchase_Transaction_ID,
        ]);
        execute('UPDATE APP_TRANSACTION_META SET Failure_Reason = ? WHERE Transaction_ID = ?', [
          `REFUNDED: استرداد تلقائي بعد حذف الباقة «${existing.Plan_Name}»`,
          sub.Purchase_Transaction_ID,
        ]);
        refundedSubscribers += 1;
        refundedTotalPiasters += sub.Amount;
      }
    }

    // 2) Archive the plan (FK-protected history rows keep working; card disappears from all lists)
    execute('UPDATE PLANS SET Is_Active = 0 WHERE Plan_ID = ?', [existing.Plan_ID]);

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.employeeId,
      action: 'PLAN_DELETED',
      entityType: 'PLAN',
      entityId: existing.Plan_ID,
      beforeSummary: {
        planName: existing.Plan_Name,
        planCode: existing.Plan_Code,
        price: existing.Plan_Price,
        subscribers: existing.subscriptions_count,
      },
      afterSummary: {
        refundedSubscribers,
        refundedTotal: refundedTotalPiasters,
      },
      ipAddress: params.ipAddress,
    });

    return {
      deleted: true,
      planId: existing.Plan_ID,
      refundedSubscribers,
      refundedTotalPiasters,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Transactions & refunds                                              */
/* ------------------------------------------------------------------ */

export function listTransactionsAdmin(
  params: { page: number; limit: number; skip: number; status?: string; type?: string; search?: string },
) {
  const where: string[] = [];
  const values: unknown[] = [];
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
  if (params.search && params.search.trim()) {
    const q = `%${params.search.trim()}%`;
    where.push(`(
      m.Reference_Code LIKE ? OR t.Recharge_Serial LIKE ? OR m.Description LIKE ?
      OR c.Full_Name LIKE ? OR c.Email LIKE ?
      OR EXISTS (
        SELECT 1 FROM NUMBER_ASSIGNMENTS na
        JOIN PHONE_NUMBERS pn ON pn.Number_ID = na.Number_ID
        WHERE na.Line_ID = t.Line_ID AND na.End_Date IS NULL AND pn.Phone_Number LIKE ?
      )
    )`);
    values.push(q, q, q, q, q, q);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const total = queryOne<{ c: number }>(
    `SELECT COUNT(*) AS c
     FROM TRANSACTIONS t
     LEFT JOIN APP_TRANSACTION_META m ON m.Transaction_ID = t.Transaction_ID
     JOIN MOBILE_LINES l ON l.Line_ID = t.Line_ID
     JOIN CUSTOMERS c ON c.Customer_ID = l.Customer_ID
     ${whereSql}`,
    values,
  )?.c ?? 0;

  const rows = query<TxRow & { Customer_Name: string; Customer_Email: string; Tx_Customer_ID: number }>(
    `SELECT t.Transaction_ID, t.Line_ID, t.Transaction_Type, t.Amount,
            t.Transaction_Datetime, t.Payment_Method, t.Transaction_Status, t.Recharge_Serial,
            m.Reference_Code, m.Customer_ID AS Tx_Customer_ID, m.Description, m.Provider_Ref,
            m.Failure_Reason, m.Expires_At, m.Related_Transaction_ID,
            pn.Phone_Number AS msisdn,
            c.Customer_ID, c.Full_Name AS Customer_Name, c.Email AS Customer_Email
     FROM TRANSACTIONS t
     LEFT JOIN APP_TRANSACTION_META m ON m.Transaction_ID = t.Transaction_ID
     LEFT JOIN NUMBER_ASSIGNMENTS na ON na.Line_ID = t.Line_ID AND na.End_Date IS NULL
     LEFT JOIN PHONE_NUMBERS pn ON pn.Number_ID = na.Number_ID
     JOIN MOBILE_LINES l ON l.Line_ID = t.Line_ID
     JOIN CUSTOMERS c ON c.Customer_ID = l.Customer_ID
     ${whereSql}
     ORDER BY t.Transaction_Datetime DESC, t.Transaction_ID DESC
     LIMIT ? OFFSET ?`,
    [...values, params.limit, params.skip],
  );

  const items = rows.map((t) => ({
    ...mapTxRow(t),
    customer: {
      customerId: t.Customer_ID ?? t.Tx_Customer_ID,
      fullName: t.Customer_Name,
      email: t.Customer_Email,
    },
  }));

  return { items, meta: buildPaginationMeta(params.page, params.limit, total) };
}

export function issueRefundAdmin(params: {
  employeeId: number;
  transactionId: number;
  reason: string;
  mode: 'with_money' | 'without_money';
  idempotencyKey: string;
  endpoint: string;
  ipAddress: string | null;
}) {
  return executeIdempotent({
    key: params.idempotencyKey,
    userScope: `EMPLOYEE:${params.employeeId}`,
    endpoint: params.endpoint,
    requestPayload: {
      transactionId: params.transactionId,
      reason: params.reason,
      mode: params.mode,
    },
    statusCode: 201,
    handler: () => {
      return withTransaction(() => {
        const original = queryOne<
          TxRow & { Sub_ID: number | null; Sub_Status: string | null }
        >(
          `SELECT t.Transaction_ID, t.Line_ID, t.Transaction_Type, t.Amount,
                  t.Transaction_Datetime, t.Payment_Method, t.Transaction_Status, t.Recharge_Serial,
                  m.Reference_Code, m.Customer_ID, m.Description, m.Provider_Ref,
                  m.Failure_Reason, m.Expires_At, m.Related_Transaction_ID,
                  (SELECT Subscription_ID FROM SUBSCRIPTIONS s WHERE s.Purchase_Transaction_ID = t.Transaction_ID LIMIT 1) AS Sub_ID,
                  (SELECT Subscription_Status FROM SUBSCRIPTIONS s WHERE s.Purchase_Transaction_ID = t.Transaction_ID LIMIT 1) AS Sub_Status
           FROM TRANSACTIONS t
           LEFT JOIN APP_TRANSACTION_META m ON m.Transaction_ID = t.Transaction_ID
           WHERE t.Transaction_ID = ?`,
          [params.transactionId],
        );
        if (!original) {
          throw new AppError(404, 'NOT_FOUND', 'Original transaction not found');
        }
        if (original.Transaction_Status !== 'Completed') {
          throw new AppError(409, 'CONFLICT', 'Only Completed transactions can be refunded');
        }

        // "Without money" mode: withdraw the plan but keep the payment (no reversal)
        if (params.mode === 'without_money') {
          if (original.Transaction_Type !== 'Plan_Purchase' || !original.Sub_ID) {
            throw new AppError(422, 'VALIDATION_ERROR', 'Refund without money only applies to an active plan purchase');
          }
          if (original.Sub_Status !== 'Active') {
            throw new AppError(409, 'CONFLICT', 'This plan is not active on any line anymore');
          }
          execute(
            "UPDATE SUBSCRIPTIONS SET Subscription_Status = 'Cancelled', End_Date = ? WHERE Subscription_ID = ?",
            [nowSqlDateTime().slice(0, 10), original.Sub_ID],
          );
          execute('UPDATE APP_TRANSACTION_META SET Failure_Reason = ? WHERE Transaction_ID = ?', [
            `CANCELLED_NO_REFUND: ${params.reason}`,
            original.Transaction_ID,
          ]);

          writeAuditLog({
            actorType: 'EMPLOYEE',
            actorId: params.employeeId,
            action: 'SUBSCRIPTION_CANCELLED_NO_REFUND',
            entityType: 'SUBSCRIPTION',
            entityId: original.Sub_ID,
            beforeSummary: { originalTransactionId: original.Transaction_ID, status: 'Active' },
            afterSummary: {
              subscriptionId: original.Sub_ID,
              amountKept: Math.round(Number(original.Amount ?? 0) * 100),
              reason: params.reason,
            },
            ipAddress: params.ipAddress,
          });

          const updatedNoRefund = queryOne<TxRow>(`${TX_SELECT} WHERE t.Transaction_ID = ?`, [original.Transaction_ID])!;
          return { refundTransaction: mapTxRow(updatedNoRefund), reversedOriginalId: null, moneyReturned: false };
        }

        // Provider refund when the payment went through NilePay
        if (original.Provider_Ref) {
          nilePayProvider.refund(original.Provider_Ref, Math.round(Number(original.Amount ?? 0) * 100));
        }

        // ERD has no negative-capable ledger type: a refund reverses the
        // original row (Transaction_Status = 'Reversed'), which removes its
        // B8 balance effect; the reason is kept in meta + audit log.
        execute("UPDATE TRANSACTIONS SET Transaction_Status = 'Reversed' WHERE Transaction_ID = ?", [
          original.Transaction_ID,
        ]);
        execute("UPDATE APP_TRANSACTION_META SET Failure_Reason = ? WHERE Transaction_ID = ?", [
          `REFUNDED: ${params.reason}`,
          original.Transaction_ID,
        ]);

        if (original.Sub_ID && original.Sub_Status === 'Active') {
          execute(
            "UPDATE SUBSCRIPTIONS SET Subscription_Status = 'Cancelled', End_Date = ? WHERE Subscription_ID = ?",
            [nowSqlDateTime().slice(0, 10), original.Sub_ID],
          );
        }

        writeAuditLog({
          actorType: 'EMPLOYEE',
          actorId: params.employeeId,
          action: 'REFUND_ISSUED',
          entityType: 'TRANSACTION',
          entityId: original.Transaction_ID,
          beforeSummary: { originalTransactionId: original.Transaction_ID, status: 'Completed' },
          afterSummary: {
            reversedTransactionId: original.Transaction_ID,
            amount: Math.round(Number(original.Amount ?? 0) * 100),
            reason: params.reason,
          },
          ipAddress: params.ipAddress,
        });

        const updated = queryOne<TxRow>(`${TX_SELECT} WHERE t.Transaction_ID = ?`, [original.Transaction_ID])!;
        return { refundTransaction: mapTxRow(updated), reversedOriginalId: original.Transaction_ID, moneyReturned: true };
      });
    },
  });
}

/* ------------------------------------------------------------------ */
/* Tickets & audit                                                     */
/* ------------------------------------------------------------------ */

export function listTicketsAdmin(
  params: { page: number; limit: number; skip: number; status?: string; priority?: string; search?: string },
) {
  const where: string[] = [];
  const values: unknown[] = [];
  if (params.status) {
    where.push('t.Ticket_Status = ?');
    values.push(params.status);
  }
  if (params.priority) {
    where.push('t.Priority = ?');
    values.push(params.priority);
  }
  if (params.search && params.search.trim()) {
    const raw = params.search.trim().replace(/^#/, '');
    const q = `%${raw}%`;
    const clause = ['t.Subject LIKE ?', 't.Description LIKE ?', 'c.Full_Name LIKE ?', 'c.Email LIKE ?'];
    const searchValues: unknown[] = [q, q, q, q];
    if (/^\d+$/.test(raw)) {
      clause.push('t.Ticket_ID = ?');
      searchValues.push(Number(raw));
    }
    where.push(`(${clause.join(' OR ')})`);
    values.push(...searchValues);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const total = queryOne<{ c: number }>(
    `SELECT COUNT(*) AS c
     FROM SUPPORT_TICKETS t
     JOIN CUSTOMERS c ON c.Customer_ID = t.Customer_ID
     ${whereSql}`,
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
    Customer_Name: string;
    Customer_Email: string;
    Employee_Name: string | null;
  }>(
    `SELECT t.*, c.Full_Name AS Customer_Name, c.Email AS Customer_Email, e.Full_Name AS Employee_Name
     FROM SUPPORT_TICKETS t
     JOIN CUSTOMERS c ON c.Customer_ID = t.Customer_ID
     LEFT JOIN EMPLOYEES e ON e.Employee_ID = t.Employee_ID
     ${whereSql}
     ORDER BY t.Created_Datetime DESC, t.Ticket_ID DESC
     LIMIT ? OFFSET ?`,
    [...values, params.limit, params.skip],
  );

  const items = rows.map((t) => ({
    ticketId: t.Ticket_ID,
    customerId: t.Customer_ID,
    customer: { customerId: t.Customer_ID, fullName: t.Customer_Name, email: t.Customer_Email },
    lineId: t.Line_ID,
    assignedEmployeeId: t.Employee_ID,
    assignedEmployee: t.Employee_ID
      ? { employeeId: t.Employee_ID, fullName: t.Employee_Name ?? '', role: null }
      : null,
    category: t.Category,
    subject: t.Subject,
    description: t.Description,
    priority: t.Priority,
    status: t.Ticket_Status,
    createdAt: isoDateTime(t.Created_Datetime),
    updatedAt: isoDateTime(t.Closed_Datetime ?? t.Created_Datetime),
    updates: ticketThread(t.Ticket_ID),
  }));

  const employees = query<{ Employee_ID: number; Full_Name: string; Job_Role: string }>(
    "SELECT Employee_ID, Full_Name, Job_Role FROM EMPLOYEES WHERE Employee_Status = 'Active' ORDER BY Employee_ID",
  ).map((e) => ({
    employeeId: e.Employee_ID,
    fullName: e.Full_Name,
    role: e.Job_Role === 'Branch Manager' ? 'ADMIN' : 'AGENT',
  }));

  return { items, meta: buildPaginationMeta(params.page, params.limit, total), employees };
}

export function updateTicketAdmin(params: {
  employeeId: number;
  ticketId: number;
  assignedEmployeeId?: number | null;
  status?: string;
  message?: string;
  /** Explicit employee the reply is attributed to (linked employee); falls back to the ticket assignee, then the acting admin. */
  replyAsEmployeeId?: number | null;
  ipAddress: string | null;
}) {
  return withTransaction(() => {
    const ticket = queryOne<{ Ticket_ID: number; Ticket_Status: string; Employee_ID: number | null }>(
      'SELECT Ticket_ID, Ticket_Status, Employee_ID FROM SUPPORT_TICKETS WHERE Ticket_ID = ?',
      [params.ticketId],
    );
    if (!ticket) throw new AppError(404, 'NOT_FOUND', 'Ticket not found');

    if (params.assignedEmployeeId !== undefined) {
      execute('UPDATE SUPPORT_TICKETS SET Employee_ID = ? WHERE Ticket_ID = ?', [
        params.assignedEmployeeId,
        params.ticketId,
      ]);
    }
    if (params.status !== undefined) {
      if (params.status === 'Closed' || params.status === 'Resolved') {
        execute(
          'UPDATE SUPPORT_TICKETS SET Ticket_Status = ?, Closed_Datetime = COALESCE(Closed_Datetime, ?) WHERE Ticket_ID = ?',
          [params.status, nowSqlDateTime(), params.ticketId],
        );
      } else {
        execute('UPDATE SUPPORT_TICKETS SET Ticket_Status = ? WHERE Ticket_ID = ?', [params.status, params.ticketId]);
      }
    }

    if (params.message && params.message.trim()) {
      // Resolve who the reply is attributed to: explicitly linked employee > ticket assignee > acting admin.
      const currentAssignee = queryOne<{ Employee_ID: number | null }>(
        'SELECT Employee_ID FROM SUPPORT_TICKETS WHERE Ticket_ID = ?',
        [params.ticketId],
      )?.Employee_ID ?? null;
      const authorEmployeeId = params.replyAsEmployeeId ?? currentAssignee ?? params.employeeId;
      if (authorEmployeeId !== params.employeeId) {
        const authorExists = queryOne<{ Employee_ID: number }>(
          'SELECT Employee_ID FROM EMPLOYEES WHERE Employee_ID = ?',
          [authorEmployeeId],
        );
        if (!authorExists) {
          throw new AppError(422, 'VALIDATION_ERROR', 'الموظف المختار للرد غير موجود');
        }
      }
      // ERD TICKET_UPDATES: (Ticket_ID, Update_No) composite key, Employee_ID NOT NULL
      const maxNo = queryOne<{ m: number | null }>(
        'SELECT MAX(Update_No) AS m FROM TICKET_UPDATES WHERE Ticket_ID = ?',
        [params.ticketId],
      )?.m ?? 0;
      execute(
        `INSERT INTO TICKET_UPDATES
           (Ticket_ID, Update_No, Employee_ID, Update_Datetime, Old_Status, New_Status, Description)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          params.ticketId,
          Number(maxNo) + 1,
          authorEmployeeId,
          nowSqlDateTime(),
          ticket.Ticket_Status,
          params.status ?? ticket.Ticket_Status,
          params.message.trim(),
        ],
      );
    }

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.employeeId,
      action: 'TICKET_UPDATED',
      entityType: 'SUPPORT_TICKET',
      entityId: params.ticketId,
      beforeSummary: { status: ticket.Ticket_Status, assignedEmployeeId: ticket.Employee_ID },
      afterSummary: { status: params.status ?? ticket.Ticket_Status, assignedEmployeeId: params.assignedEmployeeId },
      ipAddress: params.ipAddress,
    });

    const updated = queryOne<{
      Ticket_ID: number;
      Ticket_Status: string;
      Employee_ID: number | null;
      Employee_Name: string | null;
    }>(
      `SELECT t.Ticket_ID, t.Ticket_Status, t.Employee_ID, e.Full_Name AS Employee_Name
       FROM SUPPORT_TICKETS t
       LEFT JOIN EMPLOYEES e ON e.Employee_ID = t.Employee_ID
       WHERE t.Ticket_ID = ?`,
      [params.ticketId],
    )!;
    return {
      ticketId: updated.Ticket_ID,
      status: updated.Ticket_Status,
      assignedEmployeeId: updated.Employee_ID,
      assignedEmployee: updated.Employee_ID
        ? { employeeId: updated.Employee_ID, fullName: updated.Employee_Name ?? '' }
        : null,
    };
  });
}

/** Security/session events — hidden by default so business events stay visible. */
const SYSTEM_AUDIT_ACTIONS = [
  'LOGIN_SUCCESS',
  'LOGIN_FAILED',
  'LOGIN_LOCKED_REJECTED',
  'ACCOUNT_TEMP_LOCKED',
  'SESSION_LIMIT_EVICTED',
  'REFRESH_TOKEN_REUSE_DETECTED',
  'LOGOUT',
];

export function listAuditLogsAdmin(
  params: { page: number; limit: number; skip: number; action?: string; actorType?: string; search?: string; group?: string },
) {
  const where: string[] = [];
  const values: unknown[] = [];
  if (params.action) {
    where.push('a.Action = ?');
    values.push(params.action);
  }
  if (params.actorType) {
    where.push('a.Actor_Type = ?');
    values.push(params.actorType);
  }
  if (params.group === 'business') {
    where.push(`a.Action NOT IN (${SYSTEM_AUDIT_ACTIONS.map(() => '?').join(', ')})`);
    values.push(...SYSTEM_AUDIT_ACTIONS);
  } else if (params.group === 'security') {
    where.push(`a.Action IN (${SYSTEM_AUDIT_ACTIONS.map(() => '?').join(', ')})`);
    values.push(...SYSTEM_AUDIT_ACTIONS);
  }
  if (params.search && params.search.trim()) {
    const raw = params.search.trim().replace(/^#/, '');
    const q = `%${raw}%`;
    const clause = ['a.Action LIKE ?', 'a.Entity_Type LIKE ?', 'a.Entity_ID LIKE ?', 'a.Before_Summary LIKE ?', 'a.After_Summary LIKE ?', 'c.Full_Name LIKE ?', 'e.Full_Name LIKE ?'];
    const searchValues: unknown[] = [q, q, q, q, q, q, q];
    if (/^\d+$/.test(raw)) {
      clause.push('a.Actor_ID = ?', 'a.Audit_ID = ?');
      searchValues.push(Number(raw), Number(raw));
    }
    where.push(`(${clause.join(' OR ')})`);
    values.push(...searchValues);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const total = queryOne<{ c: number }>(
    `SELECT COUNT(*) AS c
     FROM Audit_Logs a
     LEFT JOIN CUSTOMERS c ON c.Customer_ID = a.Actor_ID AND a.Actor_Type = 'CUSTOMER'
     LEFT JOIN EMPLOYEES e ON e.Employee_ID = a.Actor_ID AND a.Actor_Type = 'EMPLOYEE'
     ${whereSql}`,
    values,
  )?.c ?? 0;
  const rows = query<Record<string, unknown>>(
    `SELECT a.*, COALESCE(c.Full_Name, e.Full_Name) AS Actor_Name
     FROM Audit_Logs a
     LEFT JOIN CUSTOMERS c ON c.Customer_ID = a.Actor_ID AND a.Actor_Type = 'CUSTOMER'
     LEFT JOIN EMPLOYEES e ON e.Employee_ID = a.Actor_ID AND a.Actor_Type = 'EMPLOYEE'
     ${whereSql}
     ORDER BY a.Created_At DESC, a.Audit_ID DESC LIMIT ? OFFSET ?`,
    [...values, params.limit, params.skip],
  );

  const items = rows.map((r) => ({
    auditId: r.Audit_ID,
    actorType: r.Actor_Type,
    actorId: r.Actor_ID,
    actorName: r.Actor_Name ?? null,
    action: r.Action,
    entityType: r.Entity_Type,
    entityId: r.Entity_ID,
    beforeSummary: r.Before_Summary ? JSON.parse(String(r.Before_Summary)) : null,
    afterSummary: r.After_Summary ? JSON.parse(String(r.After_Summary)) : null,
    ipAddress: r.Ip_Address,
    createdAt: isoDateTime(String(r.Created_At)),
  }));

  return { items, meta: buildPaginationMeta(params.page, params.limit, total) };
}

/* ------------------------------------------------------------------ */
/* SQL console - run MySQL-dialect queries through the translation layer */
/* ------------------------------------------------------------------ */

export function runAdminSql(rawSql: string, rowLimit = 500) {
  const trimmed = rawSql.trim().replace(/;\s*$/, '');
  if (!trimmed) {
    throw new AppError(422, 'VALIDATION_ERROR', 'SQL statement is required');
  }
  const head = trimmed.slice(0, 32).toUpperCase();
  if (head.startsWith('SELECT') || head.startsWith('WITH') || head.startsWith('VALUES') || head.startsWith('PRAGMA')) {
    const warnings: string[] = [];
    const translated = translateMySQLToSQLite(trimmed, warnings);
    const rows = getDb().prepare(translated).all() as Record<string, unknown>[];
    const limited = rows.slice(0, rowLimit);
    return {
      kind: 'select' as const,
      columns: limited.length > 0 ? Object.keys(limited[0]) : [],
      rows: limited,
      totalRows: rows.length,
      truncated: rows.length > limited.length,
      translatedSql: translated,
      warnings,
    };
  }
  throw new AppError(
    403,
    'FORBIDDEN',
    'SQL console is read-only: only SELECT / WITH / PRAGMA statements are allowed',
  );
}
