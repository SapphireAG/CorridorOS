import {
  evaluateCompliance,
  InvoiceSchema,
  invoiceHash,
  money,
  optimize,
  PROFILES,
  type Decision,
  type Invoice,
  type Profile,
  type RouteCandidate,
} from '@corridor/core';
import {
  createCorrespondentAdapter,
  createTokenizedAdapter,
  quoteAll,
  type RouteAdapter,
  type RouteContext,
} from '@corridor/routes';
import { z } from 'zod';
import a from '../data/a-friday-evening.json';
import b from '../data/b-small-midweek.json';
import c from '../data/c-compliance-removes-route.json';
import d from '../data/d-tokenized-fallback.json';
import e from '../data/e-short-payment-usd.json';
import f from '../data/f-duplicate-invoice.json';
import { SEED_MARKET, SEED_NETWORK, SEED_REF_DATA } from './seed';

export * from './seed';

const RouteIdSchema = z.enum(['correspondent', 'tokenized']);

export const ScenarioSchema = z.object({
  id: z.string(),
  letter: z.string().length(1),
  title: z.string(),
  story: z.string(),
  /** The fixed demo clock for this scenario (ISO instant). */
  clock: z.string().datetime(),
  invoice: InvoiceSchema,
  faults: z
    .object({
      tokenizedFailsBeforeFinality: z.string().optional(),
      correspondentExtraDeduction: z.object({ currency: z.enum(['SGD', 'USD']), minor: z.string() }).optional(),
      duplicateOf: z.string().optional(),
    })
    .default({}),
  /** Expected recommendation per profile; checked by the scenario tests. */
  expect: z.record(z.enum(PROFILES), RouteIdSchema),
});
export type Scenario = z.infer<typeof ScenarioSchema>;

export const SCENARIOS: Scenario[] = [a, b, c, d, e, f].map((s) => ScenarioSchema.parse(s));

export function getScenario(id: string): Scenario | undefined {
  return SCENARIOS.find((s) => s.id === id);
}

export const invoiceIdOf = (inv: Invoice): string => `inv_${invoiceHash(inv).slice(0, 12)}`;

export function buildContext(s: Scenario, now: Date = new Date(s.clock)): RouteContext {
  return {
    invoiceId: invoiceIdOf(s.invoice),
    invoice: s.invoice,
    now,
    market: SEED_MARKET,
    compliance: evaluateCompliance(s.invoice, SEED_REF_DATA, now.toISOString().slice(0, 10)),
    tokenNetwork: SEED_NETWORK,
  };
}

/** The adapters for a scenario, with its faults wired in. */
export function adaptersFor(s: Scenario): RouteAdapter[] {
  const extra = s.faults.correspondentExtraDeduction;
  return [
    createCorrespondentAdapter({
      faults: extra ? { extraDeduction: () => money(extra.currency, BigInt(extra.minor)) } : undefined,
    }),
    createTokenizedAdapter(),
  ];
}

export interface ScenarioRun {
  ctx: RouteContext;
  candidates: RouteCandidate[];
  decision: Decision;
}

/** Fixed-clock runner: same scenario and profile, same decision, every time. */
export async function runScenario(s: Scenario, profile: Profile, now?: Date): Promise<ScenarioRun> {
  const ctx = buildContext(s, now);
  const candidates = await quoteAll(adaptersFor(s), ctx);
  return { ctx, candidates, decision: optimize(candidates, profile, ctx.now) };
}
