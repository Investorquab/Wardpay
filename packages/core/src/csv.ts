/** One row of the payment ledger, as exported for accounting. */
export interface LedgerRow {
  invoiceId: string;
  vendorName: string;
  vendorOwner: string;
  amountUsd: string;
  chainId: number;
  token: string;
  payTo: string;
  outcome: 'paid' | 'refused' | 'pending' | 'failed';
  reason: string;
  hspPaymentRequestId: string;
  txHash: string;
  receivedAt: string;
  settledAt: string;
}

const COLUMNS: (keyof LedgerRow)[] = [
  'invoiceId',
  'vendorName',
  'vendorOwner',
  'amountUsd',
  'chainId',
  'token',
  'payTo',
  'outcome',
  'reason',
  'hspPaymentRequestId',
  'txHash',
  'receivedAt',
  'settledAt',
];

/**
 * Quote one CSV cell. Cells that a spreadsheet would run as a formula (=, +, -, @, tab, CR)
 * get a leading apostrophe, because vendor names and memos come from outside.
 */
export function csvCell(value: string | number): string {
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function ledgerToCsv(rows: LedgerRow[]): string {
  const lines = [COLUMNS.join(',')];
  for (const row of rows) lines.push(COLUMNS.map((c) => csvCell(row[c])).join(','));
  return `${lines.join('\r\n')}\r\n`;
}
