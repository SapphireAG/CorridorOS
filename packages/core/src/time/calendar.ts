import { addDays, fromZoned, toMinutes, toZoned, type TimeZone } from './zoned';

/** A banking calendar: weekends, holidays, and the local time zone. */
export interface BusinessCalendar {
  id: string;
  label: string;
  tz: TimeZone;
  holidays: ReadonlyMap<string, string>; // date -> holiday name
  weekend: readonly number[]; // weekdays (0 = Sun)
}

export function isBusinessDay(cal: BusinessCalendar, date: string): boolean {
  const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
  return !cal.weekend.includes(wd) && !cal.holidays.has(date);
}

export function nextBusinessDay(cal: BusinessCalendar, date: string): string {
  let d = addDays(date, 1);
  while (!isBusinessDay(cal, d)) d = addDays(d, 1);
  return d;
}

/** Why a date is not a business day, e.g. "Saturday" or "Thanksgiving Day". */
export function closedReason(cal: BusinessCalendar, date: string): string | null {
  const h = cal.holidays.get(date);
  if (h) return h;
  const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (cal.weekend.includes(wd)) return wd === 0 ? 'Sunday' : 'Saturday';
  return null;
}

export type WindowDelay =
  | { kind: 'cutoff'; cutoff: string; date: string }
  | { kind: 'closed'; date: string; reason: string };

export interface WindowResult {
  /** The earliest instant >= `at` inside the window. */
  start: Date;
  /** Why the instruction waited, if it did: a missed cut-off and/or closed days (holidays named). */
  delays: WindowDelay[];
}

/**
 * Earliest instant at or after `at` that falls on a business day between `opens` and `cutoff` local time.
 * Used for bank cut-offs and payout windows.
 */
export function nextWindow(cal: BusinessCalendar, at: Date, opens: string, cutoff: string): WindowResult {
  const z = toZoned(at, cal.tz);
  const delays: WindowDelay[] = [];
  let date = z.date;
  if (isBusinessDay(cal, date)) {
    if (z.minutesOfDay < toMinutes(opens)) return { start: fromZoned(date, opens, cal.tz), delays };
    if (z.minutesOfDay <= toMinutes(cutoff)) return { start: at, delays };
    delays.push({ kind: 'cutoff', cutoff, date });
  } else {
    delays.push({ kind: 'closed', date, reason: closedReason(cal, date) ?? 'closed' });
  }
  date = addDays(date, 1);
  while (!isBusinessDay(cal, date)) {
    delays.push({ kind: 'closed', date, reason: closedReason(cal, date) ?? 'closed' });
    date = addDays(date, 1);
  }
  return { start: fromZoned(date, opens, cal.tz), delays };
}

/** Same local time on the next business day (used for "latest" ETAs). */
export function sameTimeNextBusinessDay(cal: BusinessCalendar, at: Date): Date {
  const z = toZoned(at, cal.tz);
  return fromZoned(nextBusinessDay(cal, z.date), z.time, cal.tz);
}
