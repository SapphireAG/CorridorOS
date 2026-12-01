# CorridorOS

[![CI](https://github.com/SapphireAG/CorridorOS/actions/workflows/ci.yml/badge.svg)](https://github.com/SapphireAG/CorridorOS/actions/workflows/ci.yml)

**One export invoice, two payment rails, one explained decision.**

CorridorOS is an orchestration layer for MSME export payments from Singapore to India. For each invoice it
runs a compliance gate, then quotes two routes: correspondent banking and a tokenized-deposit PvP (payment
versus payment) swap on a permissioned DRUNIX ledger. A deterministic optimizer picks one and explains why in
plain language, and every payment keeps an audit trail anyone can verify. Built for the Drunix Hackathon with
Citi (CHL-7007), team BigYahus.

> Prototype on synthetic data. Fees, FX rates and holiday calendars are illustrative. No real money, no
> crypto, no stablecoins: tokens are permissioned tokenized bank deposits.

![Compare screen: two routes side by side, net INR landed, recommendation and reason](docs/img/compare.png)

The exporter sees net INR landed and the landing time per route before committing. Bank operations sees the
compliance queue, in-flight settlements, liquidity and exceptions. The auditor recomputes any payment's hash
chain and checks it against the anchor on the shared ledger.

## Architecture

The workflow engine reaches the rails only through `RouteAdapter`, so adding a third rail means writing one
new adapter.

```mermaid
flowchart LR
  subgraph Users
    EX[Exporter<br/>MSME finance]
    OPS[Bank operations]
    AUD[Auditor / regulator]
  end

  subgraph CorridorOS
    WEB[Next.js dashboard]
    API[Fastify REST + SSE API]
    WF[Workflow engine<br/>event-sourced, Postgres]
    CORE[core: money, compliance,<br/>optimizer, reconciliation, audit chain]
    RA{{RouteAdapter}}
  end

  subgraph Rails
    COR[Correspondent route<br/>simulated SWIFT-style hops]
    TOK[Tokenized route<br/>PvP on DRUNIX]
  end

  subgraph DRUNIX["DRUNIX permissioned network (4 orgs)"]
    L[(Shared ledger:<br/>hashes + token movements)]
    PDC[(Private data collections:<br/>documents, deal terms)]
  end

  EX & OPS & AUD --> WEB --> API --> WF --> CORE
  WF --> RA
  RA --> COR
  RA --> TOK --> L
  WF -- invoice hash, audit anchor --> L
  TOK -. deal terms .-> PDC
```

The workflow engine also writes each invoice hash and the signed head of its audit log to the ledger. Line
items, KYB documents and quotes never go on it. Every invoice moves through these workflow states:

```
INVOICE_RECEIVED -> COMPLIANCE_PASSED | COMPLIANCE_FAILED -> QUOTED -> ROUTE_SELECTED
  -> SETTLING -> SETTLED | FALLBACK_REQUOTE -> PAID_OUT -> RECONCILED -> AUDITED
```

Compliance is a hard gate: a route that fails it is removed before scoring. If the tokenized swap fails before
finality, the engine re-quotes and settles on the correspondent route automatically.

## Quick start

A fresh clone runs with no network and no secrets. Needs Node 20.19+ (22 recommended) and corepack.

```bash
corepack enable
pnpm install
pnpm test        # unit + scenario tests, no network needed
pnpm demo        # API on :4000, dashboard on http://localhost:3000, scenario a loaded
```

The invoices page opens with a scorecard of the four demo metrics: all-in cost and time until INR lands per
route, short payments caught and audit records verified (`GET /api/metrics`). Open an invoice, press
**Confirm** and watch the timeline update live. **Bank operations** shows liquidity,
exceptions and the ledger feed. **Auditor** recomputes a payment's hash chain in the browser and checks it
against the on-ledger anchor. **Reset demo** starts over.

Optional: keep workflow events in PostgreSQL instead of memory.

```bash
docker compose up -d postgres
DATABASE_URL=postgres://corridor:corridor@localhost:5432/corridor pnpm dev
```

Optional: run on a real 4-org DRUNIX network. Needs Docker only; the network uses about 750 MB of memory once
running, and the first start pulls images for a few minutes.

```bash
pnpm network:up                        # orderer + 4 DRUNIX peers + chaincode, deployed and smoke-tested
LEDGER=drunix pnpm dev                 # same app, every ledger call goes through the Fabric Gateway
LEDGER=drunix pnpm vitest run drunix   # all six scenarios on the network
pnpm network:down                      # remove containers, volumes and generated crypto material
```

The DRUNIX images are amd64 only; on Apple silicon, enable Rosetta in Docker Desktop. The topology and the
DRUNIX settings it needs are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) section 7.

## Demo scenarios

Six seeded scenarios with fixed clocks; each runs from the dashboard's "Load demo scenario" menu and passes on
both the in-memory ledger and the DRUNIX network. Scenario b is where the correspondent route wins.

| | Scenario | What it shows |
|---|---|---|
| a | Tokenized wins on Friday evening | Correspondent misses the 15:00 SGT cut-off; tokenized lands Rs 3,128 more and about 3 days sooner |
| b | Correspondent wins a small mid-week invoice | A fixed tokenized fee outweighs its tighter spread on a SGD 1,000 ticket |
| c | Compliance gate removes a route | No on-chain buyer attestation: tokenized is removed before scoring and shown greyed out |
| d | Tokenized fails mid-settlement and falls back | The FX provider's peer refuses to endorse the PvP; the network rejects it, nothing moves, and the workflow re-quotes and settles on correspondent |
| e | Short payment caught by reconciliation | USD via New York across Thanksgiving; an unadvertised USD 25 deduction is caught and attributed to the New York correspondent |
| f | Duplicate invoice blocked by the registry | The same invoice presented again: the shared InvoiceRegistry rejects its hash; only the hash is on the ledger |

## What is simulated and what is real

The decision logic and the ledger are real; the market numbers and the correspondent rail are simulated.
Where each number comes from is in [docs/DATA.md](docs/DATA.md).

| Piece | Status |
|---|---|
| Money arithmetic, compliance rules, optimizer, explanations | Real code, tested |
| Tokenized settlement | Real contract rules: in memory by default, or as the `corridor` chaincode on a local 4-org DRUNIX network with `LEDGER=drunix` |
| Workflow, reconciliation, audit hash chain, anchor verification | Real code, tested; events in memory or PostgreSQL |
| Tokenized route quotes | Simulated |
| Correspondent route | Simulated (no SWIFT connection); emits pacs.008-shaped messages |
| Fees, FX spreads, mid rates, cut-offs, holiday calendars | Illustrative seed data, labelled "simulated" in the UI |
| Purpose codes, realisation deadline, e-BRC/FIRA-style records | Illustrative; not a statement of RBI/FEMA rules or approval |
| Exporters, buyers, banks, BICs, PAN/GSTIN/IEC values | Synthetic |

## Repo layout

```
apps/api            Fastify REST + SSE API and the event-sourced workflow engine
apps/web            Next.js dashboard: exporter, bank operations, auditor
packages/core       Pure domain logic: money, compliance, optimizer, reconciliation, audit hash chain
packages/routes     RouteAdapter + correspondent simulator + tokenized route
packages/ledger     The five contracts, an in-memory ledger that runs them, the Fabric Gateway client
packages/scenarios  Six seeded scenarios with fixed clocks and a seeded ledger
chaincode/corridor  The same contracts as Fabric chaincode (fabric-contract-api), tested on a mocked stub
network/            Local 4-org DRUNIX network: compose, channel config, ccaas builder, deploy scripts
docs/               ARCHITECTURE.md, DATA.md (why each simulated number), PLAN.md, DEMO.md, PITCH.md
```

The live demo click path is in [docs/DEMO.md](docs/DEMO.md); the pitch structure, talking points and an honest
"what works, what does not" list are in [docs/PITCH.md](docs/PITCH.md), with the submission deck in
[docs/pitch/](docs/pitch/).

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the rails, the shared ledger and the smart contracts
fit together, [docs/DATA.md](docs/DATA.md) for where every simulated number comes from, and
[docs/PLAN.md](docs/PLAN.md) for progress.
