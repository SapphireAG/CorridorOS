import { add, fromZoned, money, sub, toZoned, verifyAgainstAnchor, type Anchor, type FeeLine, type Money, type MoneyJson, type ReconStatus, type RouteId } from '@corridor/core';
import type { AnchorRecord } from '@corridor/ledger';
import type { BuyerAuthorization } from './payment-requests';
import type { EventStore, StoredEvent } from './workflow/store';

const TZ = 'Asia/Kolkata';

export function auditPeriod(year: number, month: number) {
  const midnight = (y: number, m: number) => fromZoned(`${y}-${String(m).padStart(2, '0')}-01`, '00:00', TZ).toISOString();
  return {
    year, month, timezone: TZ,
    startAt: midnight(year, month),
    endAt: month === 12 ? midnight(year + 1, 1) : midnight(year, month + 1),
  };
}

type Period = ReturnType<typeof auditPeriod>;
type InrWire = { currency: 'INR'; minor: bigint | string };

function readInr(value: InrWire | undefined): Money | null {
  return value ? money(value.currency, BigInt(value.minor)) : null;
}

function eventPayload<T>(event: StoredEvent | undefined) {
  return event?.payload as T | undefined;
}

const outcomeTypes = ['DUPLICATE_REJECTED', 'COMPLIANCE_FAILED', 'SETTLEMENT_FAILED'];

function projectWorkflow(workflowId: string, log: StoredEvent[], inPeriod: (at: string) => boolean) {
  const last = log.at(-1);
  if (!last) return null;
  const paidEvent = log.find((event) => event.type === 'PAID_OUT');
  const payout = eventPayload<{ credit: InrWire; paidAt: string; reference: string; routeId: RouteId }>(paidEvent);
  const paidAt = payout?.paidAt ?? paidEvent?.at ?? null;
  const payoutInPeriod = paidAt !== null && inPeriod(paidAt);
  const activity = log.filter((event) => inPeriod(event.at));
  if (!activity.length && !payoutInPeriod) return null;

  const received = eventPayload<{ invoiceId: string; invoiceNumber: string; amount: Money | MoneyJson }>(log.find((event) => event.type === 'INVOICE_RECEIVED'));
  const approval = eventPayload<BuyerAuthorization>(log.find((event) => event.type === 'BUYER_AUTHORIZED'));
  const selected = log.filter((event) => event.type === 'ROUTE_SELECTED');
  const initialRoute = eventPayload<{ routeId: RouteId }>(selected[0]);
  const latestQuote = eventPayload<{ netInr: InrWire }>(selected.at(-1));
  const settled = eventPayload<{ routeId: RouteId; reference: string }>(log.find((event) => event.type === 'SETTLED'));
  const reconciliation = eventPayload<{ status: ReconStatus; expected: InrWire }>(log.find((event) => event.type === 'RECONCILED'));
  const outcome = log.find((event) => outcomeTypes.includes(event.type));
  const expected = readInr(reconciliation?.expected ?? latestQuote?.netInr);
  const credited = readInr(payout?.credit);
  return {
    workflowId,
    invoiceId: received?.invoiceId ?? approval?.invoiceId ?? null,
    invoiceNumber: received?.invoiceNumber ?? approval?.invoiceNumber ?? workflowId,
    instructionAmount: received?.amount ? money(received.amount.currency, BigInt(received.amount.minor)) : null,
    state: outcome?.type ?? last.type,
    activityAt: payoutInPeriod ? paidAt : activity.at(-1)!.at,
    selectedRoute: initialRoute?.routeId ?? approval?.routeId ?? null,
    finalRoute: payout?.routeId ?? settled?.routeId ?? null,
    settlementReference: settled?.reference ?? null,
    expected,
    credited,
    paidAt,
    valueDate: paidAt ? toZoned(new Date(paidAt), TZ).date : null,
    payoutReference: payout?.reference ?? null,
    payoutInPeriod,
    reconciliation: reconciliation?.status ?? null,
    shortfall: reconciliation?.status === 'short_payment' && expected && credited ? sub(expected, credited) : null,
    fallbacks: activity.filter((event) => event.type === 'FALLBACK_REQUOTE').length,
    duplicateRejected: activity.some((event) => event.type === 'DUPLICATE_REJECTED'),
    buyerAuthorization: approval ? { requestId: approval.requestId, buyerName: approval.buyerName, approvedAt: approval.approvedAt, debit: approval.debit } : null,
  };
}

export function paymentEvidence(workflowId: string, log: StoredEvent[], anchor: AnchorRecord | undefined) {
  const row = projectWorkflow(workflowId, log, () => true);
  if (!row) return null;
  const reconciliation = eventPayload<{ unadvertisedDeductions: FeeLine[] }>(log.find((event) => event.type === 'RECONCILED'));
  return {
    payment: row,
    anchor: anchor ?? null,
    verification: verifyAgainstAnchor(log, anchor),
    unexpectedDeductions: reconciliation?.unadvertisedDeductions ?? [],
    history: log.map((event) => {
      const p = eventPayload<{ requestId?: string; reference?: string; quoteId?: string; quote?: { quoteId: string }; code?: string }>(event);
      const reference = p?.requestId ?? p?.reference ?? p?.quoteId ?? p?.quote?.quoteId ?? p?.code ?? (event.type === 'AUDITED' ? anchor?.txId : undefined);
      return { seq: event.seq, action: event.type, actor: event.actor, at: event.at, hash: event.hash, reference: reference ?? null };
    }),
  };
}

function verificationFor(log: StoredEvent[], anchor: Anchor | undefined) {
  const result = verifyAgainstAnchor(log, anchor);
  if (result.ok) return result.unanchoredEvents === 0 ? 'verified' : 'partly_anchored';
  if (!anchor && result.reason === 'no anchor on the ledger') return 'no_anchor';
  return 'failed';
}

export async function buildBankAuditReport(store: EventStore, latestAnchor: (workflowId: string) => Promise<Anchor | undefined>, period: Period) {
  const start = Date.parse(period.startAt);
  const end = Date.parse(period.endAt);
  const inPeriod = (at: string) => { const instant = Date.parse(at); return instant >= start && instant < end; };
  const items = await Promise.all((await store.workflowIds()).map(async (id) => {
    const log = await store.list(id);
    const row = projectWorkflow(id, log, inPeriod);
    return row && { ...row, verification: verificationFor(log, await latestAnchor(id)) };
  }));
  const rows = items.filter((row) => row !== null).sort((a, b) => b.activityAt.localeCompare(a.activityAt) || a.workflowId.localeCompare(b.workflowId));
  const totals = {
    payouts: 0, credited: money('INR', 0n), matched: 0, shortCredits: 0, shortfall: money('INR', 0n),
    fallbacks: 0, duplicateRejections: 0, verified: 0, verificationDenominator: rows.length,
  };
  for (const row of rows) {
    if (row.payoutInPeriod && row.credited) {
      totals.payouts++;
      totals.credited = add(totals.credited, row.credited);
      if (row.reconciliation === 'matched') totals.matched++;
      if (row.reconciliation === 'short_payment') totals.shortCredits++;
      if (row.shortfall) totals.shortfall = add(totals.shortfall, row.shortfall);
    }
    totals.fallbacks += row.fallbacks;
    if (row.duplicateRejected) totals.duplicateRejections++;
    if (row.verification === 'verified') totals.verified++;
  }
  return { period, rows, totals };
}

/** Safely quote both user-supplied text and exact amounts for spreadsheet and text consumers. */
const csvText = (value: string | number | boolean | null) => {
  let cell = String(value ?? '');
  if (typeof value === 'string' && /^[\s]*[=+\-@]|^[\t\r\n]/.test(cell)) cell = `'${cell}`;
  return `"${cell.replace(/"/g, '""')}"`;
};

function csvAmount(amount: Money | null) {
  if (!amount) return '';
  const sign = amount.minor < 0n ? '-' : '';
  const minor = amount.minor < 0n ? -amount.minor : amount.minor;
  return `${sign}${minor / 100n}.${String(minor % 100n).padStart(2, '0')}`;
}

export function bankAuditCsv({ period, rows }: Awaited<ReturnType<typeof buildBankAuditReport>>) {
  const header = ['period_ist', 'invoice_reference', 'workflow_id', 'workflow_state', 'instruction_currency', 'instruction_amount',
    'value_date_ist', 'settlement_reference', 'selected_route', 'final_route', 'expected_inr',
    'credited_inr', 'payout_reference', 'payout_at_utc', 'payout_in_period', 'reconciliation', 'shortfall_inr', 'fallbacks_in_period',
    'duplicate_rejected_in_period', 'audit_verification', 'buyer_request_id', 'buyer_approved_at_utc'];
  const month = `${period.year}-${String(period.month).padStart(2, '0')}`;
  const records = rows.map((r) => [
    month, r.invoiceNumber, r.workflowId, r.state, r.instructionAmount?.currency ?? null, csvAmount(r.instructionAmount),
    r.valueDate, r.settlementReference, r.selectedRoute, r.finalRoute, csvAmount(r.expected), csvAmount(r.credited),
    r.payoutReference, r.paidAt, r.payoutInPeriod, r.reconciliation, csvAmount(r.shortfall), r.fallbacks, r.duplicateRejected,
    r.verification, r.buyerAuthorization?.requestId ?? null, r.buyerAuthorization?.approvedAt ?? null,
  ]);
  return `${[header, ...records].map((row) => row.map(csvText).join(',')).join('\r\n')}\r\n`;
}
