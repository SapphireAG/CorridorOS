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
});
