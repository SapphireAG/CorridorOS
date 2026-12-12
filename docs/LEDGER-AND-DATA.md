# Ledger, settlement and data boundaries

## 1. Why the workflow uses a ledger

The ledger lets participating organisations share three kinds of evidence. The invoice registry remembers a commercial fingerprint to reject a second presentation. The tokenized settlement contract updates both currency legs in one validated transaction. The audit contract fixes an event sequence and digest so an auditor can check the off-chain history later. The application handles quotes, exports, bank operations views, and the modelled account credit.

```mermaid
flowchart TB
    API[CorridorOS API and workflow] --> LC[LedgerClient]
    LC -->|Register fingerprint| R[InvoiceRegistry]
    LC -->|Read attestation and holder status| C[ComplianceAttestation and TokenizedDeposit]
    LC -->|Propose and execute| P[PvPSettlement]
    LC -->|Redeem after settlement| T[TokenizedDeposit burn]
    LC -->|Write final sequence and digest| A[AuditAnchor]
    R --> W[(Channel world state)]
    C --> W
    P --> W
    P --> D[(pvpTerms private collection)]
    T --> W
    A --> W
    API --> E[(Off-chain workflow events)]
    A --> V[Auditor checks sequence and digest]
    E --> V
```

| Organisation ID | Commercial role | How it participates here |
| --- | --- | --- |
| `ADBankINMSP` | Indian exporter’s bank | Registers invoice, submits PvP, issues and burns tINR, publishes audit anchor |
| `BuyerBankSGMSP` | Singapore buyer’s bank | Issues tSGD, attests buyer, endorses PvP |
| `FXProviderMSP` | FX intermediary | Holds both token types, delivers tINR and receives tSGD, endorses PvP |
| `AuditorMSP` | Read-only ledger observer | Queries anchors and world state, observes blocks and endorsements |

`LedgerClient` is the application façade. It maps a bank BIC to its ledger organisation, derives holder IDs, optionally namespaces ledger references, and selects the caller for each contract. In DRUNIX mode, the app uses local `User1` identities generated for the four organisations by `cryptogen` and loads each organisation’s TLS and signing materials. The application’s role tabs are separate from those ledger identities. [Ledger façade](../packages/ledger/src/client.ts) · [Gateway identities](../packages/ledger/src/fabric.ts) · [Local crypto generation](../network/scripts/crypto.sh)

## 2. How the two backends work

| Backend | Runtime path | What it demonstrates |
| --- | --- | --- |
| Default `LEDGER=fake` | `LedgerClient` → `InMemoryLedger` → shared contracts on buffered maps | Contract rules, atomic write application, deterministic scenario execution, and a synthetic ledger feed |
| Test `ChaincodeLedger` | Workflow → mocked Fabric stub → chaincode wrappers → shared contracts | Wire and argument handling, private collection writes, policy configuration, and equivalence with the in-memory run |
| `LEDGER=drunix` | `LedgerClient` → `FabricLedger` → Fabric Gateway → peers, ordering service and chaincode | Actual endorsement and validation on the local permissioned channel, auditor-peer reads, and block-derived transaction metadata |

There are five business contracts plus a `Network` configuration contract. The contract functions in `packages/ledger/src/contracts.ts` run against `TxContext`. The in-memory implementation buffers public and private writes and only applies them on successful completion. The chaincode wrapper validates the caller and wire arguments, then runs the same synchronous contract through `runOnStub`. When a contract requests an uncached read, the bridge fetches it from the asynchronous Fabric stub and reruns the deterministic evaluation. Only the final successful run flushes its writes and event payloads. [Shared rules](../packages/ledger/src/contracts.ts) · [Transaction interface and buffering](../packages/ledger/src/state.ts) · [Chaincode bridge](../chaincode/corridor/src/stub-tx.ts)

| Contract | State or responsibility |
| --- | --- |
| `Network` | `CFG~network` stores membership and limits and identifies the FX holder |
| `InvoiceRegistry` | `INV~{hash}` stores the fingerprint’s workflow reference, registering organisation, and status |
| `TokenizedDeposit` | `BAL~{token}~{holder}`, `ALLOW~…`, `SUPPLY~…` track balances, allowed holders, and supply |
| `ComplianceAttestation` | `ATT~{subject}~{msp}` records a scoped, expiring, revocable attestation hash |
| `PvPSettlement` | `PVP~{id}` holds the proposal’s state and terms digest. Private terms are keyed by the settlement ID. |
| `AuditAnchor` | `AUD~{workflowId}~{seq}` stores append-only anchors with increasing sequence |

## 3. Follow a tokenized payment

```mermaid
sequenceDiagram
    participant O as Workflow and tokenized adapter
    participant L as LedgerClient
    participant G as Ledger backend
    participant P as PvP and deposit contracts
    participant S as Public and private state
    O->>L: settlePvp with invoice, amounts, parties, expiry
    L->>G: Propose using settlement ID and private terms
    G->>P: PvPSettlement.propose
    P->>S: Store terms in pvpTerms and their digest in PVP record
    L->>G: Execute the same settlement ID
    G->>P: PvPSettlement.execute
    P->>S: Read registration, terms, attestations, limits and balances
    alt Valid execution and required peer endorsements
        P->>S: Commit four balance updates and mark invoice settled
        G-->>L: Executed transaction reference
        L-->>O: Settlement confirmed
        O->>L: Redeem tINR at modelled payout slot
        L->>G: TokenizedDeposit.burn
        O->>O: Record modelled account credit and reconcile
    else Execution fails before finality
        G-->>L: Failure with no committed balance changes
        L-->>O: Failure result
        O->>O: Requote and select an eligible alternative
    end
```

The diagram combines contract evaluation and validation into one flow. On Fabric, peers first simulate the same proposal and endorse its result. The ordering service sequences submitted transactions into blocks. Peers validate each transaction and apply state changes only if valid. ADBankIN submits the PvP. BuyerBankSG, ADBankIN and FXProvider must all endorse updates to the `PVP~` key. Deposit balance keys have issuer-specific endorsement. Other keys generally follow the chaincode-level `OutOf(2, ADBankIN, BuyerBankSG, FXProvider)` peer policy, plus caller checks in the contract. [Gateway submit path](../packages/ledger/src/fabric.ts) · [State-based policies](../chaincode/corridor/src/corridor.ts) · [Deployment policy](../network/scripts/lib.sh)

```mermaid
flowchart LR
    S[Buyer tSGD balance] -->|Debit buyer and credit FX provider| X[FX provider tSGD balance]
    Y[FX provider tINR balance] -->|Debit FX provider and credit exporter| I[Exporter tINR balance]
    I -->|Separate burn at payout| B[Modelled exporter INR account credit]
```

The two transfer arrows feed one execution transaction. A successful proposal is already a separate transaction and can leave a `PROPOSED` record even if execution fails. In Scenario D, the fake ledger injects an endorsement refusal and records no successful execution. The DRUNIX client deliberately omits the FX provider from the requested endorsing organisations. The execution is ordered but marked `ENDORSEMENT_POLICY_FAILURE` at validation, leaving balances unchanged. `FabricLedger.rejected` keeps invalid transaction metadata for inspection by the integration test. The bank’s committed feed shows valid transactions only. On retries, the client can recover the reference for an already executed settlement by querying its record. [Fault setup](../packages/scenarios/src/index.ts) · [DRUNIX scenario test](../apps/api/src/workflow/drunix.test.ts) · [Settlement client](../packages/ledger/src/client.ts)

## 4. Where data lives

```mermaid
flowchart LR
    A[Invoice fields, identifiers and line items] --> O[(API invoice memory)]
    A -->|Selected identity fields| H[Canonical JSON and SHA-256]
    H --> I[(Shared invoice fingerprint and registry metadata)]
    Q[Quote, rules, settlement and payout details] --> E[(Off-chain event store)]
    E -->|Final sequence and digest| F[(Shared audit anchor)]
    P[Exact PvP proposal terms including FX rate] -->|Transient map| C[(pvpTerms collection)]
    C -->|Terms digest and proposal metadata| M[(Shared PvP record)]
    T[Token balances and movements] --> M2[(Shared ledger state and transaction events)]
    Y[Seeded bank attestations] -->|Hash and scoped metadata| K[(Shared attestation record)]
```

| Data | Visibility and example |
| --- | --- |
| Invoice and business identifiers | Invoice store and API off-chain. Selected fingerprint fields are hashed before shared registration. Registered ledger records expose a workflow reference and registry status. |
| Holder identities | Stable pseudonymous IDs derived from raw IDs by `subjectId`. Equality can be correlated because the derivation is deterministic. |
| Compliance evidence | Synthetic KYB inputs drive the off-chain gate. The attestation contract stores a subject, scope, status, expiry and digest. This implementation seeds hashes and has no KYB document ingestion path. |
| Quote and workflow detail | Off-chain events retain checks, chosen quote, settlement and reconciliation payloads. Every event is hashed, and the final event digest is anchored. |
| PvP proposal terms | Original terms JSON, including agreed rate, is passed under the transient `terms` key. `pvpTerms` currently includes the three active organisations and Auditor. The public proposal state holds its digest. |
| Movement data | Shared balance state and ledger events contain token amounts. The `PvpExecuted` event includes both leg amounts. Transaction metadata includes the submitting and endorsing organisations when running on DRUNIX. |

The useful pitch wording is “share enough to verify the transaction while keeping the invoice document and quote off the shared ledger.” For a real deployment, decide which movement attributes and identifiers may be visible to each participant and how evidence is retained. [Wire mapping](../packages/ledger/src/wire.ts) · [Private collection membership](../chaincode/corridor/collections_config.json) · [Event payloads](../packages/ledger/src/contracts.ts)

## 5. How audit verification works

```mermaid
flowchart LR
    G[Genesis: 64 zeroes] --> E0[Event 0 digest]
    E0 --> E1[Event 1 digest]
    E1 --> EN[Last business event digest]
    EN --> AU[Compute prospective AUDITED digest]
    AU --> AN[(Ledger anchor: sequence and head hash)]
    AU --> AP[(Append AUDITED to event store)]
    AP --> BR[Auditor recomputes hashes in browser]
    AN --> BR
    BR --> V{Sequence and digest agree?}
    V -->|Yes| OK[Verify anchored history]
    V -->|No| BAD[Show verification failure]
```

Each event hashes canonical JSON containing the chain version, workflow ID, sequence, type, time, actor, payload and previous hash. Canonical JSON sorts keys and represents `bigint` as decimal strings so API and PostgreSQL round trips preserve the hash. `finish` first computes the prospective `AUDITED` event, writes its `(seq, hash)` to the ledger, then appends that event. The chain and anchor are stored via different transactions, so production recovery would need to reconcile failures between those writes.

`GET /api/audit/:workflowId` returns the event log and the anchor retrieved via the Auditor identity. The browser calls the same `verifyAgainstAnchor` function as the API. It checks sequence order, linkage, recomputed hashes and the ledger checkpoint. If valid events follow the anchor, the verifier reports how many remain unanchored. **Demo: tamper with the off-chain log** mutates the browser’s copy of `RECONCILED` and lets the same verifier detect the edit. The guarantee is integrity through the anchored sequence, subject to trust in the retrieved ledger checkpoint and the participants who recorded the events. [Hashing and verifier](../packages/core/src/audit/chain.ts) · [Audit UI](../apps/web/components/AuditViewer.tsx) · [Audit append](../apps/api/src/workflow/engine.ts)

## 6. Local network and the two clocks

The optional `corridor` channel uses four peers, one Raft orderer, one KeyDB instance per peer organisation, LevelDB world state, and a chaincode-as-a-service container. `network/network.mjs` coordinates crypto generation, channel creation and joins, the chaincode package, install and commit, and a smoke test. The configuration uses one peer per organisation and the local transient store. The application submits through gRPC Gateway connections and watches blocks from the Auditor peer. Docker and the platform notes are in the [original architecture document](ARCHITECTURE.md#7-drunix-what-the-repository-shows-and-the-network-we-run). [Network runner](../network/network.mjs) · [Compose topology](../network/compose.yaml)

The payment timeline is pegged to the fixture’s demo clock. `FabricLedger` translates a relative PvP quote deadline to real transaction time before proposal. The workflow still displays the modelled finality and payout times. The network activity feed uses the channel transaction timestamp decoded from blocks. DRUNIX reset creates a new demo namespace, reuses the Gateway connections, and leaves prior valid blocks intact. Seeding tops up demo balances as needed. This lets the fixtures replay while scenario F still collides with the same invoice inside a session. [Gateway deadlines and feed](../packages/ledger/src/fabric.ts) · [Seed behavior](../packages/ledger/src/seed.ts)
