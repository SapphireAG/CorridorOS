import { describe, expect, it } from 'vitest';
import { chainEvent, GENESIS_HASH, verifyAgainstAnchor, verifyChain, type AuditEvent } from './chain';

function build(n: number): AuditEvent[] {
  const out: AuditEvent[] = [];
  for (let i = 0; i < n; i++) {
    out.push(
      chainEvent('wf_1', out.at(-1), {
        type: `STEP_${i}`,
        at: `2026-11-20T10:3${i}:00.000Z`,
        actor: 'system',
        payload: { i, amountMinor: BigInt(i * 100) },
      }),
    );
  }
  return out;
}

describe('audit hash chain', () => {
  it('links each event to the one before, starting from genesis', () => {
    const ev = build(3);
    expect(ev[0]!.prevHash).toBe(GENESIS_HASH);
    expect(ev[1]!.prevHash).toBe(ev[0]!.hash);
    expect(ev.map((e) => e.seq)).toEqual([0, 1, 2]);
  });

  it('is deterministic: same events, same hashes', () => {
    expect(build(4).map((e) => e.hash)).toEqual(build(4).map((e) => e.hash));
  });

  it('verifies an untouched chain and returns its head', () => {
    const ev = build(5);
    expect(verifyChain(ev)).toEqual({ ok: true, head: ev[4]!.hash, length: 5 });
  });

  it('catches an edited payload at the edited event', () => {
    const ev = build(5);
    ev[2] = { ...ev[2]!, payload: { i: 2, amountMinor: 999n } };
    expect(verifyChain(ev)).toMatchObject({ ok: false, brokenAtSeq: 2 });
  });

  it('catches a deleted event', () => {
    const ev = build(5);
    ev.splice(1, 1);
    expect(verifyChain(ev).ok).toBe(false);
  });

  it('catches an edit even when every later hash is recomputed, by comparing with the anchor', () => {
    const ev = build(5);
    const anchor = { seq: 4, headHash: ev[4]!.hash };
    // An insider rewrites event 1 and re-chains everything after it: the chain is self-consistent...
    const forged: AuditEvent[] = [ev[0]!];
    for (const e of ev.slice(1)) {
      const input = { type: e.type, at: e.at, actor: e.seq === 1 ? 'insider' : e.actor, payload: e.payload };
      forged.push(chainEvent('wf_1', forged.at(-1), input));
    }
    expect(verifyChain(forged).ok).toBe(true);
    // ...but no longer matches the head anchored on the shared ledger.
    expect(verifyAgainstAnchor(forged, anchor)).toMatchObject({ ok: false });
    expect(verifyAgainstAnchor(ev, anchor)).toMatchObject({ ok: true, anchoredSeq: 4, unanchoredEvents: 0 });
  });

  it('reports events added after the anchor without failing', () => {
    const ev = build(5);
    expect(verifyAgainstAnchor(ev, { seq: 2, headHash: ev[2]!.hash })).toMatchObject({ ok: true, unanchoredEvents: 2 });
  });

  it('fails when there is no anchor to compare with', () => {
    expect(verifyAgainstAnchor(build(2), undefined).ok).toBe(false);
  });
});
