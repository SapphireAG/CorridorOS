import {
  evaluateCompliance,
  InvoiceSchema,
  invoiceHash,
  optimize,
  PROFILES,
  type ComplianceResult,
} from '@corridor/core';
import { quoteAll, type RouteContext } from '@corridor/routes';
import { adaptersFor, getScenario, SCENARIOS, SEED_MARKET, SEED_NETWORK, SEED_REF_DATA } from '@corridor/scenarios';
import { createCorrespondentAdapter, createTokenizedAdapter } from '@corridor/routes';
import Fastify from 'fastify';
import { z } from 'zod';
import { createStore, type StoredInvoice } from './store';

/** JSON has no bigint: money goes over the wire as decimal strings of minor units. */
const replacer = (_k: string, v: unknown) => (typeof v === 'bigint' ? v.toString() : v);

const QuoteQuery = z.object({ profile: z.enum(PROFILES).default('balanced') });

export function buildApp(opts: { defaultScenario: string; logger?: boolean }) {
  const app = Fastify({ logger: opts.logger ?? false });
  const store = createStore(opts.defaultScenario);
  app.setReplySerializer((payload) => JSON.stringify(payload, replacer));

  const contextFor = (si: StoredInvoice): RouteContext => {
    const now = new Date(si.asOf);
    return {
      invoiceId: si.id,
      invoice: si.invoice,
      now,
      market: SEED_MARKET,
      compliance: evaluateCompliance(si.invoice, SEED_REF_DATA, si.asOf.slice(0, 10)),
      tokenNetwork: SEED_NETWORK,
    };
  };
  const adapters = (si: StoredInvoice) => {
    const s = si.scenarioId ? getScenario(si.scenarioId) : undefined;
    return s ? adaptersFor(s) : [createCorrespondentAdapter(), createTokenizedAdapter()];
  };
  const status = (c: ComplianceResult) => (c.passed ? 'QUOTED' : 'COMPLIANCE_FAILED');
  const summary = (si: StoredInvoice) => {
    const c = contextFor(si).compliance;
    return {
      id: si.id,
      scenarioId: si.scenarioId,
      scenarioLetter: si.scenarioId ? getScenario(si.scenarioId)?.letter ?? null : null,
      invoiceNumber: si.invoice.invoiceNumber,
      exporter: si.invoice.exporter.name,
      buyer: si.invoice.buyer.name,
      amount: { currency: si.invoice.currency, minor: si.invoice.amountMinor },
      asOf: si.asOf,
      status: status(c),
    };
  };

  app.get('/api/health', async () => ({ ok: true, ledger: process.env.LEDGER ?? 'fake' }));

  app.get('/api/clock', async () => ({
    now: store.clock.now().toISOString(),
    scenarioId: store.activeScenarioId,
    tz: 'Asia/Kolkata',
  }));

  app.get('/api/scenarios', async () =>
    SCENARIOS.map((s) => ({ id: s.id, letter: s.letter, title: s.title, story: s.story, clock: s.clock })),
  );

  app.post<{ Params: { id: string } }>('/api/scenarios/:id/load', async (req, reply) => {
    const si = store.loadScenario(req.params.id);
    if (!si) return reply.code(404).send({ ok: false, code: 'SCENARIO_NOT_FOUND', message: `No scenario ${req.params.id}` });
    return { ok: true, invoiceId: si.id, now: store.clock.now().toISOString() };
  });

  app.post('/api/demo/reset', async () => {
    store.reset();
    return { ok: true, now: store.clock.now().toISOString() };
  });

  app.get('/api/invoices', async () => store.list().map(summary));

  app.post('/api/invoices', async (req, reply) => {
    const parsed = InvoiceSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ ok: false, code: 'INVALID_INVOICE', message: 'Invoice failed validation', issues: parsed.error.issues });
    }
    return reply.code(201).send(summary(store.addInvoice(parsed.data)));
  });

  app.get<{ Params: { id: string } }>('/api/invoices/:id', async (req, reply) => {
    const si = store.get(req.params.id);
    if (!si) return reply.code(404).send({ ok: false, code: 'INVOICE_NOT_FOUND', message: `No invoice ${req.params.id}` });
    const ctx = contextFor(si);
    const s = si.scenarioId ? getScenario(si.scenarioId) : undefined;
    return {
      ...summary(si),
      invoice: si.invoice,
      invoiceHash: invoiceHash(si.invoice),
      compliance: ctx.compliance,
      scenario: s ? { id: s.id, letter: s.letter, title: s.title, story: s.story } : null,
    };
  });

  app.get<{ Params: { id: string }; Querystring: unknown }>('/api/invoices/:id/quotes', async (req, reply) => {
    const si = store.get(req.params.id);
    if (!si) return reply.code(404).send({ ok: false, code: 'INVOICE_NOT_FOUND', message: `No invoice ${req.params.id}` });
    const q = QuoteQuery.safeParse(req.query);
    if (!q.success) return reply.code(400).send({ ok: false, code: 'INVALID_PROFILE', message: `profile must be one of ${PROFILES.join(', ')}` });
    const ctx = contextFor(si);
    const candidates = await quoteAll(adapters(si), ctx);
    const decision = optimize(candidates, q.data.profile, ctx.now);
    return { invoiceId: si.id, asOf: si.asOf, market: SEED_MARKET, compliance: ctx.compliance, candidates, decision };
  });

  return app;
}
