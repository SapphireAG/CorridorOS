import { canonicalJson, err, ok, sha256Hex, type Result } from '@corridor/core';
import {
  CHAINCODE_EVENT,
  decodeResult,
  parseLedgerError,
  toWire,
  type ArgsOf,
  type CommittedTx,
  type ContractFn,
  type InMemoryLedgerOptions,
  type Ledger,
  type LedgerErrorCode,
  type LedgerEvent,
  type Org,
  type ValueOf,
} from '@corridor/ledger';
import type { Context } from 'fabric-contract-api';
import { KeyEndorsementPolicy } from 'fabric-shim';
import { contracts } from './corridor';
import type { StubLike } from './stub-tx';

/**
 * Test harness: the real chaincode classes on a mocked Fabric stub. Not part of the deployed bundle.
 *
 * MockStub behaves like Fabric where it matters for correctness:
 *  - reads return committed state only (no read-your-writes on the stub);
 *  - writes, private writes and validation parameters are pending until the transaction commits;
 *  - a thrown error commits nothing;
 *  - only the last setEvent of a transaction survives.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();

export class MockWorld {
  readonly state = new Map<string, string>();
  /** `${collection}/${key}`, the same layout InMemoryLedger uses, so the two can be compared. */
  readonly priv = new Map<string, string>();
  /** Key-level endorsement policies, as set by setStateValidationParameter. */
  readonly validation = new Map<string, Uint8Array>();
  readonly blocks: CommittedTx[] = [];
  stubReads = 0;

  /** The orgs a key-level policy requires, decoded from the policy bytes the chaincode wrote. */
  policyOrgs(key: string): string[] | undefined {
    const ep = this.validation.get(key);
    return ep ? new KeyEndorsementPolicy(ep).listOrgs().sort() : undefined;
  }
}

export class MockStub implements StubLike {
  readonly puts = new Map<string, string>();
  readonly privPuts = new Map<string, string>();
  readonly params = new Map<string, Uint8Array>();
  event: { name: string; payload: Uint8Array } | undefined;

  constructor(
    private readonly world: MockWorld,
    private readonly txId: string,
    private readonly time: Date,
    private readonly transient: Map<string, Uint8Array>,
  ) {}

  async getState(key: string) {
    this.world.stubReads += 1;
    const v = this.world.state.get(key);
    return v === undefined ? new Uint8Array(0) : enc.encode(v);
  }
  async putState(key: string, value: Uint8Array) {
    if (!key || key.startsWith('\u0000')) throw new Error(`invalid key ${JSON.stringify(key)}`);
    this.puts.set(key, dec.decode(value));
  }
  async *getStateByRange(startKey: string, endKey: string) {
    this.world.stubReads += 1;
    for (const key of [...this.world.state.keys()].sort()) {
      if (key >= startKey && key < endKey) yield { key, value: enc.encode(this.world.state.get(key)!) };
    }
  }
  async getPrivateData(collection: string, key: string) {
    this.world.stubReads += 1;
    const v = this.world.priv.get(`${collection}/${key}`);
    return v === undefined ? new Uint8Array(0) : enc.encode(v);
  }
  async putPrivateData(collection: string, key: string, value: Uint8Array) {
    this.privPuts.set(`${collection}/${key}`, dec.decode(value));
  }
  async setStateValidationParameter(key: string, ep: Uint8Array) {
    this.params.set(key, ep);
  }
  setEvent(name: string, payload: Uint8Array) {
    this.event = { name, payload };
  }
  getTxID() {
    return this.txId;
  }
  getDateTimestamp() {
    return this.time;
  }
  getTransient() {
    return this.transient;
  }
}

type Method = (ctx: Context, ...args: string[]) => Promise<string>;

/**
 * The `Ledger` interface over the chaincode on a MockStub. It routes "Contract:fn" exactly as
 * fabric-contract-api does, sends private inputs through the transient map (toWire), recovers typed
 * errors from the thrown message (parseLedgerError) and decodes JSON results: the same steps the
 * Fabric Gateway client takes against a real network.
 */
export class ChaincodeLedger implements Ledger {
  readonly kind = 'chaincode-mock' as const;
  readonly world = new MockWorld();
  private readonly instances = new Map(contracts.map((C) => {
    const c = new C();
    return [c.getName(), c] as const;
  }));
  private seq = 0;

  constructor(private readonly opts: InMemoryLedgerOptions) {}

  method(fn: ContractFn): { instance: object; method: Method } {
    const [contractName = '', fnName = ''] = fn.split(':');
    const instance = this.instances.get(contractName);
    const method = instance && (instance as unknown as Record<string, Method>)[fnName];
    if (!instance || typeof method !== 'function') throw new Error(`No chaincode function ${fn}`);
    return { instance, method };
  }

  private run<F extends ContractFn>(as: Org, fn: F, args: unknown[], commit: boolean): Promise<Result<ValueOf<F>, LedgerErrorCode>> {
    const wire = toWire(fn, args);
    return this.invoke(as, fn, wire.args, wire.transient, commit, args) as Promise<Result<ValueOf<F>, LedgerErrorCode>>;
  }

  /** Call a chaincode function with raw wire arguments, as an arbitrary (possibly hostile) client could. */
  async invoke(
    as: string,
    fn: ContractFn,
    wireArgs: string[],
    transientMap: Record<string, string> = {},
    commit = true,
    txIdArgs: unknown[] = wireArgs,
  ): Promise<Result<unknown, LedgerErrorCode>> {
    const { instance, method } = this.method(fn);
    // fabric-contract-api checks the argument count against the method's declared parameters.
    if (method.length - 1 !== wireArgs.length) throw new Error(`${fn}: expected ${method.length - 1} parameters, got ${wireArgs.length}`);

    const time = this.opts.clock.now();
    // Same txId scheme as InMemoryLedger, so the two ledgers can be compared value for value.
    const txId = `tx_${sha256Hex(canonicalJson({ n: this.seq, fn, args: txIdArgs, as })).slice(0, 32)}`;
    const transient = new Map(Object.entries(transientMap).map(([k, v]) => [k, enc.encode(v)] as const));
    const stub = new MockStub(this.world, txId, time, transient);
    const ctx = { stub, clientIdentity: { getMSPID: () => as } } as unknown as Context;

    let payload: string;
    try {
      payload = await method.call(instance, ctx, ...wireArgs);
    } catch (e) {
      const parsed = parseLedgerError(e instanceof Error ? e.message : String(e));
      if (!parsed) throw e;
      return err(parsed.code, parsed.message);
    }
    const value = decodeResult<unknown>(payload);
    if (!commit) return ok(value);

    // Endorsement: the submitter's peer, plus every org a key-level policy names for a key being written.
    const endorsers = new Set<string>([as]);
    for (const key of stub.puts.keys()) for (const o of this.world.policyOrgs(key) ?? []) endorsers.add(o);
    const read = (k: string) => stub.puts.get(k) ?? this.world.state.get(k);
    const refusing = this.opts.refuseEndorsement?.(fn, txIdArgs, read);
    if (refusing && endorsers.has(refusing)) {
      return err('ENDORSEMENT_REFUSED', `${refusing}'s peer did not endorse ${fn}; the transaction was never ordered`);
    }

    for (const [k, v] of stub.puts) this.world.state.set(k, v);
    for (const [k, v] of stub.privPuts) this.world.priv.set(k, v);
    for (const [k, v] of stub.params) this.world.validation.set(k, v);
    this.seq += 1;
    const events: LedgerEvent[] = stub.event?.name === CHAINCODE_EVENT ? (JSON.parse(dec.decode(stub.event.payload)) as LedgerEvent[]) : [];
    this.world.blocks.push({
      txId,
      blockNumber: this.world.blocks.length + 1,
      fn,
      submitter: as as Org,
      endorsedBy: [...endorsers].sort() as Org[],
      committedAt: time.toISOString(),
      events,
    });
    return ok(value);
  }

  submit<F extends ContractFn>(as: Org, fn: F, ...args: ArgsOf<F>) {
    return this.run(as, fn, args, true);
  }
  evaluate<F extends ContractFn>(as: Org, fn: F, ...args: ArgsOf<F>) {
    return this.run(as, fn, args, false);
  }
  async committed() {
    return [...this.world.blocks];
  }
}
