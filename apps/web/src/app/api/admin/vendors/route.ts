import { timingSafeEqual } from 'node:crypto';
import { wardpay } from '@/server/app';
import { errorResponse, rateLimit, readJson } from '@/server/http';
import { UserError } from '@/server/services';

/** Constant-time check of the bearer token against ADMIN_TOKEN. No token configured: admin is off. */
function authorize(request: Request): void {
  const expected = process.env.ADMIN_TOKEN?.trim() ?? '';
  if (expected.length < 24) throw new UserError('Admin is not enabled on this server.', 404);
  const got = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw new UserError('Not authorized.', 401);
}

/** Approve a vendor (by owner address) and set its per-invoice limit. Used by the payer's admin. */
export async function POST(request: Request) {
  try {
    rateLimit(request, 'admin', 10);
    authorize(request);
    const body = (await readJson(request)) as { owner?: unknown; label?: unknown; maxUsd?: unknown };
    if (typeof body.owner !== 'string' || typeof body.label !== 'string' || typeof body.maxUsd !== 'string') {
      throw new UserError('owner, label and maxUsd are required');
    }
    const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(body.maxUsd);
    if (!m) throw new UserError('maxUsd must look like 500 or 500.00');
    const cents = BigInt(m[1] ?? '0') * 100n + BigInt((m[2] ?? '').padEnd(2, '0') || '0');
    wardpay().approveVendor(body.owner, body.label, cents);
    return Response.json({ vendors: wardpay().approvedVendors() });
  } catch (error) {
    return errorResponse(error);
  }
}
