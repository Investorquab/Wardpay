# Wardpay vendor agent

The billing agent for businesses that **send** bills to companies that pay through Wardpay. It runs on the vendor's own computer or server, signs each invoice with the vendor's billing-agent key, and sends it to the customer's Wardpay. The answer comes back straight away: **Accepted**, or **Refused** with the rule it broke.

It can't choose where the money goes. It reads the payout address the vendor registered in the payee registry on HSK Chain, so a stolen agent key can't redirect payments: Wardpay refuses any invoice that asks for another address (rule R1).

Use it two ways:

- **Command line:** `wardpay-vendor send --invoice INV-42 --amount 120.00 --to night-owl-bakery-54c1bc`
- **As an MCP server**, so an AI assistant such as Claude can bill customers for you: "Bill Night Owl Bakery $120 for November hosting."

## Contents

- [What you need](#what-you-need)
- [Set up, step by step](#set-up-step-by-step)
- [Send a bill](#send-a-bill)
- [Use it from Claude or another MCP client](#use-it-from-claude-or-another-mcp-client)
- [Commands](#commands)
- [Settings](#settings)
- [What the answers mean](#what-the-answers-mean)
- [Security](#security)
- [Troubleshooting](#troubleshooting)

## What you need

- **Node.js 22** or newer, and **pnpm** (`npm install -g pnpm`).
- **A wallet you control** (MetaMask, Rabby, OKX Wallet…). This is your **owner wallet**: it registers you and is the only thing that can change where you get paid. On testnet it needs a little test HSK for gas, from [faucet.hsk.xyz](https://faucet.hsk.xyz).
- **Your customer's Wardpay address** (for example `https://185-7-81-139.sslip.io`, the public demo) and **their payer ID**, shown at the top of their "Pay bills" page.

## Set up, step by step

**1. Get the code and build the agent.**

```bash
git clone https://github.com/Investorquab/Wardpay.git
```

```bash
cd Wardpay
```

```bash
pnpm install
```

```bash
pnpm -F @wardpay/vendor-agent build
```

**2. Make a folder for your agent and create its key.** Use your owner wallet's address and your customer's Wardpay address:

```bash
mkdir my-billing-agent
```

```bash
cd my-billing-agent
```

```bash
node ../apps/vendor-agent/dist/cli.js init --url https://185-7-81-139.sslip.io --owner 0xYourOwnerWallet --to their-payer-id
```

This writes a private `.env` file in that folder with a **new billing-agent key** (never shown on screen) and prints the agent's **address**:

```
Created a new billing-agent key in …/my-billing-agent/.env (private, not shown).

Your billing agent's address: 0x8c26…9750
```

**3. Register on the "Get paid" page.** Open the customer's Wardpay, go to **Get paid**, connect your **owner wallet**, and fill in:

- **Business name**: what customers will see.
- **Payout address**: where you want the USDC to arrive.
- **Billing agent address**: the address `init` printed.

It's one transaction. Changing your payout address later waits 72 hours in public before it counts.

**4. Give the customer your owner address.** They approve you once under **Pay bills → Vendors and team**, with the most you may bill per invoice. Until they do, your bills are refused under R10.

**5. Check everything.**

```bash
node ../apps/vendor-agent/dist/cli.js status
```

```
✓ Wardpay at https://185-7-81-139.sslip.io answers
✓ Registered as "Night Shift Design Co."
✓ This agent (0x8c26…9750) is your registered billing agent
✓ You get paid at 0xC3da…FcB2 on chain 11155111
✓ Bills go to customer "night-owl-bakery-54c1bc" (WARDPAY_CUSTOMER)

Ready to send invoices.
```

Any line with ✗ says what to fix.

Tip: to type `wardpay-vendor` instead of the full path, add an alias. In PowerShell: `function wardpay-vendor { node C:\path\to\Wardpay\apps\vendor-agent\dist\cli.js @args }`. In bash: `alias wardpay-vendor="node /path/to/Wardpay/apps/vendor-agent/dist/cli.js"`.

## Send a bill

```bash
wardpay-vendor send --invoice NSD-001 --amount 42.50 --memo "Logo design, November"
```

```
Accepted: NSD-001 is ready to be paid (id ebbc9bf6-5df9-4097-b97c-9db5b3f6f03a).
```

Follow it with the id Wardpay returned:

```bash
wardpay-vendor check ebbc9bf6-5df9-4097-b97c-9db5b3f6f03a
```

`status` in the answer moves from `ready` to `paying` to `paid`, with the HSP payment request and the transaction hash once paid.

To bill a different customer on the same Wardpay, add `--to <their payer ID>`.

## Use it from Claude or another MCP client

The same agent runs as an MCP server over stdio with three tools:

| Tool            | What it does                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `check_setup`   | Runs the same checks as `status`                                                                                                |
| `send_invoice`  | `invoiceId`, `amountUsd`, `memo`, optional `expiresInDays` and `customer` (payer ID). Returns Accepted or Refused with the rule |
| `check_invoice` | `id` from `send_invoice`. Returns where the invoice stands                                                                      |

Add it to Claude Code, from your agent folder (it reads the `.env` there):

```bash
claude mcp add wardpay-vendor -e WARDPAY_VENDOR_ENV=/absolute/path/my-billing-agent/.env -- node /absolute/path/Wardpay/apps/vendor-agent/dist/mcp.js
```

Then ask: "Check my Wardpay setup", or "Send Night Owl Bakery invoice NSD-002 for $120, November hosting."

For Claude Desktop or another client, use the same command and `WARDPAY_VENDOR_ENV` in its MCP settings.

## Commands

| Command  | What it does                                                                                                              |
| -------- | ------------------------------------------------------------------------------------------------------------------------- |
| `init`   | `--url`, `--owner`, optional `--to`. Writes `.env` with a new agent key (kept if one exists) and prints the agent address |
| `status` | Checks the server, your registration, your agent key and your payout. Exit code 0 when ready                              |
| `send`   | `--invoice`, `--amount`, optional `--memo`, `--to`, `--days` (expiry, default 14)                                         |
| `check`  | `<id>`: where an invoice stands                                                                                           |

All commands read `.env` in the current folder, or the file in `--env` / `WARDPAY_VENDOR_ENV`.

`--pay-to-override <address>` exists only to test a customer's defences: it asks to be paid somewhere other than the registered address, and Wardpay refuses it (R1).

## Settings

| Variable           | Meaning                                                      |
| ------------------ | ------------------------------------------------------------ |
| `WARDPAY_URL`      | Your customer's Wardpay address                              |
| `VENDOR_OWNER`     | Your owner wallet address (public)                           |
| `VENDOR_AGENT_KEY` | The billing-agent private key. **Secret.** Written by `init` |
| `WARDPAY_CUSTOMER` | The customer's payer ID. Empty: the server's own company     |

## What the answers mean

| Answer             | Meaning                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------ |
| Accepted           | Every check passed. The customer can pay it                                                |
| Refused (R1–R4)    | The payout address, chain or token isn't your registered one, or a change is still waiting |
| Refused (R5)       | That invoice number was already sent to this customer                                      |
| Refused (R6)       | Over the limit the customer set for you                                                    |
| Refused (R7)       | Expired, or dated in the future                                                            |
| Refused (R8)       | Signed by a key that isn't your owner or registered agent                                  |
| Refused (R10)      | The customer hasn't approved you yet                                                       |
| Not accepted (404) | No company with that payer ID uses this Wardpay                                            |

Refused invoices are kept on the customer's side as evidence and can never be paid.

## Security

- **Keep `.env` private.** It holds the agent key. `init` writes it readable by you only. Never commit it or paste it anywhere.
- **The agent key can't move money or change your payout.** If it leaks, the worst it can do is send invoices that still pay _you_. Replace it on the "Get paid" page with "Replace agent", then run `init` in a new folder.
- **The owner wallet is the important one.** It can propose a new payout address; that change waits 72 hours in public, and you can cancel it. Don't use the owner wallet's key as the agent key.

## Troubleshooting

- **"does not answer"**: check `WARDPAY_URL`, including `https://`.
- **"not registered"**: register on the customer's **Get paid** page with your owner wallet, using the agent address from `init`.
- **"not your registered billing agent"**: you registered a different agent address. Use "Replace agent" on the Get paid page, or run from the folder whose `.env` matches.
- **"no payout address for this customer's chain"**: the customer pays on a chain you didn't register. Propose a payout for it on the Get paid page; it counts after 72 hours.
- **Refused (R10)**: ask the customer to approve your owner address under **Vendors and team**.
