import { Router, Request } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  adjustLineBalanceAdmin,
  assignPhoneNumberToLine,
  assignPlanToLineAdmin,
  assignSimToLine,
  cancelLineSubscriptionAdmin,
  createCustomerLineAdmin,
  createPhoneNumberAdmin,
  createPlanAdmin,
  createSimCardAdmin,
  deleteLineCascadeAdmin,
  deletePhoneNumberPermanentAdmin,
  deletePlanAdmin,
  deleteSimCardPermanentAdmin,
  getAdminInsights,
  getCustomerDetailAdmin,
  getInventoryAdmin,
  issueRefundAdmin,
  listAuditLogsAdmin,
  listCustomerOptionsAdmin,
  listCustomersAdmin,
  listPlansAdmin,
  listTicketsAdmin,
  listTransactionsAdmin,
  setPhoneNumberStatusAdmin,
  setSimCardStatusAdmin,
  unassignLineNumberAdmin,
  updateCustomerStatusAdmin,
  updateLineStatusAdmin,
  updatePlanAdmin,
  updateTicketAdmin,
} from '../services/admin.service.js';
import { AppError, asyncHandler, ok } from '../utils/errors.js';
import { egpAmountSchema, parsePagination } from '../utils/pagination.js';
import {
  browseSqlTableAdmin,
  generateCrudTemplateAdmin,
  listSqlTablesAdmin,
  runSqlAdmin,
  type CrudKind,
} from '../services/sql-console.service.js';

export const adminRouter = Router();

adminRouter.use(requireAuth, requireRole('ADMIN', 'OWNER'));

function getIdempotencyKey(req: Request): string {
  const key = req.headers['idempotency-key'];
  if (!key || typeof key !== 'string' || key.trim().length < 8 || key.trim().length > 128) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Idempotency-Key header (8-128 chars) is required');
  }
  return key.trim();
}

function parsePositiveId(raw: string, name = 'id'): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new AppError(422, 'VALIDATION_ERROR', `Invalid ${name}`);
  }
  return n;
}

adminRouter.get(
  '/insights',
  asyncHandler(async (_req, res) => {
    const data = await getAdminInsights();
    return ok(res, data);
  }),
);

const sqlConsoleSchema = z.object({
  sql: z.string().min(1).max(20_000),
});

adminRouter.post(
  '/sql',
  validateBody(sqlConsoleSchema),
  asyncHandler(async (req, res) => {
    const data = runSqlAdmin(req.body.sql);
    return ok(res, data);
  }),
);

adminRouter.get(
  '/sql/tables',
  asyncHandler(async (_req, res) => {
    return ok(res, listSqlTablesAdmin());
  }),
);

adminRouter.get(
  '/sql/tables/:table',
  asyncHandler(async (req, res) => {
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    return ok(res, browseSqlTableAdmin(req.params.table, page));
  }),
);

/** Random INSERT / UPDATE / DELETE with fresh values on EVERY call. */
adminRouter.get(
  '/sql/tables/:table/crud-template',
  asyncHandler(async (req, res) => {
    const kind = req.query.kind as CrudKind;
    if (kind !== 'insert' && kind !== 'update' && kind !== 'delete') {
      throw new AppError(422, 'VALIDATION_ERROR', 'kind must be insert, update or delete');
    }
    return ok(res, generateCrudTemplateAdmin(req.params.table, kind));
  }),
);

adminRouter.get(
  '/customers',
  asyncHandler(async (req, res) => {
    const pag = parsePagination(req.query as Record<string, unknown>);
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
    const result = await listCustomersAdmin({ ...pag, search, status });
    return ok(res, result.items, result.meta);
  }),
);

const customerStatusSchema = z.object({
  status: z.enum(['Active', 'Suspended', 'Closed']),
});

adminRouter.patch(
  '/customers/:customerId/status',
  validateBody(customerStatusSchema),
  asyncHandler(async (req, res) => {
    const customerId = parsePositiveId(req.params.customerId, 'customerId');
    const updated = await updateCustomerStatusAdmin({
      employeeId: req.auth!.userId,
      customerId,
      status: req.body.status,
      ipAddress: req.ip ?? null,
    });
    return ok(res, updated);
  }),
);

adminRouter.get(
  '/customers/options',
  asyncHandler(async (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    return ok(res, listCustomerOptionsAdmin(search));
  }),
);

adminRouter.get(
  '/customers/:customerId',
  asyncHandler(async (req, res) => {
    const customerId = parsePositiveId(req.params.customerId, 'customerId');
    const data = await getCustomerDetailAdmin(customerId);
    return ok(res, data);
  }),
);

const createLineSchema = z.object({
  phoneNumberId: z.number().int().positive(),
  simId: z.number().int().positive().nullable().optional(),
});

adminRouter.post(
  '/customers/:customerId/lines',
  validateBody(createLineSchema),
  asyncHandler(async (req, res) => {
    const customerId = parsePositiveId(req.params.customerId, 'customerId');
    const line = await createCustomerLineAdmin({
      employeeId: req.auth!.userId,
      customerId,
      phoneNumberId: req.body.phoneNumberId,
      simId: req.body.simId ?? null,
      ipAddress: req.ip ?? null,
    });
    return ok(res, line, undefined, 201);
  }),
);

const lineStatusSchema = z.object({
  status: z.enum(['Active', 'Suspended', 'Deactivated']),
});

adminRouter.patch(
  '/customers/:customerId/lines/:lineId/status',
  validateBody(lineStatusSchema),
  asyncHandler(async (req, res) => {
    const customerId = parsePositiveId(req.params.customerId, 'customerId');
    const lineId = parsePositiveId(req.params.lineId, 'lineId');
    const updated = await updateLineStatusAdmin({
      employeeId: req.auth!.userId,
      customerId,
      lineId,
      status: req.body.status,
      ipAddress: req.ip ?? null,
    });
    return ok(res, updated);
  }),
);

/** Merged delete: line + its number + its SIM + its balance/transactions. */
adminRouter.delete(
  '/customers/:customerId/lines/:lineId',
  asyncHandler(async (req, res) => {
    const customerId = parsePositiveId(req.params.customerId, 'customerId');
    const lineId = parsePositiveId(req.params.lineId, 'lineId');
    const data = await deleteLineCascadeAdmin({
      employeeId: req.auth!.userId,
      customerId,
      lineId,
      ipAddress: req.ip ?? null,
    });
    return ok(res, data);
  }),
);

adminRouter.delete(
  '/customers/:customerId/lines/:lineId/number',
  asyncHandler(async (req, res) => {
    const customerId = parsePositiveId(req.params.customerId, 'customerId');
    const lineId = parsePositiveId(req.params.lineId, 'lineId');
    const data = await unassignLineNumberAdmin({
      employeeId: req.auth!.userId,
      customerId,
      lineId,
      ipAddress: req.ip ?? null,
    });
    return ok(res, data);
  }),
);

const assignPlanSchema = z.object({
  planId: z.number().int().positive(),
  paymentMethod: z.enum(['Cash', 'Wallet']).default('Cash'),
});

adminRouter.post(
  '/customers/:customerId/lines/:lineId/subscription',
  validateBody(assignPlanSchema),
  asyncHandler(async (req, res) => {
    const customerId = parsePositiveId(req.params.customerId, 'customerId');
    const lineId = parsePositiveId(req.params.lineId, 'lineId');
    const sub = await assignPlanToLineAdmin({
      employeeId: req.auth!.userId,
      customerId,
      lineId,
      planId: req.body.planId,
      paymentMethod: req.body.paymentMethod,
      ipAddress: req.ip ?? null,
    });
    return ok(res, sub, undefined, 201);
  }),
);

const cancelPlanSchema = z.object({
  refund: z.boolean().optional().default(false),
});

adminRouter.delete(
  '/customers/:customerId/lines/:lineId/subscription',
  validateBody(cancelPlanSchema),
  asyncHandler(async (req, res) => {
    const customerId = parsePositiveId(req.params.customerId, 'customerId');
    const lineId = parsePositiveId(req.params.lineId, 'lineId');
    const updated = await cancelLineSubscriptionAdmin({
      employeeId: req.auth!.userId,
      customerId,
      lineId,
      refund: req.body.refund,
      ipAddress: req.ip ?? null,
    });
    return ok(res, updated);
  }),
);

const adjustBalanceSchema = z.object({
  amountEgp: egpAmountSchema,
  reason: z.string().trim().max(200).optional(),
});

adminRouter.post(
  '/customers/:customerId/lines/:lineId/balance',
  validateBody(adjustBalanceSchema),
  asyncHandler(async (req, res) => {
    const customerId = parsePositiveId(req.params.customerId, 'customerId');
    const lineId = parsePositiveId(req.params.lineId, 'lineId');
    const tx = await adjustLineBalanceAdmin({
      employeeId: req.auth!.userId,
      customerId,
      lineId,
      amountPiasters: req.body.amountEgp,
      reason: req.body.reason,
      ipAddress: req.ip ?? null,
    });
    return ok(res, tx, undefined, 201);
  }),
);

adminRouter.get(
  '/inventory',
  asyncHandler(async (req, res) => {
    const pag = parsePagination(req.query as Record<string, unknown>);
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
    const search = typeof req.query.search === 'string' && req.query.search ? req.query.search : undefined;
    const data = await getInventoryAdmin({ ...pag, status, search });
    return ok(res, data);
  }),
);

const createPhoneNumberSchema = z.object({
  msisdn: z.string().trim().regex(/^01[0125]\d{7,8}$/, 'Invalid Egyptian mobile number (starts with 010/011/012/015)'),
});

adminRouter.post(
  '/inventory/numbers',
  validateBody(createPhoneNumberSchema),
  asyncHandler(async (req, res) => {
    const created = await createPhoneNumberAdmin({
      employeeId: req.auth!.userId,
      msisdn: req.body.msisdn,
      ipAddress: req.ip ?? null,
    });
    return ok(res, created, undefined, 201);
  }),
);

const numberStatusSchema = z.object({
  status: z.enum(['Available', 'Retired']),
});

adminRouter.patch(
  '/inventory/numbers/:numberId/status',
  validateBody(numberStatusSchema),
  asyncHandler(async (req, res) => {
    const numberId = parsePositiveId(req.params.numberId, 'numberId');
    const data = await setPhoneNumberStatusAdmin({
      employeeId: req.auth!.userId,
      numberId,
      status: req.body.status,
      ipAddress: req.ip ?? null,
    });
    return ok(res, data);
  }),
);

adminRouter.delete(
  '/inventory/numbers/:numberId',
  asyncHandler(async (req, res) => {
    const numberId = parsePositiveId(req.params.numberId, 'numberId');
    const data = await deletePhoneNumberPermanentAdmin({
      employeeId: req.auth!.userId,
      numberId,
      ipAddress: req.ip ?? null,
    });
    return ok(res, data);
  }),
);

const createSimCardSchema = z.object({
  iccid: z.string().trim().regex(/^\d{15,22}$/, 'ICCID must be 15-22 digits'),
  imsi: z.string().trim().regex(/^\d{14,16}$/, 'IMSI must be 14-16 digits').optional().or(z.literal('')),
  simType: z.enum(['Physical', 'eSIM']),
});

adminRouter.post(
  '/inventory/sims',
  validateBody(createSimCardSchema),
  asyncHandler(async (req, res) => {
    const created = await createSimCardAdmin({
      employeeId: req.auth!.userId,
      iccid: req.body.iccid,
      imsi: req.body.imsi || undefined,
      simType: req.body.simType,
      ipAddress: req.ip ?? null,
    });
    return ok(res, created, undefined, 201);
  }),
);

const simStatusSchema = z.object({
  status: z.enum(['Available', 'Suspended']),
});

adminRouter.patch(
  '/inventory/sims/:simId/status',
  validateBody(simStatusSchema),
  asyncHandler(async (req, res) => {
    const simId = parsePositiveId(req.params.simId, 'simId');
    const data = await setSimCardStatusAdmin({
      employeeId: req.auth!.userId,
      simId,
      status: req.body.status,
      ipAddress: req.ip ?? null,
    });
    return ok(res, data);
  }),
);

adminRouter.delete(
  '/inventory/sims/:simId',
  asyncHandler(async (req, res) => {
    const simId = parsePositiveId(req.params.simId, 'simId');
    const data = await deleteSimCardPermanentAdmin({
      employeeId: req.auth!.userId,
      simId,
      ipAddress: req.ip ?? null,
    });
    return ok(res, data);
  }),
);

const assignNumberSchema = z.object({
  lineId: z.number().int().positive(),
  phoneNumberId: z.number().int().positive(),
  replaceExisting: z.boolean().optional(),
});

adminRouter.post(
  '/inventory/assign-number',
  validateBody(assignNumberSchema),
  asyncHandler(async (req, res) => {
    const assignment = await assignPhoneNumberToLine({
      employeeId: req.auth!.userId,
      lineId: req.body.lineId,
      phoneNumberId: req.body.phoneNumberId,
      replaceExisting: req.body.replaceExisting,
      ipAddress: req.ip ?? null,
    });
    return ok(res, assignment, undefined, 201);
  }),
);

const assignSimSchema = z.object({
  lineId: z.number().int().positive(),
  simId: z.number().int().positive(),
  replaceExisting: z.boolean().optional(),
});

adminRouter.post(
  '/inventory/assign-sim',
  validateBody(assignSimSchema),
  asyncHandler(async (req, res) => {
    const assignment = await assignSimToLine({
      employeeId: req.auth!.userId,
      lineId: req.body.lineId,
      simId: req.body.simId,
      replaceExisting: req.body.replaceExisting,
      ipAddress: req.ip ?? null,
    });
    return ok(res, assignment, undefined, 201);
  }),
);

adminRouter.get(
  '/plans',
  asyncHandler(async (req, res) => {
    const pag = parsePagination(req.query as Record<string, unknown>);
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
    const search = typeof req.query.search === 'string' && req.query.search ? req.query.search : undefined;
    const result = await listPlansAdmin({ ...pag, status, search });
    return ok(res, { items: result.items, serviceTypes: result.serviceTypes }, result.meta);
  }),
);

const allowanceInputSchema = z.object({
  serviceTypeId: z.number().int().positive(),
  includedUnits: z.number().int().min(0),
  extraUnitPrice: z.number().int().min(0),
});

const createPlanSchema = z.object({
  name: z.string().trim().min(2).max(80),
  planCategory: z.enum(['Basic', 'AddOn']).default('Basic'),
  planCoverage: z.enum(['Domestic', 'International']).default('Domestic'),
  priceEgp: egpAmountSchema,
  validityDays: z.number().int().min(1).max(365),
  allowances: z.array(allowanceInputSchema).min(1),
});

adminRouter.post(
  '/plans',
  validateBody(createPlanSchema),
  asyncHandler(async (req, res) => {
    const plan = await createPlanAdmin({
      employeeId: req.auth!.userId,
      name: req.body.name,
      planCategory: req.body.planCategory,
      planCoverage: req.body.planCoverage,
      pricePiasters: req.body.priceEgp,
      validityDays: req.body.validityDays,
      allowances: req.body.allowances,
      ipAddress: req.ip ?? null,
    });
    return ok(res, plan, undefined, 201);
  }),
);

const updatePlanSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  planCategory: z.enum(['Basic', 'AddOn']).optional(),
  planCoverage: z.enum(['Domestic', 'International']).optional(),
  priceEgp: egpAmountSchema.optional(),
  validityDays: z.number().int().min(1).max(365).optional(),
  allowances: z.array(allowanceInputSchema).min(1).optional(),
});

adminRouter.patch(
  '/plans/:planId',
  validateBody(updatePlanSchema),
  asyncHandler(async (req, res) => {
    const planId = parsePositiveId(req.params.planId, 'planId');
    const result = await updatePlanAdmin({
      employeeId: req.auth!.userId,
      planId,
      name: req.body.name,
      planCategory: req.body.planCategory,
      planCoverage: req.body.planCoverage,
      pricePiasters: req.body.priceEgp,
      validityDays: req.body.validityDays,
      allowances: req.body.allowances,
      ipAddress: req.ip ?? null,
    });
    return ok(res, result);
  }),
);

adminRouter.delete(
  '/plans/:planId',
  asyncHandler(async (req, res) => {
    const planId = parsePositiveId(req.params.planId, 'planId');
    const result = await deletePlanAdmin({
      employeeId: req.auth!.userId,
      planId,
      ipAddress: req.ip ?? null,
    });
    return ok(res, result);
  }),
);

adminRouter.get(
  '/transactions',
  asyncHandler(async (req, res) => {
    const pag = parsePagination(req.query as Record<string, unknown>);
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
    const type = typeof req.query.type === 'string' && req.query.type ? req.query.type : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const result = await listTransactionsAdmin({ ...pag, status, type, search });
    return ok(res, result.items, result.meta);
  }),
);

const refundSchema = z.object({
  reason: z.string().trim().min(3).max(250),
  mode: z.enum(['with_money', 'without_money']).default('with_money'),
});

adminRouter.post(
  '/transactions/:transactionId/refund',
  validateBody(refundSchema),
  asyncHandler(async (req, res) => {
    const transactionId = parsePositiveId(req.params.transactionId, 'transactionId');
    const key = getIdempotencyKey(req);
    const result = await issueRefundAdmin({
      employeeId: req.auth!.userId,
      transactionId,
      reason: req.body.reason,
      mode: req.body.mode,
      idempotencyKey: key,
      endpoint: `/api/v1/admin/transactions/${transactionId}/refund`,
      ipAddress: req.ip ?? null,
    });
    return res.status(result.statusCode).json(result.body);
  }),
);

adminRouter.get(
  '/tickets',
  asyncHandler(async (req, res) => {
    const pag = parsePagination(req.query as Record<string, unknown>);
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
    const priority = typeof req.query.priority === 'string' && req.query.priority ? req.query.priority : undefined;
    const search = typeof req.query.search === 'string' && req.query.search ? req.query.search : undefined;
    const result = await listTicketsAdmin({ ...pag, status, priority, search });
    return ok(res, { items: result.items, employees: result.employees }, result.meta);
  }),
);

const updateTicketSchema = z.object({
  assignedEmployeeId: z.number().int().positive().nullable().optional(),
  status: z.enum(['Open', 'In_Progress', 'Resolved', 'Closed']).optional(),
  message: z.string().trim().max(2000).optional(),
  replyAsEmployeeId: z.number().int().positive().nullable().optional(),
});

adminRouter.patch(
  '/tickets/:ticketId',
  validateBody(updateTicketSchema),
  asyncHandler(async (req, res) => {
    const ticketId = parsePositiveId(req.params.ticketId, 'ticketId');
    const updated = await updateTicketAdmin({
      employeeId: req.auth!.userId,
      ticketId,
      assignedEmployeeId: req.body.assignedEmployeeId,
      status: req.body.status,
      message: req.body.message,
      replyAsEmployeeId: req.body.replyAsEmployeeId,
      ipAddress: req.ip ?? null,
    });
    return ok(res, updated);
  }),
);

adminRouter.get(
  '/audit-logs',
  asyncHandler(async (req, res) => {
    const pag = parsePagination(req.query as Record<string, unknown>);
    const action = typeof req.query.action === 'string' && req.query.action ? req.query.action : undefined;
    const actorType = typeof req.query.actorType === 'string' && req.query.actorType ? req.query.actorType : undefined;
    const search = typeof req.query.search === 'string' && req.query.search ? req.query.search : undefined;
    const group = typeof req.query.group === 'string' && req.query.group ? req.query.group : undefined;
    const result = await listAuditLogsAdmin({ ...pag, action, actorType, search, group });
    return ok(res, result.items, result.meta);
  }),
);

