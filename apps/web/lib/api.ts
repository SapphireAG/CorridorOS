import 'server-only';
import type { BankAuditReport, BankOverview, InvoiceDetail, InvoiceSummary, PaymentEvidence, Profile, QuotesResponse, ScenarioSummary, WorkflowResponse } from './types';

const API_URL = process.env.API_URL ?? 'http://127.0.0.1:4000';

/** Server-side fetch against the REST API. No caching: the demo clock and store can change. */
async function get<T>(path: string): Promise<T | null> {
  try {
    const r = await fetch(`${API_URL}${path}`, { cache: 'no-store' });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return (await r.json()) as T;
  } catch (e) {
    if (e instanceof TypeError) throw new Error(`Cannot reach the CorridorOS API at ${API_URL}. Is \`pnpm dev\` running?`);
    throw e;
  }
}

export const api = {
  clock: () => get<{ now: string; scenarioId: string; tz: string }>('/api/clock'),
  scenarios: async () => (await get<ScenarioSummary[]>('/api/scenarios')) ?? [],
  invoices: async () => (await get<InvoiceSummary[]>('/api/invoices')) ?? [],
  invoice: (id: string) => get<InvoiceDetail>(`/api/invoices/${encodeURIComponent(id)}`),
  quotes: (id: string, profile: Profile) =>
    get<QuotesResponse>(`/api/invoices/${encodeURIComponent(id)}/quotes?profile=${profile}`),
  workflow: (id: string) => get<WorkflowResponse>(`/api/invoices/${encodeURIComponent(id)}/workflow`),
  bank: () => get<BankOverview>('/api/bank/overview'),
  bankAudit: (period: URLSearchParams) => get<BankAuditReport>(`/api/bank/audit-report?${period}`),
  paymentEvidence: (id: string) => get<PaymentEvidence>(`/api/bank/audit-report/${encodeURIComponent(id)}`),
  audits: async () =>
    (await get<Array<{ workflowId: string; invoiceId: string; invoiceNumber: string; exporter: string; events: number; state: string | null }>>(
      '/api/audit',
    )) ?? [],
};
