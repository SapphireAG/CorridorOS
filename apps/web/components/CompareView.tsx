'use client';

import { useCallback, useState } from 'react';
import type { RouteId } from '@corridor/core';
import { PROFILE_LABEL, PROFILES, type Profile } from '@corridor/core/optimizer';
import { ist, rate } from '@/lib/format';
import type { QuotesResponse } from '@/lib/types';
import { RouteCard } from './RouteCard';
import { buttonCls, Card, primaryButtonCls } from './ui';
import { WorkflowSteps } from './WorkflowSteps';

const PROFILE_HINT: Record<Profile, string> = {
  balanced: 'Net INR, worst case and the cost of waiting',
  cheapest: 'Most INR landed',
  fastest: 'Earliest landing time',
  most_certain: 'Best guaranteed outcome',
};

export function CompareView({
  invoiceId,
  initial,
  onConfirm,
  onRequest,
  confirming = false,
}: {
  invoiceId: string;
  initial: QuotesResponse;
  onConfirm?: (profile: Profile, routeId: RouteId) => void;
  onRequest: (profile: Profile, routeId: RouteId) => void;
  confirming?: boolean;
}) {
  const [profile, setProfile] = useState<Profile>(initial.decision.profile);
  const [data, setData] = useState(initial);
  const [fetchedAt, setFetchedAt] = useState(() => (typeof performance === 'undefined' ? 0 : performance.now()));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (p: Profile) => {
      setLoading(true);
      setError(null);
      try {
        const r = await fetch(`/api/invoices/${encodeURIComponent(invoiceId)}/quotes?profile=${p}`, { cache: 'no-store' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        setData((await r.json()) as QuotesResponse);
        setFetchedAt(performance.now());
      } catch (e) {
        setError(`Could not refresh quotes (${(e as Error).message}).`);
      } finally {
        setLoading(false);
      }
    },
    [invoiceId],
  );

  const d = data.decision;
  const recommended = d.ranking.find((r) => r.rank === 1);
  const headlineIdx = d.ranking.length >= 2 ? 1 : 0;
  const headline = d.explanation[headlineIdx] ?? '';
  const rest = d.explanation.filter((_, i) => i !== headlineIdx && !(d.ranking.length >= 2 && i === 0));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <WorkflowSteps current="compare" />
        <fieldset className="flex flex-wrap gap-1 rounded-xl border border-line bg-white p-1" aria-label="Decision profile">
          {PROFILES.map((p) => (
            <label
              key={p}
              title={PROFILE_HINT[p]}
              className={`cursor-pointer rounded-lg px-4 py-2 text-sm font-medium ${profile === p ? 'bg-accent text-white' : 'text-muted hover:text-ink'}`}
            >
              <input
                type="radio"
                name="profile"
                value={p}
                checked={profile === p}
                onChange={() => {
                  setProfile(p);
                  void load(p);
                }}
                className="sr-only"
              />
              {PROFILE_LABEL[p]}
            </label>
          ))}
        </fieldset>
      </div>

      <div className={`rounded-xl border border-line bg-white px-6 py-5 transition-opacity ${loading ? 'opacity-60' : ''}`}>
        <div className="text-xs font-semibold uppercase tracking-wide text-accent">
          {recommended ? `Recommended · ${PROFILE_LABEL[profile]} profile` : 'No recommendation'}
        </div>
        <h2 className="mt-1.5 text-2xl font-semibold leading-snug tracking-tight lg:text-3xl">{headline}</h2>
        {recommended ? (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button type="button" className={primaryButtonCls} disabled={confirming || loading} onClick={() => onRequest(profile, recommended.routeId)}>
              Request payment via {recommended.routeLabel}
            </button>
            {d.ranking.filter((r) => r.rank !== 1).map((r) => (
              <button key={r.routeId} type="button" className={buttonCls} disabled={confirming || loading} onClick={() => onRequest(profile, r.routeId)}>
                Request via {r.routeLabel}
              </button>
            ))}
          </div>
        ) : null}
        {onConfirm && recommended ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted">Seeded demo</span>
            <button
              type="button"
              className={buttonCls}
              disabled={confirming || loading}
              onClick={() => onConfirm(profile, recommended.routeId)}
            >
              {confirming ? 'Starting…' : `Confirm and pay via ${recommended.routeLabel}`}
            </button>
            {d.ranking
              .filter((r) => r.rank !== 1)
              .map((r) => (
                <button
                  key={r.routeId}
                  type="button"
                  className={buttonCls}
                  disabled={confirming || loading}
                  onClick={() => onConfirm(profile, r.routeId)}
                >
                  Use {r.routeLabel} instead
                </button>
              ))}
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="mt-2 text-sm text-fail">
            {error}
          </p>
        ) : null}
      </div>

      <div className={`grid gap-6 md:grid-cols-2 transition-opacity ${loading ? 'opacity-60' : ''}`}>
        {data.candidates.map((c) => (
          <RouteCard
            key={c.routeId}
            c={c}
            recommended={c.routeId === d.recommended}
            asOf={data.asOf}
            fetchedAt={fetchedAt}
            onRequote={() => void load(profile)}
          />
        ))}
      </div>

      <Card className="px-6 py-5">
        <h3 className="text-sm font-semibold">Why this recommendation</h3>
        <ul className="mt-3 space-y-1.5 text-sm text-ink/80">
          {rest.map((l) => (
            <li key={l} className="flex gap-2">
              <span aria-hidden className="text-muted">
                ·
              </span>
              {l}
            </li>
          ))}
        </ul>
        <p className="mt-4 text-xs text-muted">
          Deterministic optimizer: same inputs, same decision. No AI is used in the routing decision. Quoted as of {ist(data.asOf)} (demo
          clock); mid SGD/INR {rate(data.market.midInr.SGD)}, USD/INR {rate(data.market.midInr.USD)} (illustrative).
        </p>
      </Card>
    </div>
  );
}
