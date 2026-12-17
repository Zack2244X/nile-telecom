import { z } from 'zod';

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export interface PaginationParams {
  page: number;
  limit: number;
  skip: number;
}

export function parsePagination(query: Record<string, unknown>): PaginationParams {
  const parsed = paginationQuerySchema.parse(query);
  return {
    page: parsed.page,
    limit: parsed.limit,
    skip: (parsed.page - 1) * parsed.limit,
  };
}

export function buildPaginationMeta(page: number, limit: number, total: number) {
  return {
    page,
    limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

/**
 * Zod helper for monetary inputs in EGP (up to 2 decimal places), converted strictly to integer piasters.
 */
export const egpAmountSchema = z
  .union([z.number(), z.string()])
  .transform((val, ctx) => {
    const num = typeof val === 'number' ? val : Number(val.trim());
    if (!Number.isFinite(num) || num <= 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Amount must be a positive number' });
      return z.NEVER;
    }
    const str = typeof val === 'string' ? val.trim() : String(val);
    if (!/^\d+(\.\d{1,2})?$/.test(str)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Amount supports at most 2 decimal places' });
      return z.NEVER;
    }
    return Math.round(num * 100);
  });

export const positivePiastersSchema = z.coerce.number().int().positive();
