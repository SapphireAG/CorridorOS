import { MINOR_DIGITS, type Money } from './types';

const PREFIX: Record<Money['currency'], string> = { INR: 'Rs', SGD: 'SGD', USD: 'USD' };

/** 1234567 -> "12,34,567" (Indian grouping). */
function groupIndian(int: string): string {
  if (int.length <= 3) return int;
  const last3 = int.slice(-3);
  const rest = int.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${rest},${last3}`;
}

/** 1234567 -> "1,234,567". */
const groupWestern = (int: string): string => int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export interface FormatOptions {
  /** Drop ".00" when the minor part is zero. Never hides non-zero minor units. */
  trimZeroMinor?: boolean;
  /** Show a leading "+" for positive values. */
  signed?: boolean;
}

export interface MoneyParts {
  sign: '' | '-' | '+';
  prefix: string;
  major: string;
  minor: string;
}

export function moneyParts(m: Money, opts: FormatOptions = {}): MoneyParts {
  const digits = MINOR_DIGITS[m.currency];
  const neg = m.minor < 0n;
  const abs = (neg ? -m.minor : m.minor).toString().padStart(digits + 1, '0');
  const intPart = abs.slice(0, abs.length - digits);
  const frac = abs.slice(abs.length - digits);
  const major = m.currency === 'INR' ? groupIndian(intPart) : groupWestern(intPart);
  const sign = neg ? '-' : opts.signed && m.minor > 0n ? '+' : '';
  const minor = opts.trimZeroMinor && /^0*$/.test(frac) ? '' : frac;
  return { sign, prefix: PREFIX[m.currency], major, minor };
}

/** formatMoney(INR 80000000) -> "Rs 8,00,000.00"; with trimZeroMinor -> "Rs 8,00,000". */
export function formatMoney(m: Money, opts: FormatOptions = {}): string {
  const p = moneyParts(m, opts);
  return `${p.sign}${p.prefix} ${p.major}${p.minor ? `.${p.minor}` : ''}`;
}
