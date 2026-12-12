import {
  addMinutes,
  formatMoney,
  formatZoned,
  invoiceHash,
  optimize,
  PROFILE_LABEL,
  reconcile,
  type AuditEventInput,
  type Invoice,
  type Profile,
  type Quote,
  type RouteCandidate,
  type RouteId,
} from '@corridor/core';
import { quoteAll, type RouteAdapter, type RouteContext, type Settlement } from '@corridor/routes';
import { workflowIdFor, type DemoEnv, type Scenario } from '@corridor/scenarios';
import { checkPaymentQuote, type BuyerAuthorization } from '../payment-requests';
import { idempotencyKey, type EventStore, type StoredEvent } from './store';

export interface WorkflowRequest {
  invoiceId: string;
  invoice: Invoice;
  /** The demo instant the invoice was received and quoted. */
  asOf: string;
  scenario?: Scenario;
  profile: Profile;
  /** The exporter may confirm a route other than the recommended one, if it is eligible. */
  routeId?: RouteId;
  buyerAuthorization?: BuyerAuthorization;
}

export interface EngineDeps {
  env: DemoEnv;
  store: EventStore;
  /** Pause between steps so the live timeline is watchable. No-op in tests. */
  pace?: () => Promise<void>;
}

const SYSTEM = 'CorridorOS orchestrator';
/** How long the orchestrator waits for a PvP endorsement before declaring it failed. */
const ENDORSEMENT_TIMEOUT_MINUTES = 1;

const quoteSummary = (c: RouteCandidate) => ({
  routeId: c.routeId,
  eligible: c.eligible,
  blockedByCompliance: c.blockedByCompliance,
  reasons: c.reasons,
  quoteId: c.quote?.quoteId,
  netInr: c.quote?.netInr,
  etaAt: c.quote?.etaAt,
  allInCostBps: c.quote?.allInCostBps,
});

/**
 * Runs one invoice end to end. Every step is idempotent: its key is workflowId + step + a hash of its
 * attempt-independent input, and a step whose event already exists is skipped together with its side
 * effects. Running the same request twice therefore produces one event log and one set of ledger writes.
 */
export async function runWorkflow(deps: EngineDeps, req: WorkflowRequest): Promise<StoredEvent[]> {
  const { env, store } = deps;
  const wf = workflowIdFor(req.invoiceId);
  const hash = invoiceHash(req.invoice);
  const pace = deps.pace ?? (async () => {});
  const adapters = env.adaptersFor(req.scenario);
  const adapter = (id: RouteId): RouteAdapter => adapters.find((a) => a.id === id)!;

  async function step(name: string, keyInput: unknown, run: () => Promise<AuditEventInput>): Promise<StoredEvent> {
    const key = idempotencyKey(wf, name, keyInput);
    const done = await store.findByKey(wf, key);
    if (done) return done;
    const input = await run();
    const e = await store.append(wf, input, key);
    await pace();
    return e;
  }

  const at = (iso: string) => {
    env.clock.set(iso);
    return iso;
  };

  const authorization = req.buyerAuthorization;
  if (authorization) {
    await step('BUYER_AUTHORIZED', { requestId: authorization.requestId }, async () => ({
      type: 'BUYER_AUTHORIZED',
      at: req.asOf,
      actor: 'Buyer (simulated)',
      payload: authorization,
    }));
  }

  // 1. Received: register the invoice hash on the shared ledger. A second presentation is rejected.
  const received = await step('INVOICE_RECEIVED', { hash }, async () => {
    const reg = await env.client.registerInvoice(hash, wf);
    return {
      type: 'INVOICE_RECEIVED',
      at: at(req.asOf),
      actor: SYSTEM,
      payload: {
        invoiceId: req.invoiceId,
        invoiceNumber: req.invoice.invoiceNumber,
        invoiceHash: hash,
        amount: { currency: req.invoice.currency, minor: req.invoice.amountMinor },
        registry: reg.ok
          ? { registered: true, by: reg.value.registeredBy, at: reg.value.registeredAt }
          : { registered: false, code: reg.code, message: reg.message },
      },
    };
  });
  const registry = (received.payload as { registry: { registered: boolean; message?: string } }).registry;

  const finish = async () => {
    // 9. Audited: anchor the head of the chain on the ledger, then append the event that was anchored.
    await step('AUDITED', {}, async () => {
      const log = await store.list(wf);
      const last = log.at(-1)!;
      const input: AuditEventInput = {
        type: 'AUDITED',
        at: at(last.at),
        actor: SYSTEM,
        payload: { eventsAnchored: log.length + 1, anchoredBy: 'ADBankINMSP', ledger: env.ledger.kind },
      };
      const next = await store.peekNext(wf, input);
      const anchored = await env.client.anchor(wf, next.seq, next.hash);
      if (!anchored.ok && anchored.code !== 'ANCHOR_NOT_INCREASING') {
        throw new Error(`Could not anchor the audit chain: ${anchored.message}`);
      }
      return input;
    });
    return store.list(wf);
  };

  if (!registry.registered) {
    await step('DUPLICATE_REJECTED', {}, async () => ({
      type: 'DUPLICATE_REJECTED',
      at: at(req.asOf),
      actor: 'InvoiceRegistry',
      payload: {
        reason: `The shared InvoiceRegistry already holds this invoice. ${registry.message ?? ''}`.trim(),
        explanation: [
          'The invoice fingerprint (number, date, amount, exporter IEC, buyer) matches one already registered.',
          'No payment or financing was started. Neither bank saw the other’s documents: only the hash is on the ledger.',
        ],
      },
    }));
    return finish();
  }

  // 2. Compliance: a hard gate.
  const ctx0 = await env.contextFor(req.invoiceId, req.invoice, new Date(req.asOf));
  const c = ctx0.compliance;
  await step(c.passed ? 'COMPLIANCE_PASSED' : 'COMPLIANCE_FAILED', {}, async () => ({
    type: c.passed ? 'COMPLIANCE_PASSED' : 'COMPLIANCE_FAILED',
    at: at(req.asOf),
    actor: SYSTEM,
    payload: {
      checks: c.checks.map((k) => ({ id: k.id, scope: k.scope, status: k.status, detail: k.detail })),
      blockedRoutes: c.blockedRoutes,
      purposeCode: c.purposeCode,
      realisationDeadline: c.realisationDeadline,
    },
  }));
  if (!c.passed) return finish();

  // 3. Quote every route and decide.
  const candidates = await quoteAll(adapters, ctx0);
  const decision = optimize(candidates, req.profile, ctx0.now);
  await step('QUOTED', { profile: req.profile }, async () => ({
    type: 'QUOTED',
    at: at(req.asOf),
    actor: SYSTEM,
    payload: { profile: req.profile, candidates: candidates.map(quoteSummary), recommended: decision.recommended, explanation: decision.explanation },
  }));

  async function stopForReview(reason: string, iso: string) {
    await step('SETTLEMENT_FAILED', {}, async () => ({
      type: 'SETTLEMENT_FAILED',
      at: at(iso),
      actor: SYSTEM,
      payload: { code: 'BUYER_REVIEW_REQUIRED', lastRoute: authorization?.routeId, reason, explanation: ['Review the authorized payment and its workflow.'] },
    }));
    return finish();
  }

  if (authorization) {
    const reason = checkPaymentQuote(authorization, req.invoice, candidates);
    if (reason) return stopForReview(reason, req.asOf);
  }

  // 4-6. Select, settle, and fall back if settlement fails before finality.
  const override = req.routeId && candidates.find((x) => x.routeId === req.routeId && x.eligible) ? req.routeId : undefined;
  let choice: { routeId: RouteId; quote: Quote; chosenBy: 'optimizer' | 'exporter'; explanation: string[] } | undefined;
  const first = authorization?.routeId ?? override ?? decision.recommended;
  const firstQuote = candidates.find((x) => x.routeId === first)?.quote;
  if (first && firstQuote) {
    choice = {
      routeId: first,
      quote: firstQuote,
      chosenBy: override && override !== decision.recommended ? 'exporter' : 'optimizer',
      explanation:
        override && override !== decision.recommended
          ? [`The exporter chose ${firstQuote.routeLabel} over the recommended route.`, ...decision.explanation]
          : decision.explanation,
    };
  }

  let ctx: RouteContext = ctx0;
  const failed = new Set<RouteId>();
  let settlement: Settlement | undefined;
  for (let attempt = 0; choice && !settlement; attempt++) {
    const ch = choice;
    await step('ROUTE_SELECTED', { attempt }, async () => ({
      type: 'ROUTE_SELECTED',
      at: at(ctx.now.toISOString()),
      actor: ch.chosenBy === 'exporter' ? 'Exporter' : SYSTEM,
      payload: {
        attempt,
        routeId: ch.routeId,
        routeLabel: ch.quote.routeLabel,
        chosenBy: ch.chosenBy,
        profile: req.profile,
        profileLabel: PROFILE_LABEL[req.profile],
        netInr: ch.quote.netInr,
        etaAt: ch.quote.etaAt,
        appliedRate: ch.quote.appliedRate,
        expiresAt: ch.quote.expiresAt,
        explanation: ch.explanation,
        quote: ch.quote,
      },
    }));
    await step('SETTLING', { attempt }, async () => {
      if (attempt === 0) await env.client.setInvoiceStatus(hash, 'SETTLING');
      return {
        type: 'SETTLING',
        at: at(ctx.now.toISOString()),
        actor: SYSTEM,
        payload: { attempt, routeId: ch.routeId, quoteId: ch.quote.quoteId },
      };
    });

    const settledEvent = await store.findByKey(wf, idempotencyKey(wf, 'SETTLED', { attempt }));
    if (settledEvent) {
      settlement = (settledEvent.payload as { settlement: Settlement }).settlement;
      break;
    }
    if (authorization) {
      const current = await env.contextFor(req.invoiceId, req.invoice, ctx.now);
      const reason = checkPaymentQuote(authorization, req.invoice, await quoteAll(adapters, current));
      if (reason) return stopForReview(reason, ctx.now.toISOString());
    }
    const r = await adapter(ch.routeId).settle(ch.quote, ctx);
    if (r.ok) {
      settlement = r.value;
      const s = r.value;
      await step('SETTLED', { attempt }, async () => {
        if (ch.routeId !== 'tokenized') await env.client.setInvoiceStatus(hash, 'SETTLED'); // PvP sets it on-chain itself
        return {
          type: 'SETTLED',
          at: at(s.settledAt),
          actor: ch.routeId === 'tokenized' ? 'Permissioned ledger (PvP)' : 'Correspondent network (simulated)',
          payload: {
            attempt,
            routeId: ch.routeId,
            reference: s.reference,
            ledgerTxId: s.ledgerTxId,
            receivedInr: s.receivedInr,
            payoutAt: s.payoutAt,
            settlement: s,
          },
        };
      });
      break;
    }

    if (authorization) {
      return stopForReview(`The authorized rail could not settle (${r.message}). Check its outcome before authorizing another payment.`, ctx.now.toISOString());
    }

    // Failed. Before finality nothing moved, so re-quote on the remaining routes and try again.
    failed.add(ch.routeId);
    const retryAt = addMinutes(ctx.now, ENDORSEMENT_TIMEOUT_MINUTES);
    ctx = await env.contextFor(req.invoiceId, req.invoice, retryAt);
    const again = (await quoteAll(adapters, ctx)).map((x) =>
      failed.has(x.routeId)
        ? { ...x, eligible: false, quote: undefined, reasons: [`${x.routeLabel} failed before finality earlier in this workflow`] }
        : x,
    );
    const next = optimize(again, req.profile, ctx.now);
    const nextQuote = again.find((x) => x.routeId === next.recommended)?.quote;
    const recoverable = r.code === 'FAILED_BEFORE_FINALITY' || r.code === 'LEDGER_UNAVAILABLE' || r.code === 'QUOTE_EXPIRED';

    if (!recoverable || !next.recommended || !nextQuote) {
      await step('SETTLEMENT_FAILED', {}, async () => ({
        type: 'SETTLEMENT_FAILED',
        at: at(retryAt.toISOString()),
        actor: SYSTEM,
        payload: { lastRoute: ch.routeId, code: r.code, reason: r.message, explanation: ['No eligible route is left to settle this invoice.'] },
      }));
      return finish();
    }
    await step('FALLBACK_REQUOTE', { attempt }, async () => ({
      type: 'FALLBACK_REQUOTE',
      at: at(retryAt.toISOString()),
      actor: SYSTEM,
      payload: {
        attempt,
        failedRoute: ch.routeId,
        code: r.code,
        reason: r.message,
        nextRoute: next.recommended,
        explanation: [
          `${ch.quote.routeLabel} failed before finality (${r.message}).`,
          'Neither leg moved: the ledger committed nothing, so no money is stuck.',
          `Re-quoted at ${formatZoned(retryAt, 'Asia/Kolkata')} and continuing on ${nextQuote.routeLabel}: ` +
            `${formatMoney(nextQuote.netInr)} expected.`,
        ],
      },
    }));
    choice = { routeId: next.recommended, quote: nextQuote, chosenBy: 'optimizer', explanation: next.explanation };
  }

  if (!choice || !settlement) {
    await step('SETTLEMENT_FAILED', {}, async () => ({
      type: 'SETTLEMENT_FAILED',
      at: at(req.asOf),
      actor: SYSTEM,
      payload: { explanation: ['No route is eligible for this invoice.', ...decision.explanation] },
    }));
    return finish();
  }

  // 7. Paid out: the INR credit lands in the exporter's account, in the bank's window.
  const chosen = choice;
  const s = settlement;
  const paid = await step('PAID_OUT', {}, async () => {
    const p = await adapter(chosen.routeId).payout(s, { ...ctx, now: new Date(at(s.payoutAt)) });
    if (!p.ok) throw new Error(`Payout failed: ${p.message}`);
    return {
      type: 'PAID_OUT',
      at: at(p.value.paidAt),
      actor: 'ADBankIN',
      payload: { routeId: chosen.routeId, credit: p.value.credit, reference: p.value.reference, paidAt: p.value.paidAt, account: req.invoice.exporter.accountRef },
    };
  });
  const credit = paid.payload as { credit: { currency: 'INR'; minor: bigint | string }; reference: string; paidAt: string };

  // 8. Reconciled against what the chosen quote promised.
  await step('RECONCILED', {}, async () => {
    const r = reconcile({
      expectedReference: req.invoice.invoiceNumber,
      expected: chosen.quote.netInr,
      quotedDeductions: chosen.quote.fees.filter((f) => f.kind === 'deduction'),
      reportedDeductions: s.deductions,
      appliedRate: chosen.quote.appliedRate,
      credits: [{ amount: { currency: 'INR', minor: BigInt(credit.credit.minor) }, reference: credit.reference, receivedAt: credit.paidAt }],
    });
    if (r.status === 'matched' || r.status === 'short_payment') await env.client.setInvoiceStatus(hash, 'REALISED');
    return { type: 'RECONCILED', at: at(credit.paidAt), actor: SYSTEM, payload: { routeId: chosen.routeId, ...r } };
  });

  return finish();
}
