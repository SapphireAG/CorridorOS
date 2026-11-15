import { describe, expect, it } from 'vitest';
import { money } from '../money/types';
import type { FeeLine } from '../quote/types';
import { reconcile, type ReconInput } from './reconcile';

const fee = (label: string, party: string, m = money('USD', 1_500n)): FeeLine => ({
  label,
  party,
  kind: 'deduction',
  amount: m,
  simulated: true,
});
const quoted = [fee('Correspondent charge', 'USD correspondent (New York)')];

const base: ReconInput = {
  expectedReference: 'DLW-0526-77',
  expected: money('INR', 78_000_000n),
  quotedDeductions: quoted,
  reportedDeductions: quoted,
  appliedRate: '83.25',
  credits: [{ amount: money('INR', 78_000_000n), reference: 'DLW-0526-77', receivedAt: '2026-11-27T08:30:00Z' }],
};

describe('reconcile', () => {
  it('matches an exact credit', () => {
    const r = reconcile(base);
    expect(r.status).toBe('matched');
    expect(r.breaks).toEqual([]);
    expect(r.explanation[0]).toBe('Received Rs 7,80,000.00 against Rs 7,80,000.00 expected: matched.');
  });

  it('treats a difference within Rs 1 as rounding', () => {
    const r = reconcile({ ...base, credits: [{ ...base.credits[0]!, amount: money('INR', 77_999_950n) }] });
    expect(r.status).toBe('matched');
    expect(r.difference).toEqual(money('INR', -50n));
  });

  it('catches a short payment and names the bank that took the unadvertised deduction', () => {
    const extra = fee('Unadvertised deduction', 'USD correspondent (New York)', money('USD', 2_500n));
    const r = reconcile({
      ...base,
      reportedDeductions: [...quoted, extra],
      credits: [{ ...base.credits[0]!, amount: money('INR', 77_791_875n) }],
    });
    expect(r.status).toBe('short_payment');
    expect(r.difference).toEqual(money('INR', -208_125n));
    expect(r.unadvertisedDeductions).toEqual([extra]);
    expect(r.breaks[0]).toMatchObject({ type: 'SHORT_PAYMENT', party: 'USD correspondent (New York)' });
    expect(r.breaks[1]).toMatchObject({ type: 'UNADVERTISED_DEDUCTION' });
    expect(r.explanation.join(' ')).toContain('USD correspondent (New York) took a deduction the quote did not show (about Rs 2,081.25)');
  });

  it('asks for an investigation when a short payment has no reported deduction', () => {
    const r = reconcile({ ...base, credits: [{ ...base.credits[0]!, amount: money('INR', 77_000_000n) }] });
    expect(r.status).toBe('short_payment');
    expect(r.breaks[0]!.party).toBeUndefined();
    expect(r.explanation.join(' ')).toContain('Raise an investigation');
  });

  it('sums partial payments with the right reference', () => {
    const r = reconcile({
      ...base,
      credits: [
        { amount: money('INR', 50_000_000n), reference: 'DLW-0526-77', receivedAt: '2026-11-27T08:30:00Z' },
        { amount: money('INR', 28_000_000n), reference: 'DLW-0526-77', receivedAt: '2026-11-30T08:30:00Z' },
      ],
    });
    expect(r.status).toBe('matched');
    expect(r.explanation).toContain('Paid in 2 parts, totalling Rs 7,80,000.00.');
  });

  it('holds a credit with the wrong reference in suspense instead of counting it', () => {
    const r = reconcile({ ...base, credits: [{ ...base.credits[0]!, reference: 'DLW-0526-78' }] });
    expect(r.status).toBe('missing_credit');
    expect(r.received).toEqual(money('INR', 0n));
    expect(r.breaks.map((b) => b.type)).toEqual(['MISSING_CREDIT', 'WRONG_REFERENCE']);
  });

  it('flags an overpayment', () => {
    const r = reconcile({ ...base, credits: [{ ...base.credits[0]!, amount: money('INR', 79_000_000n) }] });
    expect(r.status).toBe('overpayment');
  });

  it('reports a missing credit', () => {
    expect(reconcile({ ...base, credits: [] }).status).toBe('missing_credit');
  });
});
