# CorridorOS engineering guide

## 1. The architecture in one screen

The TypeScript monorepo has two applications, four reusable packages, and one chaincode workspace. Next.js is a client of the Fastify API. The API orchestrates a workflow using pure domain functions, route adapters, an event store, and a ledger client. The same contract functions back both ledger modes.

```mermaid
flowchart TB
    U[Exporter / Bank ops / Auditor] --> W[Next.js web app]
    W -->|REST and SSE through same-origin rewrite| A[Fastify API]
    A --> I[(Invoice documents in process memory)]
    A --> E[Workflow engine]
    A -->|Read-only quote preview| Q[Quote assembly and optimizer]
    E --> Q
    E -->|Append and read workflow events| S[(Memory or PostgreSQL events)]
    S -->|Local subscribers| A
    Q --> C[Core rules: money, compliance, time and scoring]
    Q --> R[RouteAdapter interface]
    E --> R
    R --> CB[Correspondent simulator]
    R --> T[Tokenized adapter]
    T --> L[LedgerClient]
    E -->|Registry status and audit anchor| L
    L --> IM[InMemoryLedger]
    L --> GW[FabricLedger over Gateway]
    IM --> CT[Shared contract functions]
    GW --> CC[Corridor chaincode on DRUNIX]
    CC --> CT
```

`packages/scenarios` assembles the demo environment, including the clock, market data, compliance reference data, seeded ledger, and adapter instances. Tests and the live API use that assembly. [Demo environment](../packages/scenarios/src/index.ts) · [Fastify startup](../apps/api/src/main.ts) · [Workspace manifest](../pnpm-workspace.yaml)

## 2. Where to open the code

| Directory | Start here | Responsibility |
| --- | --- | --- |
| `apps/web/app` | [Exporter invoice detail](../apps/web/app/exporter/invoices/%5Bid%5D/page.tsx) · [Bank](../apps/web/app/bank/page.tsx) · [Auditor](../apps/web/app/auditor/page.tsx) | Next.js App Router pages and server-side reads |
| `apps/web/components` | [CompareView](../apps/web/components/CompareView.tsx) · [InvoiceWorkflow](../apps/web/components/InvoiceWorkflow.tsx) · [AuditViewer](../apps/web/components/AuditViewer.tsx) | Profile selection, confirmation, live timeline, audit interaction |
| `apps/web/lib` | [API reader](../apps/web/lib/api.ts) · [Response types](../apps/web/lib/types.ts) · [Formatting](../apps/web/lib/format.ts) | Server REST calls, UI contract types, wire-to-display formatting |
| `apps/api/src` | [main.ts](../apps/api/src/main.ts) · [app.ts](../apps/api/src/app.ts) · [store.ts](../apps/api/src/store.ts) | Environment flags, REST and SSE routes, in-memory invoice catalog |
| `apps/api/src/workflow` | [engine.ts](../apps/api/src/workflow/engine.ts) · [states.ts](../apps/api/src/workflow/states.ts) · [store.ts](../apps/api/src/workflow/store.ts) · [pg-store.ts](../apps/api/src/workflow/pg-store.ts) | Workflow side effects, transition rules, event identity and persistence |
| `packages/core/src` | [Invoice](../packages/core/src/invoice/schema.ts) · [Compliance](../packages/core/src/compliance/engine.ts) · [Optimizer](../packages/core/src/optimizer/optimize.ts) · [Reconciliation](../packages/core/src/reconciliation/reconcile.ts) | Pure domain functions and common types |
| `packages/routes/src` | [Adapter contract](../packages/routes/src/adapter.ts) · [quoteAll](../packages/routes/src/quoteAll.ts) · [Correspondent](../packages/routes/src/correspondent/simulator.ts) · [Tokenized](../packages/routes/src/tokenized/adapter.ts) | Rail eligibility, pricing, settlement and payout |
| `packages/ledger/src` | [Client façade](../packages/ledger/src/client.ts) · [Contract rules](../packages/ledger/src/contracts.ts) · [In-memory](../packages/ledger/src/ledger.ts) · [Gateway](../packages/ledger/src/fabric.ts) | Ledger reads and writes, shared contract semantics, backend implementations |
| `packages/scenarios` | [Scenario composition](../packages/scenarios/src/index.ts) · [Seed](../packages/scenarios/src/seed.ts) · [Scenario A JSON](../packages/scenarios/data/a-friday-evening.json) | Synthetic inputs, reproducible clocks, fault injection, test runner |
| `chaincode/corridor` | [Contract wrappers](../chaincode/corridor/src/corridor.ts) · [Stub bridge](../chaincode/corridor/src/stub-tx.ts) | Fabric argument validation, transient inputs, key policies, shared logic execution |
| `network` | [Network command](../network/network.mjs) · [Compose](../network/compose.yaml) · [Channel config](../network/configtx.yaml) | Local DRUNIX topology, membership, deployment and smoke tests |

## 3. Trace one invoice from the browser

The exporter page lists six preloaded invoices plus any uploaded JSON invoices. Next.js redirects `/` to `/exporter`. The invoice detail page loads invoice, Balanced quotes, and the workflow log. Server components use `apps/web/lib/api.ts`. Browser `fetch` and `EventSource` requests use the `/api` rewrite from `next.config.ts` to reach Fastify without a separate browser origin.

```mermaid
sequenceDiagram
    actor E as Exporter
    participant W as Next.js page and client
    participant A as Fastify
    participant R as Context and route logic
    participant F as Workflow engine
    participant S as Event store
    participant L as Ledger client
    E->>W: Open invoice A
    W->>A: Read invoice, quotes, and workflow
    A->>R: Build invoice context at its as-of instant
    R->>L: Read network, holders, attestations and liquidity
    R-->>A: Eligible quotes and reasons
    A-->>W: Candidates and deterministic decision
    E->>W: Confirm via tokenized deposits
    W->>A: POST confirm with profile and route ID
    A->>F: Start runWorkflow
    A-->>W: 202 accepted
    W->>A: Read workflow, then open SSE
    A->>S: Subscribe and replay stored events
    F->>L: Register invoice fingerprint and execute selected rail
    F->>S: Append legal state transitions
    S-->>A: Publish appended event
    A-->>W: Stream workflow events by sequence
    F->>L: Anchor final event digest
    F->>S: Append AUDITED
    A-->>W: Stream end and close
```

- **Intake.** `POST /api/invoices` uses `InvoiceSchema` to parse JSON, require SGD or USD, and verify that quantity × unit price across line items equals the invoice total. A validated upload enters the in-memory `Store`. The schema parses amounts from strings to `bigint`. Compliance separately checks formats and business rules so the UI can show meaningful failures.
- **Identity.** `invoiceId` addresses the UI and invoice catalog. `workflowIdFor` derives a workflow ID from it. `invoiceHash` captures the commercial fingerprint, covering version, normalized invoice number, issue date, currency, amount, exporter IEC and buyer ID. A and F are distinct UI records with the same fingerprint. `quoteId` is derived from route, invoice ID and quote instant. The tokenized adapter derives a settlement ID from that quote ID. DRUNIX demo sessions namespace ledger-written invoice hashes and workflow and settlement IDs.
- **Preview.** `GET /quotes` builds a `RouteContext` with invoice, time, seeded market rates, compliance result, and token-network view. `quoteAll` uses the compliance gate before rail eligibility and pricing. `optimize` ranks the remaining candidates and explains its choice. The preview leaves the workflow log empty.
- **Seeded demo confirmation.** `POST /confirm` takes a profile and optional route ID. The engine registers the fingerprint, evaluates compliance again, and builds fresh candidates for the invoice’s stored `asOf`. An eligible override takes precedence. An ineligible override leaves the current recommendation available for selection.
- **Buyer request.** `POST /payment-request` binds an eligible quote to the invoice fingerprint, buyer, debit, rail, and expiry. Approval consumes the link within the invoice’s serialized action queue, rechecks the quote, and starts the workflow with a `BUYER_AUTHORIZED` event. Uploaded invoices and fixtures that enter this flow require approval. The engine checks the authorized quote before settling and uses its selected rail. [Request store and binding](../apps/api/src/payment-requests.ts)
- **Live state.** `InvoiceWorkflow` reads the initial events, subscribes to `workflow` SSE messages, deduplicates by `seq`, and shows the settled panel once `RECONCILED` appears. The API emits event IDs, a heartbeat every 15 seconds, and `end` when it sends the terminal event. Reloading the detail page fetches the stored workflow again.

[Invoice schema and fingerprint](../packages/core/src/invoice/schema.ts) · [Fingerprint implementation](../packages/core/src/invoice/hash.ts) · [Next.js rewrite](../apps/web/next.config.ts) · [API router and SSE](../apps/api/src/app.ts) · [Browser timeline](../apps/web/components/InvoiceWorkflow.tsx)

## 4. Workflow control flow

```mermaid
stateDiagram-v2
    [*] --> INVOICE_RECEIVED
    INVOICE_RECEIVED --> DUPLICATE_REJECTED : registry refusal
    INVOICE_RECEIVED --> COMPLIANCE_FAILED : invoice check failed
    INVOICE_RECEIVED --> COMPLIANCE_PASSED : invoice checks passed
    COMPLIANCE_PASSED --> QUOTED
    QUOTED --> ROUTE_SELECTED : eligible quote
    QUOTED --> SETTLEMENT_FAILED : no route
    ROUTE_SELECTED --> SETTLING
    SETTLING --> SETTLED : selected rail succeeds
    SETTLING --> FALLBACK_REQUOTE : eligible alternative after recoverable error
    SETTLING --> SETTLEMENT_FAILED : terminal failure or no alternative
    FALLBACK_REQUOTE --> ROUTE_SELECTED : select fresh alternative
    FALLBACK_REQUOTE --> SETTLEMENT_FAILED : allowed terminal path
    SETTLED --> PAID_OUT
    PAID_OUT --> RECONCILED
    DUPLICATE_REJECTED --> AUDITED
    COMPLIANCE_FAILED --> AUDITED
    SETTLEMENT_FAILED --> AUDITED
    RECONCILED --> AUDITED
    AUDITED --> [*]
```

The log is the source of the displayed workflow state. `AUDITED` marks the terminal event for handled outcomes. Invoice list status also looks back for a rejection, terminal settlement failure, or short credit so these remain visible after anchoring. The ledger registry has a separate commercial state machine, `REGISTERED → SETTLING → SETTLED → REALISED`. The workflow can be audited even when the invoice was rejected and never paid.

On recoverable settlement errors, `runWorkflow` advances the modelled context by one minute, excludes the failed rail, recomputes context and quotes, and reranks. The coded recoverable categories are `FAILED_BEFORE_FINALITY`, `LEDGER_UNAVAILABLE`, and `QUOTE_EXPIRED`. Scenario D injects a known failure. For a live integration, an unavailable gateway or ambiguous submit result would need a distinct outcome and a status check before routing any second payment. Exceptions thrown during payout or anchoring can leave the demo with a partial log in its last recorded state. [Transitions](../apps/api/src/workflow/states.ts) · [Workflow actions and fallback](../apps/api/src/workflow/engine.ts) · [Feature and recovery design](FEATURE-GUIDE.md)

### Events and consistency

| Mechanism | How it works here |
| --- | --- |
| Event ID | SHA-256 over canonical `{ workflowId, step, input }`, truncated to 32 hex characters. Route attempts are distinguished by attempt index where needed. |
| Engine replay | A `step` checks `findByKey` and reuses an existing event before rerunning its callback. The API also tracks in-flight promises and returns an existing workflow for repeat confirmation in the usual sequential flow. |
| Append | Both event stores enforce allowed transitions and chain the next event hash from its predecessor. Repeated append keys return the existing event. |
| PostgreSQL | `workflow_events` has a primary key on workflow and sequence, a unique workflow and idempotency key, and a per-workflow transaction advisory lock for appends. Payload is JSONB. SSE notifications still use in-process subscribers. |
| Durability boundary | App startup and demo reset clear the event table when PostgreSQL is configured. Uploaded invoices stay in memory, as does the running work queue. Cross-store effects and event appends use separate transactions. |
| Clock | Scenario fixtures fix the starting business time. The workflow advances a shared demo clock to model hops, payout and fallback. `WORKFLOW_PACE_MS` controls animation pacing; it does not measure settlement latency. |

[Memory store and step keys](../apps/api/src/workflow/store.ts) · [PostgreSQL store](../apps/api/src/workflow/pg-store.ts) · [Startup and reset](../apps/api/src/main.ts)

## 5. From invoice to comparable quotes

```mermaid
flowchart LR
    A[Invoice and date] --> B[Invoice checks]
    S[Synthetic KYB, sanctions and HS data] --> B
    T[Ledger attestations] --> C[Route compliance checks]
    B -->|Invoice passes| C
    B -->|Invoice fails| X[Reasons for every blocked route]
    C -->|Route passes| D[Adapter eligibility]
    C -->|Route blocked| X
    N[Network membership, allow list, limits and liquidity] --> D
    D -->|Eligible| Q[Quote net, ETA, downside and fees]
    D -->|Ineligible| X
    M[Mid-rate seed and business calendars] --> Q
    Q --> O[Profile comparator and explanation]
    X --> U[Unavailable card with reasons]
    O --> V[Ranked cards and confirmation choices]
```

### Rules and math

Invoice-scoped compliance checks cover exporter PAN, IEC and GSTIN format, GSTIN/PAN consistency, fixture buyer KYB, exact normalized sanctions-name matching, HS restrictions, and the illustrative realisation deadline. Route-scoped checks include tokenized attestations. Compliance also assigns an illustrative purpose code. Tokenized eligibility then checks currency, network state, member banks, allowed holders, the per-transaction cap and provider tINR liquidity. Contract execution checks actual token balances and the eligibility conditions it enforces again. [Compliance rules](../packages/core/src/compliance/engine.ts) · [Candidate assembly](../packages/routes/src/quoteAll.ts) · [Tokenized adapter](../packages/routes/src/tokenized/adapter.ts)

`Money` pairs a currency with `bigint` minor units. 100 cents or paise make one major unit in the three supported currencies. FX uses decimal strings and `decimal.js`. `convert.ts` centralizes half-even rounding when converting or scaling back to minor units. API JSON serializes money amounts as decimal strings. Never add foreign cents to INR paise or coerce amounts to JavaScript `number` for arithmetic. [Money types](../packages/core/src/money/types.ts) · [Rounding and bps](../packages/core/src/money/convert.ts)

| Metric | Correspondent calculation | Tokenized calculation |
| --- | --- | --- |
| Expected net INR | Subtract advertised foreign deduction, convert at SGD mid less 75 bps or USD mid less 100 bps, subtract INR 500 inward fee | Subtract SGD 25, convert at SGD mid less 30 bps |
| Expected landing time | Walk three hops through their local windows. Credit is modelled by the last hop. | Add five modelled minutes for finality, then choose the next bank payout slot |
| Amount downside | USD quote deducts a further modelled maximum USD 25 for the worst case | Expected and worst-case amounts are equal in the model because execution locks both legs |
| Latest estimated credit | Same local time on the next Indian business day | Next modelled payout slot after the expected slot |

`allInCostBps = 10,000 × (gross INR at mid − net INR) / gross INR at mid`. This rolls up costs in INR against a shared baseline. Each hop uses the IANA zone for Singapore, Kolkata or New York and illustrative holidays. The INR calendar closes every Saturday and Sunday for the demo. [Correspondent model](../packages/routes/src/correspondent/simulator.ts) · [Calendars](../packages/routes/src/calendars.ts) · [Time-window helper](../packages/core/src/time/calendar.ts)

| Profile | Comparator order |
| --- | --- |
| `cheapest` | Higher expected net INR, earlier ETA, lexicographic route ID |
| `fastest` | Earlier ETA, higher expected net INR, route ID |
| `most_certain` | Higher worst-case INR, earlier latest ETA, higher expected net INR, route ID |
| `balanced` | Higher risk-adjusted INR, earlier ETA, route ID |

Balanced calculates `midpoint(expected net, worst-case net) − carry cost`. Carry cost scales expected net by the illustrative 12% annual rate and the fraction of a 365-day year to expected payout. Both calculations yield minor-unit amounts through the common rounding helper. There is no learned model in this decision. [Optimizer and explanations](../packages/core/src/optimizer/optimize.ts) · [Quote type](../packages/core/src/quote/types.ts)

### Settlement, payout and reconciliation

`RouteAdapter` requires `eligibility`, `quote`, `settle` and `payout`. The correspondent simulator produces a deterministic settlement reference and models deductions and final credit. A standalone `buildPacs008` helper produces illustrative JSON shaped like an ISO 20022 credit transfer. The settlement path currently uses its own deterministic reference and deduction payload, with no call to that helper. The tokenized adapter calls `LedgerClient.settlePvp` and later `redeem` for tINR. [Adapter interface](../packages/routes/src/adapter.ts) · [Message helper](../packages/routes/src/correspondent/pacs008.ts) · [Tokenized settlement and payout](../packages/routes/src/tokenized/adapter.ts)

```mermaid
flowchart LR
    A[Chosen quote: expected INR and known charges] --> R[reconcile]
    B[Settlement: reported deductions] --> R
    C[Payout: INR credit and invoice reference] --> D[Match references and sum credits]
    D --> R
    D --> E[Other references to suspense]
    R --> F[Received minus expected]
    R --> G[Compare reported and advertised charge lines]
    F --> H[Matched / short / overpaid / missing]
    G --> I[Breaks and reported responsible party]
    H --> J[RECONCILED event and realisation record]
    I --> J
```

`reconcile` applies a default INR 1 tolerance, matches credits on invoice reference, and detects extra deductions by comparing line labels, party, currency and amount. It can sum several matching credits and mark unrelated references as suspense. The demo engine supplies one credit per workflow. The API generates the realisation record from `RECONCILED` and `PAID_OUT`; before those events the endpoint responds `409 NOT_REALISED`. [Reconciliation rules](../packages/core/src/reconciliation/reconcile.ts) · [Settled UI](../apps/web/components/SettledPanel.tsx)

## 6. API to UI map

| Method and path | Caller or purpose |
| --- | --- |
| `GET /api/health` | Backend check, returns ledger and event-store mode |
| `GET /api/clock`, `GET /api/scenarios` | Layout clock and scenario menu |
| `POST /api/scenarios/:id/load` | Sets scenario clock and returns that fixture’s invoice ID |
| `POST /api/demo/reset` | Waits for running requests, clears events, creates a fresh demo environment |
| `GET /api/invoices`, `POST /api/invoices` | Invoice list and JSON upload |
| `GET /api/invoices/:id` | Invoice details, fingerprint and compliance summary |
| `GET /api/invoices/:id/quotes?profile=balanced` | Context-aware quote preview and ranking |
| `POST /api/invoices/:id/confirm` | Starts orchestration with optional route override and `wait: true` for scripts |
| `POST /api/invoices/:id/payment-request` | Issues a buyer link for an eligible route |
| `POST /api/buyer-requests/lookup`, `POST /api/buyer-requests/approve` | Resolves the link’s bearer token and records simulated buyer authorization |
| `GET /api/invoices/:id/workflow` | Stored event log and current state |
| `GET /api/invoices/:id/stream` | Live SSE timeline |
| `GET /api/invoices/:id/realisation-record?download=1` | Credit evidence as a downloadable JSON attachment |
| `GET /api/bank/overview`, `GET /api/ledger/transactions` | Operations summary and committed ledger activity |
| `GET /api/bank/audit-report?year=2026&month=11` | IST-period report. `format=csv` projects the same transaction rows. |
| `GET /api/bank/audit-report/:workflowId` | Payment details, action history, and audit verification for the printable evidence view |
| `GET /api/audit`, `GET /api/audit/:workflowId` | Auditor search list and event log, anchor and verification |

The fastest way to debug a discrepancy is to compare `quotes` before confirming, then compare `ROUTE_SELECTED`, `SETTLED`, `PAID_OUT`, and `RECONCILED` payloads from `workflow`. Use the quote payload on the selected attempt after a fallback. Compare the final `AUDITED` event with the anchor from the audit API. [Route definitions](../apps/api/src/app.ts) · [Ledger and audit detail](LEDGER-AND-DATA.md)

## 7. Follow the data yourself

Run these commands against a fresh local `pnpm demo` session. They use `jq` to keep the output compact. The confirmation runs the synthetic payment for the same invoice the UI shows.

```bash
api_base=http://127.0.0.1:4000/api
invoice_id=inv_a_ktx20260142
workflow_id=wf_a_ktx20260142

curl -fsS "$api_base/invoices/$invoice_id/quotes?profile=balanced" |
  jq '{recommended: .decision.recommended, candidates: [.candidates[] | {routeId, eligible, net: .quote.netInr, eta: .quote.etaAt, reasons}]}'

curl -fsS -H 'Content-Type: application/json' \
  -d '{"profile":"balanced","wait":true}' \
  "$api_base/invoices/$invoice_id/confirm"

curl -fsS "$api_base/invoices/$invoice_id/workflow" |
  jq '.events[] | {seq, type, at}'

curl -fsS "$api_base/audit/$workflow_id" |
  jq '{anchor: .anchor | {seq, signerMsp}, verification}'
```

On a fresh session the confirmation reports `started: true`, the workflow has nine events, and verification reports `ok: true` with zero unanchored events. A repeat confirm for that invoice returns `started: false`. For an upload test, take the `.invoice` object from a fixture and give it a new invoice number. That preserves the schema and line-item totals while producing a different commercial fingerprint. [Scenario A input](../packages/scenarios/data/a-friday-evening.json) · [Upload action](../apps/web/components/DemoActions.tsx)
