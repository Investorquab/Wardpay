import { sessionCookie, wardpay } from '@/server/app';
import { assertSameOrigin, errorResponse, readCookie, SESSION_COOKIE } from '@/server/http';

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    wardpay().payers.signOut(readCookie(request, SESSION_COOKIE));
    return Response.json({ ok: true }, { headers: { 'set-cookie': sessionCookie(null) } });
  } catch (error) {
    return errorResponse(error);
  }
}
