#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { getAddress, isAddress } from 'viem';
import { readEnv, VendorAgent } from './agent.js';

const HELP = `wardpay-vendor: your billing agent for customers who pay through Wardpay

  wardpay-vendor send --invoice INV-42 --amount 120.00 --memo "November hosting" [--days 14] [--to <payer-id>]
  wardpay-vendor check <wardpay-invoice-id>

Environment: WARDPAY_URL, VENDOR_OWNER, VENDOR_AGENT_KEY, optional WARDPAY_CUSTOMER (see .env.example).
--to (or WARDPAY_CUSTOMER) is the customer's payer ID, shown in their Wardpay.
The payout address always comes from the PayeeRegistry, never from this command.`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      invoice: { type: 'string' },
      amount: { type: 'string' },
      memo: { type: 'string', default: '' },
      days: { type: 'string' },
      to: { type: 'string' },
      'pay-to-override': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, arg] = positionals;
  if (values.help || !command) {
    console.log(HELP);
    return;
  }
  const agent = new VendorAgent(readEnv());
  if (command === 'send') {
    if (!values.invoice || !values.amount) throw new Error('send needs --invoice and --amount');
    const override = values['pay-to-override'];
    if (override && !isAddress(override, { strict: false }))
      throw new Error('--pay-to-override must be an address');
    const r = await agent.send({
      invoiceId: values.invoice,
      amountUsd: values.amount,
      memo: values.memo ?? '',
      ...(values.days ? { expiresInDays: Number(values.days) } : {}),
      ...(values.to ? { customer: values.to } : {}),
      ...(override ? { payToOverride: getAddress(override) } : {}),
    });
    if (r.accepted)
      console.log(`Accepted: ${r.invoice?.invoiceId} is ready to be paid (id ${r.invoice?.id}).`);
    else if (r.invoice) console.log(`Refused (${r.invoice.refusal?.rule}): ${r.invoice.refusal?.message}`);
    else console.log(`Not accepted (${r.status}): ${r.error ?? 'unknown error'}`);
    process.exitCode = r.accepted ? 0 : 2;
    return;
  }
  if (command === 'check') {
    if (!arg) throw new Error('check needs the Wardpay invoice id');
    console.log(JSON.stringify(await agent.check(arg), null, 2));
    return;
  }
  throw new Error(`unknown command "${command}"`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
