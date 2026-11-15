import { canonicalJson, err, sha256Hex, type Clock, type Result } from '@corridor/core';
import { CONTRACTS, type ArgsOf, type ContractFn, type ValueOf } from './contracts';
import { BufferedTx } from './state';
import { ISSUER, PVP_ENDORSERS, type CommittedTx, type LedgerErrorCode, type Org, type Token } from './types';

/**
 * What the orchestrator needs from a ledger. Two implementations share it:
 *  - InMemoryLedger (LEDGER=fake): runs the contract functions in process. Default for tests and demo.
 *  - FabricLedger (LEDGER=drunix, phase 8): the same function names through @hyperledger/fabric-gateway.
 */
export interface Ledger {
  /** fake: in-memory; chaincode-mock: the real chaincode on a mocked stub (tests); drunix: a real network. */
  readonly kind: 'fake' | 'chaincode-mock' | 'drunix';
  /** Endorse, order and commit. The value is returned only once the transaction is final. */
  submit<F extends ContractFn>(as: Org, fn: F, ...args: ArgsOf<F>): Promise<Result<ValueOf<F>, LedgerErrorCode>>;
  /** Query one org's peer. Nothing is written. */
  evaluate<F extends ContractFn>(as: Org, fn: F, ...args: ArgsOf<F>): Promise<Result<ValueOf<F>, LedgerErrorCode>>;
  /** Committed transactions, oldest first (from block events on a real network). */
  committed(): Promise<CommittedTx[]>;
}

export interface InMemoryLedgerOptions {
  clock: Clock;
  /**
   * Fault injection: return an org to make that org's peer refuse to endorse this call.
   * Models scenario d: a PvP fails before finality, and nothing is committed.
   */
  refuseEndorsement?: (fn: ContractFn, args: readonly unknown[], read: (key: string) => string | undefined) => Org | undefined;
}

type AnyContract = (tx: BufferedTx, ...args: unknown[]) => Result<unknown, LedgerErrorCode>;

function endorsersFor(fn: ContractFn, caller: Org, args: readonly unknown[]): Org[] {
  if (fn === 'PvPSettlement:execute') return [...PVP_ENDORSERS];
  if (fn.startsWith('TokenizedDeposit:')) return [ISSUER[args[0] as Token]];
  return [caller];
}

export class InMemoryLedger implements Ledger {
  readonly kind = 'fake' as const;
  private readonly world = new Map<string, string>();
  private readonly privateWorld = new Map<string, string>();
  private readonly blocks: CommittedTx[] = [];
  private seq = 0;
  available = true;

  constructor(private readonly opts: InMemoryLedgerOptions) {}

  private run<F extends ContractFn>(as: Org, fn: F, args: unknown[], commit: boolean): Result<ValueOf<F>, LedgerErrorCode> {
    if (!this.available) return err('LEDGER_UNAVAILABLE', 'The ledger network is not reachable');
    const time = this.opts.clock.now();
    const txId = `tx_${sha256Hex(canonicalJson({ n: this.seq, fn, args, as })).slice(0, 32)}`;
    const tx = new BufferedTx(this.world, this.privateWorld, as, time, txId);
    const r = (CONTRACTS[fn] as unknown as AnyContract)(tx, ...args) as Result<ValueOf<F>, LedgerErrorCode>;
    if (!r.ok || !commit) return r;

    const endorsers = endorsersFor(fn, as, args);
    const refusing = this.opts.refuseEndorsement?.(fn, args, (k) => tx.get(k));
    if (refusing && endorsers.includes(refusing)) {
      return err('ENDORSEMENT_REFUSED', `${refusing}'s peer did not endorse ${fn}; the transaction was never ordered`);
    }

    // Commit: the whole write set, or (on any error above) nothing.
    for (const [k, v] of tx.writes) this.world.set(k, v);
    for (const [k, v] of tx.privateWrites) this.privateWorld.set(k, v);
    this.seq += 1;
    this.blocks.push({
      txId,
      blockNumber: this.blocks.length + 1,
      fn,
      submitter: as,
      endorsedBy: endorsers,
      committedAt: time.toISOString(),
      events: tx.events,
    });
    return r;
  }

  async submit<F extends ContractFn>(as: Org, fn: F, ...args: ArgsOf<F>) {
    return this.run(as, fn, args, true);
  }

  async evaluate<F extends ContractFn>(as: Org, fn: F, ...args: ArgsOf<F>) {
    return this.run(as, fn, args, false);
  }

  async committed() {
    return [...this.blocks];
  }
}
