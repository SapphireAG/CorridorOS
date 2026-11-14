# CorridorOS

Hackathon prototype for the Drunix Hackathon in collaboration with Citi (challenge CHL-7007, team BigYahus).
Hackathon window: 7 Sep 2026 to 4 Dec 2026. Deliverable: a working demo plus a 15-minute pitch.

## What this is

CorridorOS is an orchestration layer for MSME export payments. One export invoice becomes one workflow:

    Invoice -> Compliance -> Route selection -> FX quote -> Settlement -> INR payout -> Reconciliation -> Audit record

For every payment it compares two routes and picks the better one:

1. **Correspondent route** (simulated): SWIFT-style bank hops with cut-offs, holidays, intermediary deductions and bank FX spread.
2. **Tokenized route** (real chaincode): tSGD and tINR tokenized deposits swapped atomically (PvP) on a DRUNIX permissioned network.

The `RouteAdapter` interface must make a third route cheap to add. Stretch goal: an "aggregator collection account" route (licensed PA-CB style, simulated, hard cap of Rs 25,00,000 per transaction as an eligibility rule). It strengthens the rail-neutral claim; do not start it before the two core routes and the demo work.

Context for realism: most Indian exports are invoiced in USD, so the correspondent simulator should support a USD-invoiced payment clearing through US correspondents (US cut-offs and holidays) as well as an SGD-invoiced one clearing in Singapore.

First corridor: Singapore -> India (SGD -> INR). Reference invoice: Rs 8,00,000.

## Who uses it and what for (utility)

CorridorOS is a **B2B web application** with three roles. It is not a consumer app, a mobile app or a browser extension: the users are finance staff and bank operations teams working at a desk, the data is tabular, and banks adopt through APIs.

| Role | Job to be done | What they must see |
|---|---|---|
| **Exporter** (owner or accountant at an MSME) | "Tell me how much INR I will get, when, and why, before I commit. Then prove it arrived." | Net INR landed and landing time per route, the recommended route with its reason, live status, short-payment alerts, downloadable realisation record |
| **Bank operations** (AD bank or buyer's bank) | "Approve compliance once, see what is in flight, handle exceptions." | Compliance queue with attestations, in-flight settlements, liquidity and limits, exceptions and fallbacks |
| **Auditor / regulator** (read only) | "Verify any payment end to end without calling three banks." | Search by invoice, the full event chain, a button that recomputes the hash chain and checks it against the on-chain anchor |

The orchestrator is API-first. The dashboard is one client of the REST API; banks would integrate the same API directly.

## Frontend (build it around the three roles)

One Next.js web app, responsive down to tablet. A role switcher in the header (no real auth in the prototype; seeded demo users).

Exporter view (the demo's main path, build this first):

1. **Invoices**: list with status chips; "New invoice" (JSON upload or form) and a "Load demo scenario" menu.
2. **Invoice detail, compare step**: two route cards side by side. Each shows net INR landed (largest number on the card), landing date and time, all-in cost in bps, FX rate and spread vs mid, quote expiry countdown. A "Recommended" badge and the plain-language explanation above the cards. Profile selector: balanced, cheapest, fastest, most certain. An ineligible route is shown greyed out with its reason, never hidden.
3. **Invoice detail, timeline step**: the eight workflow steps as a vertical timeline that updates live over SSE, including fallback events.
4. **Invoice detail, settled step**: reconciliation result (expected vs received, deductions by bank) and the realisation record download.

Bank view: compliance queue, in-flight settlements table, liquidity panel, exceptions.

Auditor view: invoice search, event chain viewer, "Verify" button with a clear pass or fail result.

UI rules:

- Money is always shown with currency and Indian digit grouping for INR (Rs 8,00,000). Never show raw minor units.
- Every number that is simulated carries a small "simulated" label. A persistent banner says "Prototype on synthetic data".
- Time is shown in IST with the fixed demo clock visible in the header.
- Calm, bank-grade look: plenty of white space, one accent colour, no crypto imagery.
- The compare screen must be readable from the back of a room: it is the hero screenshot for the pitch and README.

## Hard rules (do not break these)

- **No real money, no crypto, no stablecoins.** All data is synthetic. Tokens are permissioned tokenized bank deposits.
- **No AI/LLM in the routing decision.** The optimizer is deterministic and must explain every decision in plain language.
- **Compliance is a hard gate.** A route that fails compliance is removed. It is never scored or outscored.
- **Money is integers.** Amounts are integer minor units (paise, cents) as `bigint`. FX rates are decimals (use `decimal.js`). Banker's rounding happens at exactly one place: `packages/core/src/money/convert.ts`. Never use JS `number` for money.
- **Never claim instant end-to-end settlement.** Bank processing windows for the INR payout are modelled and shown.
- **The correspondent route must be able to win.** At least one demo scenario and one test must show it winning.
- **Determinism.** No `Date.now()` or `Math.random()` in domain code. Inject a `Clock` and a seeded RNG.
- **Every workflow step is idempotent** and safe to retry (idempotency key = workflowId + step + attempt-independent hash).
- Private data (invoice line items, KYB documents, quotes) never goes on the shared ledger. Only hashes and token movements do.

## Tech stack

| Layer | Choice |
|---|---|
| Language | TypeScript (strict) everywhere, Node.js 20+ |
| Monorepo | pnpm workspaces |
| API / orchestrator | Fastify + Zod |
| Workflow | Event-sourced state machine, events in PostgreSQL |
| Ledger | DRUNIX (NPCI's Hyperledger Fabric fork, compatible with Fabric v2.5.x) via `@hyperledger/fabric-gateway` |
| Chaincode | TypeScript, `fabric-contract-api` |
| On-chain state DB | YugabyteDB if the local DRUNIX setup supports it; otherwise CouchDB/LevelDB for the demo |
| Frontend | Next.js (App Router) + Tailwind |
| Tests | Vitest; fixed clock; scenario tests |
| Deploy | Local docker compose for the demo; Falcon Helm charts on Kubernetes as a stretch goal |

## Repo layout

    apps/
      api/            Fastify server, workflow engine, REST + SSE endpoints
      web/            Next.js dashboard (route comparison, timeline, audit viewer)
    packages/
      core/           Pure domain logic. No I/O. Money, invoice, compliance rules, optimizer, reconciliation, audit hash chain
      routes/         Route adapters: correspondent simulator, tokenized (DRUNIX) adapter. Common RouteAdapter interface
      ledger/         Fabric Gateway client wrapper + an in-memory fake with the same interface
      scenarios/      Six seeded demo scenarios (JSON) + fixed-clock runner
    chaincode/
      corridor/       InvoiceRegistry, TokenizedDeposit, PvPSettlement, ComplianceAttestation, AuditAnchor
    network/          Local DRUNIX/Fabric network config (4 orgs), scripts, collections config
    docs/             Architecture notes, demo script, engineering guide

## Network design (4 organisations)

- `ADBankIN`  exporter's AD bank, issues tINR
- `BuyerBankSG`  buyer's bank, issues tSGD
- `FXProvider`  FX liquidity provider, quotes and provides liquidity
- `Auditor`  read-only regulator/auditor observer

Chaincode contracts:

- `InvoiceRegistry`: register invoice hash, reject duplicates across banks, track status.
- `TokenizedDeposit`: issuer-only mint/burn, allow-listed holders, transfer.
- `PvPSettlement`: lock rate + amounts, atomically swap tSGD for tINR. Both legs or neither. Checks membership, limits and liquidity first.
- `ComplianceAttestation`: each bank writes an attestation hash; documents stay in private data collections.
- `AuditAnchor`: stores the signed head of the off-chain hash-chained event log.

## Key interfaces (build these first)

    interface RouteAdapter {
      id: 'correspondent' | 'tokenized';
      eligibility(ctx): Promise<{ eligible: boolean; reasons: string[] }>;
      quote(ctx): Promise<Quote>;            // fees, fxRate, spreadBps vs mid, netInrMinor, etaAt, expiresAt
      settle(quote, ctx): Promise<SettlementResult>;
    }

    type Profile = 'balanced' | 'cheapest' | 'fastest' | 'most_certain';

    optimize(quotes: Quote[], profile: Profile): Decision   // ranked list + plain-language explanation

Workflow states: `INVOICE_RECEIVED -> COMPLIANCE_PASSED|COMPLIANCE_FAILED -> QUOTED -> ROUTE_SELECTED -> SETTLING -> SETTLED|FALLBACK_REQUOTE -> PAID_OUT -> RECONCILED -> AUDITED`.

Fallback: if tokenized settlement fails before finality, re-quote and settle on the correspondent route automatically.

## Build order

Work in this order. Each phase should end with passing tests and a commit.

1. **Scaffold**: pnpm monorepo, tsconfig strict, eslint, vitest, docker compose with Postgres.
2. **core**: money + conversion, invoice schema (Zod) + hashing, compliance rules engine (exporter KYB with IEC/GSTIN/PAN format checks, buyer KYB, sanctions list, HS-code restrictions, purpose-code assignment, realisation deadline), optimizer with explanations, reconciliation (short payment detection, deducting bank, partial and multi-invoice), hash-chained audit log.
3. **routes/correspondent**: simulator with configurable hops, IN + SG holiday calendars, cut-offs, intermediary deductions, bank FX spread, simplified ISO 20022 (pacs.008-like) messages.
4. **ledger fake + routes/tokenized**: in-memory ledger implementing the same interface as the Fabric client, so the whole workflow runs without a network.
5. **api**: event-sourced workflow engine, endpoints, SSE stream for the live timeline.
6. **scenarios**: six scenarios with fixed clock. Suggested set: (a) tokenized wins on Friday evening, (b) correspondent wins on a small mid-week invoice, (c) compliance fail removes a route, (d) tokenized fails mid-settlement and falls back, (e) short payment caught by reconciliation, (f) duplicate invoice blocked by the registry.
7. **chaincode**: the five contracts with unit tests against mocked stubs.
8. **network**: bring up the 4-org network, deploy chaincode, swap the fake ledger for the real Gateway client behind a `LEDGER=fake|drunix` env flag.
9. **web**: exporter view first (invoices, compare, timeline, settled), then auditor verify, then bank view. See "Frontend" above.
10. **Demo hardening**: one-command start (`pnpm demo`), reset script, recorded fallback video.

## What Claude should and should not do

Claude can do, end to end: phases 1 to 7 and 9, all tests, the scenario data, docs, and the demo script.

Needs a human in the loop:

- **Phase 8, DRUNIX network bring-up.** DRUNIX was released in June 2026. Do not assume its tooling from memory. Read the DRUNIX and Falcon repositories and docs first, and ask the user for the repo URLs if they are not in `docs/`. If KeyDB transient store, YugabyteDB state or Lite Peers are not straightforward locally, say so and fall back to a plain Fabric v2.5 test network with the same chaincode (it is compatible). Keep the fake ledger working at all times so the demo never depends on the network.
- **Real-world numbers.** Fees, FX spreads and holiday calendars are illustrative seed data. Label them as such in the UI. Do not invent statistics for the pitch.
- **Anything regulatory.** Do not state that a flow is RBI/FEMA-approved. Outputs are "simulated e-BRC/FIRA-style records".

## Commands (keep these working)

    pnpm install
    pnpm test                 # all unit + scenario tests
    pnpm dev                  # api + web against the fake ledger
    pnpm demo                 # seeded demo with fixed clock
    pnpm network:up           # local DRUNIX/Fabric network + chaincode deploy
    LEDGER=drunix pnpm dev    # same app against the real network

## Conventions

- Domain code in `packages/core` is pure: no network, no DB, no clock, no randomness.
- Validate every external input with Zod at the boundary; infer types from schemas.
- Errors are typed results (`{ ok: false, code, message }`) in domain code, not thrown strings.
- Every optimizer decision returns `explanation: string[]`, e.g. "Tokenized lands Rs 1,240 more and 3 days sooner; correspondent missed the Friday cut-off."
- Tests first for money, optimizer and reconciliation. A change to rounding or ranking needs a test that fails before it.
- Small commits, conventional commit messages. Do not commit `.env`, crypto material or generated network artifacts.

## Rezoomex (optional hackathon resource)

The organisers offer optional access to Rezoomex, an agent-based product development platform with its own MCP server (connects to Claude, Atlassian, Miro). Using it has no bearing on judging. If the team connects its MCP server, use it only for discovery artifacts (outcome card, user stories, acceptance criteria) and store the results in `docs/`. This file stays the source of truth for architecture and rules.

## The repo is a deliverable (judges will open it)

The GitHub link is submitted with the pitch, so the repo must read as a presentable MVP:

- `README.md` at the root: one-paragraph pitch, architecture diagram (Mermaid), a screenshot or GIF of the dashboard, quick start that works in under 5 minutes with the fake ledger, the six scenarios, and an honest "what is simulated vs real" table.
- A fresh clone must pass `pnpm install && pnpm test && pnpm demo` with no network and no secrets.
- CI (GitHub Actions): lint, typecheck, tests on every push. Keep the badge green.
- `docs/DEMO.md`: the exact click path for the live demo and the fallback video link.
- `LICENSE` (ask the user which), `.env.example`, no committed secrets or generated crypto material.
- Tidy history: meaningful commits, no "wip" dumps on `main`.
- Prefer a smaller scope that works end to end over a wide scope that half works. If time runs short, cut in this order: Falcon/Kubernetes, YugabyteDB, PDF invoice extraction, multi-invoice reconciliation. Never cut: optimizer explanations, fallback, audit verification, the scenario where the correspondent route wins.

## Metrics the demo must show

- All-in cost in basis points, per route
- Time until INR lands, per route
- Share of short payments caught by reconciliation
- Audit records independently verified
