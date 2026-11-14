/**
 * THE rounding site. Every conversion from a decimal (FX rate, bps, time-value factor)
 * back to integer minor units happens here, with banker's rounding (round half to even).
 * Do not round money anywhere else.
 */
import Decimal from 'decimal.js';
import { MINOR_DIGITS, money, type Currency, type Money } from './types';

export const Dec = Decimal.clone({ precision: 50, rounding: Decimal.ROUND_HALF_EVEN });
export type Dec = InstanceType<typeof Dec>;
export type DecLike = Dec | string | number;

const toMinor = (d: Dec): bigint => BigInt(d.toDecimalPlaces(0, Dec.ROUND_HALF_EVEN).toFixed(0));

/** Convert `amount` into `to` at `rate` (units of `to` per one unit of amount's currency). */
export function convert(amount: Money, rate: DecLike, to: Currency): Money {
  const shift = MINOR_DIGITS[to] - MINOR_DIGITS[amount.currency];
  const raw = new Dec(amount.minor.toString()).mul(rate).mul(new Dec(10).pow(shift));
  return money(to, toMinor(raw));
}

/** Multiply an amount by a decimal factor (e.g. time-value of money). */
export function scale(amount: Money, factor: DecLike): Money {
  return money(amount.currency, toMinor(new Dec(amount.minor.toString()).mul(factor)));
}

/** `bps` basis points of `amount`. */
export function bpsOf(amount: Money, bps: DecLike): Money {
  return scale(amount, new Dec(bps).div(10_000));
}

/** Apply a spread to a mid rate on the exporter's side (they receive fewer INR). Rates keep 6 dp. */
export function rateWithSpread(mid: DecLike, spreadBps: DecLike): string {
  return new Dec(mid)
    .mul(new Dec(1).minus(new Dec(spreadBps).div(10_000)))
    .toDecimalPlaces(6, Dec.ROUND_HALF_EVEN)
    .toFixed(6);
}

/** Cost of `part` relative to `whole`, in basis points to 1 dp (a ratio for display, not money). */
export function costBps(part: Money, whole: Money): string {
  if (whole.minor === 0n) return '0.0';
  return new Dec(part.minor.toString())
    .div(whole.minor.toString())
    .mul(10_000)
    .toDecimalPlaces(1, Dec.ROUND_HALF_EVEN)
    .toFixed(1);
}
