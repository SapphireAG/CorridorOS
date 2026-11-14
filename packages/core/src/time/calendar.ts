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

export interface WindowResult {
  /** The earliest instant >= `at` inside the window. */
  start: Date;
  /** Human-readable reasons for any delay, e.g. "missed 15:00 SGT cut-off". */
  delays: string[];
}

/**
 * Earliest instant at or after `at` that falls on a business day between `opens` and `cutoff` local time.
 * Used for bank cut-offs and payout windows.
 */
export function nextWindow(cal: BusinessCalendar, at: Date, opens: string, cutoff: string): WindowResult {
  const z = toZoned(at, cal.tz);
  const delays: string[] = [];
  let date = z.date;
  if (isBusinessDay(cal, date)) {
    if (z.minutesOfDay < toMinutes(opens)) return { start: fromZoned(date, opens, cal.tz), delays };
    if (z.minutesOfDay <= toMinutes(cutoff)) return { start: at, delays };
    delays.push(`after the ${cutoff} cut-off`);
  } else {
    delays.push(`${closedReason(cal, date)} (${cal.label} closed)`);
  }
  date = addDays(date, 1);
  while (!isBusinessDay(cal, date)) {
    const h = cal.holidays.get(date);
    if (h) delays.push(`${h} (${cal.label} closed)`);
    date = addDays(date, 1);
  }
  return { start: fromZoned(date, opens, cal.tz), delays };
}
