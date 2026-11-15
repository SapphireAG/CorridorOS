import { chainEvent, type AuditEvent, type AuditEventInput } from '@corridor/core';
import pg from 'pg';
import { assertTransition, type WorkflowState } from './states';
import { Subscribers, type EventStore, type StoredEvent } from './store';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS workflow_events (
  workflow_id      text    NOT NULL,
  seq              integer NOT NULL,
  type             text    NOT NULL,
  at               text    NOT NULL,
  actor            text    NOT NULL,
  payload          jsonb   NOT NULL,
  prev_hash        text    NOT NULL,
  hash             text    NOT NULL,
  idempotency_key  text    NOT NULL,
  PRIMARY KEY (workflow_id, seq),
  UNIQUE (workflow_id, idempotency_key)
);`;

/** bigint is written as a decimal string; canonicalJson hashes both the same way, so hashes survive the trip. */
const toJson = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x));

interface Row {
  workflow_id: string;
  seq: number;
  type: string;
  at: string;
  actor: string;
  payload: unknown;
  prev_hash: string;
  hash: string;
  idempotency_key: string;
}

const fromRow = (r: Row): StoredEvent => ({
  workflowId: r.workflow_id,
  seq: r.seq,
  type: r.type,
  at: r.at,
  actor: r.actor,
  payload: r.payload,
  prevHash: r.prev_hash,
  hash: r.hash,
  idempotencyKey: r.idempotency_key,
});

/** Events in PostgreSQL (docker compose up -d postgres; DATABASE_URL=...). Append-only; never updated. */
export class PgEventStore implements EventStore {
  readonly kind = 'postgres' as const;
  private readonly subs = new Subscribers();

  private constructor(private readonly pool: pg.Pool) {}

  static async connect(url: string): Promise<PgEventStore> {
    const pool = new pg.Pool({ connectionString: url, max: 5 });
    await pool.query(SCHEMA);
    return new PgEventStore(pool);
  }

  async append(workflowId: string, input: AuditEventInput, key: string): Promise<StoredEvent> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Serialise appends per workflow so seq and prevHash are always consistent.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [workflowId]);
      const dup = await client.query<Row>('SELECT * FROM workflow_events WHERE workflow_id = $1 AND idempotency_key = $2', [workflowId, key]);
      if (dup.rows[0]) {
        await client.query('COMMIT');
        return fromRow(dup.rows[0]);
      }
      const last = await client.query<Row>('SELECT * FROM workflow_events WHERE workflow_id = $1 ORDER BY seq DESC LIMIT 1', [workflowId]);
      const prev = last.rows[0] ? fromRow(last.rows[0]) : undefined;
      assertTransition((prev?.type as WorkflowState | undefined) ?? 'START', input.type);
      const e: StoredEvent = { ...chainEvent(workflowId, prev, input), idempotencyKey: key };
      await client.query(
        `INSERT INTO workflow_events (workflow_id, seq, type, at, actor, payload, prev_hash, hash, idempotency_key)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)`,
        [e.workflowId, e.seq, e.type, e.at, e.actor, toJson(e.payload), e.prevHash, e.hash, key],
      );
      await client.query('COMMIT');
      this.subs.publish(e);
      return e;
    } catch (x) {
      await client.query('ROLLBACK');
      throw x;
    } finally {
      client.release();
    }
  }

  async peekNext(workflowId: string, input: AuditEventInput): Promise<AuditEvent> {
    const last = await this.pool.query<Row>('SELECT * FROM workflow_events WHERE workflow_id = $1 ORDER BY seq DESC LIMIT 1', [workflowId]);
    return chainEvent(workflowId, last.rows[0] ? fromRow(last.rows[0]) : undefined, input);
  }

  async list(workflowId: string) {
    const r = await this.pool.query<Row>('SELECT * FROM workflow_events WHERE workflow_id = $1 ORDER BY seq', [workflowId]);
    return r.rows.map(fromRow);
  }

  async findByKey(workflowId: string, key: string) {
    const r = await this.pool.query<Row>('SELECT * FROM workflow_events WHERE workflow_id = $1 AND idempotency_key = $2', [workflowId, key]);
    return r.rows[0] ? fromRow(r.rows[0]) : undefined;
  }

  async workflowIds() {
    const r = await this.pool.query<{ workflow_id: string }>('SELECT DISTINCT workflow_id FROM workflow_events ORDER BY workflow_id');
    return r.rows.map((x) => x.workflow_id);
  }

  subscribe(workflowId: string, fn: (e: StoredEvent) => void) {
    return this.subs.subscribe(workflowId, fn);
  }

  async reset() {
    await this.pool.query('TRUNCATE workflow_events');
  }

  async close() {
    await this.pool.end();
  }
}
