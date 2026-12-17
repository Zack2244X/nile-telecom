/**
 * Shared mapping helpers between the ERD database (MySQL dialect, T1-T18)
 * and the API presentation contracts the frontend was built against.
 *
 * Money: the ERD stores EGP decimals (DECIMAL(10,2) / DECIMAL(10,4)); the API
 * speaks integer piasters (1 EGP = 100 piasters) exactly like the original
 * frontend expects.
 *
 * Transaction types: the ERD allows only Recharge / Plan_Purchase / Usage_Debit.
 * The app-level concepts map as:
 *   Top_Up         -> Recharge   (Recharge_Serial = the NTX reference)
 *   Adjustment     -> Recharge   (Recharge_Serial prefix 'ADJ-')
 *   Refund         -> original row reversed (Transaction_Status = 'Reversed')
 *   Usage_Deduction-> Usage_Debit
 * API responses translate back so the UI keeps its original vocabulary.
 */
import { isoDateTime } from './sqlite.js';

export function egpToPiasters(value: number | null | undefined): number {
  if (value === null || value === undefined) return 0;
  return Math.round(Number(value) * 100);
}

export function piastersToEgp(piasters: number): number {
  return Math.round(piasters) / 100;
}

/* ------------------------------------------------------------------ */
/* Service types (T10)                                                 */
/* ------------------------------------------------------------------ */

export const SERVICE_NAME_BY_CODE: Record<string, string> = {
  VOICE_MIN: 'Voice Minutes',
  SMS_MSG: 'SMS',
  DATA_MB: 'Data MB',
  INTL_MIN: 'International Minutes',
};

export const SERVICE_CODE_BY_NAME: Record<string, string> = {
  'Voice Minutes': 'VOICE_MIN',
  SMS: 'SMS_MSG',
  'Data MB': 'DATA_MB',
  'International Minutes': 'INTL_MIN',
};

export const SERVICE_NAME_AR: Record<string, string> = {
  'Voice Minutes': 'دقائق مكالمات',
  SMS: 'رسائل قصيرة',
  'Data MB': 'ميجابايت بيانات',
  'International Minutes': 'دقائق دولية',
};

export function serviceCodeOf(name: string): string {
  return SERVICE_CODE_BY_NAME[name] ?? name.toUpperCase().replace(/\s+/g, '_');
}

export function serviceNameAr(name: string): string {
  return SERVICE_NAME_AR[name] ?? name;
}

/* ------------------------------------------------------------------ */
/* Transactions (T15)                                                  */
/* ------------------------------------------------------------------ */

export interface TxRow {
  Transaction_ID: number;
  Line_ID: number;
  Transaction_Type: string;
  Amount: number | null;
  Transaction_Datetime: string;
  Payment_Method: string | null;
  Transaction_Status: string;
  Recharge_Serial: string | null;
  Reference_Code?: string | null;
  Customer_ID?: number | null;
  Description?: string | null;
  Provider_Ref?: string | null;
  Failure_Reason?: string | null;
  Expires_At?: string | null;
  Related_Transaction_ID?: number | null;
  msisdn?: string | null;
}

export type ApiTxType = 'Top_Up' | 'Plan_Purchase' | 'Usage_Deduction' | 'Adjustment' | 'Refund';

export function apiTxTypeFromDb(dbType: string, rechargeSerial: string | null): ApiTxType {
  if (dbType === 'Usage_Debit') return 'Usage_Deduction';
  if (dbType === 'Plan_Purchase') return 'Plan_Purchase';
  // Recharge family
  if (rechargeSerial && rechargeSerial.startsWith('ADJ-')) return 'Adjustment';
  if (rechargeSerial && rechargeSerial.startsWith('RFND-')) return 'Refund';
  return 'Top_Up';
}

export function dbTxTypeFromApi(apiType: string): string {
  switch (apiType) {
    case 'Top_Up':
    case 'Adjustment':
      return 'Recharge';
    case 'Usage_Deduction':
      return 'Usage_Debit';
    default:
      return apiType; // Plan_Purchase passes through
  }
}

export function mapTxRow(t: TxRow): Record<string, unknown> {
  return {
    transactionId: t.Transaction_ID,
    referenceCode: t.Reference_Code ?? t.Recharge_Serial ?? `TXN-${t.Transaction_ID}`,
    customerId: t.Customer_ID ?? null,
    lineId: t.Line_ID,
    transactionType: apiTxTypeFromDb(t.Transaction_Type, t.Recharge_Serial),
    paymentMethod: t.Payment_Method ?? null,
    amount: egpToPiasters(t.Amount ?? 0),
    status: t.Transaction_Status,
    failureReason: t.Failure_Reason ?? null,
    providerRef: t.Provider_Ref ?? null,
    expiresAt: isoDateTime(t.Expires_At ?? null),
    relatedTransactionId: t.Related_Transaction_ID ?? null,
    description: t.Description ?? null,
    createdAt: isoDateTime(t.Transaction_Datetime),
    msisdn: t.msisdn ?? null,
  };
}

export const TX_SELECT = `
  SELECT t.Transaction_ID, t.Line_ID, t.Transaction_Type, t.Amount,
         t.Transaction_Datetime, t.Payment_Method, t.Transaction_Status, t.Recharge_Serial,
         m.Reference_Code, m.Customer_ID, m.Description, m.Provider_Ref,
         m.Failure_Reason, m.Expires_At, m.Related_Transaction_ID
  FROM TRANSACTIONS t
  LEFT JOIN APP_TRANSACTION_META m ON m.Transaction_ID = t.Transaction_ID
`;

export const TX_SELECT_WITH_MSISDN = `
  SELECT t.Transaction_ID, t.Line_ID, t.Transaction_Type, t.Amount,
         t.Transaction_Datetime, t.Payment_Method, t.Transaction_Status, t.Recharge_Serial,
         m.Reference_Code, m.Customer_ID, m.Description, m.Provider_Ref,
         m.Failure_Reason, m.Expires_At, m.Related_Transaction_ID,
         pn.Phone_Number AS msisdn
  FROM TRANSACTIONS t
  LEFT JOIN APP_TRANSACTION_META m ON m.Transaction_ID = t.Transaction_ID
  LEFT JOIN NUMBER_ASSIGNMENTS na ON na.Line_ID = t.Line_ID AND na.End_Date IS NULL
  LEFT JOIN PHONE_NUMBERS pn ON pn.Number_ID = na.Number_ID
`;

export function generateRefCode(prefix = 'NTX'): string {
  const stamp = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
}

/* ------------------------------------------------------------------ */
/* Money sanity                                                        */
/* ------------------------------------------------------------------ */

export function roundPiasters(value: number): number {
  return Math.round(value);
}
