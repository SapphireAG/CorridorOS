import type { BusinessCalendar } from '@corridor/core';

/**
 * ILLUSTRATIVE holiday calendars for the prototype. Dates are seed data, not an official
 * source: check the relevant central bank / clearing calendar before relying on any of them.
 */
const cal = (
  id: string,
  label: string,
  tz: BusinessCalendar['tz'],
  holidays: Array<[string, string]>,
): BusinessCalendar => ({ id, label, tz, holidays: new Map(holidays), weekend: [0, 6] });

export const SG = cal('SG', 'Singapore', 'Asia/Singapore', [
  ['2026-01-01', "New Year's Day"],
  ['2026-02-17', 'Chinese New Year'],
  ['2026-02-18', 'Chinese New Year (day 2)'],
  ['2026-03-23', 'Hari Raya Puasa (observed)'],
  ['2026-04-03', 'Good Friday'],
  ['2026-05-01', 'Labour Day'],
  ['2026-05-27', 'Hari Raya Haji'],
  ['2026-06-01', 'Vesak Day (observed)'],
  ['2026-08-10', 'National Day (observed)'],
  ['2026-11-09', 'Deepavali (observed)'],
  ['2026-12-25', 'Christmas Day'],
  ['2027-01-01', "New Year's Day"],
]);

/** Simplified: every Saturday treated as closed (real Indian banks close 2nd and 4th Saturdays). */
export const IN = cal('IN', 'India', 'Asia/Kolkata', [
  ['2026-01-26', 'Republic Day'],
  ['2026-03-04', 'Holi'],
  ['2026-04-03', 'Good Friday'],
  ['2026-04-14', 'Ambedkar Jayanti'],
  ['2026-05-01', 'Maharashtra Day'],
  ['2026-10-02', 'Gandhi Jayanti'],
  ['2026-10-20', 'Dussehra'],
  ['2026-11-09', 'Diwali (Balipratipada)'],
  ['2026-11-24', 'Guru Nanak Jayanti'],
  ['2026-12-25', 'Christmas Day'],
  ['2027-01-26', 'Republic Day'],
]);

export const US = cal('US', 'United States', 'America/New_York', [
  ['2026-01-01', "New Year's Day"],
  ['2026-01-19', 'Martin Luther King Jr. Day'],
  ['2026-02-16', "Presidents' Day"],
  ['2026-05-25', 'Memorial Day'],
  ['2026-06-19', 'Juneteenth'],
  ['2026-07-03', 'Independence Day (observed)'],
  ['2026-09-07', 'Labor Day'],
  ['2026-10-12', 'Columbus Day'],
  ['2026-11-11', 'Veterans Day'],
  ['2026-11-26', 'Thanksgiving Day'],
  ['2026-12-25', 'Christmas Day'],
  ['2027-01-01', "New Year's Day"],
]);

export const CALENDARS = { SG, IN, US } as const;
