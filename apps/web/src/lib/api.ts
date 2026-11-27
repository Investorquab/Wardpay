export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

/** Fetch a Wardpay API route. 422 (a refused invoice) is a normal answer, not an error. */
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok && res.status !== 422) {
    throw new ApiError(body.error ?? `Request failed (${res.status})`, res.status, body.code);
  }
  return body as T;
}

export interface PublicConfig {
  registryChainId: number;
  registryAddress: `0x${string}` | null;
  explorerUrl: string;
  payChainId: number;
  payToken: `0x${string}`;
  payExplorerUrl: string;
  hspMode: 'live' | 'mock';
  merchantName: string;
  payerId: string;
  payerName: string;
  demoEnabled: boolean;
  demoVendorOwner: `0x${string}` | null;
  payerOpen: boolean;
}
