# CorridorOS hackathon handbook

CorridorOS helps an Indian exporter compare payment routes for an invoice from a Singapore buyer, settle through the chosen route, and track the result through reconciliation and audit. The repository pairs a simulated correspondent bank route with a tokenized bank deposit route backed by shared contract rules.

## Where to start

| What you need | Read | What you’ll be able to explain or do |
| --- | --- | --- |
| Understand the application and its value | [Product and business guide](PRODUCT-GUIDE.md) | Describe the customer problem, bank and auditor workflows, and what each scenario demonstrates |
| Navigate the code and trace a payment | [Engineering guide](ENGINEERING-GUIDE.md) | Find the UI, API, optimizer, adapters, event store, and reconciliation entry points |
| Explain what happens on DRUNIX | [Ledger and data guide](LEDGER-AND-DATA.md) | Walk through atomic PvP, endorsement, shared versus private data, and audit verification |
| Rehearse and present | [Demo and judge playbook](DEMO-PLAYBOOK.md) | Start the app, run all six cases, deliver a 15-minute pitch, and answer technical questions |
| Add or improve a feature | [Contribution and feature guide](FEATURE-GUIDE.md) | Choose an implementation slice, locate its extension points, and verify the result |

```mermaid
flowchart LR
    A[Read the product guide] --> B[Open scenario A]
    B --> C[Trace one invoice in the engineering guide]
    C --> D[Follow the tokenized swap and audit anchor]
    D --> E[Rehearse the judge walkthrough]
    C --> F[Pick a feature and trace its entry points]
```

**If you have 15 minutes to prepare**, read the first three sections of the product guide, then follow the live segment in the playbook. **If you have an hour**, run A, B, D and E yourself, verify E in the Auditor view, and follow `confirm` from the UI into the workflow engine. **If you’re about to code**, start with the engineering guide’s file map and the feature guide’s change recipes.

These guides describe the implementation at `ebaa24c` and link to the live source files in the checkout. The original [README](../README.md), [architecture notes](ARCHITECTURE.md), [data assumptions](DATA.md), and [project plan](PLAN.md) give additional repository context. The numbers in the walkthrough are illustrative fixture values.
