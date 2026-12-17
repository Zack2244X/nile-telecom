import { Router } from 'express';

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Nile Telecom API',
    version: '1.0.0',
    description:
      'Production-grade prepaid telecom platform API enforcing business rules B1-B8, idempotent NilePay sandbox transactions, and strict RBAC.',
  },
  servers: [{ url: '/api/v1' }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
  },
  paths: {
    '/health': { get: { summary: 'Health & SQLite WAL status', responses: { '200': { description: 'OK' } } } },
    '/auth/csrf': { get: { summary: 'Issue Double-Submit CSRF token', responses: { '200': { description: 'OK' } } } },
    '/auth/login': { post: { summary: 'Authenticate customer or employee', responses: { '200': { description: 'JWT + cookie' }, '401': { description: 'Invalid credentials' }, '429': { description: 'Rate limited' } } } },
    '/auth/refresh': { post: { summary: 'Rotate Refresh Token (CSRF protected)', responses: { '200': { description: 'Rotated tokens' }, '401': { description: 'Reuse detected or expired' } } } },
    '/auth/logout': { post: { summary: 'Revoke active session immediately', responses: { '200': { description: 'Logged out' } } } },
    '/auth/me': { get: { summary: 'Current authenticated identity', security: [{ bearerAuth: [] }], responses: { '200': { description: 'OK' } } } },
    '/portal/overview': { get: { summary: 'Customer home overview with B8 computed balances', security: [{ bearerAuth: [] }], responses: { '200': { description: 'OK' } } } },
    '/portal/plans': { get: { summary: 'Active plans ranked by 30-day usage fit', security: [{ bearerAuth: [] }], responses: { '200': { description: 'OK' } } } },
    '/portal/plans/purchase-wallet': { post: { summary: 'Idempotent plan purchase from line wallet (B4, B6, B8)', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Created' }, '409': { description: 'Conflict' } } } },
    '/portal/payments/initiate': { post: { summary: 'Idempotent NilePay checkout initiation (15m TTL)', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Pending session' } } } },
    '/portal/payments/{transactionId}': { get: { summary: 'Read checkout session & detect 15m expiry', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Session' }, '404': { description: 'Not found' } } } },
    '/portal/payments/{transactionId}/complete': { post: { summary: 'Idempotent NilePay card charge completion', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Outcome' }, '409': { description: 'PAYMENT_WINDOW_EXPIRED' } } } },
    '/portal/payments/{transactionId}/cancel': { post: { summary: 'Cancel pending NilePay checkout (USER_CANCELLED)', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Cancelled' } } } },
    '/portal/lines/{lineId}': { get: { summary: 'Customer line detail (IDOR-safe 404)', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Line' }, '404': { description: 'Not found' } } } },
    '/portal/lines/{lineId}/usage': { post: { summary: 'Record usage enforcing B1, B2, B7', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Recorded' } } } },
    '/portal/subscriptions/{subscriptionId}': { get: { summary: 'Subscription detail & B8 remaining allowances (IDOR-safe)', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Subscription' }, '404': { description: 'Not found' } } } },
    '/portal/transactions': { get: { summary: 'Paginated customer transactions (default CreatedAt desc)', security: [{ bearerAuth: [] }], responses: { '200': { description: 'List' } } } },
    '/portal/transactions/{transactionId}': { get: { summary: 'Transaction detail (IDOR-safe 404)', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Transaction' }, '404': { description: 'Not found' } } } },
    '/portal/usage': { get: { summary: 'Paginated usage records & 6-month analytics', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Analytics' } } } },
    '/portal/tickets': { get: { summary: 'Paginated customer tickets', security: [{ bearerAuth: [] }], responses: { '200': { description: 'List' } } }, post: { summary: 'Create ticket (3 required fields)', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Created' } } } },
    '/portal/tickets/{ticketId}': { get: { summary: 'Ticket timeline (IDOR-safe 404)', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Ticket' } } } },
    '/portal/tickets/{ticketId}/reply': { post: { summary: 'Reply to ticket', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Created' } } } },
    '/portal/profile': { patch: { summary: 'Update customer city & address', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Updated' } } } },
    '/admin/insights': { get: { summary: 'Live admin executive insights (ADMIN)', security: [{ bearerAuth: [] }], responses: { '200': { description: 'OK' }, '403': { description: 'Forbidden' } } } },
    '/admin/customers': { get: { summary: 'Paginated customers list (ADMIN)', security: [{ bearerAuth: [] }], responses: { '200': { description: 'List' } } } },
    '/admin/customers/{customerId}/status': { patch: { summary: 'Update customer status + Audit Log', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Updated' } } } },
    '/admin/inventory': { get: { summary: 'Phone numbers, SIMs, and unassigned lines', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Inventory' } } } },
    '/admin/inventory/assign-number': { post: { summary: 'Assign phone number enforcing B3', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Assigned' }, '409': { description: 'ASSIGNMENT_CONFLICT' } } } },
    '/admin/inventory/assign-sim': { post: { summary: 'Assign SIM card enforcing B3', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Assigned' }, '409': { description: 'ASSIGNMENT_CONFLICT' } } } },
    '/admin/plans': { get: { summary: 'List all plans & versions (ADMIN)', security: [{ bearerAuth: [] }], responses: { '200': { description: 'List' } } }, post: { summary: 'Create plan enforcing B5', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Created' } } } },
    '/admin/plans/{planId}': { patch: { summary: 'Update plan enforcing B6 version freeze', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Updated or new version' } } } },
    '/admin/transactions': { get: { summary: 'Paginated transactions ledger (ADMIN)', security: [{ bearerAuth: [] }], responses: { '200': { description: 'List' } } } },
    '/admin/transactions/{transactionId}/refund': { post: { summary: 'Idempotent refund + Audit Log', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Refunded' } } } },
    '/admin/tickets': { get: { summary: 'Paginated admin tickets (ADMIN)', security: [{ bearerAuth: [] }], responses: { '200': { description: 'List' } } } },
    '/admin/tickets/{ticketId}': { patch: { summary: 'Assign or update ticket + Audit Log', security: [{ bearerAuth: [] }], responses: { '200': { description: 'Updated' } } } },
    '/admin/audit-logs': { get: { summary: 'Paginated Audit Logs (ADMIN)', security: [{ bearerAuth: [] }], responses: { '200': { description: 'List' } } } },
  },
};

export const docsRouter = Router();

docsRouter.get('/openapi.json', (_req, res) => {
  res.json(openApiSpec);
});

docsRouter.get('/', (_req, res) => {
  const rows = Object.entries(openApiSpec.paths)
    .flatMap(([path, methods]) =>
      Object.entries(methods).map(([method, meta]) => ({
        method: method.toUpperCase(),
        path: `/api/v1${path}`,
        summary: (meta as { summary: string }).summary,
      })),
    )
    .map(
      (r) =>
        `<tr><td style="padding:8px;border-bottom:1px solid #e7e3ef;font-weight:700;color:#5b21b6">${r.method}</td><td style="padding:8px;border-bottom:1px solid #e7e3ef;font-family:monospace">${r.path}</td><td style="padding:8px;border-bottom:1px solid #e7e3ef">${r.summary}</td></tr>`,
    )
    .join('');

  res.type('html').send(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"/><title>Nile Telecom API Docs</title></head>
<body style="font-family:system-ui,sans-serif;max-width:980px;margin:40px auto;padding:0 20px;background:#fafaf8;color:#1a1523">
  <h1 style="color:#5b21b6">Nile Telecom OpenAPI v1.0.0</h1>
  <p>JSON spec available at <a href="/api/v1/docs/openapi.json">/api/v1/docs/openapi.json</a></p>
  <table style="width:100%;border-collapse:collapse;background:#fff;border:1px solid #e7e3ef">
    <thead><tr style="background:#f3effa;text-align:left"><th style="padding:10px">Method</th><th style="padding:10px">Endpoint</th><th style="padding:10px">Summary</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
</body>
</html>`);
});
