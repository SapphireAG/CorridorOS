import { describe, expect, it } from 'vitest';
import { nextWindow, type BusinessCalendar } from './calendar';
import { formatZoned, fromZoned, humanizeDuration, toZoned } from './zoned';

const SG: BusinessCalendar = {
  id: 'SG',
  label: 'Singapore',
  tz: 'Asia/Singapore',
  holidays: new Map([['2026-12-25', 'Christmas Day']]),
  weekend: [0, 6],
};

describe('zoned time', () => {
  it('round-trips local time in IST and SGT', () => {
    const d = fromZoned('2026-11-20', '18:30', 'Asia/Singapore');
    expect(d.toISOString()).toBe('2026-11-20T10:30:00.000Z');
    expect(toZoned(d, 'Asia/Kolkata').time).toBe('16:00');
    expect(formatZoned(d, 'Asia/Kolkata')).toBe('Fri 20 Nov, 16:00 IST');
  });

  it('handles US Eastern after the DST change', () => {
    expect(fromZoned('2026-11-25', '17:00', 'America/New_York').toISOString()).toBe('2026-11-25T22:00:00.000Z');
  });

  it('humanizes durations', () => {
    expect(humanizeDuration(4200 * 60_000)).toBe('2 days 22 hours');
    expect(humanizeDuration(245 * 60_000)).toBe('4 hours 5 minutes');
    expect(humanizeDuration(60 * 60_000)).toBe('1 hour');
  });
});

describe('nextWindow', () => {
  it('passes through inside the window', () => {
    const at = fromZoned('2026-11-18', '10:00', 'Asia/Singapore');
    expect(nextWindow(SG, at, '09:00', '15:00')).toEqual({ start: at, delays: [] });
  });

  it('rolls a Friday-evening instruction to Monday morning', () => {
    const at = fromZoned('2026-11-20', '18:30', 'Asia/Singapore');
    const w = nextWindow(SG, at, '09:00', '15:00');
    expect(toZoned(w.start, 'Asia/Singapore')).toMatchObject({ date: '2026-11-23', time: '09:00' });
    expect(w.delays).toEqual([
      { kind: 'cutoff', cutoff: '15:00', date: '2026-11-20' },
      { kind: 'closed', date: '2026-11-21', reason: 'Saturday' },
      { kind: 'closed', date: '2026-11-22', reason: 'Sunday' },
    ]);
  });

  it('names holidays that push the window out', () => {
    const at = fromZoned('2026-12-24', '16:00', 'Asia/Singapore');
    const w = nextWindow(SG, at, '09:00', '15:00');
    expect(toZoned(w.start, 'Asia/Singapore').date).toBe('2026-12-28');
    expect(w.delays).toContainEqual({ kind: 'closed', date: '2026-12-25', reason: 'Christmas Day' });
  });
});
