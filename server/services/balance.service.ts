import { query } from '../db/sqlite.js';
import { egpToPiasters } from '../db/mapping.js';

export interface LedgerEntryLike {
  transactionType: string;
  paymentMethod: string | null;
  status: string;
  amount: number;
  relatedTransactionType?: string | null;
}

/**
 * Pure B8 computed balance in piasters (integer arithmetic only), expressed
 * in the ERD vocabulary:
 * - Completed Recharge: +amount (includes Top_Up and administrative ADJ- credits)
 * - Completed Plan_Purchase paid via Wallet: -amount
 * - Completed Usage_Debit: -amount
 * - Reversed/Failed/Pending rows: excluded entirely
 * (A refunded transaction is flipped to 'Reversed', which removes its effect.)
 */
export function computeLineBalancePiasters(entries: LedgerEntryLike[]): number {
  let balance = 0;
  for (const tx of entries) {
    if (tx.status !== 'Completed') continue;
    switch (tx.transactionType) {
      case 'Recharge':
        balance += tx.amount;
        break;
      case 'Plan_Purchase':
        if (tx.paymentMethod === 'Wallet') {
          balance -= tx.amount;
        }
        break;
      case 'Usage_Debit':
        balance -= tx.amount;
        break;
      default:
        break;
    }
  }
  return balance;
}

/**
 * Pure B8 remaining allowance calculator.
 */
export function computeRemainingAllowance(includedUnits: number, usedUnits: number): number {
  return Math.max(0, includedUnits - usedUnits);
}

interface LedgerRow {
  Line_ID: number;
  Transaction_Type: string;
  Payment_Method: string | null;
  Transaction_Status: string;
  Amount: number | null;
}

const LEDGER_SELECT = `
  SELECT t.Line_ID, t.Transaction_Type, t.Payment_Method, t.Transaction_Status, t.Amount
  FROM TRANSACTIONS t
`;

function rowsToEntries(rows: LedgerRow[]): LedgerEntryLike[] {
  return rows.map((r) => ({
    transactionType: r.Transaction_Type,
    paymentMethod: r.Payment_Method,
    status: r.Transaction_Status,
    amount: egpToPiasters(r.Amount ?? 0),
  }));
}

/**
 * Compute B8 wallet balance for a single line from TRANSACTIONS.
 */
export function getLineBalancePiasters(lineId: number): number {
  const rows = query<LedgerRow>(
    `${LEDGER_SELECT} WHERE t.Line_ID = ? AND t.Transaction_Status = 'Completed'`,
    [lineId],
  );
  return computeLineBalancePiasters(rowsToEntries(rows));
}

/**
 * Compute B8 balances for multiple lines in ONE batch query (no N+1).
 */
export function getLineBalancesBatch(lineIds: number[]): Map<number, number> {
  const result = new Map<number, number>();
  for (const id of lineIds) result.set(id, 0);
  if (lineIds.length === 0) return result;

  const placeholders = lineIds.map(() => '?').join(', ');
  const rows = query<LedgerRow>(
    `${LEDGER_SELECT} WHERE t.Line_ID IN (${placeholders}) AND t.Transaction_Status = 'Completed'`,
    lineIds,
  );

  const grouped = new Map<number, LedgerRow[]>();
  for (const row of rows) {
    const arr = grouped.get(row.Line_ID) ?? [];
    arr.push(row);
    grouped.set(row.Line_ID, arr);
  }

  for (const [lineId, entries] of grouped.entries()) {
    result.set(lineId, computeLineBalancePiasters(rowsToEntries(entries)));
  }
  return result;
}
