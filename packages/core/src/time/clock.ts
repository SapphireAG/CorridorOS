/** Time is injected. Domain code never reads the wall clock. */
export interface Clock {
  now(): Date;
}

export function fixedClock(iso: string): Clock & { set(iso: string): void; advance(ms: number): void } {
  let t = parseInstant(iso);
  return {
    now: () => new Date(t),
    set: (next) => {
      t = parseInstant(next);
    },
    advance: (ms) => {
      t += ms;
    },
  };
}

function parseInstant(iso: string): number {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) throw new Error(`Invalid instant: ${iso}`);
  return t;
}
