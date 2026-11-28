#!/usr/bin/env node
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { getAddress, isAddress } from 'viem';
import { checkSetup, readEnv, VendorAgent } from './agent.js';
import { initEnvFile, loadEnvFile } from './setup.js';

const HELP = `wardpay-vendor: your billing agent for customers who pay through Wardpay

Set up (once):
  wardpay-vendor init --url https://your-customer.example --owner 0xYourOwnerWallet [--to <payer-id>]
      Creates .env with a new billing-agent key (never shown) and prints the agent's address.
      Register on <url>/vendor with your owner wallet, using that address as the billing agent.
  wardpay-vendor status
      Checks every step: the server answers, you're registered, this agent is yours, you have a payout.

Send and follow bills:
  wardpay-vendor send --invoice INV-42 --amount 120.00 --memo "November hosting" [--to <payer-id>] [--days 14]
  wardpay-vendor check <wardpay-invoice-id>

Settings come from .env in this folder (or --env <file>): WARDPAY_URL, VENDOR_OWNER,
VENDOR_AGENT_KEY, WARDPAY_CUSTOMER. --to is the customer's payer ID, shown in their Wardpay.
The payout address always comes from the payee registry, never from this command.`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      invoice: { type: 'string' },
      amount: { type: 'string' },
      memo: { type: 'string', default: '' },
      days: { type: 'string' },
      to: { type: 'string' },
      url: { type: 'string' },
      owner: { type: 'string' },
      env: { type: 'string' },
      'pay-to-override': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, arg] = positionals;
  if (values.help || !command) {
    console.log(HELP);
    return;
  }
  const envPath = resolve(values.env ?? process.env.WARDPAY_VENDOR_ENV ?? '.env');

  if (command === 'init') {
    if (!values.url || !values.owner) throw new Error('init needs --url and --owner');
    const r = initEnvFile(envPath, {
      url: values.url,
      owner: values.owner,
      ...(values.to ? { customer: values.to } : {}),
    });
    console.log(
      `${r.created ? 'Created a new billing-agent key' : 'Kept your existing billing-agent key'} in ${envPath} (private, not shown).`,
    );
    console.log(`\nYour billing agent's address: ${r.agentAddress}`);
    console.log(
      `\nNext: open ${values.url.replace(/\/$/, '')}/vendor, connect your owner wallet (${getAddress(values.owner)}),` +
        ` and register with this address as the billing agent. Then run: wardpay-vendor status`,
    );
    return;
  }

  loadEnvFile(envPath);
  const env = readEnv();

  if (command === 'status') {
    const checks = await checkSetup(env);
    for (const c of checks) {
      console.log(`${c.ok ? '✓' : '✗'} ${c.label}`);
      if (c.fix) console.log(`  → ${c.fix}`);
    }
    const ready = checks.every((c) => c.ok);
    console.log(ready ? '\nReady to send invoices.' : '\nNot ready yet: fix the ✗ lines above.');
    process.exitCode = ready ? 0 : 2;
    return;
  }

  const agent = new VendorAgent(env);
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
  throw new Error(`unknown command "${command}". Run wardpay-vendor --help`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
});
