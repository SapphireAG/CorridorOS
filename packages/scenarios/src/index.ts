import {
  evaluateCompliance,
  fixedClock,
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
import { InMemoryLedger, LedgerClient, seedLedger, type InMemoryLedgerOptions, type Ledger } from '@corridor/ledger';
import { z } from 'zod';
import a from '../data/a-friday-evening.json';
import b from '../data/b-small-midweek.json';
import c from '../data/c-compliance-removes-route.json';
import d from '../data/d-tokenized-fallback.json';
import e from '../data/e-short-payment-usd.json';
import f from '../data/f-duplicate-invoice.json';
import { LEDGER_SEED, SEED_MARKET, SEED_REF_DATA } from './seed';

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

/** Stable id for a scenario's invoice: inv_a_ktx20260142. */
export const scenarioInvoiceId = (s: Scenario): string =>
  `inv_${s.letter}_${s.invoice.invoiceNumber.replace(/[^A-Za-z0-9]/g, '').toLowerCase()}`;

/** One workflow per invoice. */
export const workflowIdFor = (invoiceId: string): string => `wf_${invoiceId.replace(/^inv_/, '')}`;

/** Everything a demo run needs: a fixed clock, a seeded in-memory ledger, and context and adapter builders. */
export interface DemoEnv {
  clock: ReturnType<typeof fixedClock>;
  ledger: Ledger;
  client: LedgerClient;
  contextFor(invoiceId: string, invoice: Invoice, now: Date): Promise<RouteContext>;
  adaptersFor(s: Scenario | undefined): RouteAdapter[];
}

export interface DemoEnvOptions {
  /**
   * Builds the ledger. Defaults to the in-memory fake. The chaincode tests pass the real chaincode on a
   * mocked stub, and LEDGER=drunix (phase 8) will pass the Fabric Gateway client. The options carry the
   * demo clock and scenario d's fault injection.
   */
  ledger?: (opts: InMemoryLedgerOptions) => Ledger | Promise<Ledger>;
  /** Namespace for ledger ids, for a persistent network (see LedgerClientOptions). */
  namespace?: string;
}

export async function createDemoEnv(startIso: string = SCENARIOS[0]!.clock, options: DemoEnvOptions = {}): Promise<DemoEnv> {
  const clock = fixedClock(startIso);
  // Scenario d: the FX provider's peer refuses to endorse the PvP for this invoice, so it fails before finality.
  // The set is filled once the client exists, because the ledger stores namespaced hashes.
  const refusedFor = new Set<string>();
  const ledger = await (options.ledger ?? ((o) => new InMemoryLedger(o)))({
    clock,
    refuseEndorsement: (fn, args, read) => {
      if (fn !== 'PvPSettlement:execute') return undefined;
      const rec = read(`PVP~${String(args[0])}`);
      return rec && refusedFor.has((JSON.parse(rec) as { invoiceHash: string }).invoiceHash) ? 'FXProviderMSP' : undefined;
    },
  });
  const client = new LedgerClient(ledger, { namespace: options.namespace });
  for (const s of SCENARIOS) if (s.faults.tokenizedFailsBeforeFinality) refusedFor.add(client.ledgerInvoiceHash(invoiceHash(s.invoice)));
  await seedLedger(ledger, LEDGER_SEED);

  // Scenario f: the original invoice is already in the shared registry under its own workflow.
  for (const s of SCENARIOS) {
    const orig = s.faults.duplicateOf ? getScenario(s.faults.duplicateOf) : undefined;
    if (orig) await client.registerInvoice(invoiceHash(orig.invoice), workflowIdFor(scenarioInvoiceId(orig)));
  }

  return {
    clock,
    ledger,
    client,
    async contextFor(invoiceId, invoice, now) {
      const { attested, ...network } = await client.view(invoice, now);
      return {
        invoiceId,
        invoice,
        now,
        market: SEED_MARKET,
        compliance: evaluateCompliance(invoice, { ...SEED_REF_DATA, tokenizedAttestations: attested }, now.toISOString().slice(0, 10)),
        tokenNetwork: network,
      };
    },
    adaptersFor(s) {
      const extra = s?.faults.correspondentExtraDeduction;
      return [
        createCorrespondentAdapter({
          faults: extra ? { extraDeduction: () => money(extra.currency, BigInt(extra.minor)) } : undefined,
        }),
        createTokenizedAdapter({ ledger: client, invoiceHash: (ctx) => invoiceHash(ctx.invoice) }),
      ];
    },
  };
}

export interface ScenarioRun {
  ctx: RouteContext;
  candidates: RouteCandidate[];
  decision: Decision;
}

/** Fixed-clock runner: same scenario and profile, same decision, every time. */
export async function runScenario(s: Scenario, profile: Profile, now?: Date, env?: DemoEnv): Promise<ScenarioRun> {
  const e = env ?? (await createDemoEnv(s.clock));
  const ctx = await e.contextFor(scenarioInvoiceId(s), s.invoice, now ?? new Date(s.clock));
  const candidates = await quoteAll(e.adaptersFor(s), ctx);
  return { ctx, candidates, decision: optimize(candidates, profile, ctx.now) };
}
