import type { Profile } from '@corridor/core';
import { describe, expect, it } from 'vitest';
import { runScenario, SCENARIOS } from './index';

describe('demo scenarios', () => {
  it('has six scenarios a to f with unique ids', () => {
    expect(SCENARIOS.map((s) => s.letter)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(new Set(SCENARIOS.map((s) => s.id)).size).toBe(6);
  });

  for (const s of SCENARIOS) {
    for (const [profile, route] of Object.entries(s.expect)) {
      it(`(${s.letter}) ${s.title}: ${profile} recommends ${route}`, async () => {
        const { decision } = await runScenario(s, profile as Profile);
        expect(decision.recommended).toBe(route);
        expect(decision.explanation.length).toBeGreaterThan(0);
      });
    }
  }

  it('(b) at least one scenario shows the correspondent route winning', () => {
    expect(SCENARIOS.some((s) => s.expect.balanced === 'correspondent' && s.faults.tokenizedFailsBeforeFinality === undefined)).toBe(true);
  });

  it('(c) shows the removed route with its reason, never scored', async () => {
    const s = SCENARIOS.find((x) => x.letter === 'c')!;
    const { candidates, decision } = await runScenario(s, 'cheapest');
    const t = candidates.find((x) => x.routeId === 'tokenized')!;
    expect(t.blockedByCompliance).toBe(true);
    expect(t.reasons[0]).toMatch(/no BuyerBankSG attestation for Marina Marine Engineering/);
    expect(decision.ranking.map((r) => r.routeId)).toEqual(['correspondent']);
  });

  it('(e) USD is correspondent-only and the US holiday is cited', async () => {
    const s = SCENARIOS.find((x) => x.letter === 'e')!;
    const { decision } = await runScenario(s, 'balanced');
    expect(decision.explanation.join(' ')).toMatch(/Thanksgiving Day/);
    expect(decision.excluded[0]?.reasons[0]).toMatch(/no tokenized USD deposit/);
  });

  it('is deterministic across runs', async () => {
    const s = SCENARIOS[0]!;
    expect(await runScenario(s, 'balanced')).toEqual(await runScenario(s, 'balanced'));
  });
});
