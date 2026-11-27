import { timingSafeEqual } from 'node:crypto';
import { wardpay } from '@/server/app';
import { config } from '@/server/config';
import { errorResponse, rateLimit, readJson, usdToCents } from '@/server/http';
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

/** Approve a vendor for this server's own company (by owner address). Used by the operator's setup script. */
export async function POST(request: Request) {
  try {
    rateLimit(request, 'admin', 10);
    authorize(request);
    const body = (await readJson(request)) as { owner?: unknown; label?: unknown; maxUsd?: unknown };
    if (typeof body.owner !== 'string' || typeof body.label !== 'string' || typeof body.maxUsd !== 'string') {
      throw new UserError('owner, label and maxUsd are required');
    }
    const payer = config().payerId;
    wardpay().payers.approveVendor(payer, body.owner, body.label, usdToCents(body.maxUsd));
    return Response.json({ vendors: wardpay().payers.vendors(payer) });
  } catch (error) {
    return errorResponse(error);
  }
}
