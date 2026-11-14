import { describe, expect, it } from 'vitest';
import { candidate } from '../testing/fixtures';
import { optimize } from './optimize';

const NOW = new Date('2026-11-20T10:30:00.000Z'); // Fri 16:00 IST

describe('optimizer', () => {
  const friday = [
    candidate('tokenized', { net: 797_000n, eta: '2026-11-20T11:00:00.000Z' }),
    candidate('correspondent', { net: 793_900n, eta: '2026-11-23T07:00:00.000Z', notes: ['Correspondent missed the Friday cut-off.'] }),
  ];

  it('tokenized wins on Friday evening: more INR and days sooner', () => {
    const d = optimize(friday, 'balanced', NOW);
    expect(d.recommended).toBe('tokenized');
    expect(d.explanation[1]).toBe('Tokenized lands Rs 3,100 more and 2 days 20 hours sooner than Correspondent.');
    expect(d.explanation).toContain('Correspondent missed the Friday cut-off.');
  });

  it('correspondent can win: cheaper on a mid-week day with a small gap in time', () => {
    const now = new Date('2026-11-18T02:00:00.000Z');
    const c = [
      candidate('tokenized', { net: 62_100n, eta: '2026-11-18T03:00:00.000Z' }),
      candidate('correspondent', { net: 62_300n, eta: '2026-11-18T07:00:00.000Z' }),
    ];
    for (const p of ['balanced', 'cheapest'] as const) {
      expect(optimize(c, p, now).recommended).toBe('correspondent');
    }
    expect(optimize(c, 'fastest', now).recommended).toBe('tokenized');
    const d = optimize(c, 'balanced', now);
    expect(d.explanation[1]).toBe('Correspondent lands Rs 200 more but 4 hours later than Tokenized.');
    expect(d.explanation[3]).toMatch(/^Correspondent takes 4 hours longer, but the extra Rs 200 outweighs about Rs \d+(\.\d\d)? of waiting\.$/);
  });

  it('balanced prices waiting: a small saving does not justify days of delay', () => {
    const c = [
      candidate('tokenized', { net: 796_900n, eta: '2026-11-20T11:00:00.000Z' }),
      candidate('correspondent', { net: 797_000n, eta: '2026-11-24T07:00:00.000Z' }),
    ];
    expect(optimize(c, 'cheapest', NOW).recommended).toBe('correspondent');
    const d = optimize(c, 'balanced', NOW);
    expect(d.recommended).toBe('tokenized');
    expect(d.explanation.join(' ')).toMatch(/Correspondent would land Rs 100 more, but waiting 3 days 20 hours longer costs about Rs/);
  });

  it('most certain ranks by the worst case', () => {
    const c = [
      candidate('tokenized', { net: 795_000n, eta: '2026-11-20T11:00:00.000Z' }),
      candidate('correspondent', { net: 796_000n, worst: 794_000n, eta: '2026-11-20T11:00:00.000Z' }),
    ];
    expect(optimize(c, 'cheapest', NOW).recommended).toBe('correspondent');
    expect(optimize(c, 'most_certain', NOW).recommended).toBe('tokenized');
  });

  it('never scores a compliance-blocked route, however good its quote', () => {
    const blocked = { ...candidate('tokenized', { net: 900_000n, eta: '2026-11-20T11:00:00.000Z' }) };
    blocked.eligible = false;
    blocked.blockedByCompliance = true;
    blocked.reasons = ['Tokenized network attestations: no BuyerBankSG attestation'];
    const d = optimize([blocked, candidate('correspondent', { net: 700_000n, eta: '2026-11-23T07:00:00.000Z' })], 'cheapest', NOW);
    expect(d.recommended).toBe('correspondent');
    expect(d.ranking.map((r) => r.routeId)).toEqual(['correspondent']);
    expect(d.excluded[0]?.blockedByCompliance).toBe(true);
    expect(d.explanation).toContain('Correspondent is the only eligible route.');
    expect(d.explanation.at(-1)).toMatch(/^Tokenized was removed by the compliance gate: /);
  });

  it('recommends nothing when no route is eligible', () => {
    const c = candidate('tokenized', { net: 1n, eta: '2026-11-20T11:00:00.000Z' });
    c.eligible = false;
    c.reasons = ['no tUSD on the network'];
    const d = optimize([c], 'balanced', NOW);
    expect(d.recommended).toBeNull();
    expect(d.explanation[0]).toBe('No route is eligible, so nothing is recommended.');
  });

  it('is deterministic and order-independent', () => {
    const a = optimize(friday, 'balanced', NOW);
    const b = optimize([...friday].reverse(), 'balanced', NOW);
    expect(b).toEqual(a);
  });
});
