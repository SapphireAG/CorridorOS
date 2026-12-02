# Pitch: structure, talking points and honest status

15 minutes for team BigYahus, Drunix Hackathon with Citi (CHL-7007). The submission deck follows the
hackathon template: a **Lean Canvas** and an **Artifacts** slide (`docs/pitch/CorridorOS-Lean-Canvas.pptx`).
The live demo click path is in [DEMO.md](DEMO.md).

Ground rule for every number: fees, spreads, limits and times are illustrative seed data. Say "illustrative"
and point at the "simulated" tags. Do not quote market statistics we have not sourced in [DATA.md](DATA.md).

## 1. Running order (15 minutes)

| Min | Section | Slide or screen | Goal |
|---|---|---|---|
| 0:00 to 1:30 | The problem | Lean Canvas: Problem, Customer segments | The judge feels the exporter's pain: "how much INR, when, and why?" |
| 1:30 to 3:00 | What CorridorOS is | Lean Canvas: Solution, UVP, High-level concept | One sentence: one invoice, two rails, one explained decision |
| 3:00 to 9:00 | Live demo | Dashboard, [DEMO.md](DEMO.md) steps 1 to 10 | Show it working, including the correspondent route winning and a failure |
| 9:00 to 11:00 | Why it is credible | Lean Canvas: Unfair advantage; README architecture diagram | Real chaincode on DRUNIX, 4 orgs, atomic PvP, tests |
| 11:00 to 12:30 | Business | Lean Canvas: Channels, Key metrics, Cost structure | Banks adopt through the API; how it pays |
| 12:30 to 13:30 | Honest status and next steps | Section 4 below | What is real, what is simulated, what is next |
| 13:30 to 15:00 | Close and Q&A | Artifacts slide | Repo link, demo in repository |

## 2. Talking points

### Problem (1:30)

- An MSME exporter in India invoices a buyer in Singapore (or, more often, in USD). Before the money moves,
  they cannot see how many rupees will land, or when.
- The correspondent chain deducts fees from the principal along the way, so the exporter finds out what they
  were paid only after it lands, and a short payment is often noticed late or never.
- A Friday-evening payment that misses a cut-off waits for Monday. Holidays at an intermediary (Thanksgiving in
  New York for a USD invoice) add days the exporter never chose.
- Proving realisation (for an e-BRC/FIRA-style record) and proving that an invoice was not financed twice
  means chasing three banks.

### Solution (1:30)

- **One invoice becomes one workflow**: invoice, compliance gate, route quotes, decision, settlement, INR
  payout, reconciliation, audit record. Eight steps, each idempotent and retry-safe.
- **Two rails compared like for like**: net INR landed, landing time, all-in cost in bps, FX spread against mid,
  quote expiry. The correspondent rail is simulated; the tokenized rail is real chaincode.
- **A deterministic optimizer** with four profiles (balanced, cheapest, fastest, most certain) that explains
  every decision in rupees and hours. No AI in the routing decision.

### What is new (the novelties)

1. **Rail-neutral routing with an explanation.** CorridorOS does not assume tokenized always wins. In
   scenario b the correspondent route wins on a small ticket, and the screen says why in one sentence. Each
   rail is one `RouteAdapter`, so a third rail (for example a PA-CB collection account) is one new file.
2. **Compliance as a hard gate, on the ledger.** Bank attestations live in `ComplianceAttestation`; a route
   without them is removed before scoring, never outscored, and shown greyed out with the reason.
3. **Atomic PvP with automatic fallback.** tSGD and tINR swap in one transaction that needs the endorsement of
   ADBankIN, BuyerBankSG and FXProvider. If one bank refuses, nothing moves, and the workflow re-quotes and
   settles on the correspondent route by itself (scenario d).
4. **"Never instant" honesty.** The tokenized leg settles in minutes, but the INR payout waits for the bank's
   processing window, and the screen shows that window. We never claim instant end-to-end settlement.
5. **Reconciliation that names the bank.** Expected vs received, with each deduction attributed to the hop
   that took it, including the ones the quote did not advertise (scenario e).
6. **Verifiable audit without calling three banks.** Every workflow event is hash-chained; the chain head is
   anchored on the shared ledger; the auditor recomputes the chain in the browser and checks the anchor.
   One edited event turns PASS into FAIL.
7. **Privacy by construction.** Only hashes and token movements go on the shared ledger. Invoice lines, KYB
   documents and deal terms stay off-chain or in a private data collection; the chaincode rejects PvP terms
   sent any other way.
8. **One set of contract rules.** The in-memory ledger and the DRUNIX chaincode run the same contract
   functions, so the fast demo and the real network cannot drift apart.

### Why it is credible (2:00)

- Runs on a **local 4-org DRUNIX network** (`npcioss/drunix-*` images): ADBankIN, BuyerBankSG, FXProvider and
  an Auditor org. All six scenarios pass on it (`LEDGER=drunix pnpm vitest run drunix`).
- We documented six DRUNIX setup findings that are not in its README (ARCHITECTURE.md section 7): a useful
  contribution back to the DRUNIX community.
- **126 automated tests** (unit, scenario, chaincode and API; 2 more run against Postgres and the live network) in CI on every push. Money is integer paise and cents;
  rounding happens in exactly one function.
- A fresh clone runs `pnpm install && pnpm test && pnpm demo` with no network and no secrets.

### Business (1:30)

- **Customers**: Indian MSME exporters (the user) and their AD banks (the buyer). Bank operations and auditors
  are the other two roles in the product.
- **Channel**: banks integrate the REST API; the dashboard is one client of it. A bank can white-label the
  exporter view.
- **Revenue** (proposal, not validated): per-transaction platform fee charged to the bank, plus a licence for
  bank operations and audit tooling. Do not quote a price.
- **Cost**: ledger nodes per participating bank, integration, compliance operations, FX liquidity provision
  (borne by the FX provider).

### Close (30 seconds)

"Before you commit, CorridorOS tells you how much INR, when, and why. After, it proves it. On whichever rail is
better for that invoice, including the old one."

## 3. Questions to expect

| Question | Answer |
|---|---|
| Is this crypto or a stablecoin? | No. tSGD and tINR are permissioned tokenized bank deposits, issued and redeemed only by the issuing bank, held only by allow-listed parties. |
| Is this RBI/FEMA approved? | No, and we do not claim it is. The purpose codes and the realisation record are illustrative "e-BRC/FIRA-style" outputs. |
| Where do your numbers come from? | Illustrative seed data, every source and assumption in docs/DATA.md. The claims are structural (atomic PvP, deductions, payout windows), proven by tests, not by our numbers. |
| Why would the correspondent route ever win? | Fixed fees dominate small tickets (scenario b), and a route without attestations is not eligible (scenario c). The optimizer is rail-neutral. |
| What happens if the ledger fails mid-payment? | PvP is both legs or neither. On failure before finality the workflow re-quotes and settles on correspondent (scenario d). |
| Why DRUNIX and not public chains? | Permissioned membership, endorsement policies per bank, private data collections, and Fabric v2.5 compatibility. |
| Did you use the full DRUNIX topology? | One peer per org on the DRUNIX images. Lite/committing peer split, vscc and YugabyteDB are not switched on (about 20 containers for 4 orgs); the code does not depend on the topology. |
| Is there AI in it? | Not in the routing decision. The optimizer is deterministic: same inputs, same decision, explained in words. |

## 4. What works and what does not

### Works end to end (demonstrated and tested)

- All six scenarios, from invoice to AUDITED, on the in-memory ledger and on the 4-org DRUNIX network.
- Compare screen with four profiles, quote expiry, greyed-out ineligible route with its reason.
- Live timeline over server-sent events, including the fallback.
- Reconciliation with per-bank deductions and the downloadable realisation record.
- Auditor verification with an on-screen tamper demo.
- Bank operations desk, live (refreshes every 2 seconds): compliance queue with on-chain attestations,
  in-flight settlements, liquidity and limits, exceptions, ledger feed with endorsers per transaction.
- Scorecard on the invoices page with the four demo metrics (`GET /api/metrics`).
- Event store in memory or PostgreSQL; CI with lint, typecheck and tests.

### Simulated (say so)

- The correspondent rail (no SWIFT connection; pacs.008-shaped messages only).
- All fees, FX rates and spreads, limits, cut-offs and holiday calendars.
- Tokenized route quotes (the settlement itself is real contract logic).
- Exporters, buyers, banks, identifiers. Purpose codes and realisation records are illustrative.

### Not done, or partly done

- **Full DRUNIX topology**: Lite/Committing peer split, the vscc service and YugabyteDB state DB are not used;
  the KeyDB transient store did not work with one peer per org, so it is off.
- **Bank approval action**: the compliance queue is read-only; "approve once" for a fuzzy sanctions hit is not
  built.
- **Third rail** (aggregator collection account, Rs 25,00,000 cap): designed for (`RouteAdapter`), not built.
- **Invoice intake**: JSON upload only; no PDF extraction. Reconciliation handles a payment in several parts
  and credits with the wrong reference; one credit settling several invoices is not built.
- **Real auth**: role switcher with seeded demo users.
- **Falcon / Kubernetes**: not attempted. Local docker compose only.
- **Recorded fallback video and LICENSE**: still to do by the team.
