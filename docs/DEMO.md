# Live demo: click path

About 6 minutes of the 15-minute slot. Every number on screen is synthetic and labelled "simulated"; say
"illustrative" whenever you read one out (see [DATA.md](DATA.md#what-to-say-in-the-pitch)).

## Before you go on stage

```bash
pnpm install
pnpm demo                 # API on :4000, dashboard on http://localhost:3000, demo clock Fri 20 Nov 16:00 IST
```

- Open http://localhost:3000/exporter in a full-screen browser window at 1440 px or wider, zoom 110 to 125 %.
- Press **Reset demo** so every invoice shows "Quoted" and the scorecard's bottom two tiles show "-".
- Optional, for the ledger slide: run `pnpm network:up` beforehand and start with `LEDGER=drunix pnpm dev`
  instead. The header badge then reads "DRUNIX network, 4 orgs". Rehearse on the in-memory ledger first: the
  screens and scenarios are identical, and the demo must never depend on Docker.
- Tip: with two browser windows side by side (Exporter left, Bank operations right), confirming scenario d shows the
  in-flight row, the fallback exception and the new ledger blocks appear on the bank desk without a reload.
- Keep the recorded fallback video open in a second tab (link below) in case the laptop or projector fails.

## The click path

| # | Time | Screen | Do | Say (one line) |
|---|---|---|---|---|
| 1 | 0:00 | **Invoices** | Point at the scorecard, then the scenario column | "Six real-shaped invoices. Four numbers we promised: cost and time per rail, short payments caught, audits verified." |
| 2 | 0:30 | **Invoice a, Compare** | Open KTX-2026-0142. Let the room read the two cards | "Same invoice, two rails. Net INR landed is the biggest number. Tokenized lands Rs 3,128 more and almost 3 days sooner, because the correspondent missed the Friday 15:00 SGT cut-off." |
| 3 | 1:15 | Compare | Click **Cheapest**, **Fastest**, **Most certain**, back to **Balanced** | "Deterministic optimizer. Same inputs, same answer, and every answer comes with its reason. No AI in the routing decision." |
| 4 | 1:45 | **Invoice b, Compare** (via Load demo scenario) | Open SMS-26-0907 | "We are not selling one rail. On a SGD 1,000 ticket the tokenized fixed fee outweighs the tighter spread: correspondent wins by Rs 181." |
| 5 | 2:15 | **Invoice c, Compare** | Open PPC/EXP/2026/311 | "Compliance is a gate, not a score. No buyer attestation on the ledger, so the tokenized route is removed and shown greyed out with the reason." |
| 6 | 2:45 | **Invoice d** | Press **Confirm and pay via Tokenized**. Watch the live timeline | "The FX provider's peer refuses to endorse. Both legs or neither: nothing moved. The workflow re-quotes and settles on correspondent automatically." |
| 7 | 3:45 | **Invoice e** | Confirm. When it lands, open step 3 **Settled and reconciled** | "USD via New York over Thanksgiving. Rs 2,081 short. Reconciliation catches it and names the bank: an unadvertised USD 25 deduction." Press **Download realisation record**. |
| 8 | 4:30 | **Bank operations** | Scroll: exceptions, compliance queue, ledger feed. The desk is live (green "Live" dot): it refreshes every 2 seconds and highlights new ledger transactions | "The bank sees the fallback and the short payment as exceptions, and every ledger transaction with who endorsed it, as it commits." |
| 9 | 5:00 | **Auditor** | Select KTX-2026-0151, press **Verify** (PASS). Tick **tamper**, press **Verify** (FAIL) | "The auditor recomputes the hash chain in the browser and checks it against the anchor on the shared ledger. Edit one event and it fails." |
| 10 | 5:45 | **Invoices** | Back to the scorecard | "Short payments caught 1 of 1, audits verified 2 of 2. That is the loop: quote, decide, settle, prove." |

Scenario f (duplicate invoice blocked by the registry) is optional: confirm the second KTX-2026-0142 row and it
ends "Duplicate rejected". Use it if a judge asks about double financing.

## If something goes wrong

| Problem | Recovery |
|---|---|
| A screen shows "Cannot reach the CorridorOS API" | `pnpm demo` stopped. Restart it; all state is seeded, nothing is lost that matters. |
| A workflow is half-way and you want to rerun | **Reset demo** on the Invoices page. |
| DRUNIX network is slow or down | Stop, run `pnpm demo` (in-memory ledger). Same screens, same results. |
| Projector or laptop fails | Play the recorded video. |

Recorded fallback video: _add the link here once recorded (record steps 1 to 10 at 1440 px)._

## Screenshots

| Screen | File |
|---|---|
| Invoices with the scorecard | [img/invoices-scorecard.png](img/invoices-scorecard.png) |
| Compare (hero) | [img/compare.png](img/compare.png) |
| Fallback on the live timeline | [img/fallback-timeline.png](img/fallback-timeline.png) |
| Short payment caught | [img/short-payment.png](img/short-payment.png) |
| Auditor verify | [img/auditor-verify.png](img/auditor-verify.png) |
