'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { ist } from '@/lib/format';

/**
 * Each demo scenario is a fixed moment in time. The header shows the global demo clock, except on
 * an invoice page, where it shows the instant that invoice was received and quoted.
 */
const Ctx = createContext<{ override: string | null; set: (iso: string | null) => void }>({ override: null, set: () => {} });

export function DemoClockProvider({ children }: { children: ReactNode }) {
  const [override, set] = useState<string | null>(null);
  return <Ctx.Provider value={{ override, set }}>{children}</Ctx.Provider>;
}

export function DemoClock({ globalNow }: { globalNow: string | null }) {
  const { override } = useContext(Ctx);
  const now = override ?? globalNow;
  return (
    <div className="text-right text-xs leading-tight">
      <div className="text-muted">{override ? 'Demo clock (this invoice)' : 'Demo clock (fixed)'}</div>
      <div className="font-medium tabular-nums">{now ? ist(now) : 'API offline'}</div>
    </div>
  );
}

export function UseDemoClock({ at }: { at: string }) {
  const { set } = useContext(Ctx);
  useEffect(() => {
    set(at);
    return () => set(null);
  }, [at, set]);
  return null;
}
