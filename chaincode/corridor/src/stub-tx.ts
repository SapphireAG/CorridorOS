import type { Result } from '@corridor/core';
import { CHAINCODE_EVENT, type LedgerErrorCode, type LedgerEvent, type Org, type TxContext } from '@corridor/ledger';

/**
 * Runs a contract from @corridor/ledger on a Fabric peer.
 *
 * The contracts are synchronous pure functions over a TxContext, so the fake ledger and the chaincode run
 * the same code. Fabric's state API is asynchronous. We bridge the two by read-through with replay:
 *
 *  1. Run the contract against a cache of keys already read from the stub.
 *  2. If it asks for a key that is not cached yet, stop, fetch that key (or range) from the stub, and run
 *     the contract again from the start with a fresh write buffer.
 *  3. When a run completes, it has seen exactly the state a synchronous run would have seen. Only then
 *     are its writes, private writes and events handed to the stub.
 *
 * This is safe because contracts are deterministic: no clock, no randomness, no I/O. A replay that reads
 * the same values takes the same path. Every endorsing peer does the same, so read-write sets match.
 * Contracts read a handful of keys, so the replays cost little.
 *
 * It also gives contracts read-your-writes inside one transaction, which Fabric's stub does not provide.
 */

/** The parts of fabric-shim's ChaincodeStub we use. The real stub satisfies it; tests use a mock. */
export interface StubLike {
  getState(key: string): Promise<Uint8Array>;
  putState(key: string, value: Uint8Array): Promise<void>;
  getStateByRange(startKey: string, endKey: string): AsyncIterable<{ key: string; value: Uint8Array }>;
  getPrivateData(collection: string, key: string): Promise<Uint8Array>;
  putPrivateData(collection: string, key: string, value: Uint8Array): Promise<void>;
  setStateValidationParameter(key: string, ep: Uint8Array): Promise<void>;
  setEvent(name: string, payload: Uint8Array): void;
  getTxID(): string;
  getDateTimestamp(): Date;
}

/** Which orgs must endorse future writes to a newly created key (state-based endorsement). */
export type KeyPolicy = (key: string) => readonly Org[] | undefined;

export interface RunOptions {
  keyPolicy?: KeyPolicy;
  /** Encodes a list of orgs as a Fabric endorsement policy. Injected so tests need no protobuf. */
  encodePolicy?: (orgs: readonly Org[]) => Uint8Array;
}

/** Thrown inside a run when the contract reads something not yet fetched. Never escapes runOnStub. */
class CacheMiss {
  constructor(
    readonly kind: 'state' | 'range' | 'private',
    readonly key: string,
    readonly collection = '',
  ) {}
}

interface ReadCache {
  /** null means the key was read and does not exist. */
  state: Map<string, string | null>;
  ranges: Map<string, Array<[string, string]>>;
  priv: Map<string, string | null>;
}

const enc = new TextEncoder();
const dec = new TextDecoder();
const text = (b: Uint8Array): string | null => (b && b.length > 0 ? dec.decode(b) : null);
/** Highest code point in the Basic Multilingual Plane: every corridor key with the prefix sorts below it. */
const RANGE_END = '￿';
const MAX_REPLAYS = 256;

class ReplayTx implements TxContext {
  readonly writes = new Map<string, string>();
  readonly privateWrites = new Map<string, { collection: string; key: string; value: string }>();
  readonly events: LedgerEvent[] = [];

  constructor(
    private readonly cache: ReadCache,
    readonly caller: Org,
    readonly time: Date,
    readonly txId: string,
  ) {}

  get(key: string): string | undefined {
    if (this.writes.has(key)) return this.writes.get(key);
    if (!this.cache.state.has(key)) throw new CacheMiss('state', key);
    return this.cache.state.get(key) ?? undefined;
  }

  put(key: string, value: string): void {
    this.writes.set(key, value);
  }

  range(prefix: string): Array<[string, string]> {
    const base = this.cache.ranges.get(prefix);
    if (!base) throw new CacheMiss('range', prefix);
    const merged = new Map(base);
    for (const [k, v] of this.writes) if (k.startsWith(prefix)) merged.set(k, v);
    return [...merged.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  }

  getPrivate(collection: string, key: string): string | undefined {
    const id = `${collection}/${key}`;
    const own = this.privateWrites.get(id);
    if (own) return own.value;
    if (!this.cache.priv.has(id)) throw new CacheMiss('private', key, collection);
    return this.cache.priv.get(id) ?? undefined;
  }

  putPrivate(collection: string, key: string, value: string): void {
    this.privateWrites.set(`${collection}/${key}`, { collection, key, value });
  }

  emit(name: string, payload: Record<string, unknown>): void {
    this.events.push({ name, payload });
  }
}

async function fetchMiss(stub: StubLike, cache: ReadCache, miss: CacheMiss): Promise<void> {
  if (miss.kind === 'state') {
    cache.state.set(miss.key, text(await stub.getState(miss.key)));
  } else if (miss.kind === 'private') {
    cache.priv.set(`${miss.collection}/${miss.key}`, text(await stub.getPrivateData(miss.collection, miss.key)));
  } else {
    const rows: Array<[string, string]> = [];
    for await (const kv of stub.getStateByRange(miss.key, miss.key + RANGE_END)) rows.push([kv.key, dec.decode(kv.value)]);
    cache.ranges.set(miss.key, rows);
  }
}

export async function runOnStub<A extends unknown[], T>(
  stub: StubLike,
  caller: Org,
  contract: (tx: TxContext, ...args: A) => Result<T, LedgerErrorCode>,
  args: A,
  opts: RunOptions = {},
): Promise<Result<T, LedgerErrorCode>> {
  const cache: ReadCache = { state: new Map(), ranges: new Map(), priv: new Map() };
  const time = stub.getDateTimestamp();
  const txId = stub.getTxID();

  for (let attempt = 0; attempt < MAX_REPLAYS; attempt++) {
    const tx = new ReplayTx(cache, caller, time, txId);
    let result: Result<T, LedgerErrorCode>;
    try {
      result = contract(tx, ...args);
    } catch (e) {
      if (e instanceof CacheMiss) {
        await fetchMiss(stub, cache, e);
        continue;
      }
      throw e;
    }
    // A failed contract writes nothing: the buffer is dropped and the caller throws, so the peer
    // returns an error instead of an endorsement.
    if (!result.ok) return result;
    await flush(stub, cache, tx, opts);
    return result;
  }
  throw new Error(`Contract read more than ${MAX_REPLAYS} distinct keys or ranges`);
}

async function flush(stub: StubLike, cache: ReadCache, tx: ReplayTx, opts: RunOptions): Promise<void> {
  for (const [key, value] of tx.writes) {
    await stub.putState(key, enc.encode(value));
    const orgs = opts.keyPolicy?.(key);
    if (orgs && opts.encodePolicy) {
      // Only on creation: an existing key keeps the policy it was given, and every endorser sees the
      // same "is new" answer because it comes from the same read.
      if (!cache.state.has(key)) cache.state.set(key, text(await stub.getState(key)));
      if (cache.state.get(key) === null) await stub.setStateValidationParameter(key, opts.encodePolicy(orgs));
    }
  }
  for (const { collection, key, value } of tx.privateWrites.values()) {
    await stub.putPrivateData(collection, key, enc.encode(value));
  }
  if (tx.events.length > 0) stub.setEvent(CHAINCODE_EVENT, enc.encode(JSON.stringify(tx.events)));
}
