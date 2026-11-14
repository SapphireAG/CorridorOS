import { formatMoney, fromJson, moneyParts, type FormatOptions } from '@corridor/core/money';
import { formatZoned, humanizeDuration } from '@corridor/core/time';
import type { MoneyWire } from './types';

export const money = (m: MoneyWire, opts?: FormatOptions) => formatMoney(fromJson(m), opts);
export const moneyBig = (m: MoneyWire) => moneyParts(fromJson(m));

/** All times are shown in IST. */
export const ist = (iso: string) => formatZoned(new Date(iso), 'Asia/Kolkata');
export const duration = (fromIso: string, toIso: string) => humanizeDuration(Date.parse(toIso) - Date.parse(fromIso));

/** "64.655450" -> "64.65545": trailing zeros dropped, never rounded. */
export const rate = (r: string) => (r.includes('.') ? r.replace(/0+$/, '').replace(/\.$/, '') : r);
