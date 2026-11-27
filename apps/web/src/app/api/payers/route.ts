import { actor, wardpay } from '@/server/app';
import { assertSameOrigin, errorResponse, rateLimit, readJson } from '@/server/http';
import { UserError } from '@/server/services';

/** A signed-in wallet creates a private company. */
export async function POST(request: Request) {
  try {
    rateLimit(request, 'payers', 10);
    assertSameOrigin(request);
    const wallet = actor(request);
    if (!wallet) throw new UserError('Sign in with your wallet first.', 401);
    const body = (await readJson(request)) as { name?: unknown };
    return Response.json(
      { payer: wardpay().payers.create(String(body.name ?? ''), wallet) },
      { status: 201 },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
