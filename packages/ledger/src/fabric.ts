import { readdirSync, readFileSync } from 'node:fs';
import { createPrivateKey } from 'node:crypto';
import { join } from 'node:path';
import * as grpc from '@grpc/grpc-js';
import { connect, signers, type Gateway, type Network } from '@hyperledger/fabric-gateway';
import { common, msp, peer } from '@hyperledger/fabric-protos';
import { err, ok, type Clock, type Result } from '@corridor/core';
import type { ArgsOf, ContractFn, ValueOf } from './contracts';
import type { InMemoryLedgerOptions, Ledger } from './ledger';
import { ORGS, PVP_ENDORSERS, type CommittedTx, type LedgerErrorCode, type LedgerEvent, type Org } from './types';
import { CHAINCODE_EVENT, decodeResult, parseLedgerError, toWire } from './wire';

/**
 * The Ledger interface over a real DRUNIX (Hyperledger Fabric 2.5) network, through the Fabric Gateway.
 * Selected with LEDGER=drunix. Each organisation acts through its own client identity on its own peer.
 *
 * Two places where a real network differs from the in-memory fake, handled here:
 *  - Time. The network stamps transactions with real time; the demo runs on a fixed clock. A PvP deadline
 *    computed on the demo clock is translated to the same distance from real time before it is proposed.
 *  - Fault injection (scenario d). When the injected fault says an org's peer refuses, the PvP is endorsed
 *    by the other banks only and submitted. The network itself then rejects it at validation, because the
 *    chaincode's key-level policy on the PvP record needs all three banks. Nothing is written.
 */

export interface FabricOrg {
  msp: Org;
  /** host:port of the org's own peer, as reachable from this process. */
  peerEndpoint: string;
  /** The peer's TLS hostname (certificate name). */
  peerHost: string;
  tlsCaCert: Buffer;
  certificate: Buffer;
  privateKeyPem: Buffer;
}

export interface FabricLedgerOptions extends InMemoryLedgerOptions {
  orgs: Record<Org, FabricOrg>;
  channel?: string;
  chaincode?: string;
  /** Real time, for translating demo-clock deadlines. Defaults to the system clock. */
  wallClock?: Clock;
}

/** Connection details for the local network started by `pnpm network:up` (network/organizations). */
export function localNetwork(networkDir: string): Record<Org, FabricOrg> {
  const ports: Record<Org, number> = { ADBankINMSP: 7051, BuyerBankSGMSP: 8051, FXProviderMSP: 9051, AuditorMSP: 10051 };
  const out = {} as Record<Org, FabricOrg>;
  for (const msp of ORGS) {
    const dom = `${msp.replace(/MSP$/, '').toLowerCase()}.corridor`;
    const base = join(networkDir, 'organizations/peerOrganizations', dom);
    const user = join(base, `users/User1@${dom}/msp`);
    const keyDir = join(user, 'keystore');
    out[msp] = {
      msp,
      peerEndpoint: `localhost:${ports[msp]}`,
      peerHost: `peer0.${dom}`,
      tlsCaCert: readFileSync(join(base, `tlsca/tlsca.${dom}-cert.pem`)),
      certificate: readFileSync(join(user, `signcerts/User1@${dom}-cert.pem`)),
      privateKeyPem: readFileSync(join(keyDir, readdirSync(keyDir)[0]!)),
    };
  }
  return out;
}

const utf8 = new TextDecoder();
const VALID = peer.TxValidationCode.VALID;
const CODE_NAMES = Object.fromEntries(Object.entries(peer.TxValidationCode).map(([k, v]) => [v, k])) as Record<number, string>;

interface Conn {
  client: grpc.Client;
  gateway: Gateway;
  network: Network;
}

export class FabricLedger implements Ledger {
  readonly kind = 'drunix' as const;
  private readonly conns = new Map<Org, Conn>();
  private readonly blocks: CommittedTx[] = [];
  /** Transactions the network ordered but marked invalid (for example, a missing endorsement). */
  readonly rejected: Array<{ txId: string; fn: string; code: string; blockNumber: number }> = [];
  private processedBlock = -1n;
  private waiters: Array<{ block: bigint; resolve: () => void }> = [];
  private readonly closeListener: () => void;
  private readonly channel: string;
  private readonly chaincode: string;

  private opts: FabricLedgerOptions;

  private constructor(opts: FabricLedgerOptions) {
    this.opts = opts;
    this.channel = opts.channel ?? 'corridor';
    this.chaincode = opts.chaincode ?? 'corridor';
    for (const msp of ORGS) {
      const o = opts.orgs[msp];
      const client = new grpc.Client(o.peerEndpoint, grpc.credentials.createSsl(o.tlsCaCert), {
        'grpc.ssl_target_name_override': o.peerHost,
      });
      const gateway = connect({
        client,
        identity: { mspId: msp, credentials: o.certificate },
        signer: signers.newPrivateKeySigner(createPrivateKey(o.privateKeyPem)),
        evaluateOptions: () => ({ deadline: Date.now() + 15_000 }),
        endorseOptions: () => ({ deadline: Date.now() + 60_000 }),
        submitOptions: () => ({ deadline: Date.now() + 15_000 }),
        commitStatusOptions: () => ({ deadline: Date.now() + 120_000 }),
      });
      this.conns.set(msp, { client, gateway, network: gateway.getNetwork(this.channel) });
    }
    this.closeListener = this.listen();
  }

  /** Connect and check the chaincode answers (Network:get returns a value or NOT_CONFIGURED). */
  static async connect(opts: FabricLedgerOptions): Promise<FabricLedger> {
    const ledger = new FabricLedger(opts);
    const probe = await ledger.evaluate('AuditorMSP', 'Network:get');
    if (!probe.ok && probe.code !== 'NOT_CONFIGURED') {
      ledger.close();
      throw new Error(`DRUNIX network not reachable: ${probe.code} ${probe.message}. Run \`pnpm network:up\` first.`);
    }
    return ledger;
  }

  /** Swap the demo clock and fault injection when the demo is reset; the connections are kept. */
  configure(o: InMemoryLedgerOptions): void {
    this.opts = { ...this.opts, clock: o.clock, refuseEndorsement: o.refuseEndorsement };
  }

  close(): void {
    this.closeListener();
    for (const c of this.conns.values()) {
      c.gateway.close();
      c.client.close();
    }
  }

  private conn(as: Org): Conn {
    const c = this.conns.get(as);
    if (!c) throw new Error(`No identity for ${as}`);
    return c;
  }

  async submit<F extends ContractFn>(as: Org, fn: F, ...args: ArgsOf<F>): Promise<Result<ValueOf<F>, LedgerErrorCode>> {
    const callArgs = this.translateDeadlines(fn, [...args]);
    const wire = toWire(fn, callArgs);
    const refusing = await this.injectedRefusal(as, fn, callArgs);
    const endorsingOrganizations = refusing ? PVP_ENDORSERS.filter((o) => o !== refusing) : undefined;
    const contract = this.conn(as).network.getContract(this.chaincode);
    try {
      const proposal = contract.newProposal(fn, {
        arguments: wire.args,
        transientData: wire.transient,
        ...(endorsingOrganizations ? { endorsingOrganizations: [...endorsingOrganizations] } : {}),
      });
      const tx = await proposal.endorse();
      const commit = await tx.submit();
      const status = await commit.getStatus();
      await this.caughtUp(status.blockNumber);
      if (!status.successful) {
        const code = CODE_NAMES[status.code] ?? String(status.code);
        if (code === 'ENDORSEMENT_POLICY_FAILURE') {
          return err(
            'ENDORSEMENT_REFUSED',
            `${refusing ?? 'A required org'}'s peer did not endorse ${fn}; the network invalidated the transaction (${code}) and nothing was written`,
          );
        }
        return err('LEDGER_UNAVAILABLE', `${fn} was not committed: ${code}`);
      }
      return ok(decodeResult<ValueOf<F>>(utf8.decode(tx.getResult())));
    } catch (e) {
      return this.mapError(e);
    }
  }

  async evaluate<F extends ContractFn>(as: Org, fn: F, ...args: ArgsOf<F>): Promise<Result<ValueOf<F>, LedgerErrorCode>> {
    const wire = toWire(fn, args);
    try {
      const bytes = await this.conn(as).network.getContract(this.chaincode).evaluate(fn, { arguments: wire.args, transientData: wire.transient });
      return ok(decodeResult<ValueOf<F>>(utf8.decode(bytes)));
    } catch (e) {
      return this.mapError(e);
    }
  }

  async committed(): Promise<CommittedTx[]> {
    return [...this.blocks];
  }

  private mapError(e: unknown): Result<never, LedgerErrorCode> {
    const g = e as { message?: string; code?: number; details?: Array<{ message: string; mspId: string }> };
    const text = [g.message ?? String(e), ...(g.details ?? []).map((d) => d.message)].join('\n');
    const parsed = parseLedgerError(text);
    if (parsed) return err(parsed.code, parsed.message);
    if (g.code === grpc.status.UNAVAILABLE || g.code === grpc.status.DEADLINE_EXCEEDED) {
      return err('LEDGER_UNAVAILABLE', `The DRUNIX network is not reachable: ${g.message ?? ''}`);
    }
    return err('LEDGER_UNAVAILABLE', `Ledger call failed: ${text.slice(0, 300)}`);
  }

  /** The PvP deadline is on the demo clock; the network checks it against real transaction time. */
  private translateDeadlines(fn: ContractFn, args: unknown[]): unknown[] {
    if (fn !== 'PvPSettlement:propose') return args;
    const demoNow = this.opts.clock.now().getTime();
    const realNow = (this.opts.wallClock ?? { now: () => new Date() }).now().getTime();
    const expiresAt = new Date(realNow + (Date.parse(String(args[2])) - demoNow)).toISOString();
    return [args[0], args[1], expiresAt];
  }

  /** Scenario fault injection, as in InMemoryLedger. The hook may read the settlement's PvP record. */
  private async injectedRefusal(as: Org, fn: ContractFn, args: unknown[]): Promise<Org | undefined> {
    if (!this.opts.refuseEndorsement) return undefined;
    const known = new Map<string, string>();
    if (fn === 'PvPSettlement:execute') {
      const rec = await this.evaluate(as, 'PvPSettlement:get', String(args[0]));
      if (rec.ok) known.set(`PVP~${String(args[0])}`, JSON.stringify(rec.value));
    }
    return this.opts.refuseEndorsement(fn, args, (k) => known.get(k));
  }

  /** Follow the channel's blocks from the Auditor's peer and keep the corridor transactions. */
  private listen(): () => void {
    let stopped = false;
    let close: (() => void) | undefined;
    const run = async () => {
      while (!stopped) {
        try {
          const events = await this.conn('AuditorMSP').network.getBlockEvents({ startBlock: this.processedBlock + 1n });
          close = () => events.close();
          for await (const block of events) {
            this.record(block);
            if (stopped) break;
          }
        } catch {
          if (!stopped) await new Promise((r) => setTimeout(r, 1000));
        }
      }
    };
    void run();
    return () => {
      stopped = true;
      close?.();
    };
  }

  private record(block: common.Block): void {
    const number = BigInt(block.getHeader()?.getNumber() ?? 0);
    const filter = block.getMetadata()?.getMetadataList_asU8()[common.BlockMetadataIndex.TRANSACTIONS_FILTER] ?? new Uint8Array();
    block
      .getData()
      ?.getDataList_asU8()
      .forEach((envBytes, i) => {
        const tx = decodeTransaction(envBytes);
        if (!tx || tx.chaincode !== this.chaincode) return;
        const code = filter[i] ?? VALID;
        if (code !== VALID) {
          this.rejected.push({ txId: tx.txId, fn: tx.fn, code: CODE_NAMES[code] ?? String(code), blockNumber: Number(number) });
          return;
        }
        this.blocks.push({
          txId: tx.txId,
          blockNumber: Number(number),
          fn: tx.fn,
          submitter: tx.submitter as Org,
          endorsedBy: [...new Set(tx.endorsers)].sort() as Org[],
          committedAt: tx.timestamp,
          events: tx.events,
        });
      });
    this.processedBlock = number;
    this.waiters = this.waiters.filter((w) => (w.block <= number ? (w.resolve(), false) : true));
  }

  /** Wait until the block listener has seen a block, so committed() includes the transaction just made. */
  private caughtUp(block: bigint): Promise<void> {
    if (this.processedBlock >= block) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, 10_000);
      this.waiters.push({ block, resolve: () => (clearTimeout(timer), resolve()) });
    });
  }
}

interface DecodedTx {
  txId: string;
  chaincode: string;
  fn: string;
  submitter: string;
  endorsers: string[];
  timestamp: string;
  events: LedgerEvent[];
}

/** Read one endorser transaction out of a block: who submitted, who endorsed, which function, which events. */
export function decodeTransaction(envBytes: Uint8Array): DecodedTx | undefined {
  const payload = common.Payload.deserializeBinary(common.Envelope.deserializeBinary(envBytes).getPayload_asU8());
  const header = payload.getHeader();
  if (!header) return undefined;
  const ch = common.ChannelHeader.deserializeBinary(header.getChannelHeader_asU8());
  if (ch.getType() !== common.HeaderType.ENDORSER_TRANSACTION) return undefined;
  const creator = msp.SerializedIdentity.deserializeBinary(common.SignatureHeader.deserializeBinary(header.getSignatureHeader_asU8()).getCreator_asU8());

  const action = peer.Transaction.deserializeBinary(payload.getData_asU8()).getActionsList()[0];
  if (!action) return undefined;
  const cap = peer.ChaincodeActionPayload.deserializeBinary(action.getPayload_asU8());
  const spec = peer.ChaincodeInvocationSpec.deserializeBinary(
    peer.ChaincodeProposalPayload.deserializeBinary(cap.getChaincodeProposalPayload_asU8()).getInput_asU8(),
  ).getChaincodeSpec();
  const fnBytes = spec?.getInput()?.getArgsList_asU8()[0];
  const endorsed = cap.getAction();
  const ccAction = endorsed
    ? peer.ChaincodeAction.deserializeBinary(peer.ProposalResponsePayload.deserializeBinary(endorsed.getProposalResponsePayload_asU8()).getExtension_asU8())
    : undefined;
  const ev = ccAction && ccAction.getEvents_asU8().length > 0 ? peer.ChaincodeEvent.deserializeBinary(ccAction.getEvents_asU8()) : undefined;

  return {
    txId: ch.getTxId(),
    chaincode: spec?.getChaincodeId()?.getName() ?? '',
    fn: fnBytes ? utf8.decode(fnBytes) : '',
    submitter: creator.getMspid(),
    endorsers: (endorsed?.getEndorsementsList() ?? []).map((e) => msp.SerializedIdentity.deserializeBinary(e.getEndorser_asU8()).getMspid()),
    timestamp: ch.getTimestamp()?.toDate().toISOString() ?? '',
    events: ev?.getEventName() === CHAINCODE_EVENT ? (JSON.parse(utf8.decode(ev.getPayload_asU8())) as LedgerEvent[]) : [],
  };
}
