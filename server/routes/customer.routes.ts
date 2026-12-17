import { Router, Request } from 'express';
import { z } from 'zod';
import { queryOne, execute, nowSqlDateTime } from '../db/sqlite.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import {
  cancelNilePayCheckout,
  completeNilePayCheckout,
  getCheckoutSession,
  initiateCheckoutSession,
} from '../services/nilepay.service.js';
import {
  createCustomerTicket,
  getCustomerLineById,
  getCustomerOverview,
  getCustomerSubscriptionById,
  getCustomerTicketById,
  getCustomerUsage,
  listCustomerTickets,
  listCustomerTransactions,
  listPlansForCustomer,
  purchasePlanWithWallet,
  recordLineUsage,
  replyCustomerTicket,
  getCustomerTransactionById,
} from '../services/telecom.service.js';
import { AppError, asyncHandler, ok } from '../utils/errors.js';
import { egpAmountSchema, parsePagination } from '../utils/pagination.js';

export const customerRouter = Router();

customerRouter.use(requireAuth, requireRole('CUSTOMER'));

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

customerRouter.get(
  '/overview',
  asyncHandler(async (req, res) => {
    const data = await getCustomerOverview(req.auth!.userId);
    return ok(res, data);
  }),
);

customerRouter.get(
  '/plans',
  asyncHandler(async (req, res) => {
    const data = await listPlansForCustomer(req.auth!.userId);
    return ok(res, data);
  }),
);

const purchaseWalletSchema = z.object({
  lineId: z.number().int().positive(),
  planId: z.number().int().positive(),
  expectedPricePiasters: z.number().int().positive().optional(),
});

customerRouter.post(
  '/plans/purchase-wallet',
  validateBody(purchaseWalletSchema),
  asyncHandler(async (req, res) => {
    const key = getIdempotencyKey(req);
    const result = await purchasePlanWithWallet({
      customerId: req.auth!.userId,
      lineId: req.body.lineId,
      planId: req.body.planId,
      expectedPricePiasters: req.body.expectedPricePiasters,
      idempotencyKey: key,
      endpoint: '/api/v1/portal/plans/purchase-wallet',
      ipAddress: req.ip ?? null,
    });
    return res.status(result.statusCode).json(result.body);
  }),
);

const initiatePaymentSchema = z.object({
  lineId: z.number().int().positive(),
  purpose: z.enum(['Top_Up', 'Plan_Purchase']),
  amountEgp: egpAmountSchema.optional(),
  planId: z.number().int().positive().optional(),
  paymentMethod: z.enum(['Card', 'Cash', 'Voucher', 'Wallet', 'Bank_Transfer']).default('Card'),
});

customerRouter.post(
  '/payments/initiate',
  validateBody(initiatePaymentSchema),
  asyncHandler(async (req, res) => {
    const key = getIdempotencyKey(req);
    const result = await initiateCheckoutSession({
      customerId: req.auth!.userId,
      lineId: req.body.lineId,
      purpose: req.body.purpose,
      amountPiasters: req.body.amountEgp,
      planId: req.body.planId,
      paymentMethod: req.body.paymentMethod,
      idempotencyKey: key,
      endpoint: '/api/v1/portal/payments/initiate',
      ipAddress: req.ip ?? null,
    });
    return res.status(result.statusCode).json(result.body);
  }),
);

customerRouter.get(
  '/payments/:transactionId',
  asyncHandler(async (req, res) => {
    const transactionId = parsePositiveId(req.params.transactionId, 'transactionId');
    const data = await getCheckoutSession(req.auth!.userId, transactionId);
    return ok(res, data);
  }),
);

const completePaymentSchema = z.object({
  cardNumber: z.string().min(12).max(24),
});

customerRouter.post(
  '/payments/:transactionId/complete',
  validateBody(completePaymentSchema),
  asyncHandler(async (req, res) => {
    const transactionId = parsePositiveId(req.params.transactionId, 'transactionId');
    const key = getIdempotencyKey(req);
    const result = await completeNilePayCheckout({
      customerId: req.auth!.userId,
      transactionId,
      cardNumber: req.body.cardNumber,
      idempotencyKey: key,
      endpoint: `/api/v1/portal/payments/${transactionId}/complete`,
      ipAddress: req.ip ?? null,
    });
    return res.status(result.statusCode).json(result.body);
  }),
);

customerRouter.post(
  '/payments/:transactionId/cancel',
  asyncHandler(async (req, res) => {
    const transactionId = parsePositiveId(req.params.transactionId, 'transactionId');
    const data = await cancelNilePayCheckout(req.auth!.userId, transactionId, req.ip ?? null);
    return ok(res, data);
  }),
);

customerRouter.get(
  '/lines/:lineId',
  asyncHandler(async (req, res) => {
    const lineId = parsePositiveId(req.params.lineId, 'lineId');
    const data = await getCustomerLineById(req.auth!.userId, lineId);
    return ok(res, data);
  }),
);

const recordUsageSchema = z.object({
  serviceCode: z.enum(['DATA_MB', 'VOICE_MIN', 'SMS_MSG']),
  unitsUsed: z.number().int().positive().max(100000),
});

customerRouter.post(
  '/lines/:lineId/usage',
  validateBody(recordUsageSchema),
  asyncHandler(async (req, res) => {
    const lineId = parsePositiveId(req.params.lineId, 'lineId');
    const data = await recordLineUsage({
      customerId: req.auth!.userId,
      lineId,
      serviceTypeCode: req.body.serviceCode,
      unitsUsed: req.body.unitsUsed,
      ipAddress: req.ip ?? null,
    });
    return ok(res, data, undefined, 201);
  }),
);

customerRouter.get(
  '/subscriptions/:subscriptionId',
  asyncHandler(async (req, res) => {
    const subscriptionId = parsePositiveId(req.params.subscriptionId, 'subscriptionId');
    const data = await getCustomerSubscriptionById(req.auth!.userId, subscriptionId);
    return ok(res, data);
  }),
);

customerRouter.get(
  '/transactions',
  asyncHandler(async (req, res) => {
    const pag = parsePagination(req.query as Record<string, unknown>);
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
    const type = typeof req.query.type === 'string' && req.query.type ? req.query.type : undefined;
    const lineId = req.query.lineId ? parsePositiveId(String(req.query.lineId), 'lineId') : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;

    const result = await listCustomerTransactions(req.auth!.userId, {
      ...pag,
      status,
      type,
      lineId,
      search,
    });
    return ok(res, result.items, result.meta);
  }),
);

customerRouter.get(
  '/transactions/:transactionId',
  asyncHandler(async (req, res) => {
    const transactionId = parsePositiveId(req.params.transactionId, 'transactionId');
    const data = await getCustomerTransactionById(req.auth!.userId, transactionId);
    return ok(res, data);
  }),
);

customerRouter.get(
  '/usage',
  asyncHandler(async (req, res) => {
    const pag = parsePagination(req.query as Record<string, unknown>);
    const lineId = req.query.lineId ? parsePositiveId(String(req.query.lineId), 'lineId') : undefined;
    const serviceCode =
      typeof req.query.serviceCode === 'string' && req.query.serviceCode ? req.query.serviceCode : undefined;
    const payer =
      req.query.payer === 'SUBSCRIPTION' || req.query.payer === 'USAGE_CHARGE' ? req.query.payer : undefined;
    const search = typeof req.query.search === 'string' && req.query.search ? req.query.search : undefined;

    const result = await getCustomerUsage(req.auth!.userId, {
      ...pag,
      lineId,
      serviceCode,
      payer,
      search,
    });
    return ok(res, { items: result.items, summary: result.summary }, result.meta);
  }),
);

customerRouter.get(
  '/tickets',
  asyncHandler(async (req, res) => {
    const pag = parsePagination(req.query as Record<string, unknown>);
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
    const search = typeof req.query.search === 'string' && req.query.search ? req.query.search : undefined;
    const result = await listCustomerTickets(req.auth!.userId, { ...pag, status, search });
    return ok(res, result.items, result.meta);
  }),
);

customerRouter.get(
  '/tickets/:ticketId',
  asyncHandler(async (req, res) => {
    const ticketId = parsePositiveId(req.params.ticketId, 'ticketId');
    const data = await getCustomerTicketById(req.auth!.userId, ticketId);
    return ok(res, data);
  }),
);

const createTicketSchema = z.object({
  category: z.enum(['Billing', 'Network', 'SIM', 'Plan', 'Custom']),
  subject: z.string().trim().max(150).optional(),
  description: z.string().trim().min(10).max(2000),
  lineId: z.number().int().positive().nullable().optional(),
  priority: z.enum(['Low', 'Medium', 'High', 'Urgent']).optional(),
});

customerRouter.post(
  '/tickets',
  validateBody(createTicketSchema),
  asyncHandler(async (req, res) => {
    // Standard categories carry their own label as the subject; "Custom" uses the user's own case title.
    const CATEGORY_SUBJECT: Record<string, string> = {
      Billing: 'مشكلة في الفاتورة أو الرصيد',
      Network: 'مشكلة في الشبكة أو التغطية',
      SIM: 'مشكلة في الشريحة أو الرقم',
      Plan: 'استفسار عن الباقات',
    };
    const subject =
      req.body.category === 'Custom'
        ? (req.body.subject ?? '').trim()
        : CATEGORY_SUBJECT[req.body.category] ?? 'دعم فني';
    if (subject.length < 3) {
      throw new AppError(422, 'VALIDATION_ERROR', 'Custom case title must be at least 3 characters');
    }
    const ticket = await createCustomerTicket({
      customerId: req.auth!.userId,
      lineId: req.body.lineId,
      category: req.body.category,
      subject,
      description: req.body.description,
      priority: req.body.priority,
    });
    return ok(res, ticket, undefined, 201);
  }),
);

const replyTicketSchema = z.object({
  message: z.string().trim().min(2).max(2000),
});

customerRouter.post(
  '/tickets/:ticketId/reply',
  validateBody(replyTicketSchema),
  asyncHandler(async (req, res) => {
    const ticketId = parsePositiveId(req.params.ticketId, 'ticketId');
    const upd = await replyCustomerTicket({
      customerId: req.auth!.userId,
      ticketId,
      message: req.body.message,
    });
    return ok(res, upd, undefined, 201);
  }),
);

const updateProfileSchema = z.object({
  city: z.string().trim().min(2).max(80),
  address: z.string().trim().min(5).max(250),
});

customerRouter.patch(
  '/profile',
  validateBody(updateProfileSchema),
  asyncHandler(async (req, res) => {
    execute('UPDATE CUSTOMERS SET City = ?, Street = ? WHERE Customer_ID = ?', [
      req.body.city,
      req.body.address,
      req.auth!.userId,
    ]);
    const updated = queryOne(
      `SELECT Customer_ID AS customerId, Full_Name AS fullName, Email AS email,
              Governorate AS governorate, City AS city, Street AS address
       FROM CUSTOMERS WHERE Customer_ID = ?`,
      [req.auth!.userId],
    );
    return ok(res, updated);
  }),
);
