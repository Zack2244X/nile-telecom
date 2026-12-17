# Nile Telecom — Authorization Matrix

| Endpoint | Unauthenticated | CUSTOMER | ADMIN | Notes |
|---|---|---|---|---|
| `GET /api/v1/health` | 200 | 200 | 200 | Health & WAL status |
| `GET /api/v1/docs` | 200 | 200 | 200 | OpenAPI documentation |
| `GET /api/v1/auth/csrf` | 200 | 200 | 200 | Issues CSRF double-submit cookie |
| `POST /api/v1/auth/login` | 200 / 401 / 429 | 200 | 200 | Rate-limited + temp lockout |
| `POST /api/v1/auth/refresh` | 401 (no cookie) / 403 (no CSRF) | 200 | 200 | Single-use rotation + reuse detection |
| `POST /api/v1/auth/logout` | 403 (no CSRF) / 200 | 200 | 200 | Revokes session immediately |
| `GET /api/v1/auth/me` | 401 | 200 | 200 | Returns current JWT identity |
| `GET /api/v1/portal/overview` | 401 | 200 | 403 | Customer lines & computed B8 balance |
| `GET /api/v1/portal/plans` | 401 | 200 | 403 | Active plans ordered by usage fit |
| `POST /api/v1/portal/plans/purchase-wallet` | 401 | 201 / 409 | 403 | Idempotent + B4/B6/B8 |
| `POST /api/v1/portal/payments/initiate` | 401 | 201 | 403 | Idempotent NilePay 15m checkout |
| `GET /api/v1/portal/payments/:id` | 401 | 200 / 404 (IDOR) | 403 | Owner-scoped WHERE |
| `POST /api/v1/portal/payments/:id/complete` | 401 | 200 / 404 / 409 | 403 | Idempotent + 409 PAYMENT_WINDOW_EXPIRED |
| `POST /api/v1/portal/payments/:id/cancel` | 401 | 200 / 404 | 403 | Records USER_CANCELLED |
| `GET /api/v1/portal/lines/:id` | 401 | 200 / 404 (IDOR) | 403 | Owner-scoped WHERE |
| `POST /api/v1/portal/lines/:id/usage` | 401 | 201 / 404 / 409 | 403 | Enforces B1, B2, B7 |
| `GET /api/v1/portal/subscriptions/:id` | 401 | 200 / 404 (IDOR) | 403 | Owner-scoped WHERE |
| `GET /api/v1/portal/transactions` | 401 | 200 | 403 | Paginated owner-scoped |
| `GET /api/v1/portal/transactions/:id` | 401 | 200 / 404 (IDOR) | 403 | Owner-scoped WHERE |
| `GET /api/v1/portal/usage` | 401 | 200 | 403 | Paginated + 6m chart series |
| `GET /api/v1/portal/tickets` | 401 | 200 | 403 | Owner-scoped |
| `POST /api/v1/portal/tickets` | 401 | 201 | 403 | 3 required fields |
| `GET /api/v1/portal/tickets/:id` | 401 | 200 / 404 (IDOR) | 403 | Owner-scoped WHERE |
| `POST /api/v1/portal/tickets/:id/reply` | 401 | 201 / 404 (IDOR) | 403 | Owner-scoped WHERE |
| `PATCH /api/v1/portal/profile` | 401 | 200 | 403 | Owner profile update |
| `GET /api/v1/admin/insights` | 401 | 403 | 200 | Live operational insights |
| `GET /api/v1/admin/customers` | 401 | 403 | 200 | Paginated customers |
| `PATCH /api/v1/admin/customers/:id/status` | 401 | 403 | 200 | Logged in Audit_Logs |
| `GET /api/v1/admin/inventory` | 401 | 403 | 200 | Numbers, SIMs, unassigned lines |
| `POST /api/v1/admin/inventory/assign-number` | 401 | 403 | 201 / 409 | Enforces B3 + Audit Log |
| `POST /api/v1/admin/inventory/assign-sim` | 401 | 403 | 201 / 409 | Enforces B3 + Audit Log |
| `GET /api/v1/admin/plans` | 401 | 403 | 200 | All plans & versions |
| `POST /api/v1/admin/plans` | 401 | 403 | 201 / 422 | Enforces B5 + Audit Log |
| `PATCH /api/v1/admin/plans/:id` | 401 | 403 | 200 | Enforces B6 freeze + Audit Log |
| `GET /api/v1/admin/transactions` | 401 | 403 | 200 | Global paginated ledger |
| `POST /api/v1/admin/transactions/:id/refund` | 401 | 403 | 201 / 409 | Idempotent + Audit Log |
| `GET /api/v1/admin/tickets` | 401 | 403 | 200 | All support tickets |
| `PATCH /api/v1/admin/tickets/:id` | 401 | 403 | 200 | Assign/status/reply + Audit Log |
| `GET /api/v1/admin/audit-logs` | 401 | 403 | 200 | Paginated Audit_Logs |
