#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { checkSetup, readEnv, VendorAgent } from './agent.js';
import { loadEnvFile } from './setup.js';

/**
 * The vendor's billing agent as an MCP server (stdio), so an AI agent such as Claude can send
 * invoices to Wardpay customers. It can only ever ask to be paid at the registered address.
 */
loadEnvFile(process.env.WARDPAY_VENDOR_ENV ?? '.env');
const env = readEnv();
const agent = new VendorAgent(env);
const server = new McpServer({ name: 'wardpay-vendor', version: '0.1.0' });

server.registerTool(
  'send_invoice',
  {
    description:
      'Sign payment terms with the vendor’s agent key and send them to the Wardpay customer. The payout address is read from the on-chain PayeeRegistry; it cannot be chosen here. Returns whether the customer accepted the invoice.',
    inputSchema: {
      invoiceId: z
        .string()
        .regex(/^[A-Za-z0-9._:/-]{1,64}$/)
        .describe('Your invoice number, e.g. INV-2026-0042'),
      amountUsd: z
        .string()
        .regex(/^\d{1,9}(\.\d{1,2})?$/)
        .describe('Amount in US dollars, e.g. 120.00'),
      memo: z.string().max(280).describe('What the invoice is for'),
      expiresInDays: z.number().min(1).max(90).optional(),
      customer: z
        .string()
        .regex(/^[A-Za-z0-9._:/-]{1,64}$/)
        .optional()
        .describe('The customer’s payer ID, shown in their Wardpay. Leave out for the server’s own company.'),
    },
  },
  async ({ invoiceId, amountUsd, memo, expiresInDays, customer }) => {
    const r = await agent.send({
      invoiceId,
      amountUsd,
      memo,
      ...(expiresInDays ? { expiresInDays } : {}),
      ...(customer ? { customer } : {}),
    });
    const text = r.accepted
      ? `Accepted. ${r.invoice?.invoiceId} is ready for the customer to pay. Wardpay id: ${r.invoice?.id}`
      : r.invoice
        ? `Refused by rule ${r.invoice.refusal?.rule}: ${r.invoice.refusal?.message}`
        : `Not accepted (${r.status}): ${r.error ?? 'unknown error'}`;
    return { content: [{ type: 'text', text }], isError: !r.accepted };
  },
);

server.registerTool(
  'check_invoice',
  {
    description: 'See whether an invoice sent to Wardpay is ready, being paid, paid, or refused.',
    inputSchema: { id: z.string().uuid().describe('The Wardpay invoice id returned by send_invoice') },
  },
  async ({ id }) => ({ content: [{ type: 'text', text: JSON.stringify(await agent.check(id), null, 2) }] }),
);

server.registerTool(
  'check_setup',
  {
    description:
      'Check that this billing agent is ready: the customer’s Wardpay answers, the vendor is registered, this agent key is the registered one, and there is a payout for the customer’s chain.',
    inputSchema: {},
  },
  async () => {
    const checks = await checkSetup(env);
    const text = checks
      .map((c) => `${c.ok ? 'OK' : 'NOT OK'}: ${c.label}${c.fix ? ` (fix: ${c.fix})` : ''}`)
      .join('\n');
    return { content: [{ type: 'text', text }], isError: !checks.every((c) => c.ok) };
  },
);

await server.connect(new StdioServerTransport());
