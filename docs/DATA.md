# Simulated data: what we chose and why

Every number below is **illustrative seed data**. None of it is a quote from a bank, a live market rate or a
published statistic. The UI labels these numbers "simulated", and the banner says "Prototype on synthetic data".

There are three kinds of justification. We do not claim a value is "real" when the reason is a design choice.

- **Structural:** the *shape* is how the real system works (for example, intermediaries deduct from the
  principal, or banks credit INR only inside processing windows). We are confident about these.
- **Order of magnitude:** a round number in a plausible range, chosen so the demo is believable. It is **not
  sourced**. Before quoting any of these in the pitch, replace them with a cited figure or say "illustrative".
- **Demo design:** the value is tuned so a scenario shows something specific (for example, that the
  correspondent route can win). We say so openly.

## 1. FX rates

| Value | Where | Kind | Why |
|---|---|---|---|
| SGD/INR mid **64.85**, USD/INR mid **84.10** | `packages/scenarios/src/seed.ts` | Order of magnitude | Round numbers in the general range of these pairs. Not a snapshot of any date. Both routes use the **same mid**, so the comparison stays fair whatever the level is. |
| Rates are `decimal.js` strings; money is `bigint` paise and cents | `packages/core/src/money` | Structural | Floats lose paise. Banker's rounding happens once, in `convert.ts`. |

## 2. Correspondent route (simulated)

| Value | Kind | Why |
|---|---|---|
| Hops: buyer's bank → correspondent → ADBankIN inward desk | Structural | The usual cross-border path for an SGD or USD payment into an Indian AD bank. |
| Intermediary deductions are taken **from the principal** (SGD 10; USD 15) | Structural (amount: order of magnitude) | Under shared charges (SHA), intermediaries deduct their fee from the amount in flight, so the exporter receives less than was sent. The amounts are illustrative. |
| USD via New York: up to **USD 25 unadvertised** extra | Demo design | Unknown deductions on the USD leg are the problem reconciliation solves. Scenario (e) injects exactly this, so the "short payment caught" metric has something to catch. |
| AD bank FX spread **75 bps** (SGD), **100 bps** (USD) vs mid | Order of magnitude + demo design | Card-rate spreads for small exporters are wider than the wholesale spread. We kept 75 bps on purpose, not higher: with a wider spread the correspondent route could never win, which would break the rule that **it must be able to win** (scenario b). The earlier prototype used 180 bps; we dropped it for that reason. |
| Inward remittance fee **Rs 500** | Order of magnitude | A flat inward fee is common; the amount is illustrative. |
| Cut-offs: SG 15:00 SGT, correspondent 16:30 SGT, NY 17:00 ET, ADBankIN 10:00–16:00 IST | Structural (times: order of magnitude) | A missed cut-off is what turns a Friday-evening payment into a Monday credit (scenario a). Exact cut-offs vary by bank. |
| Processing time per hop: 60–180 minutes | Order of magnitude | Keeps the timeline readable. |
| Quote valid for **15 minutes** | Demo design | Long enough to explain on stage. |

## 3. Tokenized route

| Value | Kind | Why |
|---|---|---|
| tSGD and tINR are **tokenized bank deposits** issued by BuyerBankSG and ADBankIN | Structural | Permissioned deposit tokens are bank liabilities, not crypto and not stablecoins (CLAUDE.md hard rule). |
| PvP: both legs or neither, AND endorsement of 3 orgs | Structural | This is how an atomic Fabric transaction behaves: a refused endorsement means nothing is ordered or committed. Scenario (d) shows it. |
| FX provider spread **30 bps** + network/liquidity fee **SGD 25** | Order of magnitude + demo design | Tighter than a card rate (wholesale liquidity, no hops), but the **fixed** SGD 25 fee makes the tokenized route lose on small invoices. That is why the correspondent route wins scenario (b), an SGD 1,000 invoice. |
| PvP finality **5 minutes** | Order of magnitude | Endorse, order and commit on a permissioned network takes seconds to minutes; we use 5 to be conservative. |
| INR payout only in ADBankIN windows **09:30–17:30 IST**, 30-minute slots | Structural (times: demo design) | The ledger runs 24/7, but crediting the exporter's account is still a bank process. This stops us from claiming "instant end-to-end settlement" (hard rule). |
| PvP limit **SGD 2,50,000** per settlement | Demo design | A per-transaction cap is a normal control. Its size is illustrative. |
| FX provider liquidity **Rs 5 crore** of tINR | Demo design | Enough for all six scenarios; the bank view shows it falling as payments settle. |
| Quote valid for **60 seconds** | Demo design | Both legs are locked at execution, so a short validity is realistic for a firm FX quote. |

## 4. Compliance and regulatory

| Value | Kind | Why |
|---|---|---|
| PAN, IEC and GSTIN formats (GSTIN contains the PAN) | Structural | These are the public formats. The GSTIN checksum character is **not** validated. |
| Synthetic PANs, GSTINs, IECs, BICs, company names | Synthetic | Made up for the demo. They do not identify real entities. |
| Sanctions list (2 names) | Synthetic | Not a real list. Matching is exact after cleanup; real screening is fuzzy. |
| HS restriction on prefix 9301 | Synthetic rule | Shows how an HS rule removes an invoice or a single route. |
| Realisation period **9 months** from shipment | Order of magnitude, **unverified** | Labelled illustrative. Confirm against the current RBI Master Direction before stating it. We never say a flow is RBI/FEMA-approved. |
| Purpose codes **P0102** / **P0103** | **Unverified mapping** | Labelled "illustrative mapping" in the UI and API. |
| Realisation record | Simulated | Labelled "SIMULATED e-BRC / FIRA-style record. Not issued by a bank or DGFT." |

## 5. Calendars

| Value | Kind | Why |
|---|---|---|
| SG, IN and US 2026 holidays | Order of magnitude | Representative dates for the demo, not an official calendar. US Thanksgiving (26 Nov 2026) is used by scenario (e). |
| India: **every Saturday closed** | Simplification | Indian banks actually close on the 2nd and 4th Saturdays. This simplification only ever makes the correspondent route slower, and the code comment says so. Fixing it is a small, tested change if a judge asks. |

## 6. Optimizer policy

| Value | Kind | Why |
|---|---|---|
| Carry cost **12% p.a.** in the balanced profile | Demo design | A working-capital cost for an MSME, used to price waiting time. It is shown in the decision's policy so anyone can change it. |
| Balanced = mean(net, worst case) − carry cost | Design | Rewards a certain amount and an earlier landing, without hiding the cost. |

## What to say in the pitch

- Say "illustrative" for every fee, spread, limit and time, and point at the "simulated" tags.
- The claims you **can** make are structural: atomic PvP, deductions from principal, bank payout windows, an
  on-chain duplicate registry, a tamper-evident audit log. These are demonstrated by tests, not by our numbers.
- Do not quote market-wide statistics (average remittance cost, share of short payments, settlement times)
  unless the team adds a source for them here first.

## How to replace a number

Each value lives in one place: `packages/scenarios/src/seed.ts` (rates, reference data, ledger seed),
`packages/routes/src/correspondent/simulator.ts` (`CORRESPONDENT_CORRIDORS`),
`packages/routes/src/tokenized/adapter.ts` (`TOKENIZED_CONFIG`), `packages/routes/src/calendars.ts`, and
`packages/core/src/optimizer/optimize.ts` (`DEFAULT_POLICY`). Change it, run `pnpm test`, and update the
expected values the tests print if they fail. Those tests exist so that no number changes silently.
