import { canonicalJson, chainEvent, sha256Hex, type AuditEvent, type AuditEventInput } from '@corridor/core';
import { assertTransition, type WorkflowState } from './states';

export interface StoredEvent extends AuditEvent {
  idempotencyKey: string;
}

/** Idempotency key = workflowId + step + a hash of the step's attempt-independent input. */
export const idempotencyKey = (workflowId: string, step: string, input: unknown): string =>
  sha256Hex(canonicalJson({ workflowId, step, input })).slice(0, 32);

/**
 * Append-only, hash-chained event store. Appending the same idempotency key twice returns the first event
 * and writes nothing. Appends are checked against the state machine.
 */
export interface EventStore {
  readonly kind: 'memory' | 'postgres';
  append(workflowId: string, input: AuditEventInput, key: string): Promise<StoredEvent>;
  /** The event that `append` would write next, without writing it (used to anchor before appending). */
  peekNext(workflowId: string, input: AuditEventInput): Promise<AuditEvent>;
  list(workflowId: string): Promise<StoredEvent[]>;
  findByKey(workflowId: string, key: string): Promise<StoredEvent | undefined>;
  workflowIds(): Promise<string[]>;
  subscribe(workflowId: string, fn: (e: StoredEvent) => void): () => void;
  reset(): Promise<void>;
}

/** In-process pub/sub for the SSE stream; shared by both store implementations. */
export class Subscribers {
  private readonly subs = new Map<string, Set<(e: StoredEvent) => void>>();
  subscribe(wf: string, fn: (e: StoredEvent) => void) {
    const set = this.subs.get(wf) ?? new Set();
    set.add(fn);
    this.subs.set(wf, set);
    return () => void set.delete(fn);
  }
  publish(e: StoredEvent) {
    for (const fn of this.subs.get(e.workflowId) ?? []) fn(e);
  }
}

export class MemoryEventStore implements EventStore {
  readonly kind = 'memory' as const;
  private readonly logs = new Map<string, StoredEvent[]>();
  private readonly subs = new Subscribers();

  async append(workflowId: string, input: AuditEventInput, key: string): Promise<StoredEvent> {
    const log = this.logs.get(workflowId) ?? [];
    const existing = log.find((e) => e.idempotencyKey === key);
    if (existing) return existing;
    const prev = log.at(-1);
    assertTransition((prev?.type as WorkflowState | undefined) ?? 'START', input.type);
    const e: StoredEvent = { ...chainEvent(workflowId, prev, input), idempotencyKey: key };
    this.logs.set(workflowId, [...log, e]);
    this.subs.publish(e);
    return e;
  }

  async peekNext(workflowId: string, input: AuditEventInput) {
    return chainEvent(workflowId, this.logs.get(workflowId)?.at(-1), input);
  }

  async list(workflowId: string) {
    return [...(this.logs.get(workflowId) ?? [])];
  }

  async findByKey(workflowId: string, key: string) {
    return this.logs.get(workflowId)?.find((e) => e.idempotencyKey === key);
  }

  async workflowIds() {
    return [...this.logs.keys()];
  }

  subscribe(workflowId: string, fn: (e: StoredEvent) => void) {
    return this.subs.subscribe(workflowId, fn);
  }

  async reset() {
    this.logs.clear();
  }

  /** Test hook: simulate an insider editing a stored event. */
  tamper(workflowId: string, seq: number, edit: (e: StoredEvent) => StoredEvent) {
    const log = this.logs.get(workflowId);
    if (log?.[seq]) log[seq] = edit(log[seq]);
  }
}
