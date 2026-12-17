import argon2 from 'argon2';
import { query, queryOne, execute, withTransaction, nowSqlDateTime } from '../db/sqlite.js';
import { AppError } from '../utils/errors.js';
import { writeAuditLog } from './audit.service.js';
import { hardDeleteLineCore } from './admin.service.js';

/* ------------------------------------------------------------------ */
/* Owner-only services: staff & customer accounts & branches           */
/* The owner has every admin permission plus these two extra screens.  */
/* ------------------------------------------------------------------ */

const STAFF_SELECT = `
  SELECT e.Employee_ID AS employeeId, e.Branch_ID AS branchId, e.Full_Name AS fullName,
         e.Phone_Number AS phone, e.Job_Role AS jobRole, e.Hire_Date AS hireDate,
         e.Employee_Status AS status, a.Email AS email, b.Branch_Name AS branchName,
         (SELECT COUNT(*) FROM SUPPORT_TICKETS t WHERE t.Employee_ID = e.Employee_ID) AS handledTickets
  FROM EMPLOYEES e
  LEFT JOIN APP_ACCOUNTS a ON a.Account_Type = 'EMPLOYEE' AND a.Employee_ID = e.Employee_ID
  LEFT JOIN BRANCHES b ON b.Branch_ID = e.Branch_ID
`;

function getStaffRow(employeeId: number) {
  return queryOne<{
    employeeId: number;
    branchId: number | null;
    fullName: string;
    phone: string | null;
    jobRole: string;
    hireDate: string | null;
    status: string;
    email: string | null;
    branchName: string | null;
  }>(`${STAFF_SELECT} WHERE e.Employee_ID = ?`, [employeeId]);
}

function assertNotOwnerRow(employeeId: number, action: string): void {
  const row = queryOne<{ Job_Role: string }>('SELECT Job_Role FROM EMPLOYEES WHERE Employee_ID = ?', [employeeId]);
  if (!row) throw new AppError(404, 'NOT_FOUND', 'الموظف غير موجود');
  if (row.Job_Role === 'Owner') {
    throw new AppError(403, 'FORBIDDEN', `لا يمكن ${action} حساب المالك`);
  }
}

function assertEmailFree(email: string, exceptEmployeeId?: number): void {
  const normalized = email.trim().toLowerCase();
  const existing = queryOne<{ Account_ID: number; Employee_ID: number | null }>(
    'SELECT Account_ID, Employee_ID FROM APP_ACCOUNTS WHERE LOWER(Email) = ?',
    [normalized],
  );
  if (existing && existing.Employee_ID !== exceptEmployeeId) {
    throw new AppError(409, 'CONFLICT', 'البريد الإلكتروني مستخدم بالفعل بحساب آخر');
  }
}

export function listStaffOverview() {
  const staff = query<{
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
  }>(`${STAFF_SELECT} ORDER BY CASE WHEN e.Job_Role = 'Owner' THEN 0 ELSE 1 END, e.Branch_ID, e.Employee_ID`);
  const branches = query<{ branchId: number; branchName: string; city: string }>(
    'SELECT Branch_ID AS branchId, Branch_Name AS branchName, City AS city FROM BRANCHES ORDER BY Branch_ID',
  );
  return { staff, branches };
}

export interface CreateStaffInput {
  actorId: number;
  fullName: string;
  email: string;
  password: string;
  branchId: number;
  jobRole: string;
  phone?: string;
  ipAddress: string | null;
}

/**
 * Create a new admin/staff account. The email and the initial password are
 * generated/decided by the owner ONLY. Self sign-up never creates employees.
 */
export async function createStaff(input: CreateStaffInput) {
  const branch = queryOne<{ Branch_ID: number }>('SELECT Branch_ID FROM BRANCHES WHERE Branch_ID = ?', [
    input.branchId,
  ]);
  if (!branch) throw new AppError(404, 'NOT_FOUND', 'الفرع غير موجود');

  const role = input.jobRole === 'Owner' ? 'Branch Manager' : input.jobRole;
  const allowedRoles = ['Branch Manager', 'Customer Service Agent', 'Sales Representative', 'Technical Support'];
  if (!allowedRoles.includes(role)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'المسمى الوظيفي غير متاح');
  }

  const email = input.email.trim().toLowerCase();
  assertEmailFree(email);
  const passwordHash = await argon2.hash(input.password);

  return withTransaction(() => {
    const today = nowSqlDateTime().slice(0, 10);

    const res = execute(
      `INSERT INTO EMPLOYEES (Branch_ID, Full_Name, Phone_Number, Job_Role, Hire_Date, Employee_Status)
       VALUES (?, ?, ?, ?, ?, 'Active')`,
      [input.branchId, input.fullName.trim(), input.phone || null, role, today],
    );
    const employeeId = Number(res.lastInsertRowid);

    execute(
      `INSERT INTO APP_ACCOUNTS (Account_Type, Employee_ID, Email, Password_Hash, Failed_Login_Attempts, Locked_Until, Sessions_Json)
       VALUES ('EMPLOYEE', ?, ?, ?, 0, NULL, '[]')`,
      [employeeId, email, passwordHash],
    );

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: input.actorId,
      action: 'STAFF_CREATED',
      entityType: 'EMPLOYEE',
      entityId: employeeId,
      afterSummary: { email, jobRole: role, branchId: input.branchId, fullName: input.fullName.trim() },
      ipAddress: input.ipAddress,
    });

    return { employeeId, email, jobRole: role, branchId: input.branchId };
  });
}

export interface UpdateStaffInput {
  actorId: number;
  employeeId: number;
  fullName?: string;
  email?: string;
  phone?: string | null;
  branchId?: number;
  jobRole?: string;
  status?: 'Active' | 'On_Leave' | 'Terminated';
  ipAddress: string | null;
}

/** Edit a staff account: personal data, branch transfer, role, status. */
export function updateStaff(input: UpdateStaffInput) {
  return withTransaction(() => {
    assertNotOwnerRow(input.employeeId, 'تعديل');
    if (input.employeeId === input.actorId && input.status && input.status !== 'Active') {
      throw new AppError(403, 'FORBIDDEN', 'لا يمكن تغيير حالة حسابك الخاص');
    }
    if (input.employeeId === input.actorId && input.jobRole && input.jobRole !== 'Branch Manager') {
      throw new AppError(403, 'FORBIDDEN', 'لا يمكن تغيير مسمى حسابك الخاص');
    }

    const before = getStaffRow(input.employeeId);
    if (!before) throw new AppError(404, 'NOT_FOUND', 'الموظف غير موجود');

    if (input.branchId !== undefined) {
      const branch = queryOne<{ Branch_ID: number }>('SELECT Branch_ID FROM BRANCHES WHERE Branch_ID = ?', [
        input.branchId,
      ]);
      if (!branch) throw new AppError(404, 'NOT_FOUND', 'الفرع غير موجود');
    }

    const allowedRoles = ['Branch Manager', 'Customer Service Agent', 'Sales Representative', 'Technical Support'];
    if (input.jobRole !== undefined && !allowedRoles.includes(input.jobRole)) {
      throw new AppError(422, 'VALIDATION_ERROR', 'المسمى الوظيفي غير متاح');
    }

    execute(
      `UPDATE EMPLOYEES SET
         Full_Name = COALESCE(?, Full_Name),
         Phone_Number = ?,
         Branch_ID = COALESCE(?, Branch_ID),
         Job_Role = COALESCE(?, Job_Role),
         Employee_Status = COALESCE(?, Employee_Status)
       WHERE Employee_ID = ?`,
      [
        input.fullName?.trim() || null,
        input.phone === undefined ? before.phone : input.phone || null,
        input.branchId ?? null,
        input.jobRole ?? null,
        input.status ?? null,
        input.employeeId,
      ],
    );

    if (input.email !== undefined) {
      const email = input.email.trim().toLowerCase();
      assertEmailFree(email, input.employeeId);
      execute(
        "UPDATE APP_ACCOUNTS SET Email = ? WHERE Account_Type = 'EMPLOYEE' AND Employee_ID = ?",
        [email, input.employeeId],
      );
    }

    // Losing the Branch Manager role or being terminated kills the sessions.
    const roleChangedAway =
      input.jobRole !== undefined && before.jobRole === 'Branch Manager' && input.jobRole !== 'Branch Manager';
    const justTerminated = input.status !== undefined && input.status === 'Terminated' && before.status !== 'Terminated';
    if (roleChangedAway || justTerminated) {
      execute('UPDATE APP_ACCOUNTS SET Sessions_Json = ? WHERE Account_Type = ? AND Employee_ID = ?', [
        '[]',
        'EMPLOYEE',
        input.employeeId,
      ]);
    }

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: input.actorId,
      action: 'STAFF_UPDATED',
      entityType: 'EMPLOYEE',
      entityId: input.employeeId,
      beforeSummary: { fullName: before.fullName, email: before.email, branchId: before.branchId, jobRole: before.jobRole, status: before.status },
      afterSummary: {
        fullName: input.fullName ?? before.fullName,
        email: input.email ?? before.email,
        branchId: input.branchId ?? before.branchId,
        jobRole: input.jobRole ?? before.jobRole,
        status: input.status ?? before.status,
      },
      ipAddress: input.ipAddress,
    });

    return getStaffRow(input.employeeId);
  });
}

export async function resetStaffPassword(params: {
  actorId: number;
  employeeId: number;
  newPassword: string;
  ipAddress: string | null;
}) {
  assertNotOwnerRow(params.employeeId, 'تغيير كلمة مرور');
  const staff = getStaffRow(params.employeeId);
  if (!staff) throw new AppError(404, 'NOT_FOUND', 'الموظف غير موجود');

  const passwordHash = await argon2.hash(params.newPassword);

  return withTransaction(() => {
    const updated = execute(
      "UPDATE APP_ACCOUNTS SET Password_Hash = ?, Failed_Login_Attempts = 0, Locked_Until = NULL, Sessions_Json = '[]' WHERE Account_Type = 'EMPLOYEE' AND Employee_ID = ?",
      [passwordHash, params.employeeId],
    );
    if (updated.changes === 0) {
      throw new AppError(404, 'NOT_FOUND', 'لا يوجد حساب دخول لهذا الموظف');
    }

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.actorId,
      action: 'STAFF_PASSWORD_RESET',
      entityType: 'EMPLOYEE',
      entityId: params.employeeId,
      afterSummary: { fullName: staff.fullName, sessionsRevoked: true },
      ipAddress: params.ipAddress,
    });

    return { employeeId: params.employeeId, sessionsRevoked: true };
  });
}

export function deleteStaff(params: { actorId: number; employeeId: number; ipAddress: string | null }) {
  return withTransaction(() => {
    if (params.employeeId === params.actorId) {
      throw new AppError(403, 'FORBIDDEN', 'لا يمكنك حذف حسابك الخاص');
    }
    assertNotOwnerRow(params.employeeId, 'حذف');

    const staff = getStaffRow(params.employeeId);
    if (!staff) throw new AppError(404, 'NOT_FOUND', 'الموظف غير موجود');

    // Detach ticket replies and tickets handled by this employee (audit
    // history keeps the numeric id; live data keeps working).
    execute('DELETE FROM TICKET_UPDATES WHERE Employee_ID = ?', [params.employeeId]);
    execute('UPDATE SUPPORT_TICKETS SET Employee_ID = NULL WHERE Employee_ID = ?', [params.employeeId]);
    execute("DELETE FROM APP_ACCOUNTS WHERE Account_Type = 'EMPLOYEE' AND Employee_ID = ?", [params.employeeId]);
    execute('DELETE FROM EMPLOYEES WHERE Employee_ID = ?', [params.employeeId]);

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.actorId,
      action: 'STAFF_DELETED',
      entityType: 'EMPLOYEE',
      entityId: params.employeeId,
      beforeSummary: { fullName: staff.fullName, email: staff.email, branchId: staff.branchId, jobRole: staff.jobRole },
      ipAddress: params.ipAddress,
    });

    return { employeeId: params.employeeId, deleted: true };
  });
}

/* ------------------------- customer accounts ------------------------ */

export function listCustomerAccounts() {
  return query<{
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
  }>(`
    SELECT c.Customer_ID AS customerId, c.Full_Name AS fullName, a.Email AS email,
           c.National_ID AS nationalId, c.Date_Of_Birth AS dateOfBirth, c.Governorate AS governorate,
           c.City AS city, c.Street AS street, c.Home_Branch_ID AS homeBranchId,
           b.Branch_Name AS homeBranchName, c.Customer_Status AS status,
           c.Registration_Date AS registrationDate,
           (SELECT Contact_Number FROM CUSTOMER_CONTACT_NUMBERS ccn WHERE ccn.Customer_ID = c.Customer_ID LIMIT 1) AS phone,
           (SELECT COUNT(*) FROM MOBILE_LINES l WHERE l.Customer_ID = c.Customer_ID) AS linesCount
    FROM CUSTOMERS c
    LEFT JOIN APP_ACCOUNTS a ON a.Account_Type = 'CUSTOMER' AND a.Customer_ID = c.Customer_ID
    LEFT JOIN BRANCHES b ON b.Branch_ID = c.Home_Branch_ID
    ORDER BY c.Customer_ID ASC
  `);
}

export interface UpdateCustomerAccountInput {
  actorId: number;
  customerId: number;
  fullName?: string;
  email?: string;
  nationalId?: string | null;
  dateOfBirth?: string | null;
  governorate?: string | null;
  city?: string | null;
  street?: string | null;
  phone?: string | null;
  homeBranchId?: number | null;
  status?: 'Active' | 'Suspended' | 'Closed';
  ipAddress: string | null;
}

/** The owner edits the personal data of any customer account. */
export function updateCustomerAccount(input: UpdateCustomerAccountInput) {
  return withTransaction(() => {
    const before = queryOne<{
      Customer_ID: number;
      Full_Name: string;
      National_ID: string | null;
      Date_Of_Birth: string | null;
      Email: string | null;
      Street: string | null;
      City: string | null;
      Governorate: string | null;
      Customer_Status: string;
      Home_Branch_ID: number | null;
    }>(
      'SELECT Customer_ID, Full_Name, National_ID, Date_Of_Birth, Email, Street, City, Governorate, Customer_Status, Home_Branch_ID FROM CUSTOMERS WHERE Customer_ID = ?',
      [input.customerId],
    );
    if (!before) throw new AppError(404, 'NOT_FOUND', 'العميل غير موجود');

    if (input.homeBranchId !== undefined && input.homeBranchId !== null) {
      const branch = queryOne<{ Branch_ID: number }>('SELECT Branch_ID FROM BRANCHES WHERE Branch_ID = ?', [
        input.homeBranchId,
      ]);
      if (!branch) throw new AppError(404, 'NOT_FOUND', 'الفرع غير موجود');
    }

    execute(
      `UPDATE CUSTOMERS SET
         Full_Name = COALESCE(?, Full_Name),
         National_ID = ?,
         Date_Of_Birth = ?,
         Governorate = ?,
         City = ?,
         Street = ?,
         Customer_Status = COALESCE(?, Customer_Status),
         Home_Branch_ID = ?
       WHERE Customer_ID = ?`,
      [
        input.fullName?.trim() || null,
        input.nationalId === undefined ? before.National_ID : input.nationalId || null,
        input.dateOfBirth === undefined ? before.Date_Of_Birth : input.dateOfBirth || null,
        input.governorate === undefined ? before.Governorate : input.governorate || null,
        input.city === undefined ? before.City : input.city || null,
        input.street === undefined ? before.Street : input.street || null,
        input.status ?? null,
        input.homeBranchId === undefined ? before.Home_Branch_ID : input.homeBranchId,
        input.customerId,
      ],
    );

    if (input.email !== undefined) {
      const email = input.email.trim().toLowerCase();
      const existing = queryOne<{ Account_ID: number; Customer_ID: number | null }>(
        'SELECT Account_ID, Customer_ID FROM APP_ACCOUNTS WHERE LOWER(Email) = ?',
        [email],
      );
      if (existing && existing.Customer_ID !== input.customerId) {
        throw new AppError(409, 'CONFLICT', 'البريد الإلكتروني مستخدم بالفعل بحساب آخر');
      }
      if (existing) {
        execute('UPDATE APP_ACCOUNTS SET Email = ? WHERE Account_ID = ?', [email, existing.Account_ID]);
      } else {
        execute("UPDATE APP_ACCOUNTS SET Email = ? WHERE Account_Type = 'CUSTOMER' AND Customer_ID = ?", [
          email,
          input.customerId,
        ]);
      }
    }

    if (input.phone !== undefined) {
      execute('DELETE FROM CUSTOMER_CONTACT_NUMBERS WHERE Customer_ID = ?', [input.customerId]);
      if (input.phone) {
        execute('INSERT INTO CUSTOMER_CONTACT_NUMBERS (Customer_ID, Contact_Number) VALUES (?, ?)', [
          input.customerId,
          input.phone,
        ]);
      }
    }

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: input.actorId,
      action: 'CUSTOMER_ACCOUNT_UPDATED',
      entityType: 'CUSTOMER',
      entityId: input.customerId,
      beforeSummary: { fullName: before.Full_Name, email: before.Email, status: before.Customer_Status },
      afterSummary: {
        fullName: input.fullName ?? before.Full_Name,
        email: input.email ?? before.Email,
        status: input.status ?? before.Customer_Status,
      },
      ipAddress: input.ipAddress,
    });

    return { customerId: input.customerId, updated: true };
  });
}

/**
 * Delete a whole customer account: every line with everything attached to it
 * (number + SIM + balance + transactions + subscriptions + usage), their
 * tickets and contact numbers, then the account and the customer row itself.
 */
export function deleteCustomerAccount(params: { actorId: number; customerId: number; ipAddress: string | null }) {
  return withTransaction(() => {
    const customer = queryOne<{ Customer_ID: number; Full_Name: string; Email: string | null }>(
      `SELECT c.Customer_ID, c.Full_Name, a.Email
       FROM CUSTOMERS c
       LEFT JOIN APP_ACCOUNTS a ON a.Account_Type = 'CUSTOMER' AND a.Customer_ID = c.Customer_ID
       WHERE c.Customer_ID = ?`,
      [params.customerId],
    );
    if (!customer) throw new AppError(404, 'NOT_FOUND', 'العميل غير موجود');

    const lines = query<{ Line_ID: number }>(
      'SELECT Line_ID FROM MOBILE_LINES WHERE Customer_ID = ?',
      [params.customerId],
    );

    let deletedNumbers: string[] = [];
    let deletedSims: string[] = [];
    for (const line of lines) {
      const core = hardDeleteLineCore(line.Line_ID);
      deletedNumbers = deletedNumbers.concat(core.removedNumbers);
      deletedSims = deletedSims.concat(core.removedSims);
    }

    // Tickets + replies (they belong to the account being removed).
    execute(
      'DELETE FROM TICKET_UPDATES WHERE Ticket_ID IN (SELECT Ticket_ID FROM SUPPORT_TICKETS WHERE Customer_ID = ?)',
      [params.customerId],
    );
    execute('DELETE FROM SUPPORT_TICKETS WHERE Customer_ID = ?', [params.customerId]);
    execute('DELETE FROM CUSTOMER_CONTACT_NUMBERS WHERE Customer_ID = ?', [params.customerId]);
    execute("DELETE FROM APP_ACCOUNTS WHERE Account_Type = 'CUSTOMER' AND Customer_ID = ?", [params.customerId]);
    execute('DELETE FROM CUSTOMERS WHERE Customer_ID = ?', [params.customerId]);

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.actorId,
      action: 'CUSTOMER_ACCOUNT_DELETED',
      entityType: 'CUSTOMER',
      entityId: params.customerId,
      beforeSummary: { fullName: customer.Full_Name, email: customer.Email, lines: lines.length },
      afterSummary: { numbers: deletedNumbers, sims: deletedSims, accountRemoved: true },
      ipAddress: params.ipAddress,
    });

    return { customerId: params.customerId, deletedLines: lines.length, deletedNumbers, deletedSims };
  });
}

/* ------------------------------ branches ---------------------------- */

function egp30(): string {
  const d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}
function egp180(): string {
  const d = new Date(Date.now() - 180 * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

export function listBranchesOverview() {
  const branches = query<{
    branchId: number;
    branchName: string;
    city: string;
    addressLine: string | null;
    phoneNumber: string | null;
    hotline: string | null;
    openTime: string | null;
    closeTime: string | null;
  }>(`
    SELECT Branch_ID AS branchId, Branch_Name AS branchName, City AS city,
           Address_Line AS addressLine, Phone_Number AS phoneNumber,
           Hotline AS hotline, Open_Time AS openTime, Close_Time AS closeTime
    FROM BRANCHES ORDER BY Branch_ID
  `);

  const employees = query<{
    employeeId: number;
    branchId: number | null;
    fullName: string;
    jobRole: string;
    status: string;
    email: string | null;
  }>(`
    SELECT e.Employee_ID AS employeeId, e.Branch_ID AS branchId, e.Full_Name AS fullName,
           e.Job_Role AS jobRole, e.Employee_Status AS status, a.Email AS email
    FROM EMPLOYEES e
    LEFT JOIN APP_ACCOUNTS a ON a.Account_Type = 'EMPLOYEE' AND a.Employee_ID = e.Employee_ID
    WHERE e.Employee_Status <> 'Terminated'
    ORDER BY e.Branch_ID, e.Employee_ID
  `);

  const customersPerBranch = new Map<number, number>();
  for (const r of query<{ bid: number; c: number }>(
    `SELECT Home_Branch_ID AS bid, COUNT(*) AS c FROM CUSTOMERS
     WHERE Home_Branch_ID IS NOT NULL AND Customer_Status <> 'Closed' GROUP BY Home_Branch_ID`,
  )) {
    customersPerBranch.set(r.bid, r.c);
  }

  const since30 = egp30();
  const visits30 = new Map<number, number>();
  for (const r of query<{ Branch_ID: number; c: number }>(
    'SELECT Branch_ID, COUNT(*) AS c FROM BRANCH_VISITS WHERE Visited_At >= ? GROUP BY Branch_ID',
    [since30],
  )) {
    visits30.set(r.Branch_ID, r.c);
  }
  const visitsTotal = new Map<number, number>();
  for (const r of query<{ Branch_ID: number; c: number }>(
    'SELECT Branch_ID, COUNT(*) AS c FROM BRANCH_VISITS GROUP BY Branch_ID',
  )) {
    visitsTotal.set(r.Branch_ID, r.c);
  }
  const visits30Online = new Map<number, number>();
  for (const r of query<{ Branch_ID: number; c: number }>(
    "SELECT Branch_ID, COUNT(*) AS c FROM BRANCH_VISITS WHERE Visited_At >= ? AND Visit_Type = 'Online' GROUP BY Branch_ID",
    [since30],
  )) {
    visits30Online.set(r.Branch_ID, r.c);
  }

  // Money flows through the customer's home branch.
  const money = query<{ bid: number | null; revenue: number; losses: number; failedCount: number }>(
    `SELECT c.Home_Branch_ID AS bid,
            COALESCE(SUM(CASE WHEN t.Transaction_Status = 'Completed'
                    AND t.Transaction_Type IN ('Recharge', 'Plan_Purchase') THEN t.Amount ELSE 0 END), 0) AS revenue,
            COALESCE(SUM(CASE WHEN t.Transaction_Status IN ('Failed', 'Reversed') THEN t.Amount ELSE 0 END), 0) AS losses,
            COALESCE(SUM(CASE WHEN t.Transaction_Status IN ('Failed', 'Reversed') THEN 1 ELSE 0 END), 0) AS failedCount
     FROM TRANSACTIONS t
     JOIN MOBILE_LINES l ON l.Line_ID = t.Line_ID
     JOIN CUSTOMERS c ON c.Customer_ID = l.Customer_ID
     WHERE t.Transaction_Datetime >= ?
     GROUP BY c.Home_Branch_ID`,
    [since30],
  );
  const revenue30 = new Map<number, number>();
  const losses30 = new Map<number, number>();
  const failedCount30 = new Map<number, number>();
  for (const r of money) {
    if (r.bid !== null) {
      revenue30.set(r.bid, Number(r.revenue));
      losses30.set(r.bid, Number(r.losses));
      failedCount30.set(r.bid, Number(r.failedCount));
    }
  }

  const monthly = query<{ bid: number | null; ym: string; revenue: number }>(
    `SELECT c.Home_Branch_ID AS bid, substr(t.Transaction_Datetime, 1, 7) AS ym,
            COALESCE(SUM(t.Amount), 0) AS revenue
     FROM TRANSACTIONS t
     JOIN MOBILE_LINES l ON l.Line_ID = t.Line_ID
     JOIN CUSTOMERS c ON c.Customer_ID = l.Customer_ID
     WHERE t.Transaction_Datetime >= ? AND t.Transaction_Status = 'Completed'
       AND t.Transaction_Type IN ('Recharge', 'Plan_Purchase')
     GROUP BY c.Home_Branch_ID, ym
     ORDER BY ym ASC`,
    [egp180()],
  );
  const revenueByMonth = new Map<number, Array<{ month: string; revenue: number }>>();
  for (const r of monthly) {
    if (r.bid === null) continue;
    const list = revenueByMonth.get(r.bid) ?? [];
    list.push({ month: r.ym, revenue: Number(r.revenue) });
    revenueByMonth.set(r.bid, list);
  }

  // Six fixed month buckets so every branch has the same axis.
  const monthKeys: string[] = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date();
    d.setMonth(d.getMonth() - i);
    monthKeys.push(d.toISOString().slice(0, 7));
  }

  return {
    branches: branches.map((b) => ({
      ...b,
      employees: employees.filter((e) => e.branchId === b.branchId),
      customersCount: customersPerBranch.get(b.branchId) ?? 0,
      visits30: visits30.get(b.branchId) ?? 0,
      visitsTotal: visitsTotal.get(b.branchId) ?? 0,
      visits30Online: visits30Online.get(b.branchId) ?? 0,
      revenue30: Math.round((revenue30.get(b.branchId) ?? 0) * 100) / 100,
      losses30: Math.round((losses30.get(b.branchId) ?? 0) * 100) / 100,
      failedCount30: failedCount30.get(b.branchId) ?? 0,
      revenueByMonth: monthKeys.map((m) => ({
        month: m,
        revenue: Math.round(((revenueByMonth.get(b.branchId) ?? []).find((x) => x.month === m)?.revenue ?? 0) * 100) / 100,
      })),
    })),
  };
}

export interface UpdateBranchInput {
  actorId: number;
  branchId: number;
  branchName?: string;
  city?: string;
  addressLine?: string | null;
  phoneNumber?: string | null;
  hotline?: string | null;
  openTime?: string | null;
  closeTime?: string | null;
  ipAddress: string | null;
}

export function updateBranch(input: UpdateBranchInput) {
  return withTransaction(() => {
    const before = queryOne<{
      Branch_ID: number;
      Branch_Name: string;
      City: string;
      Address_Line: string | null;
      Phone_Number: string | null;
      Hotline: string | null;
      Open_Time: string | null;
      Close_Time: string | null;
    }>(
      'SELECT Branch_ID, Branch_Name, City, Address_Line, Phone_Number, Hotline, Open_Time, Close_Time FROM BRANCHES WHERE Branch_ID = ?',
      [input.branchId],
    );
    if (!before) throw new AppError(404, 'NOT_FOUND', 'الفرع غير موجود');

    execute(
      `UPDATE BRANCHES SET
         Branch_Name = COALESCE(?, Branch_Name),
         City = COALESCE(?, City),
         Address_Line = ?,
         Phone_Number = ?,
         Hotline = ?,
         Open_Time = ?,
         Close_Time = ?
       WHERE Branch_ID = ?`,
      [
        input.branchName?.trim() || null,
        input.city?.trim() || null,
        input.addressLine === undefined ? before.Address_Line : input.addressLine || null,
        input.phoneNumber === undefined ? before.Phone_Number : input.phoneNumber || null,
        input.hotline === undefined ? before.Hotline : input.hotline || null,
        input.openTime === undefined ? before.Open_Time : input.openTime || null,
        input.closeTime === undefined ? before.Close_Time : input.closeTime || null,
        input.branchId,
      ],
    );

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: input.actorId,
      action: 'BRANCH_UPDATED',
      entityType: 'BRANCH',
      entityId: input.branchId,
      beforeSummary: { name: before.Branch_Name, hotline: before.Hotline, open: before.Open_Time, close: before.Close_Time },
      afterSummary: {
        name: input.branchName ?? before.Branch_Name,
        hotline: input.hotline ?? before.Hotline,
        open: input.openTime ?? before.Open_Time,
        close: input.closeTime ?? before.Close_Time,
      },
      ipAddress: input.ipAddress,
    });

    return { branchId: input.branchId, updated: true };
  });
}

export function recordBranchVisit(params: {
  actorId: number;
  branchId: number;
  customerId?: number;
  visitType?: 'Walk_In' | 'Online';
  ipAddress: string | null;
}) {
  return withTransaction(() => {
    const branch = queryOne<{ Branch_ID: number; Branch_Name: string }>(
      'SELECT Branch_ID, Branch_Name FROM BRANCHES WHERE Branch_ID = ?',
      [params.branchId],
    );
    if (!branch) throw new AppError(404, 'NOT_FOUND', 'الفرع غير موجود');

    if (params.customerId) {
      const cust = queryOne<{ Customer_ID: number }>('SELECT Customer_ID FROM CUSTOMERS WHERE Customer_ID = ?', [
        params.customerId,
      ]);
      if (!cust) throw new AppError(404, 'NOT_FOUND', 'العميل غير موجود');
    }

    execute(
      'INSERT INTO BRANCH_VISITS (Branch_ID, Customer_ID, Visit_Type, Visited_At) VALUES (?, ?, ?, ?)',
      [
        params.branchId,
        params.customerId ?? null,
        params.visitType ?? 'Walk_In',
        nowSqlDateTime(),
      ],
    );

    writeAuditLog({
      actorType: 'EMPLOYEE',
      actorId: params.actorId,
      action: 'BRANCH_VISIT_RECORDED',
      entityType: 'BRANCH',
      entityId: params.branchId,
      afterSummary: { customerId: params.customerId ?? null, visitType: params.visitType ?? 'Walk_In' },
      ipAddress: params.ipAddress,
    });

    return { branchId: params.branchId, recorded: true };
  });
}
