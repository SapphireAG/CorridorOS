# CorridorOS architecture

CorridorOS sits between an MSME exporter and the payment rails. For every export invoice it runs one
workflow, compares the available rails, picks one with a deterministic and explained decision, and
leaves an audit trail that a third party can verify.

    Invoice -> Compliance -> Route selection -> FX quote -> Settlement -> INR payout -> Reconciliation -> Audit record

This document covers three things:

1. How the **rails** plug in (the `RouteAdapter` layer).
2. How the **shared ledger** is organised across the **four organisations** on the DRUNIX network.
3. How the **people** who use CorridorOS (exporter, bank ops, auditor) map onto ledger identities.

> Status: the orchestrator, both route adapters (quote side), the compliance gate, the optimizer and the
> exporter compare screen exist and are tested. The ledger fake (phase 4), chaincode (phase 7) and network
> (phase 8) are designed here and not built yet. See [PLAN.md](PLAN.md).

## 1. System overview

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

Three rules shape everything below:

- **The orchestrator is rail-neutral.** Rails sit behind `RouteAdapter`. The optimizer only sees quotes.
- **The ledger never holds private data.** It holds invoice hashes, attestation hashes, token movements and
  audit anchors. Line items, KYB documents and quotes stay off-chain or in private data collections.
- **Compliance is a hard gate.** It runs before scoring and again on-chain inside the PvP contract.

## 2. The rails

```ts
interface RouteAdapter {
  id: 'correspondent' | 'tokenized';
  eligibility(ctx): Promise<{ eligible: boolean; reasons: string[] }>;
  quote(ctx): Promise<Quote>;
  settle(quote, ctx): Promise<SettlementResult>;
}
```

`quoteAll()` in `packages/routes` runs each adapter in this order:

1. **Compliance gate.** If the invoice fails, every route is blocked. If a route-scoped check fails (for
   example a missing on-chain attestation), only that route is blocked. A blocked route is never quoted.
2. **Eligibility.** Rail-specific rules: currency support, network membership, allow-listed holders,
   PvP limit, FX provider liquidity.
3. **Quote.** Net INR, landing time, fees and worst case.

| | Correspondent route | Tokenized route |
|---|---|---|
| Where it runs | Simulated in `packages/routes/src/correspondent` | Quote in `packages/routes/src/tokenized`; settlement on the ledger |
| Timing | Walks each hop through cut-offs, weekends and holidays (SG, IN, US calendars) | PvP finality in minutes, then ADBankIN's INR payout windows (never "instant") |
| Costs | Intermediary deductions, AD bank FX spread, inward remittance fee | FX provider spread, fixed network + liquidity fee |
| Uncertainty | USD via New York can take unadvertised deductions, so worst case < quoted | Both legs locked by PvP, so worst case = quoted |
| Touches the ledger | Only `InvoiceRegistry` and `AuditAnchor` (every route does) | Also `TokenizedDeposit`, `PvPSettlement`, `ComplianceAttestation` |

**Adding a third rail** (the stretch "aggregator collection account" route) means writing one more adapter
with its own eligibility rule (the Rs 25,00,000 cap) and adding its id to the `RouteId` union. The
optimizer, API, UI cards and ledger contracts do not change.

**Fallback.** If tokenized settlement fails *before finality* (endorsement refused, MVCC conflict,
timeout), nothing was committed: neither leg moved. The workflow records `FALLBACK_REQUOTE`, re-quotes the
correspondent route and settles there. Fabric-style ledgers have deterministic finality: once the block with
a valid transaction is committed, it is final; there are no forks to wait out.

## 3. The shared ledger: four organisations

```mermaid
flowchart TB
  subgraph ch["Channel: corridor-sg-in"]
    direction LR
    A["ADBankIN<br/>exporter's AD bank<br/>issues tINR<br/>peer + CA"]
    B["BuyerBankSG<br/>buyer's bank<br/>issues tSGD<br/>peer + CA"]
    F["FXProvider<br/>quotes and provides liquidity<br/>holds tSGD and tINR<br/>peer + CA"]
    U["Auditor<br/>read-only observer<br/>peer + CA, never endorses"]
  end
  O[["Ordering service (Raft)"]]
  A & B & F & U --- O
```

| Org (MSP) | Role on the network | Endorses | Issues | Holds tokens |
|---|---|---|---|---|
| `ADBankINMSP` | Exporter's authorised dealer bank. Operates CorridorOS for its exporters. Pays INR out. | Yes | tINR | Custodial wallets for its exporters |
| `BuyerBankSGMSP` | Buyer's bank in Singapore | Yes | tSGD | Custodial wallets for its buyers |
| `FXProviderMSP` | FX liquidity provider: quotes the rate, sells tINR for tSGD | Yes | none | Its own tSGD and tINR inventory |
| `AuditorMSP` | Regulator / auditor. Reads the full public state and its permitted collections. | **No** | none | none |

One channel, `corridor-sg-in`, carries the Singapore to India corridor. A second corridor would be a
second channel with its own issuers, so the token supply of one corridor cannot leak into another.

**Ordering.** For the local demo, one Raft orderer node is enough. A realistic deployment has each bank
operate at least one Raft node, so no single institution controls ordering.

### What is public, what is private

| Data | Where it lives | Who can read it |
|---|---|---|
| Invoice fingerprint (`sha256` of canonical invoice id fields) | Public state, `InvoiceRegistry` | All four orgs |
| Invoice line items, PDF, shipping documents | Off-chain, CorridorOS database | The exporter and its bank |
| KYB documents (IEC, GSTIN, PAN proofs, buyer KYB) | Each bank's implicit private collection | Only that bank |
| Compliance attestation **hash** + expiry | Public state, `ComplianceAttestation` | All four orgs |
| PvP deal terms (exact amounts, rate, expiry) | Collection `pvpTerms` | ADBankIN, BuyerBankSG, FXProvider, Auditor |
| Token balances and movements | Public state, keyed by **pseudonymous holder id** | All four orgs |
| Audit chain head (hash + sequence) | Public state, `AuditAnchor` | All four orgs |

Holder ids on the ledger are `p_` + `sha256("corridor-subject-v1|" + IEC)` (or the buyer id), not names or IECs. The prototype uses one namespace; production would salt per issuer. The issuing
bank keeps the mapping. The auditor can ask the bank to reveal one mapping per case.

## 4. The smart contracts

All five contracts ship in **one chaincode package**, `corridor`, written in TypeScript with
`fabric-contract-api`. One package means one deploy and one endorsement policy baseline. It also means
`PvPSettlement` can check attestations and move tokens in a **single atomic transaction**: every write in a
Fabric transaction commits or none does.

Common rules for all contracts:

- Amounts are integer minor units, stored as decimal strings and parsed to `bigint`. No floats on-chain.
- Callers are identified by MSP id and certificate attributes
  (`ctx.clientIdentity.getMSPID()`, `assertAttributeValue('role', ...)`).
- Every state change emits a chaincode event the API can stream to the timeline.
- Functions return typed errors (`DUPLICATE_INVOICE`, `NOT_ISSUER`, `NOT_ALLOWLISTED`, `LIMIT_EXCEEDED`,
  `INSUFFICIENT_BALANCE`, `ATTESTATION_MISSING`, `EXPIRED`).
- Time comes from the transaction timestamp (`ctx.stub.getTxTimestamp()`), never the wall clock, so every
  endorsing peer computes the same result.

### InvoiceRegistry

Stops the same invoice being paid or financed twice across banks (scenario f), without either bank seeing
the other's documents.

| Function | Caller | Effect |
|---|---|---|
| `register(invoiceHash, workflowRef)` | Any bank org | Creates `INV~{hash}` with status `REGISTERED`. Rejects with `DUPLICATE_INVOICE` if the key exists. |
| `setStatus(invoiceHash, status)` | The registering bank | `REGISTERED -> SETTLING -> SETTLED -> REALISED`, forward only |
| `get(invoiceHash)` | Anyone on the channel | Status and registering MSP, no commercial data |

### TokenizedDeposit

Tokenized bank deposits: a tINR token is a claim on ADBankIN, exactly like a deposit balance. They are not
crypto and not stablecoins.

| Function | Caller | Effect |
|---|---|---|
| `allowList(token, holderId, expiresOn)` | Issuer of `token` only | Holder may receive or hold the token |
| `mint(token, holderId, amount)` | Issuer only | Customer deposit is converted to tokens; supply goes up |
| `burn(token, holderId, amount)` | Issuer only | Redemption back to the customer's account (the INR payout) |
| `transfer(token, from, to, amount)` | The `from` holder's bank | Both holders must be allow-listed |
| `balanceOf(token, holderId)` | Anyone | |

State keys: `BAL~{token}~{holder}`, `ALLOW~{token}~{holder}`, `SUPPLY~{token}`.
**Key-level endorsement**: each `BAL~tINR~*` key requires ADBankIN's endorsement, and each `BAL~tSGD~*` key
requires BuyerBankSG's. No other org can change a balance of a token it did not issue.

### ComplianceAttestation

Each bank attests that it has done its checks, without sharing the documents.

| Function | Caller | Effect |
|---|---|---|
| `attest(subjectId, scope, attestationHash, expiresOn)` | The subject's bank | Writes `ATT~{subject}~{msp}`. Documents go to the bank's implicit private collection; only the hash is public. |
| `revoke(subjectId)` | Same bank | Marks the attestation revoked |
| `isValid(subjectId, msp, at)` | Anyone, and `PvPSettlement` | True if present, unrevoked and unexpired at `at` |

This is the on-chain twin of the off-chain compliance gate. Scenario c is the off-chain gate seeing that
`BuyerBankSG` has no attestation for the buyer and removing the tokenized route.

### PvPSettlement

The atomic swap: tSGD moves from buyer to FX provider, and tINR moves from FX provider to exporter. Both
legs move or neither does.

| Function | Caller | Effect |
|---|---|---|
| `propose(settlementId, invoiceHash, termsHash, expiresAt)` | ADBankIN (on behalf of the workflow) | Records the intent. The exact terms go into the `pvpTerms` collection. |
| `execute(settlementId)` | ADBankIN | Runs every check, then both transfers, in one transaction |
| `cancel(settlementId)` | Any party before execution | Marks it cancelled |

`execute` checks, in order: settlement not expired; invoice registered and not already settled; terms
match `termsHash`; both banks are members; exporter and buyer attestations valid; both holders
allow-listed; amount within the PvP limit; buyer has enough tSGD; FX provider has enough tINR. Then it
debits and credits four balance keys and sets the invoice status to `SETTLED`.

**Endorsement policy for `execute`**: `AND('ADBankINMSP.peer', 'BuyerBankSGMSP.peer', 'FXProviderMSP.peer')`.
Each party's peer simulates the swap independently and signs only if it agrees. If any one refuses or times
out, the transaction never reaches the orderer. That is the "fails before finality" case that triggers the
fallback (scenario d).

### AuditAnchor

Makes the off-chain, hash-chained event log tamper-evident.

| Function | Caller | Effect |
|---|---|---|
| `anchor(workflowId, seq, headHash, signerMsp)` | The bank running the workflow | Append-only `AUD~{workflowId}~{seq}`; `seq` must increase |
| `latest(workflowId)` | Anyone, mainly the auditor | The current head |

The auditor's **Verify** button downloads the workflow's events, recomputes the hash chain locally
(`core/audit`, the same code the API uses), and compares the result with `latest(workflowId)` read from the
Auditor org's own peer. A match proves that nobody has edited the off-chain log since it was anchored.

### Endorsement policies at a glance

| Operation | Policy |
|---|---|
| Chaincode default | `MAJORITY` of ADBankIN, BuyerBankSG, FXProvider (Auditor excluded) |
| `register`, `attest`, `anchor` | The calling bank + one other bank (default majority) |
| `mint`, `burn`, `allowList` | Issuer peer (key-level policy) |
| `transfer` | Issuer of that token (key-level policy) |
| `PvPSettlement.execute` | `AND` of all three active orgs |
| Collection `pvpTerms` | Members: the 3 active orgs + Auditor; `memberOnlyWrite: true`; Auditor writes blocked in chaincode |

## 5. Users and identities

The people who log into CorridorOS are not Fabric organisations. Each one is a **client identity enrolled by
their organisation's CA**, with certificate attributes the chaincode checks.

| CorridorOS role (UI) | Who | Ledger identity | What they can do on the ledger |
|---|---|---|---|
| **Exporter** | MSME owner or accountant (demo: Kaveri Textiles) | None of their own. ADBankIN acts as custodian and signs with its client identity on the exporter's behalf. | Nothing directly; they see results through CorridorOS |
| **Bank operations** (AD bank) | ADBankIN ops desk | `ADBankINMSP` client, `role=operator` | Register invoices, attest, propose and execute PvP, mint and burn tINR, anchor audits |
| **Bank operations** (buyer's bank) | BuyerBankSG ops desk | `BuyerBankSGMSP` client, `role=operator` | Attest buyers, mint tSGD, endorse PvP |
| (no UI yet) | FX desk | `FXProviderMSP` client, `role=fx` | Endorse PvP, manage its liquidity |
| **Auditor / regulator** | Read-only observer | `AuditorMSP` client, `role=auditor` | Query only. Never endorses or submits. |
| CorridorOS orchestrator | The service itself | `ADBankINMSP` client, `role=orchestrator` | Submits the workflow's transactions through the Fabric Gateway |

The custodial model is deliberate. MSMEs should not manage private keys, and a tokenized deposit is a bank
liability anyway. The bank holds the keys, which is how deposits already work.

In the prototype there is no real login: the header's role switcher picks a seeded demo user. With
`LEDGER=drunix`, the API holds one wallet per org, enrolled from each org's CA, and picks the identity that
matches the action.

## 6. How the code connects to the ledger

```
packages/routes/src/tokenized/adapter.ts   PvpPort interface (what the tokenized route needs)
packages/ledger/src/contracts.ts           the five contracts as pure functions over a TxContext (done)
packages/ledger/                           Ledger interface + InMemoryLedger (fake) + LedgerClient (done)
                                           phase 8: FabricLedger via @hyperledger/fabric-gateway
chaincode/corridor/                        phase 7: the five contracts + unit tests with mocked stubs
network/                                   phase 8: 4-org network config, collections, deploy scripts
```

`LEDGER=fake|drunix` chooses the implementation at start-up. The fake runs the same rules in memory as the
chaincode (same error codes, same atomicity), so the demo never depends on the network being up, and the
scenario tests run with no network at all.

## 7. DRUNIX: what the repository shows, and the plan for phase 8

Read from [github.com/npci/drunix](https://github.com/npci/drunix) (main, commit `8090e0c`, 17 Oct 2026):

- **What it is.** A fork of Hyperledger Fabric, backwards compatible with Fabric v2.5.x (release notes up to
  v2.5.13), Apache-2.0. It adds: the peer split into a **Lite Peer** (endorsement only, stateless) and a
  **Committing Peer** (validation and commit); a stateless **validation service** (`drunix-vscc`) that replaces
  in-peer VSCC; **YugabyteDB** as an SQL state database; and a **KeyDB** transient store shared by an org's peers,
  so private data is not pushed between peers.
- **Test network.** `drunix-network/test-network/network.sh` (the Fabric script with extras): **2 orgs**, each
  with a lite peer, a committing peer and a vscc server, plus a Raft orderer. The database defaults to
  `yugabyte`. Images are `npcioss/drunix-peer:1.0.0`, `npcioss/drunix-orderer:1.0.0` and
  `npcioss/drunix-vscc:1.0.0`, plus `yugabytedb/yugabyte:2025.2.0.0-b131` and `eqalpha/keydb`.
  Binaries are built from source with `make peer orderer configtxgen ...` (needs Go).
- **Chaincode.** `./network.sh deployCC -ccl typescript` is supported, with `-cccg` for private data
  collection configs and `-ccep` for endorsement policies. The TypeScript sample uses `fabric-contract-api ~2.5`,
  and the TypeScript client sample uses `@hyperledger/fabric-gateway ^1.10`. Both match what we planned, so the
  contract code and the `Ledger` interface do not change.

What this means on this machine (Apple silicon, Docker Desktop with **4 GB** of memory, macOS bash 3.2):

1. **Prerequisites are Linux-first.** The README lists Linux, and the scripts need **bash 4+** (`brew install bash`)
   and Go to build the CLI binaries.
2. **Image architecture is unconfirmed.** We could not confirm that the `npcioss/*` images publish an `arm64`
   build. If they are `amd64` only, they run under emulation: slow, but usually workable.
3. **Memory.** Two orgs × (lite peer + committing peer + vscc) + orderer + YugabyteDB + KeyDB is heavy for 4 GB.
   Our design needs **4 orgs**. Plan: raise Docker's memory to 8 GB or more, or run the four orgs as
   "2 peer orgs + 2 orgs added with the addOrg pattern".
4. **Fallback (allowed by CLAUDE.md):** if YugabyteDB, KeyDB or the lite peers do not come up locally, run a
   plain Fabric v2.5 test network with the same chaincode. DRUNIX is backwards compatible, so nothing in our code
   changes.

Phase 8 steps: package `chaincode/corridor` (phase 7, bundling `packages/ledger/src/contracts.ts`); extend the
test network to the four MSPs in §3; deploy with the `pvpTerms` collection config and the `execute` endorsement
policy; implement `FabricLedger` (the `Ledger` interface over the Gateway); switch with `LEDGER=drunix`.

## 8. What is simulated and what is real

| Piece | Status |
|---|---|
| Money arithmetic, compliance rules, optimizer, explanations | Real code, tested |
| Fees, FX spreads, mid rates, cut-offs, holiday calendars | Illustrative seed data, labelled "simulated" in the UI |
| Correspondent route | Simulated (no SWIFT connection); emits pacs.008-shaped messages |
| Tokenized route | Quotes are simulated. Settlement runs the real contract rules (`packages/ledger/src/contracts.ts`) on an in-memory ledger today; the same functions become the chaincode in phase 7 and run on DRUNIX in phase 8 |
| Workflow, reconciliation, audit hash chain and anchor verification | Real code, tested; events in memory or PostgreSQL |
| Purpose codes, realisation deadline, e-BRC/FIRA-style records | Illustrative; not a statement of RBI/FEMA rules or approval |
| Exporters, buyers, banks, BICs, PAN/GSTIN/IEC values | Synthetic |
