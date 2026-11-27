# How AI was used to build Wardpay

Wardpay was built by one developer working with **Claude Code** (Anthropic's coding agent) in a cloud session, during the HSK Chain Horizon Hackathon. This file says plainly who did what, so judges and users can weigh the work.

## The split

**The developer decided:**

- to enter Track 2 (Agent Payments & A2A Settlement) and to build this idea, chosen from three researched candidates;
- the name, after rejecting the first one because it collided with an existing product;
- the working rules: test before done, no secrets in the repo, ask before anything outside it;
- the hosting (their own VPS), the GitHub repository, test wallets and funds, and every push and deploy.

**Claude Code did, under those rules:**

- **Research and feasibility.**
  - Read the event rules and HSP's public API docs.
  - Checked the HSK testnet and mainnet RPCs, the test USDC contract and the Cancun opcodes with live read-only calls.
  - Found that HSP refuses non-allowlisted IPs (HTTP 403 from the session's machine). That changed the plan to one fixed-IP server.
  - Used HSP's tool schemas recorded by another team (MIT licence kept) to build a mock that rejects calls the real server would reject.
- **Contract.** Wrote `PayeeRegistry.sol` and 15 Hardhat tests: the waiting period by time travel, cancel, restart, the agent's lack of power, and an end-to-end read through the shared reader.
- **Rules and HSP flow.** Wrote the EIP-712 terms, rules R1–R10, the R9 check of HSP's typed data, the HSP MCP client and flow, and 64 tests for them.
- **App and agents.** Wrote the Next.js app (service layer with 13 tests), the vendor agent (CLI and MCP server, 5 tests) and the deploy kit.
- **Live testing.**
  - Ran the production build against a local chain with chain ID 133.
  - Sent every attack through the real intake.
  - Drove the browser with Playwright and a scripted wallet through a full signed payment, at desktop and phone widths.
  - This testing found and fixed a bug: the payment status stopped updating after signing.

## How the AI's work was checked

- Nothing counted as done without evidence: tests, live calls, screenshots. Failures are kept in the project's evidence log.
- Every commit passed `pnpm check` (lint, types, all tests, production build) first.
- Claims in the README were checked against the code and test output.
- The developer reviewed each milestone and set the direction.

## What AI did not do

- It held no keys of value. Test keys were generated for local runs only and never printed, and the demo keys on the server are written straight into its env file by a script.
- It never saw production secrets: HSP Agentic Payment needs none, and the admin token is generated on the server.
- It did not deploy, push or post anything without the developer.
