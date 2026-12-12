import { fixedClock } from '@corridor/core';
import { InMemoryLedger, subjectId } from '@corridor/ledger';
import { SEED_MARKET } from '@corridor/scenarios';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from './app';

const invoiceId = 'inv_a_ktx20260142';
const invoice = `/api/invoices/${invoiceId}`;
const lookup = '/api/buyer-requests/lookup';
const approve = '/api/buyer-requests/approve';

describe('buyer authorization', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let ledger: InMemoryLedger;
  const clock = fixedClock('2026-12-12T01:00:00.000Z');

  beforeEach(async () => {
    clock.set('2026-12-12T01:00:00.000Z');
    app = await buildApp({ defaultScenario: 'a-friday-evening', requestClock: clock, ledger: (opts) => (ledger = new InMemoryLedger(opts)) });
  });
  afterEach(async () => { await app.close(); });

  const post = (url: string, payload: object = {}) => app.inject({ method: 'POST', url, payload });
  const workflow = async (base = invoice) => (await app.inject(`${base}/workflow`)).json();
  const requestLink = async (base = invoice, routeId = 'tokenized', replace = false) => {
    const res = await post(`${base}/payment-request`, { routeId, replace });
    expect(res.statusCode).toBe(201);
    const { buyerPath, paymentRequest } = res.json();
    expect(buyerPath).toMatch(/^\/pay#[\w-]{43}$/);
    return { token: buyerPath.split('#')[1], request: paymentRequest };
  };

  it('waits, discloses only authorization details, then consumes one approval through settlement, payout and audit', async () => {
    const { token, request } = await requestLink();
    expect(request).toMatchObject({ status: 'pending', debit: { currency: 'SGD', minor: '1231500' } });
    expect(await workflow()).toMatchObject({ state: null, running: false, events: [], paymentRequest: { status: 'pending' } });
    expect(JSON.stringify(await workflow())).not.toContain(token);
    expect((await post(lookup, { token })).json()).toEqual({
      status: 'pending', invoiceNumber: 'KTX-2026-0142', exporter: 'Kaveri Textiles Pvt Ltd',
      debit: request.debit, expiresAt: '2026-12-12T01:01:00.000Z',
    });
    const blocked = await post(`${invoice}/confirm`, { routeId: 'correspondent', wait: true });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().code).toBe('BUYER_APPROVAL_REQUIRED');
    expect((await post(approve, { token: '0'.repeat(43) })).statusCode).toBe(404);

    const results = await Promise.all(Array.from({ length: 3 }, () => post(approve, { token, wait: true })));
    expect(results.map((res) => res.statusCode).sort()).toEqual([200, 200, 202]);
    expect(results.every((res) => res.json().status === 'approved')).toBe(true);
    const result = await workflow();
    expect(result.events.map((e: { type: string }) => e.type)).toEqual([
      'BUYER_AUTHORIZED', 'INVOICE_RECEIVED', 'COMPLIANCE_PASSED', 'QUOTED', 'ROUTE_SELECTED', 'SETTLING', 'SETTLED', 'PAID_OUT', 'RECONCILED', 'AUDITED',
    ]);
    expect(result.events[0].payload).toMatchObject({ requestId: request.id, debit: request.debit, buyerId: 'BUY-SG-001', routeId: 'tokenized' });
    expect(result.events[4].payload.routeId).toBe('tokenized');
    const transactions = await ledger.committed();
    expect(transactions.filter((tx) => tx.fn === 'PvPSettlement:execute')).toHaveLength(1);
    expect(transactions.filter((tx) => tx.fn === 'TokenizedDeposit:burn')).toHaveLength(1);
    const balance = await ledger.evaluate('AuditorMSP', 'TokenizedDeposit:balanceOf', 'tSGD', subjectId('BUY-SG-001'));
    expect(balance.ok && balance.value).toBe((10_000_000n - BigInt(request.debit.minor)).toString());
    expect((await app.inject('/api/audit/wf_a_ktx20260142')).json().verification).toMatchObject({ ok: true, unanchoredEvents: 0 });
    expect((await post(`${invoice}/confirm`, { wait: true })).json().started).toBe(false);
  });

  it('stops at the expiry boundary and rejects replaced tokens', async () => {
    const { token } = await requestLink();
    const replacement = await requestLink(invoice, 'tokenized', true);
    expect((await post(approve, { token })).statusCode).toBe(404);
    clock.advance(60_000);
    expect((await post(lookup, { token: replacement.token })).json()).toEqual({ status: 'expired' });
    expect((await post(approve, { token: replacement.token })).statusCode).toBe(410);
    expect((await post(`${invoice}/confirm`, { wait: true })).statusCode).toBe(409);
    expect(await workflow()).toMatchObject({ state: null, running: false, events: [], paymentRequest: { status: 'expired' } });
  });

  it('asks the exporter to review a route that loses eligibility without starting a workflow', async () => {
    const { token } = await requestLink();
    const revoked = await ledger.submit('BuyerBankSGMSP', 'ComplianceAttestation:revoke', subjectId('BUY-SG-001'));
    expect(revoked.ok).toBe(true);
    expect((await post(approve, { token })).statusCode).toBe(409);
    expect((await post(lookup, { token })).json()).toEqual({ status: 'review_required' });
    expect(await workflow()).toMatchObject({ events: [], paymentRequest: { status: 'review_required', reviewReason: expect.stringMatching(/attestation/) } });
    const alternative = await requestLink(invoice, 'correspondent');
    expect((await post(approve, { token: alternative.token, wait: true })).statusCode).toBe(202);
    expect((await workflow()).events.find((e: { type: string }) => e.type === 'SETTLED').payload.routeId).toBe('correspondent');
  });

  it('requires approval on uploaded invoices and keeps a begun workflow out of the request flow', async () => {
    const fixture = (await app.inject(invoice)).json().invoice;
    const uploaded = await post('/api/invoices', { ...fixture, invoiceNumber: 'REQ-TEST-001' });
    expect(uploaded.statusCode).toBe(201);
    const uploadedPath = `/api/invoices/${uploaded.json().id}`;
    expect((await post(`${uploadedPath}/confirm`, { wait: true })).statusCode).toBe(409);
    const { token } = await requestLink(uploadedPath, 'correspondent');
    expect((await post(approve, { token, wait: true })).statusCode).toBe(202);
    expect((await post(`${uploadedPath}/payment-request`, { routeId: 'correspondent', replace: true })).statusCode).toBe(409);
    expect((await post(`${invoice}/confirm`, { wait: true })).statusCode).toBe(202);
  });

  it('requires new authorization when terms change even though the selected route is still eligible', async () => {
    const originalRate = SEED_MARKET.midInr.SGD;
    const { token } = await requestLink();
    try {
      SEED_MARKET.midInr.SGD = '65.10';
      expect((await post(approve, { token })).statusCode).toBe(409);
      expect(await workflow()).toMatchObject({ events: [], paymentRequest: { status: 'review_required', reviewReason: expect.stringMatching(/quote changed/) } });
    } finally {
      SEED_MARKET.midInr.SGD = originalRate;
    }
  });

  it('keeps a failed authorization on its approved rail instead of initiating a second debit', async () => {
    const d = '/api/invoices/inv_d_ktx20260151';
    const { token } = await requestLink(d);
    await post(approve, { token, wait: true });
    const result = await workflow(d);
    expect(result.events.find((e: { type: string }) => e.type === 'SETTLEMENT_FAILED').payload.code).toBe('BUYER_REVIEW_REQUIRED');
    expect(result.events.map((e: { type: string }) => e.type)).not.toContain('PAID_OUT');
    expect(result.events.map((e: { type: string }) => e.type)).not.toContain('FALLBACK_REQUOTE');
  });
});
