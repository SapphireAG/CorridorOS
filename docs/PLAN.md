# CorridorOS build plan and progress

Build order follows CLAUDE.md. Each phase ends with passing tests and a commit.

| # | Phase | Status |
|---|---|---|
| 1 | Scaffold: pnpm workspace, strict TS, eslint, vitest, docker compose Postgres, CI | Done |
| 2 | core: money, invoice + hash, compliance gate, optimizer + explanations | Done (reconciliation, audit hash chain: to do) |
| 3 | routes/correspondent: hops, SG/IN/US calendars, cut-offs, deductions, spread, pacs.008-like message | Done |
| 4 | ledger fake + routes/tokenized | Tokenized quote and eligibility done; `packages/ledger` fake and settle: to do |
| 5 | api: event-sourced workflow engine, SSE timeline | REST quotes API done (in-memory); workflow engine, Postgres events, SSE: to do |
| 6 | scenarios: six seeded scenarios, fixed clock | Data + runner done; d/e/f behaviours need phases 4 and 5 |
| 7 | chaincode: five contracts, mocked-stub tests | Designed in [ARCHITECTURE.md](ARCHITECTURE.md); to do |
| 8 | network: 4-org DRUNIX/Fabric, `LEDGER=drunix` | Needs DRUNIX repo URLs (human in the loop) |
| 9 | web: exporter view, auditor verify, bank view | Invoices + compare screen done; timeline, settled, auditor, bank: to do |
| 10 | Demo hardening: `pnpm demo`, reset, recorded video | `pnpm demo` starts the seeded app; rest to do |

## Next steps, in order

1. **core/reconciliation**: expected vs received, short-payment detection, deducting bank (scenario e).
2. **core/audit**: hash-chained event log + verify function (shared by API and the auditor's browser).
3. **packages/ledger**: `Ledger` interface + `InMemoryLedger` that enforces the same rules as the chaincode
   (registry duplicates, issuer-only mint/burn, allow-lists, atomic PvP, attestations, anchors). Implement `PvpPort`.
4. **Workflow engine** in apps/api: states `INVOICE_RECEIVED -> ... -> AUDITED`, idempotent steps
   (key = workflowId + step + hash), fallback on `FAILED_BEFORE_FINALITY`, events in Postgres, SSE stream.
5. **web**: confirm route -> live timeline (SSE) -> settled view with reconciliation and the realisation record.
6. **web**: auditor search + Verify; bank view (compliance queue, in-flight, liquidity, exceptions).
7. **chaincode/corridor**, then the network (after the team shares DRUNIX docs).
8. README screenshot, `docs/DEMO.md`, LICENSE (ask the team which).

## Decisions taken

- **Node >= 20.19 (22 recommended).** Current Tailwind and Fastify tooling `require()` ES modules, which
  Node 20 only supports from 20.19. Node 20 itself reached end of life in April 2026.
- **pnpm pinned to 9.15.4** via `packageManager`.
- **Balanced profile** = mean of net and worst-case INR, minus the cost of waiting at 12% p.a.
  (illustrative), so every trade-off can be explained in rupees.
- **Each seeded invoice is quoted at its own scenario instant**, and the header clock shows that instant on
  the invoice page.
