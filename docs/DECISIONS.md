# CorridorOS decision log

This file records the decisions the team has taken on CorridorOS, and the ones still open. The project brief
([CLAUDE.md](../CLAUDE.md)) holds the hard rules and the original scope; this log lists each rule and every later
choice as one entry. Each entry says what was decided, why, and where it lives in the code or docs. Dates come
from the commit history (all work so far landed between 15 and 16 Nov 2026). Entries are numbered `D-NN` and
open questions `Q-NN`.

## Decisions taken

### Scope and product

| ID | Decision | Why | Where |
|---|---|---|---|
| D-01 | CorridorOS is a B2B web application with three roles: exporter, bank operations, auditor (read only). Not a consumer app, mobile app or extension. | The users are finance staff and bank operations teams at a desk, the data is tabular, and banks adopt through APIs. | CLAUDE.md "Who uses it"; README |
| D-02 | The orchestrator is API-first. The dashboard is one client of the REST API. | Banks would integrate the same API directly. | CLAUDE.md; `apps/api` |
| D-03 | One workflow per invoice: Invoice, Compliance, Route selection, FX quote, Settlement, INR payout, Reconciliation, Audit record. | One end-to-end path that a judge can follow in one demo. | CLAUDE.md; ARCHITECTURE.md section 1 |
| D-04 | Two routes are compared for every payment: a simulated correspondent route and a tokenized PvP route on DRUNIX. | The pitch is the comparison, with the better route picked and explained. | CLAUDE.md; ARCHITECTURE.md section 2 |
| D-05 | The first corridor is Singapore to India (SGD to INR), reference invoice Rs 8,00,000. The correspondent simulator also supports a USD-invoiced payment through US correspondents. | Most Indian exports are invoiced in USD, so the simulator needs US cut-offs and holidays too. | CLAUDE.md; `packages/routes/src/calendars.ts`; DATA.md section 5 |
| D-06 | Rails sit behind a `RouteAdapter` interface; the optimizer only sees quotes. A third rail means one new adapter and one new id in the `RouteId` union. | Keeps the orchestrator rail-neutral and a third route cheap. | CLAUDE.md "Key interfaces"; ARCHITECTURE.md section 2 |
| D-07 | The "aggregator collection account" route (PA-CB style, Rs 25,00,000 cap) is a stretch goal, not started before the two core routes and the demo work. | It strengthens the rail-neutral claim but is not needed for the core demo. See D-73. | CLAUDE.md "What this is" |
| D-08 | Scope cuts, if time runs short, go in this order: Falcon/Kubernetes, YugabyteDB, PDF invoice extraction, multi-invoice reconciliation. Never cut: optimizer explanations, fallback, audit verification, the scenario where the correspondent route wins. | A smaller scope that works end to end beats a wide scope that half works. | CLAUDE.md "The repo is a deliverable" |
| D-09 | Outputs are "simulated e-BRC/FIRA-style records". The project never states that a flow is RBI/FEMA-approved. | Regulatory claims are not the team's to make. | CLAUDE.md; DATA.md section 4; ARCHITECTURE.md section 8 |

### Hard rules

| ID | Decision | Why | Where |
|---|---|---|---|
| D-10 | No real money, no crypto, no stablecoins. All data is synthetic. Tokens are permissioned tokenized bank deposits. | A tINR token is a claim on ADBankIN, like a deposit balance. | CLAUDE.md; DATA.md section 3; ARCHITECTURE.md section 4 |
| D-11 | Money is integer minor units (paise, cents) as `bigint`. FX rates are `decimal.js` decimals. JS `number` is never used for money. On-chain amounts are decimal strings parsed to `bigint`. | Floats lose paise. | `packages/core/src/money`; DATA.md section 1; ARCHITECTURE.md section 4 |
| D-12 | Banker's rounding happens in exactly one place: `packages/core/src/money/convert.ts`. | One place to test and audit. | `packages/core/src/money/convert.ts` |
| D-13 | The optimizer is deterministic with no AI or LLM in the routing decision. Every decision returns `explanation: string[]` in plain language. | Decisions must be reproducible and explainable to an exporter and an auditor. | CLAUDE.md; `packages/core/src/optimizer/optimize.ts` |
| D-14 | Compliance is a hard gate. A route that fails compliance is removed before scoring and never outscored. It is shown greyed out with its reason, never hidden. The gate runs off-chain and again on-chain inside the PvP contract. | A failed check cannot be traded against cost. | CLAUDE.md; ARCHITECTURE.md sections 1 and 2 |
| D-15 | Determinism: no `Date.now()` or `Math.random()` in domain code. A `Clock` and a seeded RNG are injected. On-chain time is the transaction timestamp. | Scenario tests and the demo must reproduce exactly; endorsing peers must agree. | CLAUDE.md; ARCHITECTURE.md section 4 |
| D-16 | Every workflow step is idempotent and safe to retry. | Retries must not double-settle. | CLAUDE.md; `apps/api/src/workflow` |
| D-17 | Private data (line items, KYB documents, quotes) never goes on the shared ledger. Only hashes and token movements do. Holders are pseudonymous ids (`p_` + sha256 of IEC or buyer id), not names. | Banks will not share documents; the ledger is shared by four orgs. | CLAUDE.md; ARCHITECTURE.md section 3 |
| D-18 | The project never claims instant end-to-end settlement. INR payout follows modelled ADBankIN windows (09:30 to 17:30 IST, 30-minute slots). | The ledger runs 24/7 but crediting the exporter's account is still a bank process. | CLAUDE.md; DATA.md section 3 |
| D-19 | The correspondent route must be able to win. Scenario b shows it, and a test covers it. | A comparison where one side always wins is not a comparison. | CLAUDE.md; DATA.md sections 2 and 3 |
| D-20 | Domain code returns typed results (`{ ok: false, code, message }`), not thrown strings. External input is validated with Zod at the boundary. | Predictable error handling at every boundary. | CLAUDE.md "Conventions" |

### Tech stack and tooling

| ID | Decision | Why | Where |
|---|---|---|---|
| D-21 | TypeScript (strict) everywhere, pnpm workspaces, Fastify + Zod for the API, Next.js (App Router) + Tailwind for the web app, Vitest for tests. | Stack fixed in the brief. | CLAUDE.md "Tech stack"; `package.json` |
| D-22 | Node `>=20.19`, with 22 recommended. | Current Tailwind and Fastify tooling `require()` ES modules, which Node 20 only supports from 20.19. Node 20 reached end of life in April 2026. | `package.json` `engines`; PLAN.md (moved here); README quick start |
| D-23 | pnpm is pinned to 9.15.4 through `packageManager`. | Same package manager version on every machine and in CI. | `package.json` |
| D-24 | CI runs lint, typecheck and tests on every push and pull request, on Node 22 with `pnpm install --frozen-lockfile`. | Keeps the badge green and proves a fresh clone passes. | `.github/workflows/ci.yml` |
| D-25 | Workflow events can be stored in PostgreSQL (`DATABASE_URL`). Without it the event store is in memory. A `docker-compose.yml` provides Postgres 16. | A fresh clone runs `pnpm test` and `pnpm demo` with no Docker and no secrets. | `docker-compose.yml`; README quick start |
| D-26 | Local development uses a project-local `.venv` in which nodeenv supplies Node 22 and pnpm 9.15.4. | User requirement for an isolated project environment. `.venv` is gitignored and CI is unchanged. | `.gitignore`; `.github/workflows/ci.yml` |
| D-27 | `pnpm demo` starts the API and web app with scenario a loaded (`DEMO_SCENARIO=a-friday-evening`). The Reset demo action replays the six scenarios. | One-command start for the live demo. | `package.json` scripts; README |
| D-28 | Commits are small and use conventional commit messages. `.env`, crypto material and generated network artifacts are not committed. | Judges will read the history. | CLAUDE.md "Conventions" |

### Domain and optimizer

| ID | Decision | Why | Where |
|---|---|---|---|
| D-29 | The balanced profile is the mean of net and worst-case INR, minus the cost of waiting at 12% p.a. (illustrative). Profiles are balanced, cheapest, fastest and most_certain. | Every trade-off can be explained in rupees, and the carry cost is visible in the decision policy. | `packages/core/src/optimizer/optimize.ts` (`DEFAULT_POLICY`); DATA.md section 6; CLAUDE.md |
| D-30 | Both routes use the same FX mid rate, so the comparison stays fair whatever the level is. | Differences come from spreads, fees and timing only. | DATA.md section 1 |
| D-31 | The correspondent AD bank spread is 75 bps (SGD) and 100 bps (USD), deliberately not higher. Intermediary deductions come from the principal. | A wider spread, such as the 180 bps in the earlier prototype, would stop the correspondent route from ever winning (D-19). | DATA.md section 2; `packages/routes/src/correspondent/simulator.ts` |
| D-32 | The tokenized route has a tighter spread (30 bps) but a fixed SGD 25 network and liquidity fee. | The fixed fee makes tokenized lose on small invoices, which is why correspondent wins scenario b. | DATA.md section 3; `packages/routes/src/tokenized/adapter.ts` |
| D-33 | A blocked route is never quoted. Order in `quoteAll()`: compliance gate, then eligibility, then quote. A route-scoped failure blocks only that route. | Implements the hard gate (D-14). | ARCHITECTURE.md section 2; `packages/routes` |
| D-34 | Reconciliation detects short, over, missing and wrong-reference payments and names the deducting bank. | The "short payments caught" metric needs attribution. | PLAN.md "Earlier prototype"; `packages/core` |
| D-35 | India is modelled as closed every Saturday, though banks close only on the 2nd and 4th. | A simplification that only makes the correspondent route slower; flagged in the code comment and cheap to fix. | DATA.md section 5 |

### Workflow and API

| ID | Decision | Why | Where |
|---|---|---|---|
| D-36 | The workflow is an event-sourced state machine: `INVOICE_RECEIVED`, `COMPLIANCE_PASSED` or `COMPLIANCE_FAILED`, `QUOTED`, `ROUTE_SELECTED`, `SETTLING`, `SETTLED` or `FALLBACK_REQUOTE`, `PAID_OUT`, `RECONCILED`, `AUDITED`. | Replayable history and a natural source for the live timeline. | CLAUDE.md; README; `apps/api/src/workflow` |
| D-37 | If tokenized settlement fails before finality, the engine records `FALLBACK_REQUOTE`, re-quotes and settles on the correspondent route automatically. Nothing was committed, because the PvP is atomic. | Fabric-style finality is deterministic: no commit means no movement on either leg. | ARCHITECTURE.md section 2; scenario d |
| D-38 | Every workflow ends in `AUDITED`, including duplicates, compliance failures and failed settlements. | The auditor can verify rejections as well as payments. | PLAN.md (moved here); `apps/api/src/workflow` |
| D-39 | Each seeded invoice is quoted at its own scenario instant. The header clock shows that instant on the invoice page. | Fixed clocks make the six scenarios reproducible, and the UI shows IST time. | `packages/scenarios`; `apps/web` |
| D-40 | The audit log is hash-chained off-chain. The chain head is anchored on the shared ledger through `AuditAnchor`. The auditor's Verify button recomputes the chain and checks it against the anchor read from the Auditor org's peer. | A tamper-evident log without putting events on the ledger. | ARCHITECTURE.md section 4 (AuditAnchor); `packages/core/src/audit` |
| D-41 | Six seeded scenarios: (a) tokenized wins on Friday evening, (b) correspondent wins a small mid-week invoice, (c) compliance failure removes a route, (d) tokenized fails mid-settlement and falls back, (e) short payment caught, (f) duplicate invoice blocked. | Covers the win, fallback, audit and compliance cases the brief requires. | CLAUDE.md build order; README; `packages/scenarios` |

### Ledger, chaincode and DRUNIX network

| ID | Decision | Why | Where |
|---|---|---|---|
| D-42 | Four organisations on one channel, `corridor-sg-in`: ADBankIN (issues tINR), BuyerBankSG (issues tSGD), FXProvider (liquidity), Auditor (read-only, never endorses). A second corridor would be a second channel. | Token supply of one corridor cannot leak into another. | ARCHITECTURE.md section 3; CLAUDE.md |
| D-43 | Five contracts ship in one chaincode package, `corridor`: InvoiceRegistry, TokenizedDeposit, PvPSettlement, ComplianceAttestation, AuditAnchor. | One deploy, one policy baseline, and PvP can check attestations and move tokens in one atomic transaction. | ARCHITECTURE.md section 4; `chaincode/corridor` |
| D-44 | The five contracts are plain functions over a `TxContext` with buffered writes. The in-memory ledger runs them, and the chaincode replays the same functions instead of re-implementing them. | One copy of every rule, so the fake can never drift from the real contracts. Parity is tested byte for byte. | ARCHITECTURE.md section 7 "How the chaincode runs the shared contracts"; `packages/ledger/src/contracts.ts`; `chaincode/corridor/src/stub-tx.ts` |
| D-45 | The chaincode has no decorators. `fabric-contract-api` infers each transaction from the method name and arity, and the build checks all 21. | Plain TypeScript with no `reflect-metadata` setup. | `chaincode/corridor` |
| D-46 | PvP terms go in the transient map. The chaincode refuses terms sent any other way and refuses extra fields in them. | Arguments are written into the block; terms must not be. | ARCHITECTURE.md section 4; `chaincode/corridor/src/corridor.ts` |
| D-47 | `execute` needs all three banks to endorse: key-level policy `AND` of ADBankIN, BuyerBankSG and FXProvider on `PVP~` keys, and issuer-peer policy on token balance keys. The chaincode default is a majority of the three banks, with the Auditor excluded. | The network enforces the rule, not only the client. A refused endorsement is the "fails before finality" case (scenario d). | ARCHITECTURE.md section 4 "Endorsement policies at a glance"; `chaincode/corridor/src/corridor.ts` (`keyPolicy`) |
| D-48 | The exporter has no ledger identity. ADBankIN acts as custodian and signs on the exporter's behalf. Prototype logins are a seeded role switcher. | MSMEs should not manage private keys, and a tokenized deposit is a bank liability anyway. | ARCHITECTURE.md section 5 |
| D-49 | `LEDGER=fake\|drunix` picks the ledger at start-up. The fake ledger must keep working at all times. | The demo never depends on the network being up, and tests run with no network. | CLAUDE.md "Phase 8"; ARCHITECTURE.md section 6 |
| D-50 | The local network is one peer per org on the DRUNIX images (`npcioss/drunix-*`), not the full DRUNIX topology. The Lite/Committing peer split, the vscc service and YugabyteDB are not used. | About 20 containers would not run comfortably on an 8 GB laptop; the network as configured uses about 750 MB. The code does not depend on topology. | ARCHITECTURE.md section 7 "Not used"; PLAN.md (moved here); `network/compose.yaml` |
| D-51 | The KeyDB transient store is off (`CORE_PEER_KVSTORE_ENABLED=false`). Private data waits in the peer's local transient store. | KeyDB failed to persist private data in this mode (`failed get min height`). | ARCHITECTURE.md section 7, finding 3 |
| D-52 | Chaincode runs as a service in `corridor-cc`. Peers never build or run chaincode containers. A chaincode change is `node network/network.mjs chaincode`. | No docker-in-docker under emulation. The peer image has no ccaas builder, so `network/builders/ccaas` supplies one. | ARCHITECTURE.md section 7; PLAN.md (moved here); `network/builders/ccaas` |
| D-53 | Every Fabric CLI step runs inside `hyperledger/fabric-tools:2.5` through `network/network.mjs`, and every step is idempotent. | The host needs no bash 4, Go or Fabric binaries. | ARCHITECTURE.md section 7 |
| D-54 | Each demo session writes its ledger ids under its own namespace on the persistent network, and seeding converges. A PvP deadline from the demo clock is moved to the same distance from real time before proposal. | Reset demo can replay the same invoices on a ledger that persists and runs on real time. | ARCHITECTURE.md section 7 "Three ways a real ledger differs"; `LedgerClientOptions.namespace` |
| D-55 | One Raft orderer for the local demo. A realistic deployment would have each bank run at least one Raft node. | One node is enough locally; no single institution should control ordering in production. | ARCHITECTURE.md section 3 |

### Frontend

| ID | Decision | Why | Where |
|---|---|---|---|
| D-56 | One Next.js app, responsive down to tablet, with a role switcher in the header and seeded demo users. | Prototype has no real auth. | CLAUDE.md "Frontend"; `apps/web` |
| D-57 | Exporter view was built first (invoices, compare, timeline, settled), then auditor Verify, then bank view. | The exporter path is the demo's main path. | CLAUDE.md build order; PLAN.md phase 9 |
| D-58 | The compare screen shows two route cards side by side, net INR as the largest number, a Recommended badge, a plain-language reason, and a profile selector. It is readable from the back of a room. | It is the hero screenshot for the pitch and README. | CLAUDE.md "Frontend" |
| D-59 | Money is shown with currency and Indian digit grouping (Rs 8,00,000), never as raw minor units. | Matches how Indian finance staff read numbers. | CLAUDE.md "UI rules" |
| D-60 | Every simulated number carries a "simulated" label. A persistent banner says "Prototype on synthetic data". Time is IST with the fixed demo clock in the header. | Honest labelling for judges. | CLAUDE.md "UI rules"; DATA.md |
| D-61 | Look and feel is calm and bank-grade: white space, one accent colour, no crypto imagery. | The audience is banks. | CLAUDE.md "UI rules" |

### Data and labelling

| ID | Decision | Why | Where |
|---|---|---|---|
| D-62 | All fees, FX spreads, mid rates (SGD/INR 64.85, USD/INR 84.10), cut-offs, limits and calendars are illustrative seed data, labelled "simulated". Each value lives in one place and is covered by tests so no number changes silently. | No bank quote or market statistic is claimed. | DATA.md; `packages/scenarios/src/seed.ts` |
| D-63 | Each seed value is classified as structural, order of magnitude, or demo design, and DATA.md says which. | Separates what the system really does from what was tuned for the demo. | DATA.md intro |
| D-64 | The pitch makes no market-wide statistics (average remittance cost, share of short payments, settlement times) unless a source is added to DATA.md first. | Do not invent statistics for the pitch. | DATA.md "What to say in the pitch"; CLAUDE.md |
| D-65 | Purpose codes (P0102, P0103) and the 9-month realisation period are labelled illustrative and unverified. The sanctions list (2 names) and HS restriction (prefix 9301) are synthetic. | Not confirmed against RBI documents. | DATA.md section 4 |
| D-66 | The correspondent route emits pacs.008-shaped messages. There is no SWIFT connection. | Simulated rail, shown honestly. | ARCHITECTURE.md section 8 |

### Earlier prototype (`~/Downloads/citiHack`, reviewed 15 Nov 2026)

| ID | Decision | Why | Where |
|---|---|---|---|
| D-67 | Not copied wholesale. It was built against an older spec (17 states, Sui ledger option, YAML config, Ed25519 bundle signing with an ephemeral key). | The current brief differs too much. | PLAN.md "Earlier prototype" |
| D-68 | Ported, rewritten on our types: reconciliation breaks (short, over, missing, wrong reference), the hash chain and tamper check, an append-only event store with idempotent appends, and the "every number has a source label" discipline. | Four ideas that fit the brief. | PLAN.md "Earlier prototype"; `packages/core`; DATA.md |
| D-69 | Dropped: its ledger (no issuer check, no registry, no attestations) and its signed bundle. | An ephemeral key proves nothing. The chain head is anchored on the shared ledger instead. | PLAN.md "Earlier prototype" |


### Decided on 30 Nov 2026 (the team)

| ID | Decision | Why | Where |
|---|---|---|---|
| D-70 | The repo is licensed under Apache-2.0. Decided 30 Nov 2026 by the team (was Q-01). | It matches DRUNIX and Hyperledger Fabric, and its explicit patent grant suits bank reviewers. | `LICENSE` |
| D-71 | The 21 pushed commits stay as they are. History is not rewritten and there is no force push. Existing commits keep their trailers; no co-author trailers on new commits. Decided 30 Nov 2026 by the team (was Q-02). | Rewriting a shared `main` with a force push would break teammates' clones. | Git history; commit and PR conventions |
| D-72 | The bank-ops "approve once" compliance review action (a review state for fuzzy sanctions hits) will be built after the deliverables, if time allows. Status: decided, scheduled after Q-03 and Q-04. Decided 30 Nov 2026 by the team (was Q-05). | It completes the bank view but is not needed for the core demo. | PLAN.md "Next steps" item 3 |
| D-73 | The stretch aggregator collection-account route (PA-CB, Rs 25,00,000 cap) is out of scope for this deadline. Decided 30 Nov 2026 by the team (was Q-06). Supersedes the open stretch status in D-07. | The `RouteAdapter` interface keeps it cheap to add later. | ARCHITECTURE.md section 2 |
| D-74 | Each change lands through a feature branch and a pull request into `main`. Decided 30 Nov 2026 by the team. | CI runs on each pull request and history stays tidy. | `.github/workflows/ci.yml` (runs on pull_request) |
| D-75 | Another team member records the README screenshot or GIF and the fallback video, and hosts them. Decided 30 Nov 2026 by the team (was Q-03). The README and `docs/DEMO.md` will link to them once available. | The brief needs both, and a named owner lets the click path and the recording proceed in parallel. | README.md and `docs/DEMO.md` (links to add) |

## Open decisions (to be made by the team)

| ID | Question | Options | Current default or recommendation | Status | Decision |
|---|---|---|---|---|---|
| Q-04 | What is the exact click path in `docs/DEMO.md`? | Scenario order and which role to show first | The brief says it is the exact live-demo click path plus the fallback video link. The file does not exist yet. | Open | — |

## How to add a decision

1. Append a row to the right table above with the next free `D-NN`, a one-sentence decision, the reason, and
   the file or section where it lives.
2. To close an open question, move its row from "Open decisions" into "Decisions taken" under a new `D-NN`.
   Add the date and who decided (use "the team" unless a named person decided), and write the answer in the
   row's "Decision" column or "Why" text.
3. If a decision replaces an earlier one, keep the old row and add "Superseded by D-NN" to its "Why" cell.
