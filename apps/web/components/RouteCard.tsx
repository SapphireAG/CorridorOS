'use client';

import { useEffect, useState } from 'react';
import { duration, ist, money, moneyBig, rate } from '@/lib/format';
import type { QuotesResponse } from '@/lib/types';
import { SimulatedTag } from './ui';

type Candidate = QuotesResponse['candidates'][number];

function Countdown({ createdAt, expiresAt, fetchedAt, onExpired }: { createdAt: string; expiresAt: string; fetchedAt: number; onExpired: () => void }) {
  // The demo clock is fixed, so validity counts down in real seconds from when the quote was fetched.
  const validity = Math.round((Date.parse(expiresAt) - Date.parse(createdAt)) / 1000);
  const [left, setLeft] = useState(validity);
  useEffect(() => {
    const tick = () => setLeft(Math.max(0, validity - Math.floor((performance.now() - fetchedAt) / 1000)));
    tick();
    const h = setInterval(tick, 1000);
    return () => clearInterval(h);
  }, [validity, fetchedAt]);
  if (left === 0) {
    return (
      <button type="button" onClick={onExpired} className="font-medium text-accent underline underline-offset-2">
        Expired: re-quote
      </button>
    );
  }
  return (
    <span className="tabular-nums">
      {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
    </span>
  );
}

function Stat({ label, children, sim = false }: { label: string; children: React.ReactNode; sim?: boolean }) {
  return (
    <div>
      <dt className="flex items-center gap-1.5 text-xs text-muted">
        {label}
        {sim ? <SimulatedTag /> : null}
      </dt>
      <dd className="mt-0.5 text-base font-medium">{children}</dd>
    </div>
  );
}

export function RouteCard({
  c,
  recommended,
  asOf,
  fetchedAt,
  onRequote,
}: {
  c: Candidate;
  recommended: boolean;
  asOf: string;
  fetchedAt: number;
  onRequote: () => void;
}) {
  if (!c.eligible || !c.quote) {
    return (
      <section aria-label={`${c.routeLabel} (not available)`} className="rounded-xl border border-dashed border-line bg-canvas p-6 text-muted">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-semibold">{c.routeLabel}</h3>
          <span className="rounded-full bg-fail-soft px-2.5 py-0.5 text-xs font-medium text-fail">
            {c.blockedByCompliance ? 'Removed by compliance gate' : 'Not eligible'}
          </span>
        </div>
        <ul className="mt-6 space-y-2 text-sm text-ink/70">
          {c.reasons.map((r) => (
            <li key={r} className="flex gap-2">
              <span aria-hidden>✕</span>
              <span>{r}</span>
            </li>
          ))}
        </ul>
        <p className="mt-6 text-xs">This route was not quoted or scored.</p>
      </section>
    );
  }

  const q = c.quote;
  const big = moneyBig(q.netInr);
  const cost = { currency: 'INR' as const, minor: (BigInt(q.grossInrAtMid.minor) - BigInt(q.netInr.minor)).toString() };
  const worstGap = BigInt(q.netInr.minor) - BigInt(q.worstCaseNetInr.minor);

  return (
    <section
      aria-label={c.routeLabel}
      className={`rounded-xl border bg-white p-6 ${recommended ? 'border-accent shadow-[0_0_0_1px_var(--color-accent)]' : 'border-line'}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold">{c.routeLabel}</h3>
        {recommended ? <span className="rounded-full bg-accent px-3 py-1 text-xs font-semibold text-white">Recommended</span> : null}
      </div>

      <div className="mt-6 flex items-center gap-2 text-sm text-muted">
        Net INR landed <SimulatedTag />
      </div>
      <div className="mt-1 whitespace-nowrap text-4xl font-semibold tracking-tight tabular-nums lg:text-5xl xl:text-6xl">
        {big.prefix} {big.major}
        <span className="text-xl text-muted lg:text-2xl xl:text-3xl">.{big.minor}</span>
      </div>
      <div className="mt-3 text-lg">
        Lands <strong className="font-semibold">{ist(q.etaAt)}</strong>{' '}
        <span className="text-muted">({duration(asOf, q.etaAt)} from now)</span>
      </div>

      <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 border-t border-line pt-5">
        <Stat label="All-in cost" sim>
          {q.allInCostBps} bps
        </Stat>
        <Stat label="FX rate (INR per unit)" sim>
          {rate(q.appliedRate)} <span className="text-sm font-normal text-muted">({q.spreadBps} bps below mid {rate(q.midRate)})</span>
        </Stat>
        <Stat label="Worst case">
          {worstGap === 0n ? (
            <span>{c.routeId === 'tokenized' ? 'Locked by PvP' : 'Same as quoted'}</span>
          ) : (
            <span>
              {money(q.worstCaseNetInr, { trimZeroMinor: true })}{' '}
              <span className="text-sm font-normal text-muted">by {ist(q.latestEtaAt)}</span>
            </span>
          )}
        </Stat>
        <Stat label="Quote expires in">
          <Countdown createdAt={q.createdAt} expiresAt={q.expiresAt} fetchedAt={fetchedAt} onExpired={onRequote} />
        </Stat>
      </dl>

      <details className="mt-5 border-t border-line pt-4 text-sm">
        <summary className="cursor-pointer font-medium text-accent">Cost breakdown</summary>
        <table className="mt-3 w-full">
          <tbody>
            {q.fees.map((f) => (
              <tr key={f.label + f.party} className="border-b border-line/60">
                <td className="py-1.5">
                  {f.label}
                  <div className="text-xs text-muted">{f.party}</div>
                </td>
                <td className="py-1.5 text-right tabular-nums">{money(f.amount)}</td>
              </tr>
            ))}
            <tr>
              <td className="pt-2 font-medium">Total cost vs mid-market value</td>
              <td className="pt-2 text-right font-medium tabular-nums">{money(cost)}</td>
            </tr>
          </tbody>
        </table>
      </details>

      <details className="mt-3 text-sm">
        <summary className="cursor-pointer font-medium text-accent">Path and timing</summary>
        <ol className="mt-3 space-y-2">
          {q.steps.map((s) => (
            <li key={s.label} className="flex justify-between gap-4">
              <span>
                {s.label}
                <span className="block text-xs text-muted">{s.party}</span>
              </span>
              <span className="shrink-0 text-right tabular-nums text-muted">{ist(s.at)}</span>
            </li>
          ))}
        </ol>
      </details>
    </section>
  );
}
