import type { LedgerEvent, Org } from './types';

/**
 * The slice of a Fabric transaction context the contracts use. The in-memory ledger implements it over a
 * Map; the chaincode (phase 7) implements it over `ctx.stub`, so both run the same contract code.
 *
 * Writes are buffered: reads see this transaction's own writes, and nothing reaches the world state unless
 * the whole transaction succeeds. That gives the same all-or-nothing behaviour as a Fabric read-write set.
 */
export interface TxContext {
  /** MSP id of the submitting client (ctx.clientIdentity.getMSPID()). */
  readonly caller: Org;
  /** Transaction timestamp (ctx.stub.getTxTimestamp()), never the wall clock. */
  readonly time: Date;
  readonly txId: string;
  get(key: string): string | undefined;
  put(key: string, value: string): void;
  /** Keys starting with `prefix`, in key order (getStateByRange). */
  range(prefix: string): Array<[string, string]>;
  /** Private data collection read and write (getPrivateData / putPrivateData). */
  getPrivate(collection: string, key: string): string | undefined;
  putPrivate(collection: string, key: string, value: string): void;
  emit(name: string, payload: Record<string, unknown>): void;
}

export const getJson = <T>(tx: TxContext, key: string): T | undefined => {
  const v = tx.get(key);
  return v === undefined ? undefined : (JSON.parse(v) as T);
};
export const putJson = (tx: TxContext, key: string, value: unknown): void => tx.put(key, JSON.stringify(value));

export class BufferedTx implements TxContext {
  readonly writes = new Map<string, string>();
  readonly privateWrites = new Map<string, string>();
  readonly events: LedgerEvent[] = [];

  constructor(
    private readonly world: ReadonlyMap<string, string>,
    private readonly privateWorld: ReadonlyMap<string, string>,
    readonly caller: Org,
    readonly time: Date,
    readonly txId: string,
  ) {}

  get(key: string) {
    return this.writes.get(key) ?? this.world.get(key);
  }
  put(key: string, value: string) {
    this.writes.set(key, value);
  }
  range(prefix: string) {
    const merged = new Map(this.world);
    for (const [k, v] of this.writes) merged.set(k, v);
    return [...merged.entries()].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  }
  getPrivate(collection: string, key: string) {
    const k = `${collection}/${key}`;
    return this.privateWrites.get(k) ?? this.privateWorld.get(k);
  }
  putPrivate(collection: string, key: string, value: string) {
    this.privateWrites.set(`${collection}/${key}`, value);
  }
  emit(name: string, payload: Record<string, unknown>) {
    this.events.push({ name, payload });
  }
}
