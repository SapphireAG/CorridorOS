import { describe, expect, it } from 'vitest';
import { bpsOf, convert, costBps, rateWithSpread, scale } from './convert';
import { formatMoney } from './format';
import { add, money, sub } from './types';

describe('convert (banker\'s rounding)', () => {
  it('converts SGD cents to paise at a decimal rate', () => {
    expect(convert(money('SGD', 1_234_000n), '64.85', 'INR')).toEqual(money('INR', 80_024_900n));
  });

  it('rounds half to even, not half up', () => {
    // 1 cent * 0.5 = 0.5 paise -> 0 (even); 3 cents * 0.5 = 1.5 -> 2 (even)
    expect(convert(money('SGD', 1n), '0.5', 'INR').minor).toBe(0n);
    expect(convert(money('SGD', 3n), '0.5', 'INR').minor).toBe(2n);
    expect(scale(money('INR', 5n), '0.5').minor).toBe(2n);
    expect(scale(money('INR', 7n), '0.5').minor).toBe(4n);
  });

  it('keeps precision on large amounts (no JS number anywhere)', () => {
    const big = money('SGD', 9_007_199_254_740_993n);
    expect(convert(big, '1', 'INR').minor).toBe(9_007_199_254_740_993n);
  });

  it('computes bps of an amount', () => {
    expect(bpsOf(money('INR', 80_000_000n), 75)).toEqual(money('INR', 600_000n));
  });

  it('applies a spread on the exporter side and keeps 6 dp', () => {
    expect(rateWithSpread('64.85', 75)).toBe('64.363625');
  });

  it('reports cost in bps to 1 dp', () => {
    expect(costBps(money('INR', 600_000n), money('INR', 80_000_000n))).toBe('75.0');
    expect(costBps(money('INR', 1n), money('INR', 0n))).toBe('0.0');
  });

  it('refuses to add different currencies', () => {
    expect(() => add(money('INR', 1n), money('SGD', 1n))).toThrow(/mismatch/);
    expect(sub(money('INR', 5n), money('INR', 2n))).toEqual(money('INR', 3n));
  });
});

describe('formatMoney', () => {
  it('uses Indian digit grouping for INR', () => {
    expect(formatMoney(money('INR', 80_000_000n), { trimZeroMinor: true })).toBe('Rs 8,00,000');
    expect(formatMoney(money('INR', 1_234_567_89n))).toBe('Rs 12,34,567.89');
    expect(formatMoney(money('INR', 99_900n))).toBe('Rs 999.00');
    expect(formatMoney(money('INR', 5n))).toBe('Rs 0.05');
  });

  it('uses western grouping for SGD and USD', () => {
    expect(formatMoney(money('SGD', 1_234_000n))).toBe('SGD 12,340.00');
    expect(formatMoney(money('USD', 123_456_789n))).toBe('USD 1,234,567.89');
  });

  it('never hides non-zero minor units and shows signs', () => {
    expect(formatMoney(money('INR', 12_345n), { trimZeroMinor: true })).toBe('Rs 123.45');
    expect(formatMoney(money('INR', -12_300n), { trimZeroMinor: true })).toBe('-Rs 123');
    expect(formatMoney(money('INR', 100n), { signed: true, trimZeroMinor: true })).toBe('+Rs 1');
  });
});
