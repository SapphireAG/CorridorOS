import { ChaincodeLedger } from '@corridor/chaincode/testing';
import { verifyAgainstAnchor, type AuditEvent } from '@corridor/core';
import { createDemoEnv, SCENARIOS, scenarioInvoiceId, workflowIdFor, type DemoEnv } from '@corridor/scenarios';
import { describe, expect, it } from 'vitest';
import { runWorkflow } from './engine';
import { MemoryEventStore } from './store';

/**
 * All six demo scenarios, end to end through the workflow engine, once on the in-memory ledger and once on
 * the real chaincode classes (on a mocked Fabric stub). The audit chains must be identical, hash for hash,
 * except the AUDITED event, which records which ledger was used.
 */
async function runAll(env: DemoEnv) {
  const store = new MemoryEventStore();
  const chains: AuditEvent[][] = [];
  for (const s of SCENARIOS) {
    chains.push(
      await runWorkflow({ env, store }, { invoiceId: scenarioInvoiceId(s), invoice: s.invoice, asOf: s.clock, scenario: s, profile: 'balanced' }),
    );
  }
  return chains;
}

describe('workflow on the chaincode', () => {
  it('runs all six scenarios with the same events, decisions and hashes as the fake ledger', async () => {
    const fakeEnv = await createDemoEnv();
    const ccEnv = await createDemoEnv(undefined, { ledger: (o) => new ChaincodeLedger(o) });
    expect(ccEnv.ledger.kind).toBe('chaincode-mock');

    const [fake, cc] = [await runAll(fakeEnv), await runAll(ccEnv)];
    expect(cc.map((c) => c.map((e) => e.type))).toEqual(fake.map((c) => c.map((e) => e.type)));

    for (const [i, chain] of cc.entries()) {
      const ref = fake[i]!;
      const audited = chain.length - 1;
      // Everything before AUDITED is byte-identical, so the hashes agree.
      expect(chain.slice(0, audited).map((e) => e.hash)).toEqual(ref.slice(0, audited).map((e) => e.hash));
      const payloadOf = (e: AuditEvent) => ({ ...(e.payload as Record<string, unknown>), ledger: 'x' });
      expect(payloadOf(chain[audited]!)).toEqual(payloadOf(ref[audited]!));
      expect(chain[audited]!.payload).toMatchObject({ ledger: 'chaincode-mock' });

      // And the Auditor can verify each chain against the anchor the chaincode stored.
      const s = SCENARIOS[i]!;
      const anchor = await ccEnv.client.latestAnchor(workflowIdFor(scenarioInvoiceId(s)));
      expect(verifyAgainstAnchor(chain, anchor && { seq: anchor.seq, headHash: anchor.headHash }).ok).toBe(true);
    }

    // Scenario d's refused endorsement and fallback happen on the chaincode too.
    const d = cc[SCENARIOS.findIndex((s) => s.letter === 'd')]!;
    expect(d.map((e) => e.type)).toContain('FALLBACK_REQUOTE');
  });
});
