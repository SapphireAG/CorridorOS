import { Dec, invoiceHash, InvoiceSchema, optimize, PROFILES, verifyAgainstAnchor, type ComplianceResult } from '@corridor/core';
import { quoteAll } from '@corridor/routes';
import { createDemoEnv, getScenario, SCENARIOS, SEED_MARKET, workflowIdFor, type DemoEnv, type DemoEnvOptions } from '@corridor/scenarios';
import Fastify from 'fastify';
import { z } from 'zod';
import { createStore, type Store, type StoredInvoice } from './store';
import { runWorkflow } from './workflow/engine';
import { isTerminal, type WorkflowState } from './workflow/states';
import { MemoryEventStore, type EventStore, type StoredEvent } from './workflow/store';

/** JSON has no bigint: money goes over the wire as decimal strings of minor units. */
const replacer = (_k: string, v: unknown) => (typeof v === 'bigint' ? v.toString() : v);
const json = (v: unknown) => JSON.stringify(v, replacer);

const QuoteQuery = z.object({ profile: z.enum(PROFILES).default('balanced') });
const ConfirmBody = z.object({
  profile: z.enum(PROFILES).default('balanced'),
  routeId: z.enum(['correspondent', 'tokenized']).optional(),
  /** Wait for the workflow to finish before replying (tests and scripts). */
  wait: z.boolean().default(false),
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
}

const notFound = (id: string) => ({ ok: false, code: 'INVOICE_NOT_FOUND', message: `No invoice ${id}` });

export async function buildApp(opts: AppOptions) {
  const app = Fastify({ logger: opts.logger ?? false });
  app.setReplySerializer((payload) => json(payload));
  const events = opts.events ?? new MemoryEventStore();
  const paceMs = opts.paceMs ?? 0;
  const start = getScenario(opts.defaultScenario) ?? SCENARIOS[0]!;

  const envOptions = (): DemoEnvOptions => ({ ledger: opts.ledger, namespace: opts.namespace?.() });
  let env: DemoEnv = await createDemoEnv(start.clock, envOptions());
  let store: Store = createStore(start.id, env.clock);
  const running = new Map<string, Promise<StoredEvent[]>>();

  async function resetDemo() {
    await Promise.allSettled(running.values());
    running.clear();
    await events.reset();
    env = await createDemoEnv(start.clock, envOptions());
    store = createStore(start.id, env.clock);
  }

  const contextFor = (si: StoredInvoice) => env.contextFor(si.id, si.invoice, new Date(si.asOf));
  const scenarioOf = (si: StoredInvoice) => (si.scenarioId ? getScenario(si.scenarioId) : undefined);
  const workflowState = async (si: StoredInvoice): Promise<WorkflowState | null> =>
    ((await events.list(workflowIdFor(si.id))).at(-1)?.type as WorkflowState | undefined) ?? null;

  /** The status chip: how the workflow ended (or where it is), otherwise what compliance says. */
  const statusOf = async (si: StoredInvoice, c: ComplianceResult): Promise<string> => {
    const log = await events.list(workflowIdFor(si.id));
    const last = log.at(-1)?.type;
    if (!last) return c.passed ? 'QUOTED' : 'COMPLIANCE_FAILED';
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
    await resetDemo();
    return { ok: true, now: env.clock.now().toISOString() };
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

  app.post<{ Params: { id: string } }>('/api/invoices/:id/confirm', async (req, reply) => {
    const si = store.get(req.params.id);
    if (!si) return reply.code(404).send(notFound(req.params.id));
    const body = ConfirmBody.safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send({ ok: false, code: 'INVALID_REQUEST', message: 'Invalid confirm request', issues: body.error.issues });
    const wf = workflowIdFor(si.id);

    // Idempotent: confirming again returns the workflow that already exists.
    const existing = running.get(wf) ?? ((await events.list(wf)).length ? Promise.resolve(events.list(wf)) : undefined);
    if (existing) {
      if (body.data.wait) await existing;
      return reply.code(200).send({ ok: true, workflowId: wf, started: false, state: await workflowState(si) });
    }

    const pace = paceMs > 0 ? () => new Promise<void>((r) => setTimeout(r, paceMs)) : undefined;
    const run = runWorkflow(
      { env, store: events, pace },
      { invoiceId: si.id, invoice: si.invoice, asOf: si.asOf, scenario: scenarioOf(si), profile: body.data.profile, routeId: body.data.routeId },
    ).finally(() => running.delete(wf));
    run.catch((e) => app.log.error(e, `workflow ${wf} stopped`));
    running.set(wf, run);
    if (body.data.wait) await run.catch(() => undefined);
    return reply.code(202).send({ ok: true, workflowId: wf, started: true, state: await workflowState(si) });
  });

  app.get<{ Params: { id: string } }>('/api/invoices/:id/workflow', async (req, reply) => {
    const si = store.get(req.params.id);
    if (!si) return reply.code(404).send(notFound(req.params.id));
    const wf = workflowIdFor(si.id);
    const log = await events.list(wf);
    return { workflowId: wf, state: log.at(-1)?.type ?? null, running: running.has(wf), events: log };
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
    const unsubscribe = events.subscribe(wf, send);
    const heartbeat = setInterval(() => !closed && res.write(': keep-alive\n\n'), 15_000);
    function close() {
      if (closed) return;
      closed = true;
      unsubscribe();
      clearInterval(heartbeat);
      res.write('event: end\ndata: {}\n\n');
      res.end();
    }
    req.raw.on('close', close);
    for (const e of await events.list(wf)) send(e);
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

  /**
   * The four numbers the demo must show, computed from the same quotes, events and anchors the
   * screens use: all-in cost and time to INR per route, short payments caught, audit chains verified.
   */
  app.get('/api/metrics', async () => {
    const perRoute = new Map<string, { label: string; quoted: number; wins: number; bps: Dec[]; hours: Dec[] }>();
    let reconciled = 0;
    let creditsBelowQuote = 0;
    let shortFlagged = 0;
    let completed = 0;
    let verified = 0;
    for (const si of store.list()) {
      const ctx = await contextFor(si);
      const candidates = await quoteAll(env.adaptersFor(scenarioOf(si)), ctx);
      const decision = optimize(candidates, 'balanced', ctx.now);
      for (const c of candidates) {
        const r = perRoute.get(c.routeId) ?? { label: c.routeLabel, quoted: 0, wins: 0, bps: [], hours: [] };
        perRoute.set(c.routeId, r);
        if (!c.eligible || !c.quote) continue;
        r.quoted += 1;
        if (decision.recommended === c.routeId) r.wins += 1;
        r.bps.push(new Dec(c.quote.allInCostBps));
        r.hours.push(new Dec(Date.parse(c.quote.etaAt) - Date.parse(si.asOf)).div(3_600_000));
      }

      const wf = workflowIdFor(si.id);
      const log = await events.list(wf);
      const rec = log.find((e) => e.type === 'RECONCILED')?.payload as { status?: string; difference?: { minor: bigint | string } } | undefined;
      if (rec) {
        reconciled += 1;
        if (rec.difference && BigInt(rec.difference.minor) < 0n) creditsBelowQuote += 1;
        if (rec.status === 'short_payment') shortFlagged += 1;
      }
      if (log.at(-1)?.type === 'AUDITED') {
        completed += 1;
        const anchor = await env.client.latestAnchor(wf);
        if (verifyAgainstAnchor(log, anchor ? { seq: anchor.seq, headHash: anchor.headHash } : undefined).ok) verified += 1;
      }
    }
    const mean = (xs: Dec[]) => (xs.length ? xs.reduce((a, b) => a.plus(b), new Dec(0)).div(xs.length).toFixed(1) : null);
    return {
      profile: 'balanced',
      routes: [...perRoute.entries()].map(([routeId, r]) => ({
        routeId,
        routeLabel: r.label,
        quoted: r.quoted,
        recommended: r.wins,
        avgAllInCostBps: mean(r.bps),
        avgHoursToInr: mean(r.hours),
      })),
      reconciliation: { reconciled, creditsBelowQuote, shortFlagged },
      audit: { completed, verified },
      simulated: true,
    };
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
      ledger: (await env.client.committed()).slice(-15).reverse(),
      ledgerKind: env.ledger.kind,
    };
  });

  return app;
}
