# Wardpay

**The payment agent that pays the vendor, not the impostor.** Vendors' billing agents send Wardpay signed payment terms, and it pays them through HashKey's HSP, but only to the payout address the vendor registered on HSK Chain. Changing that address takes 72 hours, in public.

Built for the **HSK Chain Horizon Hackathon, Seoul**, track **Agent Payments & A2A Settlement (HSP)**. The payee registry runs on HSK Chain (testnet 133; the contract deploys to mainnet 177 too). Payments settle through HSP in Circle's test USDC on Ethereum Sepolia, the test USDC the hackathon provides; HSK testnet USDC works too (`PAY_CHAIN_ID=133`).

![Wardpay: a forged invoice, stamped refused](docs/screenshots/landing.jpg)

|                   |                                                                                                                                                            |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Payment rail**  | HSP Agentic Payment (MCP): `create_order` → `prepare_payment` → wallet signs EIP-3009 → `finalize_payment` → `submit_payment` → `query_payment`            |
| **On chain**      | `PayeeRegistry` (Solidity 0.8.28): payout routes per vendor, 72-hour public delay on changes, `isPayable()` for anyone                                     |
| **Refusal rules** | 10 rules in code (R1–R10). Any refusal wins; no model decides where money goes                                                                             |
| **Tests**         | 97 automated tests: core rules 54, HSP client 10, contract 15, payer service 13, vendor agent 5 (`pnpm check`)                                             |
| **Agents**        | Payer side: the Wardpay server. Vendor side: a CLI and an MCP server (`apps/vendor-agent`)                                                                 |
| **Status**        | Works end to end with HSP simulated (clearly labelled). Live HSP calls wait for the HSP team to allowlist the server's IP. See [Limitations](#limitations) |

## Contents

- [Why this exists](#why-this-exists)
- [What it does](#what-it-does)
- [How it works](#how-it-works)
- [The refusal rules](#the-refusal-rules)
- [The vendor agent](#the-vendor-agent)
- [API](#api)
- [Architecture](#architecture)
- [Security and privacy](#security-and-privacy)
- [Run it locally](#run-it-locally)
- [Deploy](#deploy)
- [Extend it](#extend-it)
- [Repository layout](#repository-layout)
- [Limitations](#limitations)
- [Credits and licence](#credits-and-licence)

## Why this exists

Fake invoices and swapped payee details ("we have a new bank account") are among the costliest frauds against businesses. The FBI's Internet Crime Complaint Center counted about **$3.05 billion** in business email compromise losses in 2025, the second-largest category ([ABA Banking Journal on the IC3 2025 report](https://bankingjournal.aba.com/2026/04/fbi-cybercrime-losses-increased-26-in-2025/)). Banks now run "confirmation of payee" checks for exactly this reason.

When agents pay agents, the invoice is a machine-readable object and the attack is **one changed field**: `pay_to`. On-chain payments can't be reversed. HSP's own MCP tools tell agents to confirm the payee with the human, one field at a time, and never fill it in themselves. Wardpay turns that confirmation into something a machine can check:

- the vendor publishes where they get paid, on chain, from their own wallet;
- a change of address is visible for 72 hours before it counts;
- the payer's agent refuses anything else.

## What it does

| A forged invoice is refused                                                              | Before you sign, you see what HSP prepared                                                                         |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| ![Refused under rule R1](docs/screenshots/refused.jpg)                                   | ![The confirm step](docs/screenshots/confirm.jpg)                                                                  |
| The vendor's real billing-agent key signed it, but the address isn't the registered one. | Wardpay checks HSP's typed data against the invoice and the registry (R9), then shows the payee, payer and amount. |

- **Vendors** register a business name, payout routes (chain, token, address) and a billing-agent key at `/vendor`, in one transaction from their own wallet. They can propose a new address (it counts after 72 hours), cancel a change, or replace the agent key.
- **Vendor agents** send signed terms (EIP-712) to `POST /api/terms`. The answer is the verdict.
- **Companies** sign in with a wallet (a free signed message, no transaction) and create a private company. Only its team wallets can see its invoices, approve vendors, set limits and pay. Vendors address invoices to the company's payer ID. The demo company, Acme Studio, stays open so anyone can try the product without signing in.
- **The payer** sees an inbox of invoices stamped _Approved_ or _Refused_ with the reason. They approve one, sign once in their own wallet, and follow HSP's status to `payment-safe`. In live mode Wardpay then confirms the transfer on chain itself.
- **The ledger** lists every invoice, paid or refused, with HSP's payment request ID and the transaction. It exports as CSV for accounting.
- **Vendors and team** (`/app/vendors`): approve a vendor by its registry owner address with a per-invoice limit, remove it, and add or remove team wallets.
- **The demo** (`/app`, "Send a test invoice") sends forged invoices through the same intake real agents use. No sign-up needed. Signed in, you can send them into your own company too: everything is refused (R10) until you approve the demo vendor.

![The test-invoice panel](docs/screenshots/attacks.jpg)

## How it works

```mermaid
sequenceDiagram
    participant V as Vendor owner wallet
    participant R as PayeeRegistry (HSK Chain)
    participant A as Vendor billing agent
    participant W as Wardpay (payer agent)
    participant P as Payer wallet
    participant H as HSP Agentic Payment
    V->>R: register(name, agent, routes)
    A->>R: read own payout route
    A->>W: POST /api/terms (EIP-712 terms signed by agent key)
    W->>R: getVendor(owner): routes, pending change
    W->>W: rules R1–R8, R10. Refused invoices are kept as evidence
    P->>W: Approve
    W->>R: re-check rules + isPayable(route)
    W->>H: create_order(pay_to = registry route), get_order, prepare_payment
    W->>W: R9: HSP's typed data must match chain, token, payer, payee, amount
    W->>P: show payee, payer, amount
    P->>W: EIP-3009 signature
    W->>H: finalize_payment, submit_payment
    H-->>W: query_payment: included → safe → finalized
    W->>W: live mode: find the Transfer log on chain
```

**Why it is safe:**

- The address Wardpay pays always comes from the registry, never from the invoice.
- The registry won't treat a new address as payable until 72 hours after it was proposed, and that proposal is a public event the vendor can cancel.
- The vendor's agent key can send invoices but can't change payouts; only the owner key can.
- The payer signs with their own wallet. Wardpay holds no keys that can move anyone's funds.

## The refusal rules

Every check runs on every invoice, so the payer sees every reason. One failed check refuses the invoice. Rules R1–R8 and R10 run again, against the registry as it is at that moment, when the payer presses _Approve_.

| Rule | Refuses when                                                                                        | Test                                                                    |
| ---- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| R1   | the address isn't the vendor's registered payout                                                    | `packages/core/test/rules.test.ts`                                      |
| R2   | the right address, on a chain the vendor never registered                                           | same                                                                    |
| R3   | a token the vendor doesn't accept                                                                   | same                                                                    |
| R4   | an address change still inside its 72-hour wait                                                     | same, and `contracts/test/registry-reader.test.ts` on a real chain      |
| R5   | an invoice number this vendor already sent                                                          | same, and `apps/web/test/services.test.ts`                              |
| R6   | more than the limit the payer set for this vendor                                                   | same                                                                    |
| R7   | expired terms, or terms dated in the future                                                         | same                                                                    |
| R8   | signed by neither the vendor's owner nor its registered agent                                       | same                                                                    |
| R9   | HSP's prepared transfer differs in chain, token, payer, payee or amount (beyond the fee cap)        | `packages/core/test/prepared.test.ts`, `packages/hsp/test/flow.test.ts` |
| R10  | a vendor the payer never approved, an unregistered vendor, or an invoice addressed to another payer | `packages/core/test/rules.test.ts`                                      |

## The vendor agent

`apps/vendor-agent` is the vendor side: a billing agent that signs terms with its agent key and reads its own payout address from the registry. It can't choose where money goes.

Build it:

```bash
pnpm -F @wardpay/vendor-agent build
```

Send an invoice from the command line:

```bash
WARDPAY_URL=https://your-customer.example VENDOR_OWNER=0x… VENDOR_AGENT_KEY=… node apps/vendor-agent/dist/cli.js send --invoice INV-42 --amount 120.00 --memo "November hosting" --to <customer-payer-id>
```

`--to` is the customer's payer ID, shown at the top of their Wardpay inbox. Leave it out to bill the server's own company.

**As an MCP server**, for Claude or any MCP client, it offers two tools: `send_invoice` and `check_invoice`. Register it with Claude Code:

```bash
claude mcp add wardpay-vendor -e WARDPAY_URL=… -e VENDOR_OWNER=… -e VENDOR_AGENT_KEY=… -- node /absolute/path/apps/vendor-agent/dist/mcp.js
```

## API

| Route                                                                                 | What it does                                                                                                                             |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/terms`                                                                     | Intake for vendor agents. Body `{ terms, signature }`. Answers `201` with the invoice when accepted, `422` with the reasons when refused |
| `POST /api/auth/challenge`, `POST /api/auth/verify`, `POST /api/auth/logout`          | Sign in with a wallet (EIP-4361 message, single-use nonce). Sets an HttpOnly session cookie                                              |
| `GET /api/me`                                                                         | The signed-in wallet and the companies it can open                                                                                       |
| `POST /api/payers`                                                                    | `{ name }`. Create a private company; the signed-in wallet is its first team member                                                      |
| `GET /api/payers/:id`, `POST /api/payers/:id/vendors`, `POST /api/payers/:id/members` | A company's vendors and team. Changes need one of its team wallets                                                                       |
| `GET /api/invoices?payer=`, `GET /api/invoices/:id`                                   | One company's inbox (open company, or its signed-in team), and one invoice by its unguessable ID (the vendor agent's `check`)            |
| `POST /api/pay/start`                                                                 | `{ invoiceId, payer }`. Re-checks, asks HSP to prepare, runs R9, returns the typed data to sign                                          |
| `POST /api/pay/finish`                                                                | `{ paymentId, signature }`. Verifies the signature is the payer's, then HSP finalizes and submits                                        |
| `GET /api/pay/status?paymentId=`                                                      | HSP's status, plus on-chain confirmation in live mode                                                                                    |
| `GET /api/ledger?payer=`                                                              | The company's ledger as CSV (cells that would run as spreadsheet formulas are neutralised)                                               |
| `GET /api/stats`                                                                      | Counts from stored rows: invoices, refused by rule, live payments, payments confirmed on chain                                           |
| `GET /api/config`                                                                     | Public settings (registry, chains, HSP mode)                                                                                             |
| `POST /api/admin/vendors`                                                             | For the operator's setup script: approve a vendor for the server's own company. Needs `Authorization: Bearer $ADMIN_TOKEN`               |
| `GET/POST /api/demo/attack`                                                           | Demo only: send a test or forged invoice through the real intake                                                                         |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js pages] --- Wallet[Payer / vendor wallet]
  end
  subgraph Server[Wardpay server, fixed IP]
    API[Route handlers] --> SVC[Wardpay service]
    SVC --> DB[(SQLite)]
    SVC --> CORE[packages/core rules]
    SVC --> HSPC[packages/hsp client]
  end
  UI --> API
  Wallet -->|register, propose, deploy| REG[PayeeRegistry, HSK Chain]
  SVC -->|getVendor, isPayable, receipts| REG
  HSPC -->|MCP over HTTPS| HSP[HSP Agentic Payment]
  AGENT[Vendor agent CLI / MCP] -->|signed terms| API
```

- `contracts/`: `PayeeRegistry.sol` and its Hardhat tests (time-travel tests of the delay, cancel, restart, agent powerless).
- `packages/core`: terms (EIP-712), the rules, the R9 check of HSP's typed data, the registry reader, CSV. No I/O of its own.
- `packages/hsp`: the live MCP client, the payment flow, and a mock that checks every call and answer against HSP's recorded tool schemas.
- `apps/web`: the Next.js app and its service layer (SQLite with numbered migrations).
- `apps/vendor-agent`: the vendor's billing agent (CLI and MCP server).
- `deploy/`: setup, releases with rollback, systemd hardening, Caddy HTTPS, backups, verify.

**Why there is a server:** HSP Agentic Payment only accepts calls from allowlisted IPs, and vendor agents need an address to post terms to.

## Security and privacy

- **No custody.** Payers and vendors sign in their own wallets. The server holds no user keys and can't move anyone's funds. The contract is deployed from a wallet in the browser, so deploy keys never touch a server either.
- **Stored:** invoices as received (including refused ones), their checks, and payment records (HSP IDs, status, transaction hash). No names or emails of people. Wallet addresses are public data.
- **Never stored or logged:** wallet keys, HSP secrets (HSP Agentic Payment needs none), the admin token.
- **Sign-in:** a signed EIP-4361 message bound to this site's domain, with a single-use nonce that expires in 10 minutes. The session is a random token in an HttpOnly, SameSite cookie (Secure over HTTPS); only its hash is stored, and it lasts 12 hours. Every write checks that the request comes from this site.
- **Inputs:** every field of incoming terms is checked for type, size and characters. Bodies are capped at 16 KB. Every route is rate-limited per IP.
- **Money decisions are code.** No model is involved in deciding whether or where to pay.
- Wardpay has not been audited by a third party.

## Run it locally

You need Node.js 22.13+ and pnpm 10.

Install:

```bash
pnpm install
```

Run every check (lint, types, all tests, production build):

```bash
pnpm check
```

**For a full local run against a local chain**, start a chain in one terminal:

```bash
pnpm -F @wardpay/contracts exec hardhat node --chain-id 133
```

In a second terminal, deploy the registry, register a demo vendor, and write an env file:

```bash
pnpm -F @wardpay/core build && node apps/web/scripts/local-chain-setup.mjs apps/web/.env
```

Then start the app:

```bash
pnpm -F @wardpay/web dev
```

To use the demo panel, approve the demo vendor with `POST /api/admin/vendors`, using the `ADMIN_TOKEN` and `DEMO_VENDOR_OWNER` values from `apps/web/.env`. Every variable is described in [`apps/web/.env.example`](apps/web/.env.example).

## Deploy

See [`deploy/README.md`](deploy/README.md): an Ubuntu VPS with a fixed IP (for HSP's allowlist), Caddy for HTTPS, a hardened systemd service, releases with automatic rollback, and daily backups.

## Extend it

- **A new rule:** add a check in `packages/core/src/rules.ts` with a new `RuleId`, plus a test in `packages/core/test/rules.test.ts`. The UI and ledger show it automatically.
- **Another token or chain:** add a route when registering. Set `PAY_CHAIN_ID` and `PAY_TOKEN` to one HSP lists in `get_chain_config`. Wardpay supports EIP-3009 tokens (USDC); Permit2 tokens are refused for now.
- **Another vendor-agent tool:** add it to `apps/vendor-agent/src/mcp.ts`.

## Repository layout

```
contracts/            PayeeRegistry.sol, Hardhat tests, ABI export
packages/core/        terms, rules R1–R10, R9 check, registry reader, CSV
packages/hsp/         HSP MCP client, payment flow, schema-checked mock
apps/web/             Next.js app: pages, API routes, service, SQLite
apps/vendor-agent/    vendor billing agent: CLI and MCP server
deploy/               VPS setup, release, systemd, Caddy, backup, verify
docs/screenshots/     images used here
```

## Limitations

- **HSP is simulated until the HSP team allowlists the server.** Every screen in simulation says so, and no simulated payment counts in the "live" numbers. The rules, the registry and the signatures are real in both modes.
- **Testnet only for now.** The organisers asked for no mainnet during the hackathon. The testnet registry address is listed under Deploy once the live deployment is final.
- **Two networks.** Vendors' payout addresses are registered on HSK Chain; the test payments settle on Ethereum Sepolia, because that is where the hackathon's test USDC is. A vendor registers a payout route for each chain and token it accepts.
- **The first registration is trusted on first use.** A payer adds a vendor by its owner address, received from the vendor once, the way a bank payee is added. Wardpay can't stop someone from tricking a payer at that first step.
- **A stolen owner key** can propose a change. The vendor has 72 hours to see the public event and cancel, but an attacker holding the owner key can cancel the cancel. A guardian or multisig owner is future work.
- **EIP-3009 tokens only.** USDC is supported; Permit2 tokens are refused. On HSK mainnet, bridged USDC supply is small (about 1,800 on 27 Nov 2026), so mainnet payments would need USDT and Permit2 support.
- **Sign-in works with ordinary wallets (EOAs).** Smart-contract wallets that sign with EIP-1271 can't sign in yet.
- **A company's data sits on the server that runs Wardpay.** Each company trusts that server's operator, as with any hosted service.
- **Not audited by a third party.**

## Credits and licence

- HSP tool schemas used by the mock and tests were recorded from HSP's QA server by the agentsettle-hsk team (MIT); the licence is kept in `packages/hsp/test/fixtures/LICENSE`.
- Libraries:
  - [viem](https://viem.sh) (MIT), [wagmi](https://wagmi.sh) (MIT), [Next.js](https://nextjs.org) (MIT);
  - [Hardhat](https://hardhat.org) (MIT), the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) (MIT), Tailwind CSS (MIT).
- Font: Public Sans (SIL Open Font License).
- Licence: [MIT](LICENSE).
