import { execute, nowSqlDateTime } from '../db/sqlite.js';

export type AuditActorType = 'CUSTOMER' | 'EMPLOYEE' | 'SYSTEM';

export interface AuditInput {
  actorType: AuditActorType;
  actorId?: number | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  beforeSummary?: unknown;
  afterSummary?: unknown;
  ipAddress?: string | null;
}

export function writeAuditLog(input: AuditInput): void {
  execute(
    `INSERT INTO Audit_Logs
       (Actor_Type, Actor_ID, Action, Entity_Type, Entity_ID, Before_Summary, After_Summary, Ip_Address, Created_At)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.actorType,
      input.actorId ?? null,
      input.action,
      input.entityType,
      input.entityId !== undefined && input.entityId !== null ? String(input.entityId) : null,
      input.beforeSummary !== undefined ? JSON.stringify(input.beforeSummary) : null,
      input.afterSummary !== undefined ? JSON.stringify(input.afterSummary) : null,
      input.ipAddress ?? null,
      nowSqlDateTime(),
    ],
  );
}
