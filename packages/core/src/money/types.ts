export const CURRENCIES = ['INR', 'SGD', 'USD'] as const;
export type Currency = (typeof CURRENCIES)[number];

/** Number of minor-unit digits per currency (paise, cents). */
export const MINOR_DIGITS: Record<Currency, number> = { INR: 2, SGD: 2, USD: 2 };

/** Money is always an integer number of minor units. Never a JS number. */
export interface Money {
  readonly currency: Currency;
  readonly minor: bigint;
}

export const money = (currency: Currency, minor: bigint): Money => ({ currency, minor });

function assertSame(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new Error(`Currency mismatch: ${a.currency} vs ${b.currency}`);
  }
}

export const add = (a: Money, b: Money): Money => (assertSame(a, b), money(a.currency, a.minor + b.minor));
export const sub = (a: Money, b: Money): Money => (assertSame(a, b), money(a.currency, a.minor - b.minor));
export const sum = (currency: Currency, items: Money[]): Money =>
  items.reduce((acc, m) => add(acc, m), money(currency, 0n));
export const compare = (a: Money, b: Money): -1 | 0 | 1 => (assertSame(a, b), a.minor < b.minor ? -1 : a.minor > b.minor ? 1 : 0);

/** JSON wire form: minor units as a decimal string, since JSON has no bigint. */
export interface MoneyJson {
  currency: Currency;
  minor: string;
}
export const toJson = (m: Money): MoneyJson => ({ currency: m.currency, minor: m.minor.toString() });
export const fromJson = (j: MoneyJson): Money => money(j.currency, BigInt(j.minor));
