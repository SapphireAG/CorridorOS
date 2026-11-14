/**
 * Minimal zoned-time helpers built on Intl (deterministic, no wall clock).
 * Dates are 'YYYY-MM-DD' strings, times are 'HH:MM', instants are Date.
 */
export type TimeZone = 'Asia/Kolkata' | 'Asia/Singapore' | 'America/New_York';

export const TZ_LABEL: Record<TimeZone, string> = {
  'Asia/Kolkata': 'IST',
  'Asia/Singapore': 'SGT',
  'America/New_York': 'ET',
};

export interface ZonedParts {
  date: string;
  time: string;
  /** 0 = Sunday ... 6 = Saturday */
  weekday: number;
  minutesOfDay: number;
}

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: TimeZone): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    fmtCache.set(tz, f);
  }
  return f;
}

export function toZoned(instant: Date, tz: TimeZone): ZonedParts {
  const parts = Object.fromEntries(fmt(tz).formatToParts(instant).map((p) => [p.type, p.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const hh = Number(parts.hour);
  const mm = Number(parts.minute);
  return {
    date,
    time: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
    weekday: new Date(`${date}T00:00:00Z`).getUTCDay(),
    minutesOfDay: hh * 60 + mm,
  };
}

/** The instant at local `date` `time` in `tz`. */
export function fromZoned(date: string, time: string, tz: TimeZone): Date {
  const guess = Date.parse(`${date}T${time}:00Z`);
  const offsetAt = (t: number): number => {
    const z = toZoned(new Date(t), tz);
    return Date.parse(`${z.date}T${z.time}:00Z`) - t;
  };
  let t = guess - offsetAt(guess);
  t = guess - offsetAt(t); // second pass settles DST transitions
  return new Date(t);
}

export function addDays(date: string, n: number): string {
  const t = Date.parse(`${date}T00:00:00Z`) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

export const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

export const addMinutes = (d: Date, minutes: number): Date => new Date(d.getTime() + minutes * 60_000);

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Fri 20 Nov, 16:30 IST" */
export function formatZoned(instant: Date, tz: TimeZone): string {
  const z = toZoned(instant, tz);
  const [, m, d] = z.date.split('-');
  return `${WEEKDAYS[z.weekday]} ${Number(d)} ${MONTHS[Number(m) - 1]}, ${z.time} ${TZ_LABEL[tz]}`;
}

/** "Mon 23 Nov" */
export function formatDate(date: string): string {
  const [, m, d] = date.split('-');
  const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
  return `${WEEKDAYS[wd]} ${Number(d)} ${MONTHS[Number(m) - 1]}`;
}

/** 245 minutes -> "4 hours 5 minutes"; 4200 minutes -> "2 days 22 hours". */
export function humanizeDuration(ms: number): string {
  const totalMin = Math.round(Math.abs(ms) / 60_000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if (days > 0) return hours > 0 ? `${plural(days, 'day')} ${plural(hours, 'hour')}` : plural(days, 'day');
  if (hours > 0) return mins > 0 ? `${plural(hours, 'hour')} ${plural(mins, 'minute')}` : plural(hours, 'hour');
  return plural(mins, 'minute');
}
