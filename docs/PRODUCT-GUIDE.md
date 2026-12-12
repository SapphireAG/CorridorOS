# CorridorOS product and business guide

## The problem

An Indian micro, small or medium enterprise (**MSME**) ships goods to a buyer in Singapore and issues an invoice. Its finance team needs to know the amount that will arrive in INR, when it can use the funds, and what explains any difference from the quote. An attractive exchange rate can conceal a fixed fee or an intermediary deduction. A transfer initiated after a local cut-off can miss a processing window. When several institutions are involved, the team may need to piece together the invoice, settlement reference, charges, and bank credit to explain the outcome.

CorridorOS models that decision and follow-through in one workflow. It checks whether the invoice and routes are eligible, shows comparable take-home INR and payout times, records why a route was selected, and reconciles what the exporter receives against the selected quote. The same workflow gives the bank a place to see exceptions and the auditor a way to check the recorded history against a ledger anchor.

```mermaid
flowchart TB
    A[Singapore buyer owes an export invoice] --> B[Indian exporter needs a predictable INR credit]
    B --> C{Can this invoice and each route proceed?}
    C -->|Eligible| D[Compare landed INR, payout time and downside]
    C -->|Blocked| X[Show the rule that blocked it]
    D --> E[Exporter confirms a route]
    E --> F[Settle and credit INR]
    F --> G{Does the credit match the quote?}
    G -->|Within tolerance| H[Show matched payment]
    G -->|Shortfall| I[Show the difference and reported deduction]
    H --> J[Anchor the workflow history]
    I --> J
```

## The people and their jobs

| User | Question they bring | What the application gives them | Value hypothesis |
| --- | --- | --- | --- |
| Exporter or finance operator | How many rupees will land, when, and why should I choose this route? | Invoice list, JSON intake, INR and ETA comparison, preference profiles, confirmation, timeline, and downloadable simulated realisation record | A clearer cash forecast and less work explaining a short credit |
| Bank operations | What is eligible, what is in flight, and which cases need investigation? | Compliance checks, on-ledger attestation status, liquidity and limits, in-flight items, exceptions, and a ledger activity feed | Faster triage with the route, cause, and invoice in one view |
| Auditor | Does the workflow history match the record fixed on the shared ledger? | Invoice search, event sequence, the ledger anchor, and browser-side verification | Evidence of whether an anchored history was altered |

The prototype uses a role switcher to show these perspectives. The bank desk displays compliance and exception information. Human approvals, case assignment, and authentication would be separate capabilities in a bank deployment. The dashboard works through an API, which is the integration surface a bank client could use.

## Two routes, one comparison

```mermaid
flowchart LR
    A[One invoice] --> B[Compliance and route eligibility]
    B --> C[Correspondent quote]
    B --> D[Tokenized deposit quote]
    C --> E[Net INR / payout time / worst case]
    D --> E
    E --> F[Preference profile and explained recommendation]
    F --> G[Exporter confirmation]
```

| Dimension | Correspondent banking | Tokenized deposits |
| --- | --- | --- |
| Supported send currency | SGD or USD | SGD |
| Settlement path | Simulated release by buyer’s bank, correspondent forwarding, and Indian bank inward processing | Buyer’s tSGD moves to FX provider while its tINR moves to exporter in one PvP transaction |
| What influences time | Local opening hours, cut-offs, weekends and holidays along the route | Modelled ledger finality, then the Indian bank’s scheduled payout slot |
| What influences amount | Deduction from the foreign principal, FX spread, INR inward fee, and possible extra deduction | Fixed SGD network and liquidity fee and an FX spread |
| Route-specific controls | A configured corridor for the invoice currency | Supported token, participant banks and holders, attestations, limit, and liquidity checks |

**PvP** means payment versus payment. The two currency legs are committed together or the execution changes neither balance. The bank then redeems the exporter’s tINR and models an INR account credit. That payout is a distinct milestone with scheduled processing windows. **Tokenized deposits** are modelled as permissioned bank-issued deposit balances. **All-in cost** compares the promised INR credit with the currency conversion at the illustrative mid rate. **Worst case** is the route model’s downside estimate under the assumptions in its quote.

The exporter can prioritize **Cheapest** for highest net INR, **Fastest** for earliest expected credit, **Most certain** for strongest worst-case amount with timing tie-breaks, or **Balanced** for the midpoint of expected and worst-case INR, less an illustrative cost of waiting. The dashboard shows an excluded route with reasons. An eligible alternative can be explicitly chosen.

## The six stories

| Case | Invoice | What to look at | What it demonstrates |
| --- | --- | --- | --- |
| A · Friday evening | SGD 12,340 | Singapore’s cut-off has passed. Tokenized deposits pay out Friday in the model, with correspondent credit on Monday. | Time and cost vary with when the payment starts. Payout follows settlement. |
| B · Small midweek | SGD 1,000 | Balanced and Cheapest choose correspondent. Fastest chooses tokenized. | A fixed fee can outweigh a tighter spread on a small invoice. The decision follows the exporter’s stated preference. |
| C · Route blocked | SGD 8,600 | The buyer has a synthetic bank KYB record, but the required buyer attestation is absent on the tokenized network. | A gate can exclude one route while the invoice proceeds on another. |
| D · Fallback | SGD 15,600 | Tokenized is recommended. Its execution fails before finality. The workflow requotes and selects correspondent. | A failure with confirmed non-finality can be recovered without moving either token leg. |
| E · Short credit | USD 9,500 | USD correspondent path crosses New York’s Thanksgiving closure. An extra USD 25 is deducted, then attributed in reconciliation. | The exporter and bank can connect a shortfall to the reported charge. |
| F · Duplicate | Repeat of A’s SGD 12,340 invoice | The compare screen can display a quote. Confirmation rejects the fingerprint already seeded in the registry and records an audit outcome. | Duplicate detection applies at registration, across route choices, before payment. |

For the exact clicks, expected results, and what to say while each screen is open, see the [demo and judge playbook](DEMO-PLAYBOOK.md).

## Where the value could be measured

The prototype demonstrates mechanisms with six fixtures. A pilot would have to measure whether those mechanisms improve real outcomes.

| Product question | Possible pilot measure | What the demo supplies |
| --- | --- | --- |
| Is the quoted credit useful for cash planning? | Promised versus received INR and ETA error | Route quotes and a reconciliation record with an injected shortfall |
| Are exceptions easier to handle? | Time to identify an exception, responsible participant, and resolution | A bank exception list and a shortfall linked to a reported deduction |
| Can fallback finish safely? | Recovery rate for confirmed pre-finality failures, duplicate payout count | One predetermined failure with unchanged token balances and a successful alternative |
| Can a second party verify the evidence? | Verification coverage, missing anchors, and audit preparation effort | Hash verification and a controlled browser-side tamper demonstration |

A plausible adoption path starts with an Indian authorised dealer bank, a participating Singapore buyer bank, an FX liquidity provider, and a limited synthetic or controlled pilot corridor. Banks would need to own compliance decisions, payout integration, participating identities, and exception procedures. The exporter would use the web app or an integrated platform while the banks control ledger credentials.

## Scope and evidence

| Layer | Implemented here | Work for a live deployment |
| --- | --- | --- |
| Routing | Deterministic comparison, explanation, eligibility reasons, and route override | Live quote providers, quote commitment rules, verified service calendars and cutoff feeds |
| Compliance | Fixture-backed identifier checks, buyer KYB, synthetic sanctions and HS rules, and ledger attestations | Authoritative screening and KYB inputs, review controls, and jurisdiction-specific legal validation |
| Movement | Simulated correspondent hops, executable deposit contract rules, and a modelled bank payout | Real payment connections, cash credit and notification integration, liquidity management and settlement recovery |
| Evidence | Shared fingerprint registry, hash-chained workflow, and anchor verification | Authenticated access, retention, identity governance and operational controls |

Fees, spreads, deadlines, limits, processing times and parties are synthetic or illustrative. The downloadable file is a simulated e-BRC / FIRA-style JSON record. The audit result checks integrity against the anchor. The underlying payment facts are only as reliable as the events supplied by the workflow and its integrations. [Fixture assumptions](DATA.md) · [Ledger data boundaries](LEDGER-AND-DATA.md)

## Glossary

| Term | Meaning in this project |
| --- | --- |
| AD bank | Indian authorised dealer bank modelled as handling inward remittance and INR payout |
| KYB | Know your business checks for a commercial party |
| PAN / GSTIN / IEC | Exporter identifiers used in synthetic format and consistency checks |
| HS code | Goods classification used to apply restrictions in the compliance engine |
| BIC | Bank identifier used by the ledger client to map a bank to the permissioned network |
| Basis point (bp) | One hundredth of one percentage point. A 30 bp spread is 0.30%. |
| Reconciliation | Matching credit references and amounts to the chosen quote and explaining differences |
| Realisation | Receipt of export proceeds. The prototype produces an illustrative evidence record. |
| Endorsement | A peer’s approval of a proposed transaction’s simulated result before validation |
| Anchor | A ledger record containing an event sequence number and hash for later integrity checking |
