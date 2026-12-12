import { invoiceHash, InvoiceSchema, optimize, PROFILES, toZoned, verifyAgainstAnchor, type Clock, type ComplianceResult } from '@corridor/core';
import { quoteAll } from '@corridor/routes';
import { createDemoEnv, getScenario, SCENARIOS, SEED_MARKET, workflowIdFor, type DemoEnv, type DemoEnvOptions } from '@corridor/scenarios';
import Fastify, { type FastifyReply } from 'fastify';
import { z } from 'zod';
import { auditPeriod, bankAuditCsv, buildBankAuditReport, paymentEvidence } from './bank-audit';
import { authorizationOf, checkPaymentQuote, PaymentRequests, requestStatus, requestView } from './payment-requests';
import { createStore, type Store, type StoredInvoice } from './store';
import { runWorkflow, type WorkflowRequest } from './workflow/engine';
import { isTerminal, type WorkflowState } from './workflow/states';
import { MemoryEventStore, type EventStore, type StoredEvent } from './workflow/store';

/** JSON has no bigint: money goes over the wire as decimal strings of minor units. */
const replacer = (_k: string, v: unknown) => (typeof v === 'bigint' ? v.toString() : v);
const json = (v: unknown) => JSON.stringify(v, replacer);

const QuoteQuery = z.object({ profile: z.enum(PROFILES).default('balanced') });
const RouteId = z.enum(['correspondent', 'tokenized']);
const ConfirmBody = z.object({
  profile: z.enum(PROFILES).default('balanced'),
  routeId: RouteId.optional(),
  /** Wait for the workflow to finish before replying (tests and scripts). */
  wait: z.boolean().default(false),
});
const RequestBody = QuoteQuery.extend({ routeId: RouteId, replace: z.boolean().default(false) });
const BuyerToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const BuyerLookup = z.object({ token: BuyerToken });
const BuyerApprove = BuyerLookup.extend({ wait: z.boolean().default(false) });
const BankAuditQuery = z.object({
  month: z.coerce.number().int().min(1).max(12).optional(),
  year: z.coerce.number().int().min(1900).max(9998).optional(),
  format: z.enum(['json', 'csv']).default('json'),
});

export interface AppOptions {
  defaultScenario: string;
  logger?: boolean;
  /** Defaults to the in-memory store. Pass a PgEventStore to keep events in PostgreSQL. */
  events?: EventStore;
  /** Pause between workflow steps so the timeline plays out live. 0 in tests. */
  paceMs?: number;
  /** Ledger factory (LEDGER=drunix passes the Fabric Gateway client). Defaults to the in-memory fake. */
  ledger?: DemoEnvOptions['ledger'];
  /** Called on start and on every reset: a fresh namespace for ledger ids on a persistent network. */
  namespace?: () => string | undefined;
  /** Wall time for approval links, independent of scenario playback. */
  requestClock?: Clock;
}

const notFound = (id: string) => ({ ok: false, code: 'INVOICE_NOT_FOUND', message: `No invoice ${id}` });
const requestNotFound = { ok: false, code: 'REQUEST_NOT_FOUND', message: 'This payment link is no longer available.' };

export async function buildApp(opts: AppOptions) {
  const app = Fastify({ logger: opts.logger ?? false });
  app.setReplySerializer((payload) => json(payload));
  const events = opts.events ?? new MemoryEventStore();
  const paceMs = opts.paceMs ?? 0;
  const start = getScenario(opts.defaultScenario) ?? SCENARIOS[0]!;

  const envOptions = (): DemoEnvOptions => ({ ledger: opts.ledger, namespace: opts.namespace?.() });
  let env: DemoEnv = await createDemoEnv(start.clock, envOptions());
  let store: Store = createStore(start.id, env.clock);
  let requests = new PaymentRequests();
  const requestClock = opts.requestClock ?? { now: () => new Date() };
  const running = new Map<string, Promise<StoredEvent[]>>();
  const invoiceActions = new Map<string, Promise<unknown>>();
  let resetting = false;

  async function resetDemo() {
    await Promise.allSettled(invoiceActions.values());
    await Promise.allSettled(running.values());
    await events.reset();
    env = await createDemoEnv(start.clock, envOptions());
    store = createStore(start.id, env.clock);
    requests = new PaymentRequests();
  }

  // Serialize request creation, approval and workflow claims for the same invoice.
  async function withInvoiceAction(id: string, reply: FastifyReply, action: (si: StoredInvoice) => Promise<unknown>) {
    if (resetting) return reply.code(503).send({ ok: false, code: 'DEMO_RESETTING', message: 'The demo is resetting. Try again shortly.' });
    const previous = invoiceActions.get(id);
    const next = Promise.resolve(previous).catch(() => undefined).then(async () => {
      const si = store.get(id);
      return si ? action(si) : reply.code(404).send(notFound(id));
    });
    invoiceActions.set(id, next);
    try {
      return await next;
    } finally {
      if (invoiceActions.get(id) === next) invoiceActions.delete(id);
    }
  }

  const contextFor = (si: StoredInvoice) => env.contextFor(si.id, si.invoice, new Date(si.asOf));
  const scenarioOf = (si: StoredInvoice) => (si.scenarioId ? getScenario(si.scenarioId) : undefined);
  const candidatesFor = async (si: StoredInvoice) => quoteAll(env.adaptersFor(scenarioOf(si)), await contextFor(si));
  const paymentRequestFor = (id: string) => {
    const request = requests.get(id);
    return request ? requestView(request, requestClock.now()) : null;
  };
  const workflowState = async (si: StoredInvoice): Promise<WorkflowState | null> =>
    ((await events.list(workflowIdFor(si.id))).at(-1)?.type as WorkflowState | undefined) ?? null;

  function startWorkflow(si: StoredInvoice, selection: Pick<WorkflowRequest, 'routeId' | 'profile' | 'buyerAuthorization'>) {
    const wf = workflowIdFor(si.id);
    const pace = paceMs > 0 ? () => new Promise<void>((r) => setTimeout(r, paceMs)) : undefined;
    const run = runWorkflow(
      { env, store: events, pace },
      { invoiceId: si.id, invoice: si.invoice, asOf: si.asOf, scenario: scenarioOf(si), ...selection },
    ).finally(() => running.delete(wf));
    run.catch((e) => app.log.error(e, `workflow ${wf} stopped`));
    running.set(wf, run);
    return run;
  }

  /** The status chip: how the workflow ended (or where it is), otherwise what compliance says. */
  const statusOf = async (si: StoredInvoice, c: ComplianceResult): Promise<string> => {
    const log = await events.list(workflowIdFor(si.id));
    const last = log.at(-1)?.type;
    if (!last) {
      const status = paymentRequestFor(si.id)?.status;
      if (status) return `BUYER_REQUEST_${status.toUpperCase()}`;
      return c.passed ? 'QUOTED' : 'COMPLIANCE_FAILED';
    }
    if (last !== 'AUDITED') return last;
    const outcome = log.find((e) => ['DUPLICATE_REJECTED', 'COMPLIANCE_FAILED', 'SETTLEMENT_FAILED'].includes(e.type));
    if (outcome) return outcome.type;
    const rec = log.find((e) => e.type === 'RECONCILED')?.payload as { status?: string } | undefined;
    return rec?.status === 'short_payment' ? 'SHORT_PAYMENT' : 'AUDITED';
  };

  const summary = async (si: StoredInvoice) => {
    const [ctx, wf] = await Promise.all([contextFor(si), workflowState(si)]);
    const status = await statusOf(si, ctx.compliance);
    return {
      id: si.id,
      workflowId: workflowIdFor(si.id),
      scenarioId: si.scenarioId,
      scenarioLetter: scenarioOf(si)?.letter ?? null,
      invoiceNumber: si.invoice.invoiceNumber,
      exporter: si.invoice.exporter.name,
      buyer: si.invoice.buyer.name,
      amount: { currency: si.invoice.currency, minor: si.invoice.amountMinor },
      asOf: si.asOf,
      status,
      workflowStarted: wf !== null,
    };
  };

  app.get('/api/health', async () => ({ ok: true, ledger: env.ledger.kind, events: events.kind }));

  app.get('/api/clock', async () => ({ now: env.clock.now().toISOString(), scenarioId: store.activeScenarioId, tz: 'Asia/Kolkata' }));

  app.get('/api/scenarios', async () =>
    SCENARIOS.map((s) => ({ id: s.id, letter: s.letter, title: s.title, story: s.story, clock: s.clock })),
  );

  app.post<{ Params: { id: string } }>('/api/scenarios/:id/load', async (req, reply) => {
    const si = store.loadScenario(req.params.id);
    if (!si) return reply.code(404).send({ ok: false, code: 'SCENARIO_NOT_FOUND', message: `No scenario ${req.params.id}` });
    return { ok: true, invoiceId: si.id, now: env.clock.now().toISOString() };
  });

  app.post('/api/demo/reset', async () => {
    if (resetting) return { ok: false, code: 'DEMO_RESETTING' };
    resetting = true;
    try {
      await resetDemo();
      return { ok: true, now: env.clock.now().toISOString() };
    } finally {
      resetting = false;
    }
  });

  // ------------------------------------------------------------------ invoices, compliance, quotes

  app.get('/api/invoices', async () => Promise.all(store.list().map(summary)));

  app.post('/api/invoices', async (req, reply) => {
    const parsed = InvoiceSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ ok: false, code: 'INVALID_INVOICE', message: 'Invoice failed validation', issues: parsed.error.issues });
    }
    return reply.code(201).send(await summary(store.addInvoice(parsed.data)));
  });

  app.get<{ Params: { id: string } }>('/api/invoices/:id', async (req, reply) => {
    const si = store.get(req.params.id);
    if (!si) return reply.code(404).send(notFound(req.params.id));
    const ctx = await contextFor(si);
    const s = scenarioOf(si);
    return {
      ...(await summary(si)),
      invoice: si.invoice,
      invoiceHash: invoiceHash(si.invoice),
      compliance: ctx.compliance,
      scenario: s ? { id: s.id, letter: s.letter, title: s.title, story: s.story } : null,
    };
  });

  app.get<{ Params: { id: string }; Querystring: unknown }>('/api/invoices/:id/quotes', async (req, reply) => {
    const si = store.get(req.params.id);
    if (!si) return reply.code(404).send(notFound(req.params.id));
    const q = QuoteQuery.safeParse(req.query);
    if (!q.success) return reply.code(400).send({ ok: false, code: 'INVALID_PROFILE', message: `profile must be one of ${PROFILES.join(', ')}` });
    const ctx = await contextFor(si);
    const candidates = await quoteAll(env.adaptersFor(scenarioOf(si)), ctx);
    const decision = optimize(candidates, q.data.profile, ctx.now);
    return { invoiceId: si.id, asOf: si.asOf, market: SEED_MARKET, compliance: ctx.compliance, candidates, decision };
  });

  // ------------------------------------------------------------------ workflow

  app.post<{ Params: { id: string } }>('/api/invoices/:id/payment-request', async (req, reply) => {
    const body = RequestBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ ok: false, code: 'INVALID_REQUEST', message: 'Select a valid route and profile.' });
    const { routeId, profile, replace } = body.data;
    reply.header('cache-control', 'no-store');
    return withInvoiceAction(req.params.id, reply, async (si) => {
      const wf = workflowIdFor(si.id);
      if (running.has(wf) || (await events.list(wf)).length) {
        return reply.code(409).send({ ok: false, code: 'WORKFLOW_STARTED', message: 'This invoice already has a payment workflow.' });
      }
      const current = requests.get(si.id);
      const currentStatus = current && requestStatus(current, requestClock.now());
      if (currentStatus === 'approved' || (currentStatus === 'pending' && !replace)) {
        return reply.code(409).send({ ok: false, code: 'REQUEST_EXISTS', message: 'This invoice already has a payment request.' });
      }
      const candidate = (await candidatesFor(si)).find((c) => c.routeId === routeId);
      const quote = candidate?.quote;
      if (!candidate?.eligible || !quote || quote.payerDebit.minor <= 0n || quote.netInr.minor <= 0n) {
        const message = candidate?.reasons.join(' ') || 'Choose an eligible route with a positive debit and INR credit.';
        return reply.code(409).send({ ok: false, code: 'ROUTE_UNAVAILABLE', message });
      }
      const now = requestClock.now();
      const created = requests.create(si, profile, quote, now);
      return reply.code(201).send({ paymentRequest: requestView(created.request, now), buyerPath: created.buyerPath });
    });
  });

  app.post('/api/buyer-requests/lookup', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    const body = BuyerLookup.safeParse(req.body);
    const request = body.success ? requests.lookup(body.data.token) : undefined;
    if (!request) return reply.code(404).send(requestNotFound);
    const status = requestStatus(request, requestClock.now());
    if (status !== 'pending') return { status };
    return { status, invoiceNumber: request.invoiceNumber, exporter: request.exporterName, debit: request.debit, expiresAt: request.expiresAt };
  });

  app.post('/api/buyer-requests/approve', async (req, reply) => {
    reply.header('cache-control', 'no-store');
    const body = BuyerApprove.safeParse(req.body);
    if (!body.success) return reply.code(404).send(requestNotFound);
    const { token, wait } = body.data;
    const initial = requests.lookup(token);
    if (!initial) return reply.code(404).send(requestNotFound);
    return withInvoiceAction(initial.invoiceId, reply, async (si) => {
      const request = requests.lookup(token);
      if (!request) return reply.code(404).send(requestNotFound);
      const status = requestStatus(request, requestClock.now());
      if (status === 'approved') {
        if (wait) await running.get(workflowIdFor(si.id))?.catch(() => undefined);
        return { status };
      }
      if (status === 'expired') return reply.code(410).send({ status });
      if (status === 'review_required') return reply.code(409).send({ status });

      const reason = checkPaymentQuote(request, si.invoice, await candidatesFor(si));
      const now = requestClock.now();
      if (requestStatus(request, now) === 'expired') return reply.code(410).send({ status: 'expired' });
      if (reason) {
        request.reviewReason = reason;
        return reply.code(409).send({ status: 'review_required' });
      }

      const buyerAuthorization = authorizationOf(request, now);
      request.approvedAt = buyerAuthorization.approvedAt;
      const run = startWorkflow(si, { profile: request.profile, routeId: request.routeId, buyerAuthorization });
      if (wait) await run.catch(() => undefined);
      return reply.code(202).send({ status: 'approved' });
    });
  });

  app.post<{ Params: { id: string } }>('/api/invoices/:id/confirm', async (req, reply) => {
    const body = ConfirmBody.safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send({ ok: false, code: 'INVALID_REQUEST', message: 'Invalid confirm request', issues: body.error.issues });
    const { profile, routeId, wait } = body.data;
    return withInvoiceAction(req.params.id, reply, async (si) => {
      const wf = workflowIdFor(si.id);
      const existing = running.get(wf);
      if (existing || (await events.list(wf)).length) {
        if (wait) await existing?.catch(() => undefined);
        return reply.code(200).send({ ok: true, workflowId: wf, started: false, state: await workflowState(si) });
      }
      if (!si.scenarioId || requests.get(si.id)) {
        return reply.code(409).send({ ok: false, code: 'BUYER_APPROVAL_REQUIRED', message: 'Settlement starts when the buyer approves a valid payment link.' });
      }
      const run = startWorkflow(si, { profile, routeId });
      if (wait) await run.catch(() => undefined);
      return reply.code(202).send({ ok: true, workflowId: wf, started: true, state: await workflowState(si) });
    });
  });

  app.get<{ Params: { id: string } }>('/api/invoices/:id/workflow', async (req, reply) => {
    const si = store.get(req.params.id);
    if (!si) return reply.code(404).send(notFound(req.params.id));
    const wf = workflowIdFor(si.id);
    const log = await events.list(wf);
    return { workflowId: wf, state: log.at(-1)?.type ?? null, running: running.has(wf), events: log, paymentRequest: paymentRequestFor(si.id) };
  });

  /** Live timeline: replays the log so far, then pushes each new event. Closes after AUDITED. */
  app.get<{ Params: { id: string } }>('/api/invoices/:id/stream', async (req, reply) => {
    const si = store.get(req.params.id);
    if (!si) return reply.code(404).send(notFound(req.params.id));
    const wf = workflowIdFor(si.id);
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    let lastSeq = -1;
    let closed = false;
    const send = (e: StoredEvent) => {
      if (closed || e.seq <= lastSeq) return;
      lastSeq = e.seq;
      res.write(`id: ${e.seq}\nevent: workflow\ndata: ${json(e)}\n\n`);
      if (isTerminal(e.type as WorkflowState)) close();
    };
    const queued: StoredEvent[] = [];
    let replaying = true;
    const unsubscribe = events.subscribe(wf, (event) => {
      if (replaying) queued.push(event);
      else send(event);
    });
    const heartbeat = setInterval(() => !closed && res.write(': keep-alive\n\n'), 15_000);
    function close() {
      if (closed) return;
      closed = true;
      unsubscribe();
      clearInterval(heartbeat);
      res.write('event: end\ndata: {}\n\n');
      res.end();
    }
    res.once('close', close);
    for (const e of await events.list(wf)) send(e);
    replaying = false;
    for (const e of queued) send(e);
  });

  app.get<{ Params: { id: string }; Querystring: { download?: string } }>('/api/invoices/:id/realisation-record', async (req, reply) => {
    const si = store.get(req.params.id);
    if (!si) return reply.code(404).send(notFound(req.params.id));
    const wf = workflowIdFor(si.id);
    const log = await events.list(wf);
    const rec = log.find((e) => e.type === 'RECONCILED');
    const paid = log.find((e) => e.type === 'PAID_OUT');
    const ctx = await contextFor(si);
    if (!rec || !paid) return reply.code(409).send({ ok: false, code: 'NOT_REALISED', message: 'No INR has been credited for this invoice yet' });
    const r = rec.payload as { received: unknown; status: string; difference: unknown; routeId: string };
    const p = paid.payload as { reference: string; paidAt: string; account: string };
    if (req.query.download) {
      reply.header('content-disposition', `attachment; filename="realisation-record-${si.invoice.invoiceNumber.replace(/[^A-Za-z0-9-]/g, '_')}.json"`);
    }
    return {
      label: 'SIMULATED e-BRC / FIRA-style realisation record. Not issued by a bank or DGFT. Prototype on synthetic data.',
      invoiceNumber: si.invoice.invoiceNumber,
      invoiceHash: invoiceHash(si.invoice),
      exporter: { name: si.invoice.exporter.name, iec: si.invoice.exporter.iec, account: p.account },
      buyer: { name: si.invoice.buyer.name, country: si.invoice.buyer.country },
      invoiceAmount: { currency: si.invoice.currency, minor: si.invoice.amountMinor },
      realisedInr: r.received,
      shortfallInr: r.difference,
      reconciliation: r.status,
      route: r.routeId,
      creditReference: p.reference,
      creditedAt: p.paidAt,
      purposeCode: { code: ctx.compliance.purposeCode, label: ctx.compliance.purposeCodeLabel, note: 'illustrative mapping' },
      realisationDeadline: ctx.compliance.realisationDeadline,
      workflowId: wf,
      auditHead: log.at(-1)?.hash ?? null,
    };
  });

  // ------------------------------------------------------------------ auditor and ledger

  app.get('/api/audit', async () =>
    Promise.all(
      store.list().map(async (si) => {
        const wf = workflowIdFor(si.id);
        const log = await events.list(wf);
        return { workflowId: wf, invoiceId: si.id, invoiceNumber: si.invoice.invoiceNumber, exporter: si.invoice.exporter.name, events: log.length, state: log.at(-1)?.type ?? null };
      }),
    ),
  );

  /** Events plus the anchor read by the Auditor org from its own peer. The browser re-verifies both itself. */
  app.get<{ Params: { workflowId: string } }>('/api/audit/:workflowId', async (req) => {
    const wf = req.params.workflowId;
    const log = await events.list(wf);
    const anchor = await env.client.latestAnchor(wf);
    const verification = verifyAgainstAnchor(log, anchor ? { seq: anchor.seq, headHash: anchor.headHash } : undefined);
    return { workflowId: wf, events: log, anchor: anchor ?? null, verification };
  });

  app.get('/api/ledger/transactions', async () => (await env.client.committed()).slice().reverse());

  app.get('/api/bank/audit-report', async (req, reply) => {
    const query = BankAuditQuery.safeParse(req.query);
    if (!query.success) return reply.code(400).send({ ok: false, code: 'INVALID_PERIOD', message: 'Choose a valid month and year.' });
    const [year, month] = toZoned(env.clock.now(), 'Asia/Kolkata').date.split('-').map(Number);
    const period = auditPeriod(query.data.year ?? year!, query.data.month ?? month!);
    const client = env.client;
    const report = await buildBankAuditReport(events, (id) => client.latestAnchor(id), period);
    reply.header('cache-control', 'no-store');
    if (query.data.format === 'csv') {
      const name = `corridoros-audit-${period.year}-${String(period.month).padStart(2, '0')}.csv`;
      return reply.type('text/csv; charset=utf-8').header('content-disposition', `attachment; filename="${name}"`).send(bankAuditCsv(report));
    }
    return report;
  });

  app.get<{ Params: { workflowId: string } }>('/api/bank/audit-report/:workflowId', async (req, reply) => {
    const id = req.params.workflowId;
    const log = await events.list(id);
    if (!log.length) return reply.code(404).send({ ok: false, code: 'WORKFLOW_NOT_FOUND', message: 'No workflow evidence is available.' });
    const evidence = paymentEvidence(id, log, await env.client.latestAnchor(id))!;
    const invoice = evidence.payment.invoiceId ? store.get(evidence.payment.invoiceId)?.invoice : undefined;
    return { ...evidence, exporter: invoice?.exporter.name ?? null, buyer: invoice?.buyer.name ?? null };
  });

  /** Bank operations desk: compliance queue, in-flight settlements, liquidity and limits, exceptions. */
  app.get('/api/bank/overview', async () => {
    const now = env.clock.now();
    const rows = await Promise.all(
      store.list().map(async (si) => {
        const ctx = await contextFor(si);
        const log = await events.list(workflowIdFor(si.id));
        return { si, ctx, log, status: await statusOf(si, ctx.compliance) };
      }),
    );
    const net = await env.client.view(rows[0]!.si.invoice, now);
    const fx = await env.client.fxProviderBalances();
    const EXC: Record<string, string> = {
      FALLBACK_REQUOTE: 'Tokenized failed before finality; fell back to correspondent',
      SHORT_PAYMENT: 'Short payment: received less than quoted',
      DUPLICATE_REJECTED: 'Duplicate invoice rejected by the shared registry',
      COMPLIANCE_FAILED: 'Compliance failed',
      SETTLEMENT_FAILED: 'Settlement failed on every route',
    };
    return {
      asOf: now.toISOString(),
      complianceQueue: await Promise.all(rows.map(async ({ si, ctx }) => ({
        invoiceId: si.id,
        invoiceNumber: si.invoice.invoiceNumber,
        exporter: si.invoice.exporter.name,
        buyer: si.invoice.buyer.name,
        passed: ctx.compliance.passed,
        failed: ctx.compliance.checks.filter((c) => c.status === 'fail').map((c) => ({ label: c.label, scope: c.scope, detail: c.detail })),
        onChain: await (async () => {
          const v = await env.client.view(si.invoice, now);
          return {
            exporterAttested: v.attested.exporterIecs.includes(si.invoice.exporter.iec),
            buyerAttested: v.attested.buyerIds.includes(si.invoice.buyer.id),
            exporterAllowListed: v.allowListedHolders.includes(si.invoice.exporter.iec),
            buyerAllowListed: v.allowListedHolders.includes(si.invoice.buyer.id),
          };
        })(),
      }))),
      inFlight: rows
        .filter(({ log }) => log.length > 0 && log.at(-1)!.type !== 'AUDITED')
        .map(({ si, log }) => ({ invoiceId: si.id, invoiceNumber: si.invoice.invoiceNumber, state: log.at(-1)!.type, since: log.at(-1)!.at })),
      liquidity: {
        network: net.status,
        pvpLimit: net.pvpLimit,
        fxProviderTinr: { currency: 'INR', minor: fx?.tinr ?? 0n },
        fxProviderTsgd: { currency: 'SGD', minor: fx?.tsgd ?? 0n },
        members: net.memberBics,
      },
      exceptions: rows.flatMap(({ si, log, status }) => {
        const kinds = new Set<string>(log.map((e) => e.type).filter((t) => t in EXC));
        if (status === 'SHORT_PAYMENT') kinds.add('SHORT_PAYMENT');
        return [...kinds].map((k) => ({
          invoiceId: si.id,
          invoiceNumber: si.invoice.invoiceNumber,
          kind: k,
          label: EXC[k],
          at: log.find((e) => e.type === k)?.at ?? log.at(-1)!.at,
          detail:
            (log.find((e) => e.type === (k === 'SHORT_PAYMENT' ? 'RECONCILED' : k))?.payload as { explanation?: string[] } | undefined)?.explanation?.[0] ?? '',
        }));
      }),
      ledger: (await env.client.committed()).slice(-12).reverse(),
      ledgerKind: env.ledger.kind,
    };
  });

  return app;
}
