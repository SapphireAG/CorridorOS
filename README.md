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

## Demo scenarios

| | Scenario | What it shows |
|---|---|---|
| a | Tokenized wins on Friday evening | Correspondent misses the 15:00 SGT cut-off; tokenized lands Rs 3,128 more and ~3 days sooner |
| b | Correspondent wins a small mid-week invoice | A fixed tokenized fee outweighs its tighter spread on a SGD 1,000 ticket |
| c | Compliance gate removes a route | No on-chain buyer attestation: tokenized is removed before scoring and shown greyed out |
| d | Tokenized fails mid-settlement and falls back | Workflow engine (in progress) |
| e | Short payment caught by reconciliation | USD via New York across Thanksgiving; reconciliation (in progress) |
| f | Duplicate invoice blocked by the registry | Ledger fake / chaincode (in progress) |

## Repo layout

```
apps/api            Fastify REST API (workflow engine and SSE next)
apps/web            Next.js dashboard: exporter, bank operations, auditor
packages/core       Pure domain logic: money, compliance, optimizer
packages/routes     RouteAdapter + correspondent simulator + tokenized route
packages/scenarios  Six seeded scenarios with fixed clocks
docs/               ARCHITECTURE.md (rails, 4-org ledger, contracts, identities), PLAN.md
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the rails, the shared ledger and the smart
contracts fit together, and [docs/PLAN.md](docs/PLAN.md) for progress.
