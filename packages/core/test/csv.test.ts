import { describe, expect, it } from 'vitest';
import { csvCell, type LedgerRow, ledgerToCsv } from '../src/csv.js';

const row: LedgerRow = {
  invoiceId: 'INV-1',
  vendorName: 'Studio, "Hosting"',
  vendorOwner: '0x1',
  amountUsd: '120.00',
  chainId: 133,
  token: '0x2',
  payTo: '0x3',
  outcome: 'paid',
  reason: '',
  hspPaymentRequestId: 'PAY-1',
  txHash: '0xabc',
  receivedAt: '2026-11-27T10:00:00Z',
  settledAt: '2026-11-27T10:01:00Z',
};

describe('ledger CSV', () => {
  it('quotes commas and quotes', () => {
    expect(csvCell('Studio, "Hosting"')).toBe('"Studio, ""Hosting"""');
  });

  it('neutralises spreadsheet formulas from outside text', () => {
    expect(csvCell('=HYPERLINK("http://evil")')).toBe(`"'=HYPERLINK(""http://evil"")"`);
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
  });

  it('writes a header and one line per row', () => {
    const csv = ledgerToCsv([row]);
    const lines = csv.trimEnd().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^invoiceId,vendorName/);
    expect(lines[1]).toContain('"Studio, ""Hosting"""');
  });
});
