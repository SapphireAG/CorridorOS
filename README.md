# CorridorOS

**One export invoice, two payment rails, one explained decision.**

CorridorOS is an orchestration layer for MSME export payments from Singapore to India. For each invoice it
runs the compliance gate, quotes a correspondent banking route and a tokenized-deposit PvP route on a
permissioned DRUNIX ledger, picks one with a deterministic optimizer that explains itself in plain language,
and keeps a verifiable audit trail. Built for the Drunix Hackathon with Citi (CHL-7007), team BigYahus.

> Prototype on synthetic data. Fees, FX rates and holiday calendars are illustrative. No real money, no
> crypto, no stablecoins: tokens are permissioned tokenized bank deposits.

## Quick start

Needs Node 20.19+ (22 recommended) and corepack.

```bash
corepack enable
pnpm install
pnpm test        # unit + scenario tests, no network needed
pnpm dev         # API on :4000, dashboard on http://localhost:3000
```

Open an invoice, press **Confirm**, and watch the timeline play out live. **Bank operations** shows liquidity,
exceptions and the ledger feed. **Auditor** recomputes any payment's hash chain in your browser and checks it
against the anchor on the shared ledger. Use **Reset demo** to start over.

Optional: keep workflow events in PostgreSQL instead of memory.

```bash
docker compose up -d postgres
DATABASE_URL=postgres://corridor:corridor@localhost:5432/corridor pnpm dev
```

## Demo scenarios

| | Scenario | What it shows |
|---|---|---|
| a | Tokenized wins on Friday evening | Correspondent misses the 15:00 SGT cut-off; tokenized lands Rs 3,128 more and ~3 days sooner |
| b | Correspondent wins a small mid-week invoice | A fixed tokenized fee outweighs its tighter spread on a SGD 1,000 ticket |
| c | Compliance gate removes a route | No on-chain buyer attestation: tokenized is removed before scoring and shown greyed out |
| d | Tokenized fails mid-settlement and falls back | The FX provider's peer refuses to endorse the PvP; nothing moves, and the workflow re-quotes and settles on the correspondent route |
| e | Short payment caught by reconciliation | USD via New York across Thanksgiving; an unadvertised USD 25 deduction is caught and attributed to the New York correspondent |
| f | Duplicate invoice blocked by the registry | The same invoice presented again: the shared InvoiceRegistry rejects its hash; only the hash is on the ledger |

## Repo layout

```
apps/api            Fastify REST + SSE API and the event-sourced workflow engine
apps/web            Next.js dashboard: exporter, bank operations, auditor
packages/core       Pure domain logic: money, compliance, optimizer, reconciliation, audit hash chain
packages/routes     RouteAdapter + correspondent simulator + tokenized route
packages/ledger     The five contracts, an in-memory ledger that runs them, and the domain client
packages/scenarios  Six seeded scenarios with fixed clocks and a seeded ledger
chaincode/corridor  The same contracts as Fabric chaincode (fabric-contract-api), tested on a mocked stub
docs/               ARCHITECTURE.md, DATA.md (why each simulated number), PLAN.md
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the rails, the shared ledger and the smart
contracts fit together, [docs/DATA.md](docs/DATA.md) for where every simulated number comes from, and
[docs/PLAN.md](docs/PLAN.md) for progress.
