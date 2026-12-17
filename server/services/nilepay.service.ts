import {
  addDaysSql,
  isoDateTime,
  nowSqlDateTime,
  queryOne,
  execute,
  withTransaction,
} from '../db/sqlite.js';
import { generateRefCode, mapTxRow, piastersToEgp, TX_SELECT, TX_SELECT_WITH_MSISDN, type TxRow } from '../db/mapping.js';
import { AppError } from '../utils/errors.js';
import { executeIdempotent } from './idempotency.service.js';
import { writeAuditLog } from './audit.service.js';
import type { SubscriptionRow } from './telecom.service.js';

export const NILEPAY_WINDOW_MS = 15 * 60 * 1000; // 15 minutes checkout window

export const NILEPAY_TEST_CARDS = [
  {
    code: 'SUCCESS',
    labelAr: 'بطاقة دفع ناجحة',
    labelEn: 'Successful Payment Card',
    cardNumber: '4242424242424242',
    last4: '4242',
    outcome: 'Completed' as const,
  },
  {
    code: 'INSUFFICIENT_FUNDS',
    labelAr: 'بطاقة رصيد غير كافٍ',
    labelEn: 'Insufficient Funds Card',
    cardNumber: '4000000000000002',
    last4: '0002',
    outcome: 'Failed' as const,
  },
  {
    code: 'CARD_DECLINED',
    labelAr: 'بطاقة مرفوضة من البنك',
    labelEn: 'Bank Declined Card',
    cardNumber: '4000000000009995',
    last4: '9995',
    outcome: 'Failed' as const,
  },
  {
    code: 'PENDING_BANK_CONFIRMATION',
    labelAr: 'بطاقة معلقة قيد المراجعة',
    labelEn: 'Pending Confirmation Card',
    cardNumber: '4000000000000069',
    last4: '0069',
    outcome: 'Pending' as const,
  },
];

export interface ChargeRequest {
  transactionRef: string;
  amountPiasters: number;
  cardNumber: string;
}

export interface ChargeResult {
  status: 'Completed' | 'Failed' | 'Pending';
  providerRef: string;
  failureReason?: string;
}

export interface PaymentProvider {
  readonly name: string;
  charge(req: ChargeRequest): ChargeResult;
  refund(providerRef: string, amountPiasters: number): { status: 'Completed'; refundRef: string };
  verify(providerRef: string): { status: 'Completed' | 'Failed' | 'Pending' };
}

export class NilePayProvider implements PaymentProvider {
  public readonly name = 'NilePay Sandbox';

  charge(req: ChargeRequest): ChargeResult {
    const cleanCard = req.cardNumber.replace(/\s+/g, '');
    const providerRef = `NP-${Math.random().toString(16).slice(2, 14).toUpperCase()}`;

    if (cleanCard === '4000000000000002') {
      return { status: 'Failed', providerRef, failureReason: 'INSUFFICIENT_FUNDS' };
    }
    if (cleanCard === '4000000000009995') {
      return { status: 'Failed', providerRef, failureReason: 'CARD_DECLINED' };
    }
    if (cleanCard === '4000000000000069') {
      return { status: 'Pending', providerRef, failureReason: 'PENDING_BANK_CONFIRMATION' };
    }
    if (cleanCard === '4242424242424242') {
      return { status: 'Completed', providerRef };
    }
    return { status: 'Failed', providerRef, failureReason: 'UNSUPPORTED_TEST_CARD' };
  }

  refund(providerRef: string, _amountPiasters: number): { status: 'Completed'; refundRef: string } {
    return {
      status: 'Completed',
      refundRef: `NP-REF-${providerRef}-${Math.random().toString(16).slice(2, 8).toUpperCase()}`,
    };
  }

  verify(providerRef: string): { status: 'Completed' | 'Failed' | 'Pending' } {
    if (providerRef.includes('FAIL')) return { status: 'Failed' };
    if (providerRef.includes('PEND')) return { status: 'Pending' };
    return { status: 'Completed' };
  }
}

export const nilePayProvider = new NilePayProvider();

function sqlDateTimeToMs(value: string | null): number {
  if (!value) return 0;
  return new Date(String(value).replace(' ', 'T') + 'Z').getTime();
}

/**
 * Create a Pending Top-Up (ERD Recharge) or Plan_Purchase payment session
 * (15-min window) with Idempotency.
 */
export function initiateCheckoutSession(params: {
  customerId: number;
  lineId: number;
  purpose: 'Top_Up' | 'Plan_Purchase';
  amountPiasters?: number;
  planId?: number;
  paymentMethod: string;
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
      purpose: params.purpose,
      amountPiasters: params.amountPiasters ?? null,
      planId: params.planId ?? null,
      paymentMethod: params.paymentMethod,
    },
    statusCode: 201,
    isStoredResponseExpired: (storedBody: unknown) => {
      const txId = (storedBody as { data?: { transaction?: { transactionId?: number } } })?.data?.transaction
        ?.transactionId;
      if (!txId) return false;
      const tx = queryOne<{ Transaction_Status: string; Failure_Reason: string | null; Expires_At: string | null }>(
        `SELECT t.Transaction_Status, m.Failure_Reason, m.Expires_At
         FROM TRANSACTIONS t
         LEFT JOIN APP_TRANSACTION_META m ON m.Transaction_ID = t.Transaction_ID
         WHERE t.Transaction_ID = ?`,
        [txId],
      );
      if (!tx) return true;
      return (
        (tx.Transaction_Status === 'Failed' && tx.Failure_Reason === 'EXPIRED') ||
        (tx.Transaction_Status === 'Pending' && tx.Expires_At !== null && sqlDateTimeToMs(tx.Expires_At) <= Date.now())
      );
    },
    handler: () => {
      // Object isolation: filter by lineId AND customerId in WHERE
      const line = queryOne<{ Line_ID: number; Line_Status: string }>(
        'SELECT Line_ID, Line_Status FROM MOBILE_LINES WHERE Line_ID = ? AND Customer_ID = ?',
        [params.lineId, params.customerId],
      );
      if (!line) {
        throw new AppError(404, 'NOT_FOUND', 'Line not found');
      }
      if (line.Line_Status !== 'Active') {
        throw new AppError(409, 'CONFLICT', 'Line is not active');
      }

      let finalAmount = params.amountPiasters ?? 0;
      let description = 'شحن رصيد عبر نيل باي';
      let planInfo: { planId: number; nameAr: string; nameEn: string; validityDays: number } | null = null;

      if (params.purpose === 'Plan_Purchase') {
        if (!params.planId) {
          throw new AppError(422, 'VALIDATION_ERROR', 'planId is required for Plan_Purchase');
        }
        const plan = queryOne<{
          Plan_ID: number;
          Plan_Name: string;
          Plan_Code: string;
          Plan_Type: string;
          Plan_Price: number;
          Validity_Days: number;
          Is_Active: number;
        }>('SELECT * FROM PLANS WHERE Plan_ID = ?', [params.planId]);
        if (!plan) {
          throw new AppError(404, 'NOT_FOUND', 'Plan not found');
        }
        if (Number(plan.Is_Active) !== 1) {
          throw new AppError(409, 'PRICE_VERSION_CONFLICT', 'Selected plan version is no longer active');
        }
        const allowanceCount = queryOne<{ c: number }>(
          'SELECT COUNT(*) AS c FROM PLAN_ALLOWANCES WHERE Plan_ID = ?',
          [plan.Plan_ID],
        )?.c ?? 0;
        if (allowanceCount === 0) {
          throw new AppError(409, 'CONFLICT', 'Plan has no configured allowances');
        }
        finalAmount = Math.round(Number(plan.Plan_Price) * 100);
        description = `PLAN:${plan.Plan_ID}:${plan.Plan_Name}`;
        planInfo = {
          planId: plan.Plan_ID,
          nameAr: plan.Plan_Name,
          nameEn: plan.Plan_Name,
          validityDays: plan.Validity_Days,
        };
      } else {
        if (!finalAmount || finalAmount < 500 || finalAmount > 500000) {
          throw new AppError(422, 'VALIDATION_ERROR', 'Top-up amount must be between 5 EGP and 5,000 EGP');
        }
      }

      const refCode = generateRefCode();
      const now = nowSqlDateTime();
      const expiresAt = new Date(Date.now() + NILEPAY_WINDOW_MS);
      const expiresAtSql = expiresAt.toISOString().slice(0, 19).replace('T', ' ');

      const dbType = params.purpose === 'Top_Up' ? 'Recharge' : 'Plan_Purchase';
      // ERD CHECK: Recharge rows must carry a Recharge_Serial
      const txResult = execute(
        `INSERT INTO TRANSACTIONS
           (Line_ID, Transaction_Type, Amount, Transaction_Datetime, Payment_Method, Transaction_Status, Recharge_Serial)
         VALUES (?, ?, ?, ?, ?, 'Pending', ?)`,
        [line.Line_ID, dbType, piastersToEgp(finalAmount), now, params.paymentMethod, refCode],
      );
      const transactionId = Number(txResult.lastInsertRowid);
      execute(
        `INSERT INTO APP_TRANSACTION_META
           (Transaction_ID, Reference_Code, Customer_ID, Description, Expires_At)
         VALUES (?, ?, ?, ?, ?)`,
        [transactionId, refCode, params.customerId, description, expiresAtSql],
      );

      writeAuditLog({
        actorType: 'CUSTOMER',
        actorId: params.customerId,
        action: 'CHECKOUT_INITIATED',
        entityType: 'TRANSACTION',
        entityId: transactionId,
        afterSummary: {
          referenceCode: refCode,
          purpose: params.purpose,
          amount: finalAmount,
          expiresAt: expiresAt.toISOString(),
        },
        ipAddress: params.ipAddress,
      });

      const txRow = queryOne<TxRow>(`${TX_SELECT} WHERE t.Transaction_ID = ?`, [transactionId])!;

      return {
        transaction: mapTxRow(txRow),
        plan: planInfo,
        sandbox: true,
        testCards: NILEPAY_TEST_CARDS,
      };
    },
  });
}

/**
 * Read a NilePay checkout session and enforce 15-min expiration on read.
 */
export function getCheckoutSession(customerId: number, transactionId: number) {
  let tx = queryOne<TxRow>(
    `${TX_SELECT_WITH_MSISDN}
     JOIN MOBILE_LINES l ON l.Line_ID = t.Line_ID
     WHERE t.Transaction_ID = ? AND l.Customer_ID = ?`,
    [transactionId, customerId],
  );

  if (!tx) {
    throw new AppError(404, 'NOT_FOUND', 'Checkout session not found');
  }

  if (tx.Transaction_Status === 'Pending' && tx.Expires_At && sqlDateTimeToMs(tx.Expires_At) <= Date.now()) {
    withTransaction(() => {
      execute("UPDATE TRANSACTIONS SET Transaction_Status = 'Failed' WHERE Transaction_ID = ?", [transactionId]);
      execute("UPDATE APP_TRANSACTION_META SET Failure_Reason = 'EXPIRED' WHERE Transaction_ID = ?", [transactionId]);
    });
    tx = queryOne<TxRow>(
      `${TX_SELECT_WITH_MSISDN}
       JOIN MOBILE_LINES l ON l.Line_ID = t.Line_ID
       WHERE t.Transaction_ID = ? AND l.Customer_ID = ?`,
      [transactionId, customerId],
    )!;
  }

  let targetPlan = null;
  if (tx.Description && tx.Description.startsWith('PLAN:')) {
    const planId = Number(tx.Description.split(':')[1]);
    if (Number.isInteger(planId)) {
      const plan = queryOne<{
        Plan_ID: number;
        Plan_Name: string;
        Plan_Code: string;
        Plan_Type: string;
        Plan_Price: number;
        Validity_Days: number;
        Is_Active: number;
      }>('SELECT * FROM PLANS WHERE Plan_ID = ?', [planId]);
      if (plan) {
        targetPlan = {
          planId: plan.Plan_ID,
          planCode: plan.Plan_Code,
          nameAr: plan.Plan_Name,
          nameEn: plan.Plan_Name,
          price: Math.round(Number(plan.Plan_Price) * 100),
          validityDays: plan.Validity_Days,
          isActive: Number(plan.Is_Active) === 1,
        };
      }
    }
  }
  if (!targetPlan && tx.Transaction_Type === 'Plan_Purchase') {
    const sub = queryOne<{ Plan_ID: number }>(
      'SELECT Plan_ID FROM SUBSCRIPTIONS WHERE Purchase_Transaction_ID = ?',
      [transactionId],
    );
    if (sub) {
      const plan = queryOne<{
        Plan_ID: number;
        Plan_Name: string;
        Plan_Code: string;
        Plan_Type: string;
        Plan_Price: number;
        Validity_Days: number;
        Is_Active: number;
      }>('SELECT * FROM PLANS WHERE Plan_ID = ?', [sub.Plan_ID]);
      if (plan) {
        targetPlan = {
          planId: plan.Plan_ID,
          planCode: plan.Plan_Code,
          nameAr: plan.Plan_Name,
          nameEn: plan.Plan_Name,
          price: Math.round(Number(plan.Plan_Price) * 100),
          validityDays: plan.Validity_Days,
          isActive: Number(plan.Is_Active) === 1,
        };
      }
    }
  }

  return {
    transaction: mapTxRow(tx),
    msisdn: tx.msisdn ?? null,
    plan: targetPlan,
    sandbox: true,
    testCards: NILEPAY_TEST_CARDS,
  };
}

/**
 * Complete a Pending NilePay checkout using one of the Sandbox test cards.
 * Enforces 15-min window (409 PAYMENT_WINDOW_EXPIRED), Idempotency, and B4 atomicity.
 */
export function completeNilePayCheckout(params: {
  customerId: number;
  transactionId: number;
  cardNumber: string;
  idempotencyKey: string;
  endpoint: string;
  ipAddress: string | null;
  simulateMidTxFailure?: boolean;
}) {
  // Pre-check ownership & expiration outside throwing tx so EXPIRED is persisted before throwing 409
  const preCheck = queryOne<{
    Transaction_ID: number;
    Transaction_Status: string;
    Failure_Reason: string | null;
    Expires_At: string | null;
  }>(
    `SELECT t.Transaction_ID, t.Transaction_Status, m.Failure_Reason, m.Expires_At
     FROM TRANSACTIONS t
     LEFT JOIN APP_TRANSACTION_META m ON m.Transaction_ID = t.Transaction_ID
     JOIN MOBILE_LINES l ON l.Line_ID = t.Line_ID
     WHERE t.Transaction_ID = ? AND l.Customer_ID = ?`,
    [params.transactionId, params.customerId],
  );
  if (!preCheck) {
    throw new AppError(404, 'NOT_FOUND', 'Payment transaction not found');
  }
  if (preCheck.Transaction_Status === 'Pending' && preCheck.Expires_At && sqlDateTimeToMs(preCheck.Expires_At) <= Date.now()) {
    withTransaction(() => {
      execute("UPDATE TRANSACTIONS SET Transaction_Status = 'Failed' WHERE Transaction_ID = ?", [preCheck.Transaction_ID]);
      execute("UPDATE APP_TRANSACTION_META SET Failure_Reason = 'EXPIRED' WHERE Transaction_ID = ?", [preCheck.Transaction_ID]);
    });
    throw new AppError(409, 'PAYMENT_WINDOW_EXPIRED', 'انتهت مهلة إتمام الدفع (15 دقيقة)');
  }
  if (preCheck.Transaction_Status === 'Failed' && preCheck.Failure_Reason === 'EXPIRED') {
    throw new AppError(409, 'PAYMENT_WINDOW_EXPIRED', 'انتهت مهلة إتمام الدفع (15 دقيقة)');
  }

  return executeIdempotent({
    key: params.idempotencyKey,
    userScope: `CUSTOMER:${params.customerId}`,
    endpoint: params.endpoint,
    requestPayload: {
      transactionId: params.transactionId,
      cardLast4: params.cardNumber.replace(/\s+/g, '').slice(-4),
    },
    handler: () => {
      const target = queryOne<TxRow>(
        `${TX_SELECT}
         JOIN MOBILE_LINES l ON l.Line_ID = t.Line_ID
         WHERE t.Transaction_ID = ? AND l.Customer_ID = ?`,
        [params.transactionId, params.customerId],
      );
      if (!target) {
        throw new AppError(404, 'NOT_FOUND', 'Payment transaction not found');
      }
      if (target.Transaction_Status !== 'Pending') {
        if (target.Failure_Reason === 'EXPIRED') {
          throw new AppError(409, 'PAYMENT_WINDOW_EXPIRED', 'انتهت مهلة إتمام الدفع');
        }
        throw new AppError(409, 'CONFLICT', `Transaction already finalized with status ${target.Transaction_Status}`);
      }
      if (target.Expires_At && sqlDateTimeToMs(target.Expires_At) <= Date.now()) {
        throw new AppError(409, 'PAYMENT_WINDOW_EXPIRED', 'انتهت مهلة إتمام الدفع');
      }

      {
        const charge = nilePayProvider.charge({
          transactionRef: target.Reference_Code ?? `TXN-${target.Transaction_ID}`,
          amountPiasters: Math.round(Number(target.Amount ?? 0) * 100),
          cardNumber: params.cardNumber,
        });

        withTransaction(() => {
          execute('UPDATE TRANSACTIONS SET Transaction_Status = ? WHERE Transaction_ID = ?', [
            charge.status,
            target.Transaction_ID,
          ]);
          execute('UPDATE APP_TRANSACTION_META SET Provider_Ref = ?, Failure_Reason = ? WHERE Transaction_ID = ?', [
            charge.providerRef,
            charge.failureReason ?? null,
            target.Transaction_ID,
          ]);
        });

        // Deterministic failure test hook to prove atomic rollback
        if (params.simulateMidTxFailure) {
          throw new Error('SIMULATED_MID_TRANSACTION_FAILURE');
        }

        let subscription = null;
        if (charge.status === 'Completed' && target.Transaction_Type === 'Plan_Purchase') {
          const planId = Number((target.Description ?? '').split(':')[1]);
          const plan = queryOne<{
            Plan_ID: number;
            Plan_Name: string;
            Plan_Price: number;
            Validity_Days: number;
            Is_Active: number;
          }>('SELECT * FROM PLANS WHERE Plan_ID = ?', [planId]);
          if (!plan || Number(plan.Is_Active) !== 1) {
            throw new AppError(409, 'PRICE_VERSION_CONFLICT', 'Plan version changed before payment completed');
          }

          const today = nowSqlDateTime().slice(0, 10);
          const endDate = addDaysSql(today, plan.Validity_Days).slice(0, 10);

          withTransaction(() => {
            // Expire previous active subscriptions on the same line for clean lifecycle
            execute(
              "UPDATE SUBSCRIPTIONS SET Subscription_Status = 'Expired' WHERE Line_ID = ? AND Subscription_Status = 'Active'",
              [target.Line_ID],
            );
            execute(
              `INSERT INTO SUBSCRIPTIONS
                 (Line_ID, Plan_ID, Purchase_Transaction_ID, Start_Date, End_Date, Subscription_Status)
               VALUES (?, ?, ?, ?, ?, 'Active')`,
              [target.Line_ID, plan.Plan_ID, target.Transaction_ID, today, endDate],
            );
          });

          const subRow = queryOne<SubscriptionRow>(
            'SELECT * FROM SUBSCRIPTIONS WHERE Line_ID = ? AND Purchase_Transaction_ID = ?',
            [target.Line_ID, target.Transaction_ID],
          );
          if (subRow) {
            subscription = {
              subscriptionId: subRow.Subscription_ID,
              lineId: subRow.Line_ID,
              planId: subRow.Plan_ID,
              transactionId: subRow.Purchase_Transaction_ID,
              startDate: subRow.Start_Date,
              endDate: subRow.End_Date,
              status: subRow.Subscription_Status,
            };
          }
        }

        writeAuditLog({
          actorType: 'CUSTOMER',
          actorId: params.customerId,
          action: `NILEPAY_CHARGE_${charge.status.toUpperCase()}`,
          entityType: 'TRANSACTION',
          entityId: target.Transaction_ID,
          afterSummary: {
            referenceCode: target.Reference_Code ?? target.Recharge_Serial,
            purpose: target.Transaction_Type === 'Recharge' ? 'Top_Up' : target.Transaction_Type,
            amount: Math.round(Number(target.Amount) * 100),
            status: charge.status,
            failureReason: charge.failureReason ?? null,
            providerRef: charge.providerRef,
          },
          ipAddress: params.ipAddress,
        });

        const updatedTx = queryOne<TxRow>(`${TX_SELECT} WHERE t.Transaction_ID = ?`, [target.Transaction_ID])!;

        return {
          transaction: mapTxRow(updatedTx),
          subscription,
          outcome: charge.status,
          failureReason: charge.failureReason ?? null,
        };
      }
    },
  });
}

/**
 * Cancel a Pending NilePay checkout explicitly (Failed with USER_CANCELLED, zero financial impact).
 */
export function cancelNilePayCheckout(
  customerId: number,
  transactionId: number,
  ipAddress: string | null,
) {
  return withTransaction(() => {
    const existing = queryOne<TxRow>(
      `${TX_SELECT}
       JOIN MOBILE_LINES l ON l.Line_ID = t.Line_ID
       WHERE t.Transaction_ID = ? AND l.Customer_ID = ?`,
      [transactionId, customerId],
    );
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Payment transaction not found');
    }
    if (existing.Transaction_Status !== 'Pending') {
      throw new AppError(409, 'CONFLICT', 'Only pending payments can be cancelled');
    }

    execute("UPDATE TRANSACTIONS SET Transaction_Status = 'Failed' WHERE Transaction_ID = ?", [transactionId]);
    execute("UPDATE APP_TRANSACTION_META SET Failure_Reason = 'USER_CANCELLED' WHERE Transaction_ID = ?", [
      transactionId,
    ]);

    writeAuditLog({
      actorType: 'CUSTOMER',
      actorId: customerId,
      action: 'NILEPAY_USER_CANCELLED',
      entityType: 'TRANSACTION',
      entityId: transactionId,
      afterSummary: { referenceCode: existing.Reference_Code ?? existing.Recharge_Serial, reason: 'USER_CANCELLED' },
      ipAddress,
    });

    const updated = queryOne<TxRow>(`${TX_SELECT} WHERE t.Transaction_ID = ?`, [transactionId])!;
    return { transaction: mapTxRow(updated) };
  });
}

// keep isoDateTime referenced for response shaping consistency
void isoDateTime;
