# CorridorOS build plan and progress

## Status (paused 2026-11-15)

Done (not yet test-verified):
- Phase 1 scaffold: pnpm workspace (pinned pnpm@9.15.4, Node 20+), strict tsconfig, eslint (bans Date.now/Math.random in domain code), vitest, docker compose Postgres, CI workflow, .env.example.
- Phase 2 core (partial): money (bigint, banker's rounding only in `money/convert.ts`, Indian grouping), time/calendars (Intl-based, injected Clock), invoice Zod schema + canonical hash, compliance gate (invoice-scoped and route-scoped checks), deterministic optimizer with plain-language explanations. Tests written for money, time, compliance and optimizer.

Resume here:
1. Fix the vitest start-up error (ERR_REQUIRE_ESM loading vitest.config.ts): add `"type": "module"` to the root package.json, or rename the config to `vitest.config.mts`. Then run `pnpm test` and fix any failures.
2. packages/routes: RouteAdapter interface, IN/SG/US calendars (illustrative), correspondent simulator (hops, cut-offs, deductions, spread), tokenized quote (FX provider spread, fixed fee, PvP + INR payout windows; SGD only).
3. packages/scenarios: six scenario JSON files with fixed clocks (a: Fri 20 Nov 2026 18:30 SGT, tokenized wins; b: Wed 18 Nov small invoice, correspondent wins).
4. apps/api: Fastify, in-memory store, GET /api/invoices, GET /api/invoices/:id/quotes?profile=.
5. apps/web: Next.js + Tailwind, role switcher, banner, demo clock, invoices list, compare screen.
6. docs/ARCHITECTURE.md: 4-org ledger design (ADBankIN, BuyerBankSG, FXProvider, Auditor), the five contracts, private data collections, endorsement policies, and how the 3 UI roles map to org identities.
