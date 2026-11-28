import { UserError } from './errors';

/**
 * Errors are recognised by name, not by class: Next.js can bundle a module into several server
 * chunks, so an error thrown by the shared Wardpay instance may come from another copy of the class.
 */
const named = (error: unknown, name: string): error is Error & Record<string, unknown> =>
  error instanceof Error && error.name === name;

/** Turn known errors into clear JSON answers; anything else is a 500 without internals. */
export function errorResponse(error: unknown): Response {
  if (named(error, 'UserError') && typeof error.status === 'number') {
    return Response.json({ error: error.message }, { status: error.status });
  }
  if (named(error, 'PaymentMismatchError')) {
    return Response.json(
      { error: `Refused before signing (R9): ${error.message}`, code: 'R9' },
      { status: 409 },
    );
  }
  if (named(error, 'HspUnavailableError')) {
    return Response.json(
      { error: 'HSP is not reachable from this server right now.', code: 'hsp_unavailable' },
      { status: 503 },
    );
  }
  if (named(error, 'HspToolError')) {
    return Response.json(
      { error: `HSP refused: ${error.message.slice(0, 300)}`, code: 'hsp_error' },
      { status: 502 },
    );
  }
  console.error('[wardpay]', error);
  return Response.json({ error: 'Something went wrong on our side.' }, { status: 500 });
}

/** Read a JSON body with a size cap. */
export async function readJson(request: Request, maxBytes = 16_384): Promise<unknown> {
  const text = await request.text();
  if (text.length > maxBytes) throw new UserError('request body is too large', 413);
  try {
    return JSON.parse(text);
  } catch {
    throw new UserError('request body must be JSON');
  }
}

const buckets = new Map<string, { tokens: number; at: number }>();

/**
 * A small per-IP token bucket. Behind the reverse proxy the client IP is the LAST X-Forwarded-For
 * entry, the one our proxy added; earlier entries come from the client and can be anything.
 */
export function rateLimit(request: Request, key: string, perMinute: number): void {
  const ip = (request.headers.get('x-forwarded-for') ?? '').split(',').pop()?.trim() || 'local';
  const id = `${key}:${ip}`;
  const now = Date.now();
  const b = buckets.get(id) ?? { tokens: perMinute, at: now };
  b.tokens = Math.min(perMinute, b.tokens + ((now - b.at) / 60_000) * perMinute);
  b.at = now;
  if (b.tokens < 1) throw new UserError('Too many requests. Try again in a minute.', 429);
  b.tokens -= 1;
  buckets.set(id, b);
  // Bound memory without resetting everyone's limits: drop buckets idle for over a minute (full again).
  if (buckets.size > 10_000) {
    for (const [k, v] of buckets) if (now - v.at > 60_000) buckets.delete(k);
  }
}

/** Parse a "500" or "500.00" dollar amount into cents. */
export function usdToCents(value: unknown): bigint {
  const m = typeof value === 'string' ? /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(value.trim()) : null;
  if (!m) throw new UserError('The amount must look like 500 or 500.00.');
  return BigInt(m[1] ?? '0') * 100n + BigInt((m[2] ?? '').padEnd(2, '0') || '0');
}

export const SESSION_COOKIE = 'wardpay_session';

export function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

/**
 * Refuse cross-site writes: a browser always sends Origin on POST, and it must be this site.
 * (The session cookie is SameSite=Lax as well; this is the second lock.)
 */
export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get('origin');
  if (!origin) return; // not a browser: no ambient cookie to abuse
  const host = (request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? '')
    .split(',')[0]
    ?.trim();
  let originHost = '';
  try {
    originHost = new URL(origin).host;
  } catch {
    // fall through
  }
  if (!host || originHost !== host) throw new UserError('Cross-site request refused.', 403);
}
