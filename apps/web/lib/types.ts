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

export type InvoiceStatus = 'QUOTED' | 'COMPLIANCE_FAILED';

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
