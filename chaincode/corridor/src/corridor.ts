import type { Result } from '@corridor/core';
import {
  CONTRACTS,
  ISSUER,
  ORGS,
  PVP_ENDORSERS,
  TERMS_TRANSIENT_KEY,
  encodeResult,
  formatLedgerError,
  type LedgerErrorCode,
  type Org,
  type TxContext,
} from '@corridor/ledger';
import { Context, Contract } from 'fabric-contract-api';
import { KeyEndorsementPolicy } from 'fabric-shim';
import type { ZodType, ZodTypeDef } from 'zod';
import { A, networkConfigJson, pvpTermsJson } from './args';
import { runOnStub, type KeyPolicy, type StubLike } from './stub-tx';

/**
 * The `corridor` chaincode: six fabric-contract-api contracts whose transaction names are exactly the
 * keys of CONTRACTS in @corridor/ledger ("InvoiceRegistry:register", ...). Each method only validates
 * its string arguments and calls the shared contract function, so the rules live in one place.
 *
 * Errors are thrown as "[CORRIDOR:CODE] message": a thrown error means the peer does not endorse, so
 * nothing is ordered or committed. Values are returned as JSON (see encodeResult).
 */

/**
 * State-based endorsement, set when a key is created:
 *  - token balances change only with the issuing bank's endorsement;
 *  - a PvP record changes (execute, cancel) only with ADBankIN, BuyerBankSG and FXProvider all endorsing.
 *    This is how "PvP needs all three" is enforced by the network, not just by the client.
 * Every other key follows the chaincode-level endorsement policy set at deployment.
 */
export const keyPolicy: KeyPolicy = (key) => {
  if (key.startsWith('BAL~tSGD~')) return [ISSUER.tSGD];
  if (key.startsWith('BAL~tINR~')) return [ISSUER.tINR];
  if (key.startsWith('PVP~')) return PVP_ENDORSERS;
  return undefined;
};

export function encodePolicy(orgs: readonly Org[]): Uint8Array {
  const ep = new KeyEndorsementPolicy();
  ep.addOrgs('PEER', ...orgs);
  return ep.getPolicy();
}

class CorridorError extends Error {
  constructor(code: LedgerErrorCode, message: string) {
    super(formatLedgerError(code, message));
  }
}

function arg<T>(schema: ZodType<T, ZodTypeDef, unknown>, value: unknown, name: string): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new CorridorError('INVALID_ARGUMENT', `${name} ${r.error.issues[0]?.message ?? 'is invalid'}`);
  return r.data;
}

function callerOf(ctx: Context): Org {
  const msp = ctx.clientIdentity.getMSPID();
  if (!(ORGS as readonly string[]).includes(msp)) throw new CorridorError('FORBIDDEN', `${msp} is not a corridor network member`);
  return msp as Org;
}

async function exec<A extends unknown[], T>(
  ctx: Context,
  fn: (tx: TxContext, ...args: A) => Result<T, LedgerErrorCode>,
  ...args: A
): Promise<string> {
  const r = await runOnStub(ctx.stub as unknown as StubLike, callerOf(ctx), fn, args, { keyPolicy, encodePolicy });
  if (!r.ok) throw new CorridorError(r.code, r.message);
  return encodeResult(r.value);
}

/** Contract functions, typed through the same table the fake ledger and the client use. */
const C = CONTRACTS;

export class NetworkContract extends Contract {
  constructor() {
    super('Network');
  }
  async init(ctx: Context, configJson: string) {
    const parsed = arg(networkConfigJson, safeJson(configJson, 'configJson'), 'configJson');
    return exec(ctx, C['Network:init'], JSON.stringify(parsed));
  }
  async get(ctx: Context) {
    return exec(ctx, C['Network:get']);
  }
}

export class InvoiceRegistryContract extends Contract {
  constructor() {
    super('InvoiceRegistry');
  }
  async register(ctx: Context, invoiceHash: string, workflowRef: string) {
    return exec(ctx, C['InvoiceRegistry:register'], arg(A.invoiceHash, invoiceHash, 'invoiceHash'), arg(A.workflowRef, workflowRef, 'workflowRef'));
  }
  async setStatus(ctx: Context, invoiceHash: string, status: string) {
    return exec(ctx, C['InvoiceRegistry:setStatus'], arg(A.invoiceHash, invoiceHash, 'invoiceHash'), arg(A.status, status, 'status'));
  }
  async get(ctx: Context, invoiceHash: string) {
    return exec(ctx, C['InvoiceRegistry:get'], arg(A.invoiceHash, invoiceHash, 'invoiceHash'));
  }
}

export class TokenizedDepositContract extends Contract {
  constructor() {
    super('TokenizedDeposit');
  }
  async allowList(ctx: Context, token: string, holder: string, expiresOn: string) {
    return exec(ctx, C['TokenizedDeposit:allowList'], arg(A.token, token, 'token'), arg(A.holder, holder, 'holder'), arg(A.date, expiresOn, 'expiresOn'));
  }
  async mint(ctx: Context, token: string, holder: string, amountMinor: string) {
    return exec(ctx, C['TokenizedDeposit:mint'], arg(A.token, token, 'token'), arg(A.holder, holder, 'holder'), arg(A.amountMinor, amountMinor, 'amountMinor'));
  }
  async burn(ctx: Context, token: string, holder: string, amountMinor: string) {
    return exec(ctx, C['TokenizedDeposit:burn'], arg(A.token, token, 'token'), arg(A.holder, holder, 'holder'), arg(A.amountMinor, amountMinor, 'amountMinor'));
  }
  async transfer(ctx: Context, token: string, from: string, to: string, amountMinor: string) {
    return exec(
      ctx,
      C['TokenizedDeposit:transfer'],
      arg(A.token, token, 'token'),
      arg(A.holder, from, 'from'),
      arg(A.holder, to, 'to'),
      arg(A.amountMinor, amountMinor, 'amountMinor'),
    );
  }
  async balanceOf(ctx: Context, token: string, holder: string) {
    return exec(ctx, C['TokenizedDeposit:balanceOf'], arg(A.token, token, 'token'), arg(A.holder, holder, 'holder'));
  }
  async listAllowList(ctx: Context) {
    return exec(ctx, C['TokenizedDeposit:listAllowList']);
  }
}

export class ComplianceAttestationContract extends Contract {
  constructor() {
    super('ComplianceAttestation');
  }
  async attest(ctx: Context, subject: string, scope: string, attestationHash: string, expiresOn: string) {
    return exec(
      ctx,
      C['ComplianceAttestation:attest'],
      arg(A.subject, subject, 'subject'),
      arg(A.scope, scope, 'scope'),
      arg(A.hash, attestationHash, 'attestationHash'),
      arg(A.date, expiresOn, 'expiresOn'),
    );
  }
  async revoke(ctx: Context, subject: string) {
    return exec(ctx, C['ComplianceAttestation:revoke'], arg(A.subject, subject, 'subject'));
  }
  async isValid(ctx: Context, subject: string, msp: string) {
    return exec(ctx, C['ComplianceAttestation:isValid'], arg(A.subject, subject, 'subject'), arg(A.org, msp, 'msp'));
  }
  async list(ctx: Context) {
    return exec(ctx, C['ComplianceAttestation:list']);
  }
}

export class PvPSettlementContract extends Contract {
  constructor() {
    super('PvPSettlement');
  }
  /**
   * The exact terms (amounts, rate, holders) come in the transient map under "terms", never as an
   * argument: arguments are written into the block for every org to read. See toWire in @corridor/ledger.
   */
  async propose(ctx: Context, settlementId: string, expiresAt: string) {
    const raw = ctx.stub.getTransient().get(TERMS_TRANSIENT_KEY);
    if (!raw || raw.length === 0) {
      throw new CorridorError('INVALID_ARGUMENT', `PvP terms must be sent in the transient map under "${TERMS_TRANSIENT_KEY}"`);
    }
    const termsJson = new TextDecoder().decode(raw);
    arg(pvpTermsJson, safeJson(termsJson, 'terms'), 'terms');
    return exec(ctx, C['PvPSettlement:propose'], arg(A.settlementId, settlementId, 'settlementId'), termsJson, arg(A.expiresAt, expiresAt, 'expiresAt'));
  }
  async execute(ctx: Context, settlementId: string) {
    return exec(ctx, C['PvPSettlement:execute'], arg(A.settlementId, settlementId, 'settlementId'));
  }
  async cancel(ctx: Context, settlementId: string) {
    return exec(ctx, C['PvPSettlement:cancel'], arg(A.settlementId, settlementId, 'settlementId'));
  }
  async get(ctx: Context, settlementId: string) {
    return exec(ctx, C['PvPSettlement:get'], arg(A.settlementId, settlementId, 'settlementId'));
  }
}

export class AuditAnchorContract extends Contract {
  constructor() {
    super('AuditAnchor');
  }
  async anchor(ctx: Context, workflowId: string, seq: string, headHash: string) {
    return exec(ctx, C['AuditAnchor:anchor'], arg(A.workflowId, workflowId, 'workflowId'), arg(A.seq, seq, 'seq'), arg(A.hash, headHash, 'headHash'));
  }
  async latest(ctx: Context, workflowId: string) {
    return exec(ctx, C['AuditAnchor:latest'], arg(A.workflowId, workflowId, 'workflowId'));
  }
}

function safeJson(s: string, name: string): unknown {
  try {
    return JSON.parse(s) as unknown;
  } catch {
    throw new CorridorError('INVALID_ARGUMENT', `${name} is not valid JSON`);
  }
}

/** fabric-chaincode-node loads `contracts` from the package's main module. */
export const contracts = [
  NetworkContract,
  InvoiceRegistryContract,
  TokenizedDepositContract,
  ComplianceAttestationContract,
  PvPSettlementContract,
  AuditAnchorContract,
];
