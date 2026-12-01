import { beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app';

describe('api', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => {
    app = await buildApp({ defaultScenario: 'a-friday-evening' });
  });

  it('lists the six seeded invoices', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/invoices' });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toHaveLength(6);
  });

  it('returns quotes and a decision with money as strings', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/invoices/inv_a_ktx20260142/quotes?profile=balanced' });
    const body = r.json();
    expect(body.decision.recommended).toBe('tokenized');
    expect(body.candidates[1].quote.netInr).toEqual({ currency: 'INR', minor: '79623187' });
  });

  it('rejects an unknown profile and an invalid invoice', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/invoices/inv_a_ktx20260142/quotes?profile=yolo' })).statusCode).toBe(400);
    const bad = await app.inject({ method: 'POST', url: '/api/invoices', payload: { invoiceNumber: 'x' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().code).toBe('INVALID_INVOICE');
  });

  it('loading a scenario moves the demo clock', async () => {
    await app.inject({ method: 'POST', url: '/api/scenarios/b-small-midweek/load' });
    expect((await app.inject({ method: 'GET', url: '/api/clock' })).json().now).toBe('2026-11-18T02:00:00.000Z');
  });

  it('confirms a route, runs the workflow, and is idempotent on a second confirm', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/invoices/inv_a_ktx20260142/confirm', payload: { profile: 'balanced', wait: true } });
    expect(r.statusCode).toBe(202);
    expect(r.json()).toMatchObject({ workflowId: 'wf_a_ktx20260142', started: true, state: 'AUDITED' });
    const again = await app.inject({ method: 'POST', url: '/api/invoices/inv_a_ktx20260142/confirm', payload: {} });
    expect(again.statusCode).toBe(200);
    expect(again.json().started).toBe(false);
    const wf = (await app.inject({ method: 'GET', url: '/api/invoices/inv_a_ktx20260142/workflow' })).json();
    expect(wf.events).toHaveLength(9);
    expect((await app.inject({ method: 'GET', url: '/api/invoices' })).json().find((i: { id: string }) => i.id === 'inv_a_ktx20260142').status).toBe('AUDITED');
  });

  it('serves the audit chain with the on-chain anchor, verified', async () => {
    const a = (await app.inject({ method: 'GET', url: '/api/audit/wf_a_ktx20260142' })).json();
    expect(a.anchor).toMatchObject({ seq: 8, signerMsp: 'ADBankINMSP' });
    expect(a.verification.ok).toBe(true);
  });

  it('issues a simulated realisation record once INR is credited', async () => {
    const r = (await app.inject({ method: 'GET', url: '/api/invoices/inv_a_ktx20260142/realisation-record' })).json();
    expect(r.label).toMatch(/^SIMULATED/);
    expect(r.realisedInr).toEqual({ currency: 'INR', minor: '79623187' });
    expect((await app.inject({ method: 'GET', url: '/api/invoices/inv_b_sms260907/realisation-record' })).statusCode).toBe(409);
  });

  it('streams the workflow as server-sent events and closes after AUDITED', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/invoices/inv_a_ktx20260142/stream' });
    expect(r.headers['content-type']).toMatch(/text\/event-stream/);
    const types = [...r.body.matchAll(/"type":"([A-Z_]+)"/g)].map((m) => m[1]);
    expect(types.at(-1)).toBe('AUDITED');
    expect(r.body).toContain('event: end');
  });

  it('shows committed ledger transactions, newest first', async () => {
    const txs = (await app.inject({ method: 'GET', url: '/api/ledger/transactions' })).json();
    expect(txs[0].fn).toBe('AuditAnchor:anchor');
    expect(txs.some((t: { fn: string; endorsedBy: string[] }) => t.fn === 'PvPSettlement:execute' && t.endorsedBy.length === 3)).toBe(true);
  });

  it('reset clears workflows and the ledger', async () => {
    await app.inject({ method: 'POST', url: '/api/demo/reset' });
    expect((await app.inject({ method: 'GET', url: '/api/invoices/inv_a_ktx20260142/workflow' })).json().events).toHaveLength(0);
  });
  it('reports the demo metrics: cost and time per route, short payments caught, audits verified', async () => {
    await app.inject({ method: 'POST', url: '/api/demo/reset' });
    for (const id of ['inv_a_ktx20260142', 'inv_e_dlw052677']) {
      await app.inject({ method: 'POST', url: `/api/invoices/${id}/confirm`, payload: { wait: true } });
    }
    const m = (await app.inject({ method: 'GET', url: '/api/metrics' })).json();
    const byId = Object.fromEntries(m.routes.map((r: { routeId: string }) => [r.routeId, r]));
    expect(byId.correspondent.recommended).toBeGreaterThanOrEqual(1);
    expect(byId.tokenized.recommended).toBeGreaterThanOrEqual(1);
    expect(Number(byId.tokenized.avgHoursToInr)).toBeLessThan(Number(byId.correspondent.avgHoursToInr));
    expect(m.reconciliation).toEqual({ reconciled: 2, creditsBelowQuote: 1, shortFlagged: 1 });
    expect(m.audit).toEqual({ completed: 2, verified: 2 });
  });
});
