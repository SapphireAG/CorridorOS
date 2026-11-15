import { canonicalJson, sha256Hex } from '../invoice/hash';

/**
 * Hash-chained, append-only event log for one workflow.
 *
 *   hash(n) = sha256(canonicalJson({ v, workflowId, seq, type, at, actor, payload, prevHash: hash(n-1) }))
 *
 * Changing, removing or reordering any event changes every hash after it, so comparing the recomputed
 * head with the head anchored on the shared ledger proves the log is unedited. Pure: the same code runs
 * in the API and in the auditor's browser.
 */

export const GENESIS_HASH = '0'.repeat(64);
const CHAIN_VERSION = 1;

export interface AuditEventInput<P = unknown> {
  type: string;
  /** ISO instant from the injected clock. */
  at: string;
  /** Who caused it: "system", "exporter", "ADBankIN ops", ... */
  actor: string;
  payload: P;
}

export interface AuditEvent<P = unknown> extends AuditEventInput<P> {
  workflowId: string;
  seq: number;
  prevHash: string;
  hash: string;
}

export function hashEvent(e: Omit<AuditEvent, 'hash'>): string {
  return sha256Hex(
    canonicalJson({
      v: CHAIN_VERSION,
      workflowId: e.workflowId,
      seq: e.seq,
      type: e.type,
      at: e.at,
      actor: e.actor,
      payload: e.payload,
      prevHash: e.prevHash,
    }),
  );
}

/** The next event in the chain. `prev` is the current last event, or undefined for the first. */
export function chainEvent<P>(workflowId: string, prev: AuditEvent | undefined, input: AuditEventInput<P>): AuditEvent<P> {
  const base = {
    workflowId,
    seq: prev ? prev.seq + 1 : 0,
    prevHash: prev ? prev.hash : GENESIS_HASH,
    ...input,
  };
  return { ...base, hash: hashEvent(base) };
}

export type ChainVerification =
  | { ok: true; head: string; length: number }
  | { ok: false; brokenAtSeq: number; reason: string };

/** Recompute every hash from genesis. Any edit, deletion or reordering is caught. */
export function verifyChain(events: readonly AuditEvent[]): ChainVerification {
  let prevHash = GENESIS_HASH;
  for (const [i, e] of events.entries()) {
    if (e.seq !== i) return { ok: false, brokenAtSeq: i, reason: `event ${i} has sequence number ${e.seq}` };
    if (e.prevHash !== prevHash) {
      return { ok: false, brokenAtSeq: e.seq, reason: `event ${e.seq} does not link to the event before it` };
    }
    const { hash, ...rest } = e;
    if (hashEvent(rest) !== hash) {
      return { ok: false, brokenAtSeq: e.seq, reason: `event ${e.seq} (${e.type}) was changed after it was recorded` };
    }
    prevHash = hash;
  }
  return { ok: true, head: prevHash, length: events.length };
}

export interface Anchor {
  seq: number;
  headHash: string;
}

export type AnchorVerification =
  | { ok: true; head: string; anchoredSeq: number; unanchoredEvents: number; explanation: string }
  | { ok: false; reason: string; explanation: string };

/**
 * The auditor's Verify button: recompute the chain, then check that the event at the anchored sequence
 * number has exactly the anchored hash. Events after the anchor are reported, not failed.
 */
export function verifyAgainstAnchor(events: readonly AuditEvent[], anchor: Anchor | undefined): AnchorVerification {
  const chain = verifyChain(events);
  if (!chain.ok) {
    return { ok: false, reason: chain.reason, explanation: `Hash chain broken: ${chain.reason}.` };
  }
  if (!anchor) {
    return {
      ok: false,
      reason: 'no anchor on the ledger',
      explanation: 'The hash chain is internally consistent, but no anchor was found on the shared ledger to compare it with.',
    };
  }
  const at = events[anchor.seq];
  if (!at) {
    return {
      ok: false,
      reason: `the ledger anchors event ${anchor.seq}, but the log has only ${events.length} events`,
      explanation: `Events are missing: the ledger anchors event ${anchor.seq}, but the log has only ${events.length}.`,
    };
  }
  if (at.hash !== anchor.headHash) {
    return {
      ok: false,
      reason: `event ${anchor.seq} hash differs from the anchored hash`,
      explanation: `The log was edited after it was anchored: event ${anchor.seq} no longer matches the hash on the ledger.`,
    };
  }
  const unanchored = events.length - 1 - anchor.seq;
  return {
    ok: true,
    head: chain.head,
    anchoredSeq: anchor.seq,
    unanchoredEvents: unanchored,
    explanation:
      `All ${events.length} events recomputed from genesis; event ${anchor.seq} matches the anchor on the shared ledger.` +
      (unanchored > 0 ? ` ${unanchored} later event(s) are not anchored yet.` : ''),
  };
}
