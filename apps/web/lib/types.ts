import type { ComplianceResult, Decision, Invoice, Profile, RouteCandidate } from '@corridor/core';

/** What crosses the wire: every bigint becomes a decimal string. */
export type Wire<T> = T extends bigint
  ? string
  : T extends Array<infer U>
    ? Wire<U>[]
    : T extends object
      ? { [K in keyof T]: Wire<T[K]> }
      : T;

export type MoneyWire = { currency: 'INR' | 'SGD' | 'USD'; minor: string };

export type InvoiceStatus = string;

export interface InvoiceSummary {
  id: string;
  scenarioId: string | null;
  scenarioLetter: string | null;
  invoiceNumber: string;
  exporter: string;
  buyer: string;
  amount: MoneyWire;
  asOf: string;
  status: InvoiceStatus;
  workflowId: string;
  workflowStarted: boolean;
}

export interface InvoiceDetail extends InvoiceSummary {
  invoice: Wire<Invoice>;
  invoiceHash: string;
  compliance: ComplianceResult;
  scenario: { id: string; letter: string; title: string; story: string } | null;
}

export interface QuotesResponse {
  invoiceId: string;
  asOf: string;
  market: { asOf: string; midInr: { SGD: string; USD: string }; source: string };
  compliance: ComplianceResult;
  candidates: Wire<RouteCandidate>[];
  decision: Wire<Decision>;
}

export interface ScenarioSummary {
  id: string;
  letter: string;
  title: string;
  story: string;
  clock: string;
}

export type { Profile };

/** One hash-chained workflow event as the API sends it (bigints as strings). */
export interface WorkflowEvent {
  workflowId: string;
  seq: number;
  type: string;
  at: string;
  actor: string;
  payload: Record<string, unknown>;
  prevHash: string;
  hash: string;
}

export interface WorkflowResponse {
  workflowId: string;
  state: string | null;
  running: boolean;
  events: WorkflowEvent[];
}

export interface AuditResponse {
  workflowId: string;
  events: WorkflowEvent[];
  anchor: { workflowId: string; seq: number; headHash: string; signerMsp: string; anchoredAt: string; txId: string } | null;
}

export interface BankOverview {
  asOf: string;
  complianceQueue: Array<{
    invoiceId: string;
    invoiceNumber: string;
    exporter: string;
    buyer: string;
    passed: boolean;
    failed: Array<{ label: string; scope: string; detail: string }>;
    onChain: { exporterAttested: boolean; buyerAttested: boolean; exporterAllowListed: boolean; buyerAllowListed: boolean };
  }>;
  inFlight: Array<{ invoiceId: string; invoiceNumber: string; state: string; since: string }>;
  liquidity: { network: string; pvpLimit: MoneyWire; fxProviderTinr: MoneyWire; fxProviderTsgd: MoneyWire; members: string[] };
  exceptions: Array<{ invoiceId: string; invoiceNumber: string; kind: string; label: string; at: string; detail: string }>;
  ledger: Array<{ txId: string; blockNumber: number; fn: string; submitter: string; endorsedBy: string[]; committedAt: string }>;
  ledgerKind: 'fake' | 'chaincode-mock' | 'drunix';
}

/** GET /api/metrics: the four numbers the demo must show. */
export interface DemoMetrics {
  profile: Profile;
  routes: Array<{
    routeId: string;
    routeLabel: string;
    quoted: number;
    recommended: number;
    avgAllInCostBps: string | null;
    avgHoursToInr: string | null;
  }>;
  reconciliation: { reconciled: number; creditsBelowQuote: number; shortFlagged: number };
  audit: { completed: number; verified: number };
  simulated: true;
}
