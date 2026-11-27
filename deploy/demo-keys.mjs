// Creates the two demo keys (billing agent, attacker) straight into the server's env file, if they
// are not set yet, and prints only the agent's ADDRESS (register it at /vendor). Keys are never printed.
// Testnet demo only. Run as root on the server:
//   node /opt/wardpay/current/deploy/demo-keys.mjs
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const ENV = process.argv[2] ?? '/etc/wardpay/wardpay.env';
const require = createRequire(new URL('../apps/web/package.json', import.meta.url));
const { privateKeyToAccount } = require('viem/accounts');

let text = readFileSync(ENV, 'utf8');
const get = (k) => (text.match(new RegExp(`^${k}=(.*)$`, 'm'))?.[1] ?? '').trim();
const set = (k, v) => {
  text = new RegExp(`^${k}=`, 'm').test(text)
    ? text.replace(new RegExp(`^${k}=.*$`, 'm'), `${k}=${v}`)
    : `${text.trimEnd()}\n${k}=${v}\n`;
};

for (const k of ['DEMO_VENDOR_AGENT_KEY', 'DEMO_ATTACKER_KEY']) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(get(k))) set(k, `0x${randomBytes(32).toString('hex')}`);
}
writeFileSync(ENV, text, { mode: 0o640 });

const agent = privateKeyToAccount(get('DEMO_VENDOR_AGENT_KEY')).address;
console.log(`Demo billing agent address (register it at /vendor as the agent): ${agent}`);
console.log('Keys were written to the env file and not printed.');
