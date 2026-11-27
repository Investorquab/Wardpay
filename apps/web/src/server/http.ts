import { HspToolError, HspUnavailableError, PaymentMismatchError } from '@wardpay/hsp';
import { UserError } from './services';

/** Turn known errors into clear JSON answers; anything else is a 500 without internals. */
export function errorResponse(error: unknown): Response {
  if (error instanceof UserError) return Response.json({ error: error.message }, { status: error.status });
  if (error instanceof PaymentMismatchError) {
    return Response.json(
      { error: `Refused before signing (R9): ${error.message}`, code: 'R9' },
      { status: 409 },
    );
  }
  if (error instanceof HspUnavailableError) {
    return Response.json(
      { error: 'HSP is not reachable from this server right now.', code: 'hsp_unavailable' },
      { status: 503 },
    );
  }
  if (error instanceof HspToolError) {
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

/** A small per-IP token bucket. Behind the reverse proxy the client IP is in X-Forwarded-For. */
export function rateLimit(request: Request, key: string, perMinute: number): void {
  const ip = (request.headers.get('x-forwarded-for') ?? '').split(',')[0]?.trim() || 'local';
  const id = `${key}:${ip}`;
  const now = Date.now();
  const b = buckets.get(id) ?? { tokens: perMinute, at: now };
  b.tokens = Math.min(perMinute, b.tokens + ((now - b.at) / 60_000) * perMinute);
  b.at = now;
  if (b.tokens < 1) throw new UserError('Too many requests. Try again in a minute.', 429);
  b.tokens -= 1;
  buckets.set(id, b);
  if (buckets.size > 10_000) buckets.clear();
}
