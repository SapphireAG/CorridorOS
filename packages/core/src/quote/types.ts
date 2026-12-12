import type { Money } from '../money/types';

/** Extend this union (and add an adapter) to add a rail. Nothing else should need to change. */
export type RouteId = 'correspondent' | 'tokenized';

export interface FeeLine {
  label: string;
  /** Who takes it, e.g. "Correspondent (SG)" or "FX provider". */
  party: string;
  kind: 'fee' | 'deduction' | 'fx_spread';
  amount: Money;
  /** Every number from the route simulators is illustrative seed data. */
  simulated: true;
}

export interface QuoteStep {
  label: string;
  party: string;
  /** ISO instant the step completes. */
  at: string;
  tz: string;
  note?: string;
}

export interface Quote {
  quoteId: string;
  routeId: RouteId;
  routeLabel: string;
  invoiceId: string;
  createdAt: string;
  expiresAt: string;
  send: Money;
  /** Amount debited from the payer by the simulated rail. */
  payerDebit: Money;
  /** Decimal strings: INR per unit of the invoice currency. */
  midRate: string;
  appliedRate: string;
  spreadBps: string;
  fees: FeeLine[];
  /** The invoice amount converted at mid, before any cost: the yardstick for all-in cost. */
  grossInrAtMid: Money;
  netInr: Money;
  /** Net INR if every uncertain deduction happens. Equal to netInr when the amount is locked. */
  worstCaseNetInr: Money;
  allInCostBps: string;
  /** When INR lands in the exporter's account (after bank payout windows, never "instant"). */
  etaAt: string;
  latestEtaAt: string;
  steps: QuoteStep[];
  /** Plain-language facts the optimizer may cite, e.g. "missed the Friday 15:00 SGT cut-off". */
  notes: string[];
  simulated: true;
}

export interface RouteCandidate {
  routeId: RouteId;
  routeLabel: string;
  eligible: boolean;
  /** Why not eligible, or eligibility caveats. Shown on the greyed-out card. */
  reasons: string[];
  /** True when the route was removed by the compliance gate (never scored). */
  blockedByCompliance: boolean;
  quote?: Quote;
}
