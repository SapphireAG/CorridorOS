import { ist, money } from '@/lib/format';
import type { MoneyWire, WorkflowEvent } from '@/lib/types';
import { SimulatedTag } from './ui';

type Tone = 'done' | 'warn' | 'fail';
type P = Record<string, unknown>;

const short = (h: unknown) => (typeof h === 'string' ? `${h.slice(0, 10)}…` : '');
const label = (id: unknown) => (id === 'tokenized' ? 'Tokenized deposits (PvP)' : id === 'correspondent' ? 'Correspondent banking' : String(id));
const lines = (x: unknown) => (Array.isArray(x) ? (x as string[]) : []);

/** Plain-language rendering of each workflow event. */
function describe(e: WorkflowEvent): { title: string; detail: string[]; tone: Tone } {
  const p = e.payload as P;
  switch (e.type) {
    case 'BUYER_AUTHORIZED':
      return {
        title: 'Buyer authorized payment',
        tone: 'done',
        detail: [`${String(p.buyerName)} approved ${money(p.debit as MoneyWire)} via ${label(p.routeId)}.`, `Request ${String(p.requestId)} · approved ${ist(String(p.approvedAt))} (wall clock).`],
      };
    case 'INVOICE_RECEIVED': {
      const reg = p.registry as P;
      return {
        title: 'Invoice received',
        tone: reg.registered ? 'done' : 'fail',
        detail: reg.registered
          ? [`Fingerprint ${short(p.invoiceHash)} registered in the shared InvoiceRegistry by ${String(reg.by)}. Only the hash is on the ledger.`]
          : [String(reg.message ?? 'Registration was rejected')],
      };
    }
    case 'DUPLICATE_REJECTED':
      return { title: 'Duplicate invoice rejected', tone: 'fail', detail: lines(p.explanation) };
    case 'COMPLIANCE_PASSED': {
      const checks = (p.checks as Array<{ status: string }>) ?? [];
      const blocked = Object.entries((p.blockedRoutes as Record<string, string[]>) ?? {});
      return {
        title: 'Compliance passed',
        tone: 'done',
        detail: [
          `${checks.filter((c) => c.status === 'pass').length} of ${checks.length} checks passed · purpose code ${String(p.purposeCode)} (illustrative) · realise by ${String(p.realisationDeadline)}`,
          ...blocked.map(([r, why]) => `${label(r)} removed by the compliance gate: ${why.join('; ')}`),
        ],
      };
    }
    case 'COMPLIANCE_FAILED': {
      const failed = ((p.checks as Array<{ status: string; detail: string; scope: string }>) ?? []).filter(
        (c) => c.status === 'fail' && c.scope === 'invoice',
      );
      return { title: 'Compliance failed: no route may be used', tone: 'fail', detail: failed.map((c) => c.detail) };
    }
    case 'QUOTED': {
      const cs = (p.candidates as Array<{ routeId: string; eligible: boolean; reasons: string[]; netInr?: MoneyWire; etaAt?: string }>) ?? [];
      return {
        title: 'Routes quoted',
        tone: 'done',
        detail: cs.map((c) =>
          c.eligible && c.netInr && c.etaAt
            ? `${label(c.routeId)}: ${money(c.netInr)} by ${ist(c.etaAt)}`
            : `${label(c.routeId)}: not eligible (${c.reasons.join('; ')})`,
        ),
      };
    }
    case 'ROUTE_SELECTED':
      return {
        title: `Route selected: ${String(p.routeLabel)}${p.chosenBy === 'exporter' ? ' (chosen by the exporter)' : ''}`,
        tone: 'done',
        detail: [
          `Rate locked at ${String(p.appliedRate)} INR per unit; ${money(p.netInr as MoneyWire)} expected by ${ist(String(p.etaAt))}.`,
          ...lines(p.explanation).slice(0, 2),
        ],
      };
    case 'SETTLING':
      return {
        title: `Settling on ${label(p.routeId)}`,
        tone: 'done',
        detail: [
          p.routeId === 'tokenized'
            ? 'PvP proposed with private terms. Needs the endorsement of ADBankIN, BuyerBankSG and FXProvider: both legs move, or neither.'
            : 'Payment instruction (pacs.008-style) released to the buyer’s bank. Hops follow their cut-offs and holidays.',
        ],
      };
    case 'FALLBACK_REQUOTE':
      return { title: 'Fallback: re-quoted on the next route', tone: 'warn', detail: lines(p.explanation) };
    case 'SETTLED':
      return {
        title: `Settled on ${label(p.routeId)}`,
        tone: 'done',
        detail: [
          p.routeId === 'tokenized'
            ? `PvP final on the shared ledger (tx ${short(p.ledgerTxId)}). tSGD moved to the FX provider and tINR to the exporter in one transaction.`
            : `Last correspondent hop completed (UETR ${short(p.reference)}).`,
          `INR credit scheduled for ${ist(String(p.payoutAt))}, in ADBankIN's payout window.`,
        ],
      };
    case 'SETTLEMENT_FAILED':
      return { title: p.code === 'BUYER_REVIEW_REQUIRED' ? 'Authorized payment needs review' : 'Settlement failed on every route', tone: 'fail', detail: [String(p.reason ?? ''), ...lines(p.explanation)].filter(Boolean) };
    case 'PAID_OUT':
      return {
        title: `INR credited: ${money(p.credit as MoneyWire)}`,
        tone: 'done',
        detail: [
          `To account ${String(p.account)}, reference ${String(p.reference)}.` +
            (p.routeId === 'tokenized' ? ' ADBankIN redeemed (burned) the tINR and credited the account.' : ''),
        ],
      };
    case 'RECONCILED':
      return {
        title: p.status === 'matched' ? 'Reconciled: matched' : `Reconciled: ${String(p.status).replace('_', ' ')}`,
        tone: p.status === 'matched' ? 'done' : 'warn',
        detail: lines(p.explanation),
      };
    case 'AUDITED':
      return {
        title: 'Audit record anchored',
        tone: 'done',
        detail: [
          `${String(p.eventsAnchored)} hash-chained events; head ${short(e.hash)} anchored on AuditAnchor by ${String(p.anchoredBy)} (${String(p.ledger)} ledger).`,
        ],
      };
    default:
      return { title: e.type, tone: 'done', detail: [] };
  }
}

const DOT: Record<Tone, string> = { done: 'bg-accent', warn: 'bg-amber-500', fail: 'bg-fail' };

export function Timeline({ events, live }: { events: WorkflowEvent[]; live: boolean }) {
  return (
    <ol className="relative ml-2 border-l border-line">
      {events.map((e) => {
        const d = describe(e);
        return (
          <li key={e.seq} className="relative pb-6 pl-6 last:pb-2">
            <span aria-hidden className={`absolute -left-[6.5px] top-1.5 h-3 w-3 rounded-full ring-4 ring-white ${DOT[d.tone]}`} />
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h3 className={`font-semibold ${d.tone === 'fail' ? 'text-fail' : d.tone === 'warn' ? 'text-amber-800' : ''}`}>{d.title}</h3>
              <span className="text-sm tabular-nums text-muted">{ist(e.at)}</span>
            </div>
            <ul className="mt-1 space-y-0.5 text-sm text-ink/80">
              {d.detail.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
            <div className="mt-1 text-xs text-muted">
              {e.actor} · event {e.seq} · hash <span className="font-mono">{e.hash.slice(0, 12)}</span>
            </div>
          </li>
        );
      })}
      {live ? (
        <li className="relative pl-6 text-sm text-muted">
          <span aria-hidden className="absolute -left-[6.5px] top-1 h-3 w-3 animate-pulse rounded-full bg-line ring-4 ring-white" />
          Waiting for the next step…
        </li>
      ) : null}
      <li className="pl-6 pt-2">
        <SimulatedTag /> <span className="text-xs text-muted">Times are demo-clock times. Bank windows and fees are illustrative.</span>
      </li>
    </ol>
  );
}
