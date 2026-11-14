import { Dec, scale } from '../money/convert';
import { formatMoney } from '../money/format';
import { add, money, sub, type Money } from '../money/types';
import type { RouteCandidate, RouteId } from '../quote/types';
import { formatZoned, humanizeDuration } from '../time/zoned';

export const PROFILES = ['balanced', 'cheapest', 'fastest', 'most_certain'] as const;
export type Profile = (typeof PROFILES)[number];

export const PROFILE_LABEL: Record<Profile, string> = {
  balanced: 'Balanced',
  cheapest: 'Cheapest',
  fastest: 'Fastest',
  most_certain: 'Most certain',
};

export interface OptimizerPolicy {
  /** Exporter's cost of working capital, per year, used to price waiting. Illustrative. */
  carryRateAnnual: string;
}
export const DEFAULT_POLICY: OptimizerPolicy = { carryRateAnnual: '0.12' };

export interface RankedRoute {
  routeId: RouteId;
  routeLabel: string;
  rank: number;
  netInr: Money;
  worstCaseNetInr: Money;
  etaAt: string;
  latestEtaAt: string;
  /** Time value of the INR between now and landing, at the policy carry rate. */
  carryCost: Money;
  /** Balanced score: mean of net and worst-case net, minus carry cost. */
  riskAdjustedInr: Money;
}

export interface ExcludedRoute {
  routeId: RouteId;
  routeLabel: string;
  blockedByCompliance: boolean;
  reasons: string[];
}

export interface Decision {
  profile: Profile;
  recommended: RouteId | null;
  ranking: RankedRoute[];
  excluded: ExcludedRoute[];
  explanation: string[];
  policy: OptimizerPolicy;
}

const t = (iso: string) => Date.parse(iso);
const cmpBig = (a: bigint, b: bigint) => (a < b ? -1 : a > b ? 1 : 0);
const IST = 'Asia/Kolkata' as const;
const fmt = (m: Money) => formatMoney(m, { trimZeroMinor: true });

type Cmp = (a: RankedRoute, b: RankedRoute) => number;
const byNetDesc: Cmp = (a, b) => cmpBig(b.netInr.minor, a.netInr.minor);
const byEtaAsc: Cmp = (a, b) => t(a.etaAt) - t(b.etaAt);
const byWorstDesc: Cmp = (a, b) => cmpBig(b.worstCaseNetInr.minor, a.worstCaseNetInr.minor);
const byLatestAsc: Cmp = (a, b) => t(a.latestEtaAt) - t(b.latestEtaAt);
const byScoreDesc: Cmp = (a, b) => cmpBig(b.riskAdjustedInr.minor, a.riskAdjustedInr.minor);
const byId: Cmp = (a, b) => (a.routeId < b.routeId ? -1 : a.routeId > b.routeId ? 1 : 0);
const chain =
  (...cs: Cmp[]): Cmp =>
  (a, b) => {
    for (const c of cs) {
      const r = c(a, b);
      if (r !== 0) return r;
    }
    return 0;
  };

const ORDER: Record<Profile, Cmp> = {
  cheapest: chain(byNetDesc, byEtaAsc, byId),
  fastest: chain(byEtaAsc, byNetDesc, byId),
  most_certain: chain(byWorstDesc, byLatestAsc, byNetDesc, byId),
  balanced: chain(byScoreDesc, byEtaAsc, byId),
};

/**
 * Deterministic route optimizer. Ineligible and compliance-blocked routes are excluded before
 * scoring: they are never ranked, never outscored. Every decision carries a plain-language explanation.
 */
export function optimize(
  candidates: RouteCandidate[],
  profile: Profile,
  now: Date,
  policy: OptimizerPolicy = DEFAULT_POLICY,
): Decision {
  const excluded: ExcludedRoute[] = candidates
    .filter((c) => !c.eligible || !c.quote)
    .map((c) => ({
      routeId: c.routeId,
      routeLabel: c.routeLabel,
      blockedByCompliance: c.blockedByCompliance,
      reasons: c.reasons.length ? c.reasons : ['no quote available'],
    }));

  const ranking = candidates
    .filter((c) => c.eligible && c.quote)
    .map((c): RankedRoute => {
      const q = c.quote!;
      const hours = new Dec(Math.max(0, t(q.etaAt) - now.getTime())).div(3_600_000);
      const carryCost = scale(q.netInr, new Dec(policy.carryRateAnnual).mul(hours).div(365 * 24));
      const midpoint = scale(add(q.netInr, q.worstCaseNetInr), '0.5');
      return {
        routeId: c.routeId,
        routeLabel: c.routeLabel,
        rank: 0,
        netInr: q.netInr,
        worstCaseNetInr: q.worstCaseNetInr,
        etaAt: q.etaAt,
        latestEtaAt: q.latestEtaAt,
        carryCost,
        riskAdjustedInr: sub(midpoint, carryCost),
      };
    })
    .sort(ORDER[profile])
    .map((r, i) => ({ ...r, rank: i + 1 }));

  const explanation = explain(profile, ranking, excluded, candidates, policy);
  return { profile, recommended: ranking[0]?.routeId ?? null, ranking, excluded, explanation, policy };
}

function explain(
  profile: Profile,
  ranking: RankedRoute[],
  excluded: ExcludedRoute[],
  candidates: RouteCandidate[],
  policy: OptimizerPolicy,
): string[] {
  const lines: string[] = [];
  const [w, r] = ranking;

  if (!w) {
    lines.push('No route is eligible, so nothing is recommended.');
  } else if (!r) {
    lines.push(`${w.routeLabel} is the only eligible route.`);
  } else {
    lines.push(`${w.routeLabel} is recommended on the ${PROFILE_LABEL[profile].toLowerCase()} profile.`);

    const dNet = w.netInr.minor - r.netInr.minor;
    const dT = t(r.etaAt) - t(w.etaAt);
    const sameTime = Math.abs(dT) < 60_000;
    const moneyPart =
      dNet > 0n
        ? `lands ${fmt(money('INR', dNet))} more`
        : dNet < 0n
          ? `lands ${fmt(money('INR', -dNet))} less`
          : 'lands the same amount';
    const timePart = sameTime ? 'at the same time' : `${humanizeDuration(dT)} ${dT > 0 ? 'sooner' : 'later'}`;
    const mixed = (dNet > 0n && dT < 0 && !sameTime) || (dNet < 0n && dT > 0 && !sameTime);
    lines.push(`${w.routeLabel} ${moneyPart} ${mixed ? 'but' : 'and'} ${timePart} than ${r.routeLabel}.`);

    const carryPct = new Dec(policy.carryRateAnnual).mul(100).toString();
    switch (profile) {
      case 'cheapest':
        lines.push(
          dT < 0 && !sameTime
            ? `Cheapest ranks by net INR landed only, so the extra ${humanizeDuration(dT)} of waiting is accepted.`
            : 'Cheapest ranks by net INR landed.',
        );
        break;
      case 'fastest':
        lines.push(
          dNet < 0n
            ? `Fastest ranks by landing time only, so it gives up ${fmt(money('INR', -dNet))}.`
            : 'Fastest ranks by landing time.',
        );
        break;
      case 'most_certain':
        lines.push(
          `Most certain ranks by the worst case: ${w.routeLabel} lands at least ${fmt(w.worstCaseNetInr)} by ` +
            `${formatZoned(new Date(w.latestEtaAt), IST)}; ${r.routeLabel} could fall to ${fmt(r.worstCaseNetInr)} ` +
            `by ${formatZoned(new Date(r.latestEtaAt), IST)}.`,
        );
        break;
      case 'balanced': {
        lines.push(
          `Balanced scores each route as net INR averaged with its worst case, minus the cost of waiting at ` +
            `${carryPct}% a year (illustrative): ${w.routeLabel} ${fmt(w.riskAdjustedInr)} vs ${r.routeLabel} ${fmt(r.riskAdjustedInr)}.`,
        );
        const carryDiff = sub(r.carryCost, w.carryCost);
        if (dNet < 0n && dT > 0) {
          lines.push(
            `${r.routeLabel} would land ${fmt(money('INR', -dNet))} more, but waiting ${humanizeDuration(dT)} longer ` +
              `costs about ${fmt(carryDiff)} in working capital.`,
          );
        } else if (dNet > 0n && dT < 0 && !sameTime) {
          lines.push(
            `${w.routeLabel} takes ${humanizeDuration(dT)} longer, but the extra ${fmt(money('INR', dNet))} ` +
              `outweighs about ${fmt(money('INR', -carryDiff.minor))} of waiting.`,
          );
        }
        break;
      }
    }
  }

  // Facts from the route simulators (cut-offs, holidays, uncertain deductions, limits).
  for (const id of ranking.slice(0, 2).map((x) => x.routeId)) {
    const q = candidates.find((c) => c.routeId === id)?.quote;
    for (const n of q?.notes ?? []) lines.push(n);
  }

  for (const x of excluded) {
    lines.push(
      x.blockedByCompliance
        ? `${x.routeLabel} was removed by the compliance gate: ${x.reasons.join('; ')}.`
        : `${x.routeLabel} is not eligible: ${x.reasons.join('; ')}.`,
    );
  }
  return lines;
}
