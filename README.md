# Wardpay

[![CI](https://github.com/Investorquab/Wardpay/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Investorquab/Wardpay/actions/workflows/ci.yml)
![Tests: 123](https://img.shields.io/badge/tests-123_passing-2048a8)
![HSP: live](https://img.shields.io/badge/HSP-live_payments-2048a8)
![Network: testnet](https://img.shields.io/badge/network-HSK_testnet_%2B_Sepolia-a56a12)
![License: MIT](https://img.shields.io/badge/license-MIT-lightgrey)

**Live demo:** [185-7-81-139.sslip.io](https://185-7-81-139.sslip.io) · **[11/11 live HSP payments](#live-proof)** · **For judges:** [the 1-minute path and the claims table](#for-judges) · [한국어](#한국어-요약) · [中文](#中文摘要)

**The payment agent that pays the vendor, not the impostor.** Vendors' billing agents send Wardpay signed payment terms, and it pays them through HashKey's HSP, but only to the payout address the vendor registered on HSK Chain. Changing that address takes 72 hours, in public.

> Most safeguards for agent payments check **what the payer's agent signs**. Wardpay also checks **who gets paid**, against a record only the vendor can change, slowly and in public.

Built for the **HSK Chain Horizon Hackathon, Seoul**, track **Agent Payments & A2A Settlement (HSP)**. The payee registry runs on HSK Chain (testnet 133; the contract deploys to mainnet 177 too). Payments settle through HSP in Circle's test USDC on Ethereum Sepolia, the test USDC the hackathon provides; HSK testnet USDC works too (`PAY_CHAIN_ID=133`).

![Wardpay: a forged invoice, stamped refused](docs/screenshots/landing.jpg)

|                   |                                                                                                                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Payment rail**  | HSP Agentic Payment (MCP): `create_order` → `prepare_payment` → wallet signs EIP-3009 → `finalize_payment` → `submit_payment` → `query_payment`                                         |
| **On chain**      | `PayeeRegistry` (Solidity 0.8.28): payout routes per vendor, 72-hour public delay on changes, `isPayable()` for anyone                                                                  |
| **Refusal rules** | 10 rules in code (R1–R10). Any refusal wins; no model decides where money goes                                                                                                          |
| **Tests**         | 123 automated tests: core rules 58, HSP client 10, contract 15, payer service 29, vendor agent 11 (`pnpm check`)                                                                        |
| **Agents**        | Payer side: the Wardpay server. Vendor side: a CLI and an MCP server (`apps/vendor-agent`)                                                                                              |
| **Status**        | Live: payments settle through HSP's QA gateway in test USDC on Ethereum Sepolia, checked on chain ([11 of 11 payment-safe](#live-proof)). Testnet only. See [Limitations](#limitations) |

## Contents

- [Live proof](#live-proof)
- [For judges](#for-judges)
- [Why this exists](#why-this-exists)
- [What it does](#what-it-does)
- [Try it yourself](#try-it-yourself)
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
- [한국어 요약](#한국어-요약) · [中文摘要](#中文摘要)

## Live proof

**11 of 11 real payments reached `payment-safe` through HSP Agentic Payment** (HSP's QA gateway, 28 Nov 2026), each one checked on chain by Wardpay and credited to the team (`attribution_verified: true`). Every transfer below was also checked independently from a public Sepolia node: status success, sent by HSP's gateway (`0x85af…f500`, so the payer paid no gas), USDC from the payer to the demo vendor's **registered** payout address.

| #   | Transaction (Ethereum Sepolia)                                                                                                        | USDC paid (0.10 bill + HSP fee) | Time to payment-safe |
| --- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | -------------------- |
| 1   | `0xf0d15ce8…3bf9da` ([Etherscan](https://sepolia.etherscan.io/tx/0xf0d15ce8994bd8342fa7daafd2ec56ed7ab53e96774a1ac739597e67303bf9da)) | 0.100021                        | 207 s                |
| 2   | `0xa43ef34d…9967eb` ([Etherscan](https://sepolia.etherscan.io/tx/0xa43ef34df0ef9883c940cc5d73d68259bb80f5bdd8d4709776a86fb7619967eb)) | 0.100011                        | 187 s                |
| 3   | `0x0260c555…e4125b` ([Etherscan](https://sepolia.etherscan.io/tx/0x0260c5558264f28dd864e6768d3636df8b13ced138eb044e3cd98adb58e4125b)) | 0.100021                        | 200 s                |
| 4   | `0x19d27a18…f497d1` ([Etherscan](https://sepolia.etherscan.io/tx/0x19d27a1857543a67c86f82a1204fd2b53b28f6fe80299000bacb6f5714f497d1)) | 0.100021                        | 163 s                |
| 5   | `0xafff1a18…eb0345` ([Etherscan](https://sepolia.etherscan.io/tx/0xafff1a18e5aa328797084fb7906e3a34dab47e398b16c525c87f72e840eb0345)) | 0.100011                        | 172 s                |
| 6   | `0xe88a19fb…25283e` ([Etherscan](https://sepolia.etherscan.io/tx/0xe88a19fb01deee65c7b215b3e7d59e4ff30fa203fe8f3068daf70564b525283e)) | 0.100011                        | 193 s                |
| 7   | `0x87bd7154…cbafcc` ([Etherscan](https://sepolia.etherscan.io/tx/0x87bd7154228ae8642b2462e4f1232fa55097ded572c599220653d2e8ffcbafcc)) | 0.100021                        | 167 s                |
| 8   | `0xb73045d8…3a25ec` ([Etherscan](https://sepolia.etherscan.io/tx/0xb73045d85c1d5a17e402d5b94914ea35357dd6e5751e2f459aa3e4744b3a25ec)) | 0.100011                        | 165 s                |
| 9   | `0xa8c26116…360b93` ([Etherscan](https://sepolia.etherscan.io/tx/0xa8c261161e273d348062a27e064f59b2151d621ae730123475e1840c6f360b93)) | 0.100011                        | 168 s                |
| 10  | `0x039db97c…bd1e1a` ([Etherscan](https://sepolia.etherscan.io/tx/0x039db97c7e910bcf0540c736343cca93033b8474fc1bc6086f12d1a2e6bd1e1a)) | 0.100011                        | 166 s                |
| 11  | `0x7021775c…5d01d9` ([Etherscan](https://sepolia.etherscan.io/tx/0x7021775c696a0a13ed8d8cb4f800dbc9b7d3d85f7487ac2b7b9ca801ca5d01d9)) | 0.100011                        | 176 s                |

- **Median time to `payment-safe`:** 172 s (fastest 163 s, slowest 207 s).
- **Reconciled:** the payer sent 1.100161 USDC in total; the vendor's payout address received exactly 1.100161 USDC.
- **Registry:** [`0x0bd073b6b1006dd8a7a043e8410106d751bf2daa`](https://testnet-explorer.hsk.xyz/address/0x0bd073b6b1006dd8a7a043e8410106d751bf2daa) on HSK Chain testnet (133), where the demo vendor's payout routes are registered.
- **Team reporting name (HSP `merchant_name`):** `Wardpay`.

## For judges

**One minute, no wallet:** open [Pay bills](https://185-7-81-139.sslip.io/app) and press the buttons under "Send a test invoice". The genuine invoice is Approved; each attack is Refused with the rule it broke. Longer paths are in [Try it yourself](#try-it-yourself).

### Claims and how to check them

| Claim                                                                         | Status                         | How to check                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Real payments settle through HSP Agentic Payment and are credited to the team | **Verified live**              | [Sepolia tx](https://sepolia.etherscan.io/tx/0xf0d15ce8994bd8342fa7daafd2ec56ed7ab53e96774a1ac739597e67303bf9da): USDC from the payer to the vendor's registered address, sent by HSP's gateway. Wardpay recorded `payment-safe`, checked on chain, `attribution_verified: true` |
| Money only goes to the address the vendor registered                          | **Verified live and in tests** | Demo button "Swapped payout address" (R1); the vendor agent's `--pay-to-override` is refused on the live site; `apps/web/test/services.test.ts`                                                                                                                                  |
| A payout change waits 72 hours, in public                                     | **Verified in tests**          | `contracts/test/PayeeRegistry.test.ts`: not payable before the delay, payable after, cancellable                                                                                                                                                                                 |
| HSP's prepared payment is checked field by field before signing (R9)          | **Verified in tests and live** | `packages/core/test/prepared.test.ts`; demo button "Tampered gateway"; the live payment passed through it                                                                                                                                                                        |
| The payer needs no gas                                                        | **Verified live**              | The transaction's sender is HSP's gateway, not the payer                                                                                                                                                                                                                         |
| A company's invoices are visible only to its team wallets                     | **Verified live and in tests** | Create a company, then open its inbox in a private window: "Sign in…" (401)                                                                                                                                                                                                      |
| The vendor agent works from the command line and as an MCP server             | **Verified live**              | [Vendor agent guide](apps/vendor-agent/README.md); `status`, `send` and the MCP tools were run against the live site on 28 Nov 2026                                                                                                                                              |
| No AI model decides whether or where to pay                                   | **Reproducible**               | The payment path (`packages/core`, `apps/web/src/server`) has no model or LLM dependency                                                                                                                                                                                         |
| 123 automated tests pass                                                      | **Reproducible**               | `pnpm check`, also run by CI on every push                                                                                                                                                                                                                                       |
| Independent security audit                                                    | **Not claimed**                | Not audited by a third party                                                                                                                                                                                                                                                     |
| Mainnet                                                                       | **Not claimed**                | Testnet only, as the organisers asked                                                                                                                                                                                                                                            |

### Self-check against the judging criteria

| Criterion          | Our answer                                                                                                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Track fit**      | A payment agent on HSP Agentic Payment (create_order → prepare_payment → wallet signs EIP-3009 → finalize → submit → query), plus a vendor-side agent. Agents on both sides of an A2A bill |
| **Completeness**   | Live site, live HSP payments checked on chain, on-chain registry on HSK testnet, company sign-in, vendor approvals, ledger export, a vendor agent CLI and MCP server, a deploy kit         |
| **Solution value** | Stops the most common payment fraud, the swapped payee, in the form it takes when agents pay agents. The registry is a public contract any wallet or agent can query                       |
| **Authenticity**   | Every claim above has a check. Simulated HSP is labelled wherever it appears; limits are listed below                                                                                      |
| **Code quality**   | TypeScript strict, amounts as bigint, strict input checks, fixed rules in one package, 123 tests, CI                                                                                       |
| **Team**           | Solo builder, AI-assisted                                                                                                                                                                  |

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

## Try it yourself

The public demo runs at **https://185-7-81-139.sslip.io** (HSK testnet registry, test USDC on Ethereum Sepolia).

**In one minute, no wallet:** open **Pay bills**. You're in Acme Studio, an open demo company. Press **"A genuine invoice"**: it comes back Approved. Press any other button: each comes back Refused with the rule it broke (swapped address R1, wrong chain R2, replay R5, over the limit R6, expired R7, impersonator R8, tampered gateway R9).

**As a paying company, five minutes, any browser wallet:**

1. On **Pay bills**, connect your wallet and press **Sign in with this wallet** (a free signature, no transaction).
2. Press **Create a company**. You get a payer ID.
3. Press **"A genuine invoice"**. It's refused (R10): you haven't approved that vendor yet.
4. Open **Vendors and team**, press **Fill in the demo vendor**, set a limit, and **Approve vendor**.
5. Back on **Invoices**, send a genuine invoice again: Approved. Press **Approve and pay**, check what you're signing, and sign. To pay for real you need test USDC on Ethereum Sepolia ([Circle faucet](https://faucet.circle.com/)).
6. Open the site in a private window: your company's invoices aren't visible there.

**As a vendor with the vendor agent, ten minutes:** follow the five setup steps in [The vendor agent](#the-vendor-agent) against the demo URL. Register on **Get paid** (your owner wallet needs a little test HSK from [faucet.hsk.xyz](https://faucet.hsk.xyz)), then send bills to your own company's payer ID and pay them from **Pay bills**.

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

Wardpay has two agents, one on each side of a bill:

|         | **Payer side: the Wardpay server** (`apps/web`)                | **Vendor side: the vendor agent** (`apps/vendor-agent`)                          |
| ------- | -------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Runs on | The paying company's server                                    | The vendor's own computer or server                                              |
| Job     | Receive bills, run the 10 rules, pay approved ones through HSP | Sign bills with the vendor's agent key and send them to the customer's Wardpay   |
| Holds   | No keys that can move anyone's funds                           | The vendor's billing-agent key, which can sign bills but never change the payout |
| Used by | People on "Pay bills", in the browser                          | A command line, or an AI assistant through MCP                                   |

The vendor agent reads its payout address from the registry, so it can't ask to be paid anywhere else. A stolen agent key can only send bills that still pay the vendor.

**Set up in five steps** (full guide: [`apps/vendor-agent/README.md`](apps/vendor-agent/README.md)):

1. Build it: `pnpm install`, then `pnpm -F @wardpay/vendor-agent build`.
2. In a new folder, `node <repo>/apps/vendor-agent/dist/cli.js init --url <customer's Wardpay> --owner <your owner wallet> --to <their payer ID>`. This writes a private `.env` with a new agent key and prints the agent's address. The key is never shown.
3. On the customer's **Get paid** page, register with your owner wallet, using that address as the billing agent.
4. Give the customer your owner address; they approve you under **Pay bills → Vendors and team**.
5. `… cli.js status` checks every step and says what to fix.

**Send a bill:**

```bash
node apps/vendor-agent/dist/cli.js send --invoice NSD-001 --amount 42.50 --memo "Logo design, November"
```

```
Accepted: NSD-001 is ready to be paid (id ebbc9bf6-5df9-4097-b97c-9db5b3f6f03a).
```

The same bill sent twice, over the limit, or asking for another address comes back `Refused (R5)`, `Refused (R6)` or `Refused (R1)`. `check <id>` follows a bill to `paid`.

**From Claude or any MCP client:** the agent is also an MCP server with three tools, `check_setup`, `send_invoice` and `check_invoice`:

```bash
claude mcp add wardpay-vendor -e WARDPAY_VENDOR_ENV=/absolute/path/my-billing-agent/.env -- node /absolute/path/Wardpay/apps/vendor-agent/dist/mcp.js
```

Then ask Claude: "Check my Wardpay setup", or "Send Night Owl Bakery invoice NSD-002 for $120, November hosting."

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

- **Live HSP needs an allowlisted server.** HSP only answers IPs its team has allowlisted, so a local copy runs HSP simulated. Every screen in simulation says so, and no simulated payment counts in the "live" numbers. The public demo server is allowlisted and pays for real on testnet.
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

## 한국어 요약

**Wardpay는 가짜 청구서에 돈을 보내지 않는 결제 에이전트입니다.**

- 판매자는 자기 지갑으로 HSK Chain의 공개 레지스트리에 수취 주소를 한 번 등록합니다. 주소를 바꾸려면 72시간 동안 공개적으로 기다려야 합니다.
- 판매자의 청구 에이전트가 서명한 청구서가 들어오면, Wardpay는 고정된 10가지 규칙(R1–R10)으로 검사하고, 레지스트리에 등록된 주소로만 HSP를 통해 결제합니다.
- 청구 에이전트의 키가 도난당해도 "새 계좌로 보내 주세요" 같은 청구서는 거절됩니다(R1). HSP가 준비한 서명 데이터도 서명 전에 한 항목씩 대조합니다(R9).
- 돈이 어디로 갈지는 어떤 AI 모델도 정하지 않습니다. 규칙 하나라도 거절하면 결제되지 않습니다.
- 데모: [185-7-81-139.sslip.io](https://185-7-81-139.sslip.io) (지갑 없이 1분). HSP Agentic Payment를 통한 실결제(이더리움 Sepolia의 테스트 USDC)는 온체인에서 확인했습니다.
- 테스트넷 전용이며, 제3자 보안 감사는 받지 않았습니다.

## 中文摘要

**Wardpay 是一个只向供应商登记地址付款的支付代理。**

- 供应商用自己的钱包，在 HSK Chain 的公开登记合约中登记一次收款地址。任何修改都要公开等待 72 小时。
- 供应商的计费代理签名的账单到达后，Wardpay 用 10 条固定规则（R1–R10）检查，并且只通过 HSP 向登记的地址付款。
- 即使计费代理的密钥被盗，“请付到新账户”的账单也会被拒绝（R1）。签名前还会逐项核对 HSP 准备的支付数据（R9）。
- 付款去向不由任何 AI 模型决定。任何一条规则拒绝，就不会付款。
- 演示：[185-7-81-139.sslip.io](https://185-7-81-139.sslip.io)（无需钱包，一分钟）。通过 HSP Agentic Payment 的真实付款（以太坊 Sepolia 测试 USDC）已在链上确认。
- 仅限测试网，尚未经过第三方安全审计。
