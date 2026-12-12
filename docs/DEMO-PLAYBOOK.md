# CorridorOS demo and judge playbook

## Opening pitch

> An Indian exporter waiting on a Singapore invoice needs to know how much INR will arrive, when it will arrive, and what caused any shortfall. CorridorOS screens the invoice, compares an eligible correspondent route with a tokenized bank deposit route, and explains its recommendation before the exporter confirms. The bank can follow exceptions, and the auditor can verify the payment history against a shared ledger anchor. We’ll show the same system choosing both rails and recovering when one cannot settle.

Follow with the prototype boundary in one sentence. “All parties, prices and timing assumptions are synthetic. The default demo executes the same contract rules in memory, and the optional DRUNIX mode executes them on a local permissioned network.” If using DRUNIX, name it as the mode running on stage. [Product context](PRODUCT-GUIDE.md) · [Ledger modes](LEDGER-AND-DATA.md#2-how-the-two-backends-work)

## Start and rehearse

Use the repository’s recommended Node 22 and its pinned pnpm 9.15.4. Do the dependency install before the event. The default app runs locally with the in-memory ledger and event store after dependencies are present.

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm test
pnpm demo
```

If `pnpm` is missing from your terminal but `corepack --version` works, run these from the repository root. The first command installs the dependencies and can be skipped when they are already installed.

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm --parallel --filter @corridor/api --filter @corridor/web dev
```

1. Open `http://localhost:3000`. The homepage goes to the Exporter view. Check `http://127.0.0.1:4000/api/health`. The default response contains `ledger: "fake"` and `events: "memory"`.
2. Open separate tabs for `/exporter`, `/bank`, and `/auditor`. Confirm the prototype banner and the demo clock are visible. If using a projector, make both route cards and the headline readable.
3. From Exporter, use **Reset demo** before the rehearsal and again before the live session. **Load demo scenario** navigates to a fixture and sets its clock. A previously confirmed invoice remains confirmed until Reset demo. Open A’s compare view just before showing it. If the countdown has expired, use **Expired: re-quote** to refresh the preview.
4. Rehearse A → B → D → E, then switch to Bank operations and Auditor. Keep C and F ready for questions. Wait for each workflow to reach `AUDITED` before changing scenarios. The default pace is about one second per event, including the fallback sequence’s extra steps.

## Demo buyer authorization and the Bank Ops report

1. From a fresh demo session, open **A** and click **Request payment via Tokenized deposits (PvP)**. The exporter shows **Waiting for buyer** and the simulated debit of **SGD 12,315.00**. This is the ledger debit after the model’s SGD 25 route fee adjustment. Copy the link and leave the exporter tab open.
2. Open the link in a private browser window and confirm the exporter, invoice reference, and debit. Click **Approve simulated payment** before the link expires. The tokenized link is valid for one real-time minute, and the correspondent link is valid for 15 minutes. If you need another link, use **Replace link** while waiting or start a new request after it expires.
3. Back in Exporter, watch **Buyer authorized payment → Settled → INR credited → Reconciled → Audit record anchored**. The authorization event carries the request ID, expected buyer, approved debit, selected rail, and approval time. A changed quote or lost eligibility at approval sends the request back for exporter review. If the authorized rail fails during settlement, the workflow records a review outcome.
4. Run **D**, **E**, and **F** using the seeded direct-confirm buttons to add a fallback, a short credit, and a duplicate rejection. Let each workflow finish before loading the next. Open **Bank operations**, choose **November 2026**, and apply the period. In a fresh run, expect **3 payouts**, **₹25,86,290.92 credited**, **2 matched credits**, **1 short credit**, **₹2,081.48 shortfall**, **1 fallback**, **1 duplicate rejection**, and **4 / 4 verified rows**. D shows its selected tokenized rail and final correspondent rail. F contributes a rejection and no credited INR.
5. Use A’s **Payment details** link to open the evidence document. Point out the credit value date, settlement reference, buyer authorization, and ledger anchor. Use **Print evidence** and choose **Save as PDF**. Then use **Verify audit chain** and click **Verify**. Back in the report, **Download CSV** and **Print report** use the period shown on screen.

The report includes workflows with activity in the selected IST month. Payout, matched, short credit, and shortfall totals use the payout timestamp. The table marks credits outside the selected period, and the CSV carries a `payout_in_period` flag. Fallbacks and duplicates count in the month of their own events. Audit coverage is the number of fully anchored and verified rows out of all report rows, including rejected and unfinished workflows.

The buyer link is an expiring demo bearer credential. It lives in the URL fragment and is provided to the API in the request body. Share it only with the intended demo buyer. The Bank Ops report uses the dashboard’s demo role access. Request links and invoice documents are in memory. Reset and API restart clear report history, including workflow event rows when the API uses its optional PostgreSQL store. A persisted DRUNIX ledger can retain anchors from an earlier session independently of that history.

### CitiDirect reporting references

- CitiDirect’s public statement guide shows separate customer and bank references, value dates, and PDF and CSV outputs for different uses. CorridorOS gives the operator invoice, settlement, and credit references, along with instruction currency and amount and the IST date of the synthetic credit. [CitiDirect Comprehensive Account Statement guide](https://www.citibank.com/tts/docs/cbs36222-TTS-Comprehensive-Account-Statement-Report-A4-v3.pdf#page=10)
- CitiDirect documents a date-filtered Audit Log Detail report with PDF and CSV formats. CorridorOS uses the same period for the on-screen report, CSV, and printable report, and the individual evidence page includes event time, actor, action, reference, and verification. [CitiDirect Security Manager Guide](https://www.citibank.com/tts/sa/cybersecurity-toolkit/assets/docs/best-practices/CDBE_Security_Manager.pdf#page=174)
- CitiDirect’s incoming payments guide presents a printable transaction detail view, and its Proof of Payment quick guide describes a PDF for a specific payment reference. CorridorOS’s payment evidence uses a separate print view under its own name and labels the underlying activity synthetic. [CitiDirect Incoming Payments guide](https://www.citibank.com/tts/docs/CitiDirect-BE-Document-Center-User-Guide-Incoming.pdf#page=13) · [CitiDirect Proof of Payment guide](https://www.citibank.com/icg/sa/latam/jamaica/citiservice/assets/docs/Proof_of_payment_def.pdf#page=1)

These public examples guide presentation. A Citi integration would need the applicable product specification and bank review.

## Optional DRUNIX rehearsal

With Docker running, the repository installs and smoke-tests the chaincode on a local four-organisation channel. Start the network in advance so image pulls, peer startup and deployment finish before the talk. On Apple silicon, the repository documents amd64 emulation for DRUNIX images. Stop the app session before switching backends, since both modes use the same app ports.

```bash
pnpm network:up
pnpm network:status
LEDGER=drunix pnpm demo
```

Check `GET /api/health` for `ledger: "drunix"`. When rehearsing separately, `LEDGER=drunix pnpm vitest run drunix` checks all six scenarios on the network. Use a fresh default `pnpm demo` session as the fallback if the network is unavailable. In the default mode, describe the endorsement display as simulated. [Runtime commands](../README.md#quick-start) · [DRUNIX integration test](../apps/api/src/workflow/drunix.test.ts)

## Fifteen-minute run of show

| Time | Screen and action | What to say or point at |
| --- | --- | --- |
| 0:00–1:30 | Exporter list and prototype banner | Give the opening pitch. Define “landed INR” as the rupees expected to reach the exporter’s account. |
| 1:30–4:30 | Load **A**, leave **Balanced**, point to both route cards, confirm tokenized | Show the ₹3,128.37 difference and the missed Singapore cut-off. Point to `SETTLED` and then `PAID_OUT`. Explain the difference between token exchange and bank credit. |
| 4:30–6:00 | Load **B**, switch **Balanced → Fastest → Balanced** | The small invoice makes the fixed fee matter. Balanced chooses correspondent, Fastest chooses tokenized. Show the amount and time trade-off on the two cards. |
| 6:00–8:00 | Load **D**, confirm tokenized, watch `FALLBACK_REQUOTE` | The demo forces a pre-finality failure. Both token legs stay unchanged. The engine requotes and settles through correspondent. |
| 8:00–9:30 | Load **E**, point to USD and holiday evidence, confirm correspondent | Explain the New York holiday and the unexpected USD 25 deduction. Point at expected, credited, and shortfall amounts. |
| 9:30–11:30 | Bank operations, then Auditor | Open the exceptions table and show D and E. In Auditor select `DLW-0526-77`, press **Verify**, check the tamper box, press **Verify** again, then clear it and verify once more. |
| 11:30–13:00 | Architecture diagram or return to A’s timeline | Explain API orchestration, the adapter interface, the shared contract rules, and the audit anchor in four sentences. |
| 13:00–15:00 | Judge Q&A | Use C for an attestation question or F for duplicate prevention. Close with what a commercial pilot would test. |

```mermaid
flowchart LR
    A[A: Landed INR and payout time] --> B[B: Preference changes the winner]
    B --> D[D: Recover from one failed rail]
    D --> E[E: Explain a short credit]
    E --> K[Bank: Triage the exceptions]
    K --> U[Auditor: Verify, tamper, verify]
    B -. compliance question .-> C[C: Missing attestation]
    U -. duplicate question .-> F[F: Registry refusal]
```

If the slot is shortened, show A, B’s profile switch, then E and the audit. If the judges focus on the network, use A’s `PvPSettlement:execute` in the bank’s committed feed immediately after A, before later cases add more transactions. Then run D to explain the failed validation path.

## Scenario cue cards and expected outcomes

All dates below use fixture time in IST unless labelled SGT. All numbers are illustrative demo outputs. Use the screen values if you change the fixtures or profile.

| Case | What you should see before confirmation | What you should see after the workflow |
| --- | --- | --- |
| **A** · `KTX-2026-0142` | SGD 12,340 at 16:00 IST / 18:30 SGT Fri 20 Nov. Tokenized quote **₹7,96,231.87 at 16:30 Fri 20 Nov**. Correspondent **₹7,93,103.50 at 13:00 Mon 23 Nov**. | `SETTLED` at 16:05, `PAID_OUT` at 16:30, reconciliation matched. The modelled timing gap between quotes is 68h 30m. |
| **B** · `SMS-26-0907` | SGD 1,000 on Wed 18 Nov. Correspondent **₹63,219.99 at 13:30**. Tokenized **₹63,039.06 at 09:30**. | If confirmed under Balanced, correspondent settles and matches its quote. Fastest chooses tokenized, giving up **₹180.93** for **4 hours** earlier credit. |
| **C** · `PPC/EXP/2026/311` | Missing BuyerBankSG attestation for Marina Marine Engineering. Tokenized card is excluded before quote and score. | Correspondent settles, matching **₹5,52,383.54**. The workflow has `COMPLIANCE_PASSED` because the invoice-level gate passed. |
| **D** · `KTX-2026-0151` | Balanced recommends tokenized at **₹10,07,008.63** before the injected fault. | Timeline shows first `SETTLING`, `FALLBACK_REQUOTE`, and another `ROUTE_SELECTED` / `SETTLING`. Correspondent credits **₹10,02,928.91 at 17:31 Thu 19 Nov**. |
| **E** · `DLW-0526-77` | USD only has correspondent. New York’s Thanksgiving holiday appears in the route explanation. Quote is **₹7,89,211.62 at 13:00 Mon 30 Nov**. | Account credit is **₹7,87,130.14**, short by **₹2,081.48**. The New York correspondent’s extra **USD 25** appears in the deductions. The realisation record can be downloaded. |
| **F** · `KTX-2026-0142` | Shows the repeat presentation of A. Quote preview can appear because registry registration happens on confirmation. | `INVOICE_RECEIVED → DUPLICATE_REJECTED → AUDITED`. The original invoice was pre-registered at seeding, so F can be rehearsed independently. |

### How to explain A’s amount without reading code aloud

1. Start both quotes from the same illustrative SGD/INR mid rate, **64.85**. This sets the gross INR benchmark.
2. Correspondent deducts SGD 10, converts the rest at **64.363625** after its spread, and takes a ₹500 inward fee. Tokenized deducts SGD 25 and converts the rest at **64.655450** after its smaller spread.
3. Compare **₹7,96,231.87** against **₹7,93,103.50**. On A, tokenized both pays more and arrives sooner. On B the fixed fee changes the ranking if amount is the priority.

For engineering judges, show the two paths from the [architecture diagram](ENGINEERING-GUIDE.md#1-the-architecture-in-one-screen) and the [PvP sequence](LEDGER-AND-DATA.md#3-follow-a-tokenized-payment). The business win is visibility into the trade-off with an explanation the exporter can act on.

## Judge questions

| If asked | Answer |
| --- | --- |
| Why use a ledger here? | The parties share a fingerprint registry, the PvP state transition, and an audit checkpoint. The API handles workflow and data presentation, keeping detailed invoice and quote data off the shared ledger. |
| What does DRUNIX add to the demo? | In DRUNIX mode, the three required organisations actually endorse a PvP execution and channel validation enforces that rule. The bank feed reads actual endorsement metadata from blocks. In default mode the app exercises the same business rules in memory. |
| Is this a new currency or a stablecoin? | The prototype models bank-issued tokenized SGD and INR deposit balances on a permissioned network. It moves synthetic balances. |
| Is payment instantaneous? | Scenario A shows modelled PvP finality at 16:05 and INR credit at 16:30. The latter follows the bank’s payout window. |
| Can the existing correspondent route win? | Yes. On B, the SGD 25 fixed charge makes the tokenized quote less competitive on net INR. Changing the profile to Fastest switches the recommendation. |
| Can an exporter override a compliance decision? | The exporter can choose a different eligible quote. The workflow reruns gates and ignores a blocked override. C demonstrates a route-scoped exclusion. |
| What happens if one side of the swap fails? | Both legs are in the same execution transaction. D deliberately causes execution to fail before finality, so neither balance leg changes. Real ambiguous transaction outcomes would need status resolution before fallback. |
| How do you spot a duplicate? | The registry protects an invoice fingerprint made from stable business fields. Another presentation of the same fingerprint is rejected when it attempts registration. It detects the defined match, leaving altered or ambiguous invoice cases to other controls. |
| What proves the bank credit is correct? | Reconciliation compares recorded credit with the selected quote and its reported charges. Audit verification checks whether the recorded log matches the anchor. A production account credit would require a verified bank feed. |
| What exactly is private? | The detailed invoice and quote are handled off-chain. Original PvP terms are in a member-restricted collection. Shared operational metadata and token movement amounts remain visible to network members. |
| Is this an approved realisation record? | The download is a simulated e-BRC / FIRA-style JSON record. A real deployment needs bank and regulatory integration and validation. |
| What should a pilot measure? | Check quote-to-credit variance, actual time to payout, exception resolution time, and confirmed pre-finality recovery. The fixture numbers demonstrate behavior, so a live pilot would establish the baseline and performance. |

## If the live view gets stuck

| Symptom | Check or recovery |
| --- | --- |
| The invoice already shows a timeline | Use a fresh case or reset from Exporter to replay. In DRUNIX mode the reset uses a fresh session namespace. |
| Page says the API is unavailable | Check both process logs and `GET /api/health`. The default web proxy expects port 4000. Make `API_URL` match `API_PORT` if you change either. |
| The live stream disconnects | Reload the invoice detail page to fetch the event log. Check the API output and use the workflow JSON if a stage needs explaining. |
| Ledger comes up in the wrong mode | Check `GET /api/health`, stop the app, and restart with an explicit `LEDGER` value. |
| Tokenized failure is missing from the committed feed | Point at `FALLBACK_REQUOTE`. The committed feed contains valid transactions. The optional integration test checks D’s invalid validation status. |
| Auditor has no anchor yet | Wait for `AUDITED`, then reload the Auditor page and select the correct invoice. E’s reconciliation event makes the tamper effect obvious. |
| Stage laptop cannot use DRUNIX | Use the default in-memory mode, identify it explicitly, and show the same workflow. Rehearsal screenshots of comparison, fallback, short payment and audit serve as a second fallback. |

## Verification for this handbook

On this checkout, the frozen dependency install, lint and TypeScript checks passed on Node 24.12.0. Vitest reported **125 passed and 2 skipped**. The skipped tests require a running PostgreSQL instance or the local DRUNIX network. Docker was unavailable during this run, so those two integrations were left to rehearsal in an environment with Docker. All 18 Mermaid diagrams in the handbook passed syntax validation.

The fake-ledger demo was started through `pnpm demo`. A local HTTP smoke run checked the rendered Exporter, Bank and Auditor pages, all six scenario outcomes, A’s SSE sequence through the Next.js proxy, each audit anchor, the bank exception list, the realisation-record endpoint, and repeat confirmation. The screens were checked via HTTP, with the browser interactions covered by the linked rehearsal steps. [API tests](../apps/api/src/app.test.ts) · [Workflow tests](../apps/api/src/workflow/workflow.test.ts)
