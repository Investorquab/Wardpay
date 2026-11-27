import { wardpay } from '@/server/app';
import { assertSameOrigin, errorResponse, rateLimit, readJson } from '@/server/http';

/** Step 1 of signing in: the message the wallet signs (free, moves no funds). */
export async function POST(request: Request) {
  try {
    rateLimit(request, 'auth', 20);
    assertSameOrigin(request);
    const body = (await readJson(request)) as { address?: unknown };
    return Response.json({ message: wardpay().payers.challenge(String(body.address ?? '')) });
  } catch (error) {
    return errorResponse(error);
  }
}
