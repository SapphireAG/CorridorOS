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
| 8 | network: 4-org DRUNIX/Fabric, `LEDGER=drunix` | Done: 4 orgs on `npcioss/drunix-*` images, chaincode as a service, `FabricLedger`; all six scenarios pass on the network (ARCHITECTURE §7) |
| 9 | web: exporter view, auditor verify, bank view | Done: compare, confirm, live timeline, settled + realisation record, auditor Verify with tamper demo, bank desk |
| 10 | Demo hardening: `pnpm demo`, reset, recorded video | `pnpm demo` and reset work; LICENSE added (Apache-2.0); `docs/DEMO.md` to do, README screenshot and video owned by another team member |

## Next steps, in order

1. `docs/DEMO.md` click path and Mermaid diagram refresh. The README screenshot and recorded fallback video are owned by another team member; link them once hosted.
2. LICENSE: done (Apache-2.0, D-70).
3. Bank-ops "approve once" compliance action (a review state for fuzzy sanctions hits), if time allows.

## Earlier prototype (~/Downloads/citiHack)

Reviewed on 15 Nov 2026. It was built against an older spec (17 states, Sui ledger option, YAML config,
Ed25519 bundle signing with an ephemeral key). We did **not** copy it wholesale. We ported four ideas,
rewritten on our types: reconciliation breaks (short, over, missing, wrong reference), the hash chain and
tamper check, an append-only event store with idempotent appends, and the "every number has a source label"
discipline (now `docs/DATA.md`). We dropped its ledger (no issuer check, no registry, no attestations) and its
signed bundle (an ephemeral key proves nothing; we anchor the chain head on the shared ledger instead).

## Decisions taken

See [DECISIONS.md](DECISIONS.md) for every decision taken and the open ones.
