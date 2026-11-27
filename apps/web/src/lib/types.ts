/** Shapes the API returns (mirrors apps/web/src/server/services.ts views). */
export interface Check {
  code: string;
  ok: boolean;
  rule?: string;
  message: string;
}

export interface Route {
  chainId: number;
  token: `0x${string}`;
  payTo: `0x${string}`;
}

export interface PaymentView {
  id: string;
  paymentRequestId: string;
  status: string;
  statusReason: string;
  txHash: string | null;
  payer: `0x${string}`;
  payTo: `0x${string}`;
  totalRaw: string;
  hspMode: string;
  attributionVerified: boolean;
  onchainVerified: boolean;
  createdAt: number;
  submittedAt: number | null;
  settledAt: number | null;
}

export interface InvoiceView {
  id: string;
  vendor: `0x${string}`;
  vendorName: string;
  invoiceId: string;
  amountUsd: string;
  amountCents: string;
  chainId: number;
  token: `0x${string}`;
  payTo: `0x${string}`;
  memo: string;
  signer: `0x${string}`;
  ok: boolean;
  checks: Check[];
  refusal: Check | null;
  route: Route | null;
  source: 'agent' | 'demo-attack' | 'seed';
  status: 'refused' | 'ready' | 'paying' | 'paid';
  receivedAt: number;
  issuedAt: number;
  expiresAt: number;
  payment: PaymentView | null;
}

export interface StartPaymentResponse {
  paymentId: string;
  hspMode: 'live' | 'mock';
  payTo: `0x${string}`;
  payer: `0x${string}`;
  vendorName: string;
  totalRaw: string;
  token: { symbol: string; decimals: number; address: `0x${string}` };
  quoteExpiresAt: string;
  merchantName: string;
  signable: {
    domain: { name: string; version: string; chainId: number; verifyingContract: `0x${string}` };
    types: Record<string, Array<{ name: string; type: string }>>;
    primaryType: 'TransferWithAuthorization';
    message: Record<string, string>;
  };
}

export const SUCCESS = new Set(['payment-safe', 'payment-finalized']);
