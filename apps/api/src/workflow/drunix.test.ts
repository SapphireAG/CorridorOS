import { fileURLToPath } from 'node:url';
import { verifyAgainstAnchor, type AuditEvent } from '@corridor/core';
import type { FabricLedger } from '@corridor/ledger/fabric';
import { createDemoEnv, SCENARIOS, scenarioInvoiceId, workflowIdFor, type DemoEnv } from '@corridor/scenarios';
import { afterAll, describe, expect, it } from 'vitest';
import { runWorkflow } from './engine';
import { MemoryEventStore } from './store';

/**
 * All six scenarios on the real local DRUNIX network (`pnpm network:up`). Skipped unless LEDGER=drunix,
 * so a fresh clone runs `pnpm test` with no network. Run with: LEDGER=drunix pnpm vitest run drunix
 */
const enabled = process.env.LEDGER === 'drunix';
const networkDir = fileURLToPath(new URL('../../../../network', import.meta.url));
let fabric: FabricLedger | undefined;

async function runAll(env: DemoEnv) {
  const store = new MemoryEventStore();
  const chains: AuditEvent[][] = [];
  for (const s of SCENARIOS) {
    chains.push(await runWorkflow({ env, store }, { invoiceId: scenarioInvoiceId(s), invoice: s.invoice, asOf: s.clock, scenario: s, profile: 'balanced' }));
  }
  return chains;
}
const summary = (chain: AuditEvent[]) =>
  chain.map((e) => {
    const p = e.payload as { routeId?: string; status?: string; code?: string };
    return [e.type, p.routeId ?? p.status ?? p.code ?? ''].join(':');
  });

afterAll(() => fabric?.close());

describe.skipIf(!enabled)('workflow on the DRUNIX network', () => {
  it('runs all six scenarios with the same outcomes as the fake ledger, verifiable against on-chain anchors', { timeout: 600_000 }, async () => {
    const { FabricLedger, localNetwork } = await import('@corridor/ledger/fabric');
    const namespace = `t${Date.now().toString(36)}`;
    const env = await createDemoEnv(undefined, {
      namespace,
      ledger: async (o) => (fabric = await FabricLedger.connect({ ...o, orgs: localNetwork(networkDir) })),
    });
    expect(env.ledger.kind).toBe('drunix');

    const [real, fake] = [await runAll(env), await runAll(await createDemoEnv())];
    // Same states, routes and reconciliation results. Hashes differ: the network's tx ids and times are real.
    expect(real.map(summary)).toEqual(fake.map(summary));

    for (const [i, chain] of real.entries()) {
      const anchor = await env.client.latestAnchor(workflowIdFor(scenarioInvoiceId(SCENARIOS[i]!)));
      expect(anchor?.signerMsp).toBe('ADBankINMSP');
      expect(verifyAgainstAnchor(chain, anchor && { seq: anchor.seq, headHash: anchor.headHash }).ok).toBe(true);
    }

    const committed = await env.client.committed();
    // A settled PvP carries the real endorsements of all three banks, read from the block.
    const execs = committed.filter((t) => t.fn === 'PvPSettlement:execute');
    expect(execs.length).toBeGreaterThan(0);
    for (const t of execs) expect(t.endorsedBy).toEqual(['ADBankINMSP', 'BuyerBankSGMSP', 'FXProviderMSP']);
    // Scenario d: without the FX provider's endorsement the network itself invalidated the PvP.
    expect(fabric!.rejected.some((r) => r.fn === 'PvPSettlement:execute' && r.code === 'ENDORSEMENT_POLICY_FAILURE')).toBe(true);
    const d = real[SCENARIOS.findIndex((s) => s.letter === 'd')]!;
    expect(d.map((e) => e.type)).toContain('FALLBACK_REQUOTE');
  });
});
