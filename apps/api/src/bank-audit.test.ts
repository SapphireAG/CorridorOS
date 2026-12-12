import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { MemoryEventStore } from './workflow/store';

const A = 'inv_a_ktx20260142';
const D = 'inv_d_ktx20260151';
const E = 'inv_e_dlw052677';
const F = 'inv_f_ktx20260142';
const AUDIT = '/api/bank/audit-report';

/** The fixture rows below have no literal CSV quotes, separators or line breaks in their fields. */
function csvRows(csv: string) {
  const [header, ...rows] = csv.trimEnd().split('\r\n').map((line) => line.slice(1, -1).split('","'));
  return rows.map((row) => Object.fromEntries(header!.map((key, i) => [key, row[i]])));
}

describe('bank audit report', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let events: MemoryEventStore;

  beforeEach(async () => {
    events = new MemoryEventStore();
    app = await buildApp({ defaultScenario: 'a-friday-evening', events });
  });
  afterEach(async () => { await app.close(); });

  const post = (url: string, payload: object) => app.inject({ method: 'POST', url, payload });
  async function confirm(id: string) {
    const response = await post(`/api/invoices/${id}/confirm`, { wait: true });
    expect([200, 202]).toContain(response.statusCode);
    expect(response.json().state).toBe('AUDITED');
  }

  async function approve(id: string, routeId: 'tokenized' | 'correspondent') {
    const request = await post(`/api/invoices/${id}/payment-request`, { routeId });
    expect(request.statusCode).toBe(201);
    const { buyerPath, paymentRequest } = request.json();
    const result = await post('/api/buyer-requests/approve', { token: buyerPath.split('#')[1], wait: true });
    expect(result.statusCode).toBe(202);
    return paymentRequest.id as string;
  }

  it('traces buyer approval, fallback, shortfall and duplicate without counting a repeated confirmation', async () => {
    const requestId = await approve(A, 'tokenized');
    for (const id of [D, E, F, E]) await confirm(id);
    const path = `${AUDIT}?month=11&year=2026`;
    const report = (await app.inject(path)).json();
    expect(report.totals).toEqual({
      payouts: 3, matched: 2, shortCredits: 1, fallbacks: 1, duplicateRejections: 1, verified: 4, verificationDenominator: 4,
      credited: { currency: 'INR', minor: '258629092' }, shortfall: { currency: 'INR', minor: '208148' },
    });
    expect(report.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ invoiceId: A, verification: 'verified', buyerAuthorization: expect.objectContaining({ requestId }) }),
      expect.objectContaining({ invoiceId: D, selectedRoute: 'tokenized', finalRoute: 'correspondent', fallbacks: 1 }),
      expect.objectContaining({ invoiceId: E, credited: { currency: 'INR', minor: '78713014' }, reconciliation: 'short_payment' }),
      expect.objectContaining({ invoiceId: F, payoutInPeriod: false, credited: null, duplicateRejected: true }),
    ]));
    const audit = (await app.inject('/api/audit/wf_a_ktx20260142')).json();
    expect(audit.events[0]).toMatchObject({ type: 'BUYER_AUTHORIZED', payload: { requestId } });
    expect(audit.verification.ok).toBe(true);
    const detail = (await app.inject(`${AUDIT}/wf_a_ktx20260142`)).json();
    expect(detail).toMatchObject({
      exporter: 'Kaveri Textiles Pvt Ltd', buyer: 'Lion City Apparel Pte Ltd', verification: { ok: true },
      payment: { valueDate: '2026-11-20', settlementReference: expect.any(String), instructionAmount: { currency: 'SGD', minor: '1234000' } },
    });
    expect(detail.history[0]).toMatchObject({ actor: 'Buyer (simulated)', action: 'BUYER_AUTHORIZED', reference: requestId });
    expect(detail.history[0]).not.toHaveProperty('payload');
    const csv = await app.inject(`${path}&format=csv`);
    expect(csv.headers['content-disposition']).toContain('corridoros-audit-2026-11.csv');
    expect(csvRows(csv.body).map((row) => row.workflow_id)).toEqual(report.rows.map((row: { workflowId: string }) => row.workflowId));
    expect(csvRows(csv.body)).toContainEqual(expect.objectContaining({ invoice_reference: 'DLW-0526-77', shortfall_inr: '2081.48', payout_in_period: 'true' }));
    expect(csvRows(csv.body)).toContainEqual(expect.objectContaining({ workflow_id: 'wf_a_ktx20260142', value_date_ist: '2026-11-20', instruction_currency: 'SGD', instruction_amount: '12340.00' }));
  });

  it('uses IST month boundaries and counts a cross-month payout only in its credit month in JSON and CSV', async () => {
    // E's modelled credit leaves the demo clock at 13:00 IST on Nov 30. An SGD
    // correspondent transfer starting then has missed the Singapore cut-off.
    await confirm(E);
    const sample = (await app.inject(`/api/invoices/${A}`)).json().invoice;
    const crossed = (await post('/api/invoices', { ...sample, invoiceNumber: 'IST-BOUNDARY' })).json();
    await approve(crossed.id, 'correspondent');

    const nov = `${AUDIT}?month=11&year=2026`;
    const dec = `${AUDIT}?month=12&year=2026`;
    const november = (await app.inject(nov)).json();
    const december = (await app.inject(dec)).json();
    expect(november.period.endAt).toBe('2026-11-30T18:30:00.000Z');
    expect(december.period.startAt).toBe(november.period.endAt);
    expect(november.totals).toMatchObject({ payouts: 1, credited: { minor: '78713014' } });
    expect(december.totals).toMatchObject({ payouts: 1, credited: { minor: '79310350' } });
    expect(november.rows.find((row: { invoiceId: string }) => row.invoiceId === crossed.id)).toMatchObject({ payoutInPeriod: false });
    expect(december.rows).toMatchObject([{ invoiceId: crossed.id, paidAt: '2026-12-01T07:30:00.000Z', payoutInPeriod: true }]);
    for (const [url, inPeriod] of [[nov, 'false'], [dec, 'true']] as const) {
      const rows = csvRows((await app.inject(`${url}&format=csv`)).body);
      expect(rows.find((row) => row.invoice_reference === 'IST-BOUNDARY')).toMatchObject({ payout_in_period: inPeriod, credited_inr: '793103.50' });
    }
  });

  it('includes unfinished workflows and verification failures in the coverage denominator', async () => {
    const at = '2026-11-30T18:29:59.999Z';
    await events.append('wf_incomplete', { type: 'INVOICE_RECEIVED', at, actor: 'test', payload: { invoiceNumber: 'PENDING-01' } }, 'test');
    await events.append('wf_late_duplicate', { type: 'INVOICE_RECEIVED', at, actor: 'test', payload: { invoiceNumber: 'LATE-DUPLICATE' } }, 'receive');
    await events.append('wf_late_duplicate', { type: 'DUPLICATE_REJECTED', at: '2026-11-30T18:30:00.000Z', actor: 'test', payload: {} }, 'reject');
    await confirm(F);
    events.tamper('wf_f_ktx20260142', 1, (e) => ({ ...e, actor: 'edited' }));
    const november = (await app.inject(`${AUDIT}?month=11&year=2026`)).json();
    expect(november.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ invoiceNumber: 'PENDING-01', state: 'INVOICE_RECEIVED', verification: 'no_anchor', credited: null }),
      expect.objectContaining({ invoiceId: F, verification: 'failed', duplicateRejected: true }),
    ]));
    expect(november.totals).toMatchObject({ verified: 0, verificationDenominator: 3, payouts: 0, duplicateRejections: 1 });
    const december = (await app.inject(`${AUDIT}?month=12&year=2026`)).json();
    expect(december.rows).toMatchObject([{ invoiceNumber: 'LATE-DUPLICATE', duplicateRejected: true }]);
    expect(december.totals).toMatchObject({ payouts: 0, duplicateRejections: 1 });
    expect((await app.inject(`${AUDIT}?month=13&year=2026`)).statusCode).toBe(400);
  });
});
