# CorridorOS build plan and progress

Build order follows CLAUDE.md. Each phase ends with passing tests and a commit.

| # | Phase | Status |
|---|---|---|
| 1 | Scaffold: pnpm workspace, strict TS, eslint, vitest, docker compose Postgres, CI | Done |
| 2 | core: money, invoice + hash, compliance gate, optimizer, reconciliation, audit hash chain | Done |
| 3 | routes/correspondent: hops, SG/IN/US calendars, cut-offs, deductions, spread, pacs.008-like message | Done |
| 4 | ledger fake + routes/tokenized | Done: five contracts as pure functions, `InMemoryLedger`, `LedgerClient` (PvP, redeem, anchors); routing reads ledger state |
| 5 | api: event-sourced workflow engine, SSE timeline | Done: states to AUDITED, idempotent steps, fallback, Postgres or memory events, SSE, audit and bank endpoints |
| 6 | scenarios: six seeded scenarios, fixed clock | Done: all six run end to end, including d (fallback), e (short payment) and f (duplicate) |
| 7 | chaincode: five contracts, mocked-stub tests | Done: `chaincode/corridor` wraps the shared contracts; byte-for-byte parity with the fake, all six scenarios run on it; bundle loads in `fabric-nodeenv:2.5` |
| 8 | network: 4-org DRUNIX/Fabric, `LEDGER=drunix` | Ready to start: Docker 6 GB + Rosetta, 15 GB free; DRUNIX images are `amd64` only (see ARCHITECTURE §7) |
| 9 | web: exporter view, auditor verify, bank view | Done: compare, confirm, live timeline, settled + realisation record, auditor Verify with tamper demo, bank desk |
| 10 | Demo hardening: `pnpm demo`, reset, recorded video | `pnpm demo` and reset work; README screenshot, `docs/DEMO.md`, video and LICENSE to do |

## Next steps, in order

1. **network/**: 4-org test network based on `drunix-network/test-network`, run from a Linux tools container;
   deploy `chaincode/corridor/dist`; `FabricLedger` over the Gateway; `LEDGER=drunix` (human in the loop).
2. `docs/DEMO.md` click path, README screenshot and Mermaid diagram refresh, recorded fallback video.
3. LICENSE (the team chooses; DRUNIX itself is Apache-2.0).
4. Bank-ops "approve once" compliance action (a review state for fuzzy sanctions hits), if time allows.

## Earlier prototype (~/Downloads/citiHack)

Reviewed on 15 Nov 2026. It was built against an older spec (17 states, Sui ledger option, YAML config,
Ed25519 bundle signing with an ephemeral key). We did **not** copy it wholesale. We ported four ideas,
rewritten on our types: reconciliation breaks (short, over, missing, wrong reference), the hash chain and
tamper check, an append-only event store with idempotent appends, and the "every number has a source label"
discipline (now `docs/DATA.md`). We dropped its ledger (no issuer check, no registry, no attestations) and its
signed bundle (an ephemeral key proves nothing; we anchor the chain head on the shared ledger instead).

## Decisions taken

- **Node >= 20.19 (22 recommended).** Current Tailwind and Fastify tooling `require()` ES modules, which
  Node 20 only supports from 20.19. Node 20 itself reached end of life in April 2026.
- **pnpm pinned to 9.15.4** via `packageManager`.
- **Balanced profile** = mean of net and worst-case INR, minus the cost of waiting at 12% p.a.
  (illustrative), so every trade-off can be explained in rupees.
- **Each seeded invoice is quoted at its own scenario instant**, and the header clock shows that instant on
  the invoice page.
- **One set of contract rules.** The five contracts are plain functions over a `TxContext` with buffered
  writes. The in-memory ledger runs them now and the chaincode will wrap them, so the fake can never drift
  from the real rules.
- **Every workflow ends AUDITED**, including duplicates, compliance failures and failed settlements, so the
  auditor can verify rejections as well as payments.
- **Events in PostgreSQL are optional** (`DATABASE_URL`). Without it, the event store is in memory, so a fresh
  clone runs `pnpm test` and `pnpm demo` with no Docker.
- **The chaincode replays the shared contracts instead of re-implementing them.** Contracts stay synchronous
  pure functions; the chaincode fetches keys on demand and re-runs (ARCHITECTURE §7). One copy of every rule.
- **No decorators in the chaincode.** fabric-contract-api infers each transaction from the method name and
  arity; the build checks all 21. This keeps the bundle plain TypeScript with no `reflect-metadata` setup.
- **PvP terms go in the transient map.** The chaincode refuses terms sent any other way, and refuses extra
  fields in them, so nothing private reaches a block by accident.
