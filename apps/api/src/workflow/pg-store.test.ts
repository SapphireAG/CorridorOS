import { verifyAgainstAnchor } from '@corridor/core';
import { createDemoEnv, getScenario, scenarioInvoiceId, workflowIdFor } from '@corridor/scenarios';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runWorkflow } from './engine';
import { PgEventStore } from './pg-store';

/** Runs only with a database: DATABASE_URL=postgres://corridor:corridor@localhost:5432/corridor pnpm test */
const url = process.env.DATABASE_URL;

describe.skipIf(!url)('PostgreSQL event store', () => {
  let store: PgEventStore;
  beforeAll(async () => {
    store = await PgEventStore.connect(url!);
    await store.reset();
  });
  afterAll(async () => {
    await store?.reset();
    await store?.close();
  });

  it('runs the fallback scenario end to end and the chain verifies after the round trip through jsonb', async () => {
    const env = await createDemoEnv();
    const s = getScenario('d-tokenized-fallback')!;
    const req = { invoiceId: scenarioInvoiceId(s), invoice: s.invoice, asOf: s.clock, scenario: s, profile: 'balanced' as const };
    const ev = await runWorkflow({ env, store }, req);
    expect(ev.map((e) => e.type)).toContain('FALLBACK_REQUOTE');

    const wf = workflowIdFor(req.invoiceId);
    const fromDb = await store.list(wf);
    expect(fromDb.map((e) => e.hash)).toEqual(ev.map((e) => e.hash));
    const anchor = await env.client.latestAnchor(wf);
    expect(verifyAgainstAnchor(fromDb, anchor).ok).toBe(true);

    // Idempotent against the database too.
    const again = await runWorkflow({ env, store }, req);
    expect(again).toHaveLength(ev.length);
  });
});
