import type {
  ComplianceResult,
  FeeLine,
  Invoice,
  Money,
  Quote,
  Result,
  RouteId,
} from '@corridor/core';

/** Mid-market reference rates, INR per unit. Illustrative seed data. */
export interface MarketData {
  asOf: string;
  midInr: { SGD: string; USD: string };
  source: string;
}

/** What the tokenized network looks like right now (from the ledger in phase 4; seeded for now). */
export interface TokenNetworkState {
  status: 'up' | 'degraded' | 'down';
  /** Bank BICs that are members of the permissioned network. */
  memberBics: string[];
  /** Holder ids allow-listed for tokenized deposits (exporter IEC, buyer id). */
  allowListedHolders: string[];
  /** Tokens issued on the network. */
  tokens: Array<'tSGD' | 'tINR'>;
  /** Per-transaction PvP limit, in the send currency. */
  pvpLimit: Money;
  /** tINR the FX provider can deliver right now. */
  fxProviderInrLiquidity: Money;
}

export interface RouteContext {
  invoiceId: string;
  invoice: Invoice;
  now: Date;
  market: MarketData;
  compliance: ComplianceResult;
  tokenNetwork: TokenNetworkState;
}

export interface Eligibility {
  eligible: boolean;
  reasons: string[];
}

export interface Settlement {
  routeId: RouteId;
  quoteId: string;
  /** Settlement final: PvP committed, or the last correspondent hop done. */
  settledAt: string;
  /** When INR is credited to the exporter's account (the bank's payout window). */
  payoutAt: string;
  receivedInr: Money;
  deductions: FeeLine[];
  /** Bank / ledger reference: a pacs.008-like UETR or a ledger transaction id. */
  reference: string;
  /** Set when settlement committed on the shared ledger. */
  ledgerTxId?: string;
}

export type SettlementErrorCode =
  | 'QUOTE_EXPIRED'
  | 'FAILED_BEFORE_FINALITY'
  | 'LEDGER_UNAVAILABLE'
  | 'NOT_ELIGIBLE';

export type SettlementResult = Result<Settlement, SettlementErrorCode>;

export interface Payout {
  paidAt: string;
  credit: Money;
  /** Reference the credit carries on the exporter's account statement. */
  reference: string;
}
export type PayoutResult = Result<Payout, 'LEDGER_UNAVAILABLE' | 'PAYOUT_FAILED'>;

/** Every rail implements this. Adding a third rail = one more adapter; nothing else changes. */
export interface RouteAdapter {
  id: RouteId;
  label: string;
  eligibility(ctx: RouteContext): Promise<Eligibility>;
  quote(ctx: RouteContext): Promise<Quote>;
  settle(quote: Quote, ctx: RouteContext): Promise<SettlementResult>;
  /** Credit INR to the exporter after settlement (e.g. redeem tINR). */
  payout(settlement: Settlement, ctx: RouteContext): Promise<PayoutResult>;
}
