# Wardpay internal security audit

**Internally audited, not by a third party.** This is the builder's own attack audit, done with an AI assistant before the hackathon submission.

|                |                                                                                                                                                                                                                                                                      |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Date           | 28 Nov 2026                                                                                                                                                                                                                                                          |
| Commit audited | `e022d0c` (start); fixes in `88693d3` … `839057e`                                                                                                                                                                                                                    |
| Scope          | The whole repository: `packages/core` (rules), `packages/hsp` (gateway flow), `apps/web` (server, API, pages), `apps/vendor-agent`, `contracts/PayeeRegistry.sol`, `deploy/`                                                                                         |
| Live targets   | None attacked. The public demo server and its HSP access were out of scope for active attacks (see [Not tested](#not-tested))                                                                                                                                        |
| Method         | Threat model → leak sweep of the tree, the full git history and the build output → attacks written as tests → fixes → re-attack and variant search → a second, independent review of the payment and sign-in code by a fresh reviewer that didn't see these findings |
| Result         | **8 findings: 2 High, 4 Medium, 1 Low, 1 Info. 7 fixed and re-verified; 1 (Info) needs the owner.**                                                                                                                                                                  |

## Summary

| ID  | Severity | What was wrong, and the impact                                                                                                                                                                                                                                                              | How it was exploited                                                                                                      | Fix                                                                                                                                                                                    | Re-verified                                                                                       |
| --- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| F-4 | **High** | Token decimals and the token's signing domain came from the gateway's own `get_chain_config`. A compromised or faulty gateway reporting 18 decimals for USDC (6) widened the invoice amount and the fee cap by 10^12, so R9 accepted a transfer authorization for the payer's whole balance | Test: a gateway wrapper rewrites `decimals` to 18; before the fix `startPayment` produced a signable transfer             | `1e34e09`: decimals, name and version are pinned per token in Wardpay (read from the contracts); any difference in HSP's description is refused before an order exists                 | `packages/hsp/test/flow.test.ts` "a gateway that lies about the token"                            |
| F-5 | **High** | Any error while finishing a payment put it back to "awaiting signature", including a lost reply after `submit_payment` had reached HSP. The payer could then pay again with a fresh authorization, and both could settle                                                                    | Test: HSP accepts the submit, then the reply times out; before the fix a second payment could be started and signed       | `2cab551`: only failures that certainly submitted nothing allow a retry. Otherwise the payment is "unknown", blocks new payments for that invoice, and HSP's own status settles it     | `apps/web/test/services.test.ts` "an HSP timeout after submitting" (one submission, settles once) |
| F-1 | Medium   | Two "start payment" requests at the same moment both created payments, and both could be finished: one invoice paid twice                                                                                                                                                                   | Test: `Promise.all` of two starts, then two signed finishes; HSP received two submissions                                 | `88693d3`: the finish step claims the payment atomically only if no other payment for the invoice is in flight or done, and abandons the rest once one is submitted                    | "one invoice is paid at most once" (HSP submission count is 1)                                    |
| F-8 | Medium   | In live mode, HSP's "safe" status alone marked an invoice paid even when the transfer wasn't on chain; one transaction hash could "prove" two payments; and a status call on an old failed payment reset a paid invoice to "to pay"                                                         | Tests: a live-mode gateway that (a) reports safe without a transfer, (b) reuses a hash, (c) reports an old payment failed | `839057e`: "paid" needs HSP's status and Wardpay's own on-chain check; a hash proves one payment; a failure only reopens an invoice nothing else is paying                             | "“paid” needs proof" (3 tests)                                                                    |
| F-6 | Medium   | The duplicate rule (R5) counted every stored invoice, including refused forgeries signed by any key. Anyone could post a vendor's next invoice number and make the vendor's real invoice a "replay"                                                                                         | Test: a stranger's forged INV-1044, then the vendor's real INV-1044 was refused R5                                        | `b584b6a`: only invoices whose signature passed R8 count as seen                                                                                                                       | "invoice numbers can’t be squatted"                                                               |
| F-7 | Medium   | `/api/terms` returned every check to anyone, so a caller without the vendor's key could learn which vendors a private company approved (R10) and binary-search each limit (R6), and fill its inbox with forgeries                                                                           | Test: a stranger's invoice to a private company returned the R10/R6 outcomes and was stored                               | `0834997`: for private companies, an invoice that fails the signature check is refused without being stored; callers who can't sign as the vendor only learn that the signature failed | "strangers can’t probe or flood a private company"                                                |
| F-2 | Low      | Rate limits keyed on the first `X-Forwarded-For` entry, which the client writes; a fake value per request bought a fresh limit. A table of over 10,000 entries reset everyone's limits                                                                                                      | Test: fake leading entries never hit the limit                                                                            | `1809e75`: the limiter uses the last entry (added by our reverse proxy) and drops idle entries instead of resetting all                                                                | "rate limits" test. Live after release: a 160-request burst from one address got 21 × 429         |
| F-3 | Info     | The public git history carries the author's personal email address on every commit                                                                                                                                                                                                          | Read from `git log`                                                                                                       | **Open: needs the owner.** Use a GitHub "noreply" address for future commits; rewriting history is optional and needs a force-push                                                     | —                                                                                                 |

All fixes have regression tests in the project's own test suites, and the full check (`pnpm check`: lint, types, 145 tests, build) passes after each one. The demo's eight test invoices and the browser flow (sign-in, company, vendor approval, payment, private inbox, cross-site refusal) were re-run after the fixes, and a real live payment settled after they were deployed ([tx](https://sepolia.etherscan.io/tx/0x894f1a9f95fdd90332cf3da254aa16b2d0534da2102fafef8f514aa103d5c93c): payment-safe, checked on chain, credited to the team).

## Threat model (short)

**Assets:** payers' funds (through their signatures), the correctness of where money goes, companies' private invoices and vendor lists, the session that lets a team act, the server's throwaway testnet keys, the honesty of the "paid" and live-payment numbers.

**Promises attacked:** money only goes to the vendor's registered address · a payout change waits 72 hours in public · no model decides payments · an invoice is paid once · HSP's prepared payment is checked before signing · a private company's invoices are visible only to its team · the payer pays no gas · "paid" means paid.

**Attackers:** anonymous visitor, a signed-in wallet that isn't on a company's team, a team member, a malicious vendor, someone holding a vendor's stolen agent key, a compromised or faulty payment gateway (HSP), a cross-site page using a victim's cookie, a judge reading the public repository.

## What was checked and held

- **Leaks:** working tree, all 38 commits of history and the build output: no secrets. Next.js preview keys live only in server-side build files; no source maps are served; `.env`, keys and databases were never tracked.
- **Where money goes:** the payout always comes from the registry; `isPayable` is asked again before paying; HSP's stored order and prepared transfer are checked against it; the signable transfer is rebuilt from checked fields only. A stolen agent key or a swapped address on the invoice is refused (R1), live and in tests.
- **On-chain confirmation:** a failed transaction, another token, another sender or recipient, one unit more or less, and a look-alike event are all refused (9 tests).
- **Registry contract:** only the owner proposes or cancels route changes; nobody can make a proposed address payable before the delay; duplicate and zero routes are refused; the agent key can't touch routes.
- **Sign-in:** single-use nonce bound to the address, this site's domain and URL, and the chain; the session token is random and stored only as a hash; HttpOnly, SameSite=Lax, Secure over HTTPS; expiry 12 hours.
- **Cross-site requests:** every write checks the Origin; a cross-site page can't set the forwarded-host header without a preflight the API never answers.
- **Access control:** every private-company route checks membership; a private company pays only from the signed-in team wallet.
- **Server:** the app runs as an unprivileged user; systemd makes the system and its own code read-only to it (only the data folder is writable); the throwaway wallet keys are in a root-only file the app can't read; Caddy sends HSTS, no-framing, nosniff and referrer headers; the app listens on localhost only.

## Accepted risks and design limits

- **Open demo company:** anyone can view and pay its invoices and start (and so abandon) a pending payment there. That's its purpose; private companies don't allow it.
- **Unguessable links:** one invoice (`/api/invoices/:id`) and one payment's status (`/api/pay/status`) can be read by anyone who has their random ID, which only the company's inbox and the sending vendor see. This is how the vendor agent's `check` works.
- **Team members are equal:** any team wallet can add or remove others, including the company's creator. Roles are future work.
- **Aggregate counts:** `/api/stats` (front page) counts invoices and payments across all companies, without any details.
- **First contact:** a payer approves a vendor by owner address received once out of band, like adding a bank payee. Wardpay can't stop a payer from being tricked at that step.
- **A stolen owner key** can propose a payout change; the vendor sees it in public and can cancel within 72 hours, but an attacker holding the owner key can also cancel the cancel. A guardian or multisig owner is future work.
- **Rate limits** assume the app sits behind the provided reverse proxy (it listens on localhost only).
- **An HSP "timeout" status** leaves the payment open and blocks a new one for that invoice until HSP settles it: safe for money, but it can need a manual look.

## Not tested

- **Active attacks on HSP's QA environment.** None were run.
- **The live demo server** was probed read-only, with the owner's permission (28 Nov 2026): `/.env`, `/.git/*`, the database and settings paths all return 404; HTTP redirects to HTTPS; HSTS, nosniff, no-framing, referrer and permissions headers are present; no source maps are served; CORS doesn't reflect foreign origins. Missing: a Content-Security-Policy, now added (`apps/web/next.config.ts`; no violations on any page). From the auditor's network the rate limit couldn't be observed (its outbound traffic uses several addresses); from the developer's computer, after the fixes were released, a 160-request burst got 21 × 429.
- Denial of service and load.
- Wallet software and browser extensions themselves.
- Smart-contract wallets (EIP-1271) for sign-in: not supported, so not tested.

## Re-run the audit's tests

```bash
pnpm install
```

```bash
pnpm check
```

The security tests are in `apps/web/test/services.test.ts` (describe blocks starting with "security:"), `apps/web/test/chain.test.ts`, `packages/hsp/test/flow.test.ts` ("a gateway that lies about the token") and `packages/core/test/prepared.test.ts`.
