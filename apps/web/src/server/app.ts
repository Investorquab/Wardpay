import { type HspClient, LiveHspClient, MockHspClient } from '@wardpay/hsp';
import { getAddress } from 'viem';
import { viemChainAccess } from './chain';
import { config } from './config';
import { db } from './db';
import { readCookie, SESSION_COOKIE } from './http';
import { Wardpay } from './services';

const g = globalThis as unknown as { __wardpay?: Wardpay; __wardpayHsp?: HspClient };

export function hspClient(): HspClient {
  if (!g.__wardpayHsp) {
    const cfg = config();
    g.__wardpayHsp = cfg.hspMode === 'live' ? new LiveHspClient(cfg.hspUrl) : new MockHspClient();
  }
  return g.__wardpayHsp;
}

/** The one Wardpay instance for this server process. */
export function wardpay(): Wardpay {
  if (!g.__wardpay) {
    const cfg = config();
    g.__wardpay = new Wardpay({
      db: db(cfg.dataDir),
      cfg,
      chain: viemChainAccess(cfg),
      hsp: hspClient(),
      domain: termsDomain(),
    });
  }
  return g.__wardpay;
}

/** EIP-712 domain for vendor terms: bound to this deployment's PayeeRegistry. */
export function termsDomain() {
  const cfg = config();
  return {
    chainId: cfg.registryChainId,
    verifyingContract: cfg.registryAddress ?? getAddress('0x0000000000000000000000000000000000000000'),
  };
}

/** The wallet signed in on this request, or null. */
export function actor(request: Request) {
  return wardpay().payers.sessionWallet(readCookie(request, SESSION_COOKIE));
}

/** Set or clear the session cookie. Secure whenever the site is served over HTTPS. */
export function sessionCookie(token: string | null, maxAge = 0): string {
  const secure = config().publicUrl.startsWith('https://') ? '; Secure' : '';
  return `${SESSION_COOKIE}=${token ?? ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? maxAge : 0}${secure}`;
}
