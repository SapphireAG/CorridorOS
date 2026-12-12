# CorridorOS contribution and feature guide

## Start with an observable change

Before editing, pick a fixture and write the result you want a user to see. Run the existing test closest to the behavior, then trace the normal path from the page and API to the owning domain function. The examples below are implementation options. The application code in this checkout is the baseline for each one.

```mermaid
flowchart LR
    A[Choose a user outcome and fixture] --> B[Locate the API or workflow entry point]
    B --> C[Find the rule or adapter that owns the behavior]
    C --> D[Make the smallest complete change]
    D --> E[Verify domain, integration and user-visible result]
    E --> F[Rehearse in the backend mode used on stage]
```

| Change you want | Owning code | Follow the change to |
| --- | --- | --- |
| Rewrite or add a ranking rule | [Optimizer](../packages/core/src/optimizer/optimize.ts) | API profile validation, profile hints and labels, optimizer and scenario tests |
| Change a synthetic fee, rate or schedule | [Market seed](../packages/scenarios/src/seed.ts) · [Correspondent simulator](../packages/routes/src/correspondent/simulator.ts) · [Tokenized config](../packages/routes/src/tokenized/adapter.ts) · [Calendars](../packages/routes/src/calendars.ts) | Quote outputs, route and workflow tests, assumptions and playbook |
| Add compliance evidence or a denial reason | [Compliance rules](../packages/core/src/compliance/engine.ts) · [Scenario context](../packages/scenarios/src/index.ts) | Candidate reasons, bank compliance queue, invoice-scoped versus route-scoped tests |
| Add evidence to the operations view | [Bank overview route](../apps/api/src/app.ts) | [Web types](../apps/web/lib/types.ts), [bank page](../apps/web/app/bank/page.tsx), API response tests |
| Change settlement and payout behavior | [Workflow engine](../apps/api/src/workflow/engine.ts) · [Adapter types](../packages/routes/src/adapter.ts) | Transition rules, event payload, idempotency, bank exceptions, reconciliation and audit |
| Change contract behavior | [Shared rules](../packages/ledger/src/contracts.ts) | Contract types, wrappers and wire validation, fake and mocked-stub parity tests, DRUNIX tests where relevant |
| Add or change a scenario | [JSON fixtures](../packages/scenarios/data) · [Scenario schema and imports](../packages/scenarios/src/index.ts) | Selection menu, expectations, fault injection, workflow tests and rehearsal guide |

## Backlog grouped by payoff

| When | Candidate | Why it matters | Definition of done |
| --- | --- | --- | --- |
| Before a demo | Bank exception details with fallback and payout references | Judges can connect what they just saw to a case an operator can investigate | D shows attempted and final rails and the reason for requote. E shows the INR gap, responsible party when known, and a credit reference. |
| Before a demo | Guard amounts too small for either route’s fees | Invoice validation currently accepts a zero total, and fixed fees can consume the amount of a small invoice | Zero has a clear intake error. A positive sub-fee invoice yields intelligible route exclusions, with every eligible candidate promising positive net INR. |
| Before a demo | Add a payout window boundary fixture | Shows the central distinction between ledger settlement and INR credit using a memorable case | A valid SGD invoice settles in the model after the final INR payout slot, displays the next business-day payout, and explains the difference. |
| Pilot prerequisite | Bind confirmation to the quote the exporter saw | Confirmation currently recomputes from stored invoice `asOf` and takes a route and profile. The browser countdown uses elapsed time. | Confirmation identifies the exact accepted quote and either applies its agreed terms or returns an explicit re-quote result. |
| Pilot prerequisite | Make settlement and payout recoverable across restarts | A bank-facing workflow must survive a crash, an uncertain gateway response, and concurrent requests | Executed payments can be resumed by stable external reference without a second debit or credit. Ambiguous results are resolved before a fallback. |
| Pilot prerequisite | Integrate bank credit evidence and operator identity | Synthetic credit and demo roles limit real reconciliation and accountability | Trace each credit to a deduplicated bank message. Restrict each API action and document access to the appropriate identities. |
| Stretch | Add a third simulated rail | Demonstrates that rail choice extends beyond a two-route comparison | The new rail goes through identical gates, scoring, settlement, fallback, reconciliation and audit. It has tests for winning and being excluded. |

For the hackathon, the bank exception detail and a boundary fixture fit the current demo well. Quote commitment and crash recovery deserve separate work because both change payment behavior and failure handling.

## Recipe A · Make operations exceptions actionable

**User story.** An operator looking at a fallback or short credit wants enough context to find the right transaction and see why the amount or rail changed.

```mermaid
flowchart LR
    A[FALLBACK_REQUOTE and ROUTE_SELECTED] --> B[Bank overview row builder]
    C[PAID_OUT and RECONCILED] --> B
    B --> D[Typed exception object]
    D --> E[Bank exception table and invoice link]
```

1. In the bank overview handler, derive a fallback summary from `FALLBACK_REQUOTE` and the following `ROUTE_SELECTED`. If the workflow is still in flight, the fallback event’s `nextRoute` is the intended rail. The eventual settled route comes from `SETTLED` when available.
2. Derive short-credit information from the `RECONCILED` payload (`expected`, `received`, `difference`, and reported deduction party when available) and `PAID_OUT.reference`. Keep `Money` values in the existing JSON minor-unit representation and use the web formatter.
3. Extend `BankOverview` and render the additional fields alongside the existing invoice links. Keep handling for rows with partial data and other exception types.
4. Exercise D and E through `/api/bank/overview`, then check the display. Confirm the existing duplicate row still reads clearly and D identifies correspondent once settled.

This can use the current event log and avoids introducing another source of transactional data. [Bank response](../apps/api/src/app.ts) · [Exception table](../apps/web/app/bank/page.tsx) · [Existing API tests](../apps/api/src/app.test.ts)

## Recipe B · Cover a payout timing boundary

**User story.** An exporter sees a tokenized settlement complete after the bank’s cutoff and wants the next eligible credit time.

1. Add a new fixture derived from A’s valid SGD invoice, with a unique invoice number and issue time. Give it a fixed IST instant after the last payout slot or just before finality would pass it. Use a fixture date on which the Indian calendar behavior is explicit.
2. Preserve consistent line-item totals. Keep a seeded exporter and buyer pair if the intent is to test payout timing. Use the fixture’s actual profile winners in its `expect` map.
3. In `packages/scenarios/src/index.ts`, import and register the new fixture. Several tests and route lists assert six scenarios, so update intended fixture counts and review loops that assume a–f. If this is solely edge coverage, add a fixed-time case to the existing adapter tests instead of exposing another UI scenario.
4. Assert modelled `settledAt` and `payoutAt` independently and verify that the explanation names the payout window. Rehearse the quote card’s time breakdown and the live timeline.

For small-amount coverage, start with the same pattern at the intake and adapter boundaries. Test a zero total, an amount equal to a fixed fee, a positive foreign principal whose post-conversion amount falls below the INR fee, and the small-but-valid B fixture. Keep comparisons in minor units. [Fixture composition](../packages/scenarios/src/index.ts) · [Adapter test examples](../packages/routes/src/routes.test.ts)

## Recipe C · Add a third simulated rail

The orchestration loop calls `RouteAdapter` and the optimizer works over candidate arrays. There are also two-route assumptions at the boundaries. A third rail requires adapter and integration work even though the ranking loop can already handle more candidates.

```mermaid
flowchart TB
    A[Define route ID, policy and supported currencies] --> B[Implement eligibility and quote]
    B --> C[Implement settle and payout]
    A --> D[Extend validation and registration]
    C --> E[Register adapter in demo environment]
    D --> E
    E --> F[Run common quote, selection and workflow paths]
    F --> G[Verify UI, fallback, reconciliation and audit]
```

1. Specify the route’s operating model, supported amounts and currencies, fees, timings, and gates. A simulated collection-account route appears in the original project brief as a stretch idea. If using a cap, express it as an illustrative product rule and define the valuation basis. [Original stretch brief](../CLAUDE.md)
2. Add the ID in [quote types](../packages/core/src/quote/types.ts) and update [API route validation](../apps/api/src/app.ts), [scenario enum](../packages/scenarios/src/index.ts), and any UI labels or typing that hard-code the current pair. Consider deriving validation from a common declared list when adding the third ID.
3. Implement `eligibility(ctx)`, `quote(ctx)`, `settle(quote, ctx)`, and `payout(settlement, ctx)`. Use shared `Money`, time and deterministic ID helpers. Supply the same quote fields and typed settlement outcomes as the existing adapters.
4. Register the adapter in `adaptersFor`. Review `[tokenized]`-specific conditions in the workflow, especially the registry status update inside settlement and the actor label. Every rail needs an explicit settlement ownership decision and accurate event labels.
5. Verify that the third route can win in a fixture, can be blocked before scoring in another, and respects the selector and quote override. Include a fallback ordering case, expected-versus-credited reconciliation, and an audit pass. Check the current two-column compare layout with three cards.

Use search to audit the hard-coded references before editing:

```bash
rg -n 'RouteId|routeId|adaptersFor' apps packages
rg -n "'tokenized'|'correspondent'" apps packages
```

## Recipe D · Bind a quote and recover safely

Treat quote commitment and execution recovery as two implementation slices. The first addresses which offer gets accepted. The second addresses what to do if its external status is uncertain.

```mermaid
flowchart TD
    O[Offer with quote ID, exact terms and expiry] --> C{Confirm with authoritative clock}
    C -->|Expired or replaced| R[Return fresh offer for explicit confirmation]
    C -->|Accepted and persisted| S[Submit using durable settlement reference]
    S --> F{External outcome known?}
    F -->|Committed| P[Record result and proceed to payout once]
    F -->|Confirmed failure before finality| A[Requote eligible alternative under agreed policy]
    F -->|Pending or unknown| V[Look up commit status by durable reference]
    V --> F
```

**Quote contract.** Persist a quote ID tied to invoice fingerprint, route, profile, exact terms and expiry. Add that ID to confirmation in `CompareView`, `InvoiceWorkflow` and `ConfirmBody`. Use a server-injected clock to validate expiry, recheck hard controls, and return an explicit expired or changed response. Preserve the fixed-clock behavior for fixture tests by injecting time at the appropriate boundary. Cover exact expiry, changed eligibility and a successful confirmation of the originally selected terms.

**Recovery contract.** Separate definite failure, pending or unknown status, and committed success. Carry registry errors into distinct outcomes too, since the current workflow follows the duplicate branch whenever registration returns an unsuccessful result. Persist the execution reference and status before deciding whether to try a second route. Give payout an attempt-independent reference, persist payment intent and event state durably, and make restart recovery explicit. Add tests that simulate a lost reply after execution, two simultaneous confirms, and failure between ledger write and workflow append. The current `step` keys cover replay of recorded events, while status lookups cover an already-executed PvP in the client. Side effects during ambiguous or partially persisted transitions need their own reconciliation path. [API confirmation](../apps/api/src/app.ts) · [Workflow runner](../apps/api/src/workflow/engine.ts) · [Ledger client](../packages/ledger/src/client.ts)

## Verification commands

Run these from the repository root with dependencies installed. Use the smallest relevant test during development and the baseline suite before handing off a change.

```bash
pnpm vitest run packages/core/src/optimizer/optimizer.test.ts
pnpm vitest run packages/routes/src/routes.test.ts packages/scenarios/src/scenarios.test.ts
pnpm vitest run apps/api/src/app.test.ts apps/api/src/workflow/workflow.test.ts
pnpm vitest run chaincode/corridor/src/chaincode.test.ts apps/api/src/workflow/chaincode.test.ts
pnpm lint
pnpm typecheck
pnpm test
```

| Change touches | Evidence to collect |
| --- | --- |
| UI or API contract | Load the normal page, confirm a fixture, inspect the endpoint and renderer, and check the error or empty state |
| Money or calendars | Assert minor units and UTC instants, then check the IST display and assumptions |
| Rules or routing | Check invoice-wide denial, route-only exclusion, legitimate override, and fixture B as a counterexample to always choosing tokenized |
| Workflow and storage | Check ordered events, repeat confirmation, fallback, final audit hash, and PostgreSQL if storage is involved |
| Chaincode or Gateway | Run fake and mocked-stub parity, build the chaincode, and run the optional DRUNIX suite against a rehearsed network |

The GitHub workflow runs frozen install, lint, typecheck and tests on Node 22. For any optional PostgreSQL checks, use the dedicated demo database because app startup and the integration test truncate `workflow_events`. [CI workflow](../.github/workflows/ci.yml) · [PostgreSQL test](../apps/api/src/workflow/pg-store.test.ts) · [Demo verification](DEMO-PLAYBOOK.md#verification-for-this-handbook)
