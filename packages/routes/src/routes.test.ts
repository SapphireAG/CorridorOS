import { formatMoney, formatZoned, money, optimize } from '@corridor/core';
import { testInvoice, testRefData } from '@corridor/core/testing';
import { describe, expect, it } from 'vitest';
import { createCorrespondentAdapter } from './correspondent/simulator';
import { quoteAll } from './quoteAll';
import { createTokenizedAdapter } from './tokenized/adapter';
import { TEST_NETWORK, testContext } from './testing';

const corr = createCorrespondentAdapter();
const tok = createTokenizedAdapter();
const IST = 'Asia/Kolkata' as const;
const FRIDAY_EVENING = '2026-11-20T10:30:00.000Z'; // Fri 18:30 SGT / 16:00 IST
const WEDNESDAY_MORNING = '2026-11-18T02:00:00.000Z'; // Wed 10:00 SGT / 07:30 IST

describe('correspondent simulator', () => {
  it('rolls a Friday-evening payment to Monday and explains why', async () => {
    const q = await corr.quote(testContext(testInvoice(), testRefData(), FRIDAY_EVENING));
    expect(formatZoned(new Date(q.etaAt), IST)).toBe('Mon 23 Nov, 13:00 IST');
    expect(q.notes[0]).toBe(
      "Correspondent missed the Friday 15:00 SGT cut-off at Buyer's bank (SG); it is next processed Mon 23 Nov, 09:00 SGT.",
    );
    // SGD 12,340 - SGD 10 deduction = 12,330 at 64.363625 = Rs 7,93,603.50, less Rs 500 fee
    expect(q.netInr).toEqual(money('INR', 79_310_350n));
    expect(q.grossInrAtMid).toEqual(money('INR', 80_024_900n));
    expect(q.allInCostBps).toBe('89.3');
    expect(q.worstCaseNetInr).toEqual(q.netInr);
  });

  it('routes USD through New York and names the US holiday', async () => {
    const inv = testInvoice({ currency: 'USD', amountMinor: '950000', lineItems: [{ description: 'Cotton kurtas', hsCode: '62114210', quantity: 950, unitPriceMinor: '1000' }] });
    const q = await corr.quote(testContext(inv, testRefData(), '2026-11-25T08:00:00.000Z')); // Wed 16:00 SGT
    expect(q.notes).toContain('USD correspondent (New York) is closed on Thu 26 Nov for Thanksgiving Day.');
    expect(formatZoned(new Date(q.etaAt), IST)).toBe('Mon 30 Nov, 13:00 IST');
    expect(q.worstCaseNetInr.minor).toBeLessThan(q.netInr.minor);
  });

  it('refuses to settle an expired quote', async () => {
    const ctx = testContext(testInvoice(), testRefData(), FRIDAY_EVENING);
    const q = await corr.quote(ctx);
    const r = await corr.settle(q, { ...ctx, now: new Date('2026-11-20T11:00:00.000Z') });
    expect(r).toMatchObject({ ok: false, code: 'QUOTE_EXPIRED' });
  });
});

describe('tokenized route', () => {
  it('settles PvP in minutes but pays INR out in the AD bank window', async () => {
    const q = await tok.quote(testContext(testInvoice(), testRefData(), FRIDAY_EVENING));
    expect(formatZoned(new Date(q.steps[1]!.at), IST)).toBe('Fri 20 Nov, 16:05 IST');
    expect(formatZoned(new Date(q.etaAt), IST)).toBe('Fri 20 Nov, 16:30 IST');
    // SGD 12,340 - SGD 25 fee = 12,315 at 64.65545
    expect(q.netInr).toEqual(money('INR', 79_623_187n));
    expect(q.allInCostBps).toBe('50.2');
  });

  it('waits for the morning payout window and says so', async () => {
    const q = await tok.quote(testContext(testInvoice(), testRefData(), WEDNESDAY_MORNING));
    expect(formatZoned(new Date(q.etaAt), IST)).toBe('Wed 18 Nov, 09:30 IST');
    expect(q.notes[0]).toMatch(/ADBankIN pays INR out in its next window/);
  });

  it('is ineligible for USD and explains every reason', async () => {
    const inv = testInvoice({ currency: 'USD' });
    const net = { ...TEST_NETWORK, memberBics: ['ADBKINBBXXX'] };
    const e = await tok.eligibility(testContext(inv, testRefData(), FRIDAY_EVENING, { tokenNetwork: net }));
    expect(e.eligible).toBe(false);
    expect(e.reasons).toEqual([
      'there is no tokenized USD deposit on the network (only tSGD and tINR are issued)',
      "the buyer's bank BYBKSGSGXXX is not a network member",
    ]);
  });

  it('checks the PvP limit and FX provider liquidity', async () => {
    const net = { ...TEST_NETWORK, pvpLimit: money('SGD', 1_000_000n), fxProviderInrLiquidity: money('INR', 10_000_000n) };
    const e = await tok.eligibility(testContext(testInvoice(), testRefData(), FRIDAY_EVENING, { tokenNetwork: net }));
    expect(e.reasons).toHaveLength(2);
    expect(e.reasons[1]).toBe('the FX provider has Rs 1,00,000 of tINR liquidity, below the Rs 7,96,231.87 needed');
  });

  it('reports LEDGER_UNAVAILABLE without a ledger rather than pretending to settle', async () => {
    const ctx = testContext(testInvoice(), testRefData(), FRIDAY_EVENING);
    expect(await tok.settle(await tok.quote(ctx), ctx)).toMatchObject({ ok: false, code: 'LEDGER_UNAVAILABLE' });
  });
});

describe('end to end decision', () => {
  it('tokenized wins on Friday evening', async () => {
    const ctx = testContext(testInvoice(), testRefData(), FRIDAY_EVENING);
    const d = optimize(await quoteAll([corr, tok], ctx), 'balanced', ctx.now);
    expect(d.recommended).toBe('tokenized');
    expect(d.explanation[1]).toBe(
      'Tokenized deposits (PvP) lands Rs 3,128.37 more and 2 days 20 hours sooner than Correspondent banking.',
    );
  });

  it('correspondent wins a small mid-week invoice (balanced and cheapest)', async () => {
    const inv = testInvoice({ amountMinor: '100000', lineItems: [{ description: 'Cotton kurtas', hsCode: '62114210', quantity: 100, unitPriceMinor: '1000' }] });
    const ctx = testContext(inv, testRefData(), WEDNESDAY_MORNING);
    const cands = await quoteAll([corr, tok], ctx);
    expect(optimize(cands, 'balanced', ctx.now).recommended).toBe('correspondent');
    expect(optimize(cands, 'cheapest', ctx.now).recommended).toBe('correspondent');
    expect(optimize(cands, 'fastest', ctx.now).recommended).toBe('tokenized');
    const [c, t] = cands.map((x) => x.quote!);
    expect(formatMoney(money('INR', c!.netInr.minor - t!.netInr.minor))).toBe('Rs 180.93');
  });

  it('compliance gate removes the tokenized route without quoting it', async () => {
    const ref = testRefData({ tokenizedAttestations: { exporterIecs: ['ABCPK1234F'], buyerIds: [] } });
    const ctx = testContext(testInvoice(), ref, FRIDAY_EVENING);
    const cands = await quoteAll([corr, tok], ctx);
    const t = cands.find((c) => c.routeId === 'tokenized')!;
    expect(t).toMatchObject({ eligible: false, blockedByCompliance: true });
    expect(t.quote).toBeUndefined();
    expect(optimize(cands, 'balanced', ctx.now).recommended).toBe('correspondent');
  });

  it('an invoice-level compliance failure blocks every route', async () => {
    const inv = testInvoice();
    const bad = { ...inv, buyer: { ...inv.buyer, name: 'Blocked Trading LLC' } };
    const ctx = testContext(bad, testRefData(), FRIDAY_EVENING);
    const cands = await quoteAll([corr, tok], ctx);
    expect(cands.every((c) => c.blockedByCompliance)).toBe(true);
    expect(optimize(cands, 'balanced', ctx.now).recommended).toBeNull();
  });
});
