import { sessionCookie, wardpay } from '@/server/app';
import { assertSameOrigin, errorResponse, rateLimit, readJson } from '@/server/http';

/** Step 2 of signing in: check the signature and set an HttpOnly session cookie. */
export async function POST(request: Request) {
  try {
    rateLimit(request, 'auth', 20);
    assertSameOrigin(request);
    const body = (await readJson(request)) as { message?: unknown; signature?: unknown };
    const s = await wardpay().payers.signIn(String(body.message ?? ''), String(body.signature ?? ''));
    return Response.json(
      { wallet: s.wallet },
      { headers: { 'set-cookie': sessionCookie(s.token, s.maxAge) } },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
