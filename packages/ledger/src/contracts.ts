import { canonicalJson, err, ok, sha256Hex, type Result } from '@corridor/core';
import { getJson, putJson, type TxContext } from './state';
import {
  INVOICE_STATUS_ORDER,
  ISSUER,
  ORGS,
  type AllowListEntry,
  type AnchorRecord,
  type Attestation,
  type InvoiceRecord,
  type InvoiceStatus,
  type LedgerErrorCode,
  type NetworkConfig,
  type Org,
  type PvpRecord,
  type PvpTerms,
  type Token,
} from './types';

/**
 * The five contracts of the `corridor` chaincode, as plain functions over a TxContext.
 * Every rule lives here once: the in-memory ledger runs these, and the chaincode wraps them.
 * Arguments are strings and numbers only, as they would arrive from the Fabric Gateway.
 */

type R<T> = Result<T, LedgerErrorCode>;

export const PVP_TERMS_COLLECTION = 'pvpTerms';

const K = {
  config: 'CFG~network',
  invoice: (h: string) => `INV~${h}`,
  balance: (t: Token, h: string) => `BAL~${t}~${h}`,
  supply: (t: Token) => `SUPPLY~${t}`,
  allow: (t: Token, h: string) => `ALLOW~${t}~${h}`,
  attestation: (s: string, msp: Org) => `ATT~${s}~${msp}`,
  pvp: (id: string) => `PVP~${id}`,
  anchor: (wf: string, seq: number) => `AUD~${wf}~${String(seq).padStart(8, '0')}`,
};

const isBank = (o: Org) => o !== 'AuditorMSP';
const day = (d: Date) => d.toISOString().slice(0, 10);
const AMOUNT_RE = /^[1-9]\d*$/;

export const termsHash = (t: PvpTerms): string => sha256Hex(canonicalJson(t));

function readOnly(tx: TxContext): R<never> | undefined {
  return isBank(tx.caller) ? undefined : err('FORBIDDEN', `${tx.caller} is a read-only observer and cannot submit transactions`);
}

function config(tx: TxContext): R<NetworkConfig> {
  const c = getJson<NetworkConfig>(tx, K.config);
  return c ? ok(c) : err('NOT_CONFIGURED', 'The network configuration has not been initialised');
}

// ---------------------------------------------------------------- network configuration

export function initNetwork(tx: TxContext, configJson: string): R<NetworkConfig> {
  const denied = readOnly(tx);
  if (denied) return denied;
  const c = JSON.parse(configJson) as NetworkConfig;
  if (!c.members.every((m) => (ORGS as readonly string[]).includes(m.msp))) return err('NOT_MEMBER', 'Unknown member MSP');
  putJson(tx, K.config, c);
  tx.emit('NetworkConfigured', { members: c.members.map((m) => m.msp), pvpLimitTsgdMinor: c.pvpLimitTsgdMinor });
  return ok(c);
}

export const getNetwork = (tx: TxContext): R<NetworkConfig> => config(tx);

// ---------------------------------------------------------------- InvoiceRegistry

export function registerInvoice(tx: TxContext, invoiceHash: string, workflowRef: string): R<InvoiceRecord> {
  const denied = readOnly(tx);
  if (denied) return denied;
  const existing = getJson<InvoiceRecord>(tx, K.invoice(invoiceHash));
  if (existing) {
    return err(
      'DUPLICATE_INVOICE',
      `This invoice was already registered by ${existing.registeredBy} on ${existing.registeredAt.slice(0, 10)} (status ${existing.status})`,
    );
  }
  const rec: InvoiceRecord = { invoiceHash, status: 'REGISTERED', registeredBy: tx.caller, workflowRef, registeredAt: tx.time.toISOString() };
  putJson(tx, K.invoice(invoiceHash), rec);
  tx.emit('InvoiceRegistered', { invoiceHash, registeredBy: tx.caller });
  return ok(rec);
}

export function setInvoiceStatus(tx: TxContext, invoiceHash: string, status: InvoiceStatus): R<InvoiceRecord> {
  const rec = getJson<InvoiceRecord>(tx, K.invoice(invoiceHash));
  if (!rec) return err('UNKNOWN_INVOICE', `Invoice ${invoiceHash.slice(0, 12)}… is not registered`);
  if (rec.registeredBy !== tx.caller) return err('FORBIDDEN', 'Only the registering bank can change the invoice status');
  return advanceStatus(tx, rec, status);
}

function advanceStatus(tx: TxContext, rec: InvoiceRecord, status: InvoiceStatus): R<InvoiceRecord> {
  if (INVOICE_STATUS_ORDER.indexOf(status) <= INVOICE_STATUS_ORDER.indexOf(rec.status)) {
    return err('INVALID_STATUS', `Invoice status moves forward only (${rec.status} -> ${status})`);
  }
  const next = { ...rec, status };
  putJson(tx, K.invoice(rec.invoiceHash), next);
  tx.emit('InvoiceStatus', { invoiceHash: rec.invoiceHash, status });
  return ok(next);
}

export function getInvoice(tx: TxContext, invoiceHash: string): R<InvoiceRecord> {
  const rec = getJson<InvoiceRecord>(tx, K.invoice(invoiceHash));
  return rec ? ok(rec) : err('UNKNOWN_INVOICE', 'Invoice is not registered');
}

// ---------------------------------------------------------------- TokenizedDeposit

const balanceOfTx = (tx: TxContext, token: Token, holder: string): bigint => BigInt(tx.get(K.balance(token, holder)) ?? '0');

function allowed(tx: TxContext, token: Token, holder: string): boolean {
  const a = getJson<AllowListEntry>(tx, K.allow(token, holder));
  return !!a && a.expiresOn >= day(tx.time);
}

export function allowList(tx: TxContext, token: Token, holder: string, expiresOn: string): R<AllowListEntry> {
  if (tx.caller !== ISSUER[token]) return err('NOT_ISSUER', `Only ${ISSUER[token]} can allow-list ${token} holders`);
  const entry: AllowListEntry = { token, holder, expiresOn };
  putJson(tx, K.allow(token, holder), entry);
  tx.emit('HolderAllowListed', { token, holder, expiresOn });
  return ok(entry);
}

export function mint(tx: TxContext, token: Token, holder: string, amountMinor: string): R<string> {
  if (tx.caller !== ISSUER[token]) return err('NOT_ISSUER', `Only ${ISSUER[token]} can mint ${token}`);
  if (!AMOUNT_RE.test(amountMinor)) return err('INVALID_AMOUNT', 'Amount must be a positive integer of minor units');
  if (!allowed(tx, token, holder)) return err('NOT_ALLOWLISTED', `Holder is not allow-listed for ${token}`);
  const amt = BigInt(amountMinor);
  const bal = balanceOfTx(tx, token, holder) + amt;
  tx.put(K.balance(token, holder), bal.toString());
  tx.put(K.supply(token), (BigInt(tx.get(K.supply(token)) ?? '0') + amt).toString());
  tx.emit('Minted', { token, holder, amountMinor });
  return ok(bal.toString());
}

/** Redemption: the issuer burns tokens and credits the holder's ordinary bank account off-chain. */
export function burn(tx: TxContext, token: Token, holder: string, amountMinor: string): R<string> {
  if (tx.caller !== ISSUER[token]) return err('NOT_ISSUER', `Only ${ISSUER[token]} can burn ${token}`);
  if (!AMOUNT_RE.test(amountMinor)) return err('INVALID_AMOUNT', 'Amount must be a positive integer of minor units');
  const amt = BigInt(amountMinor);
  const bal = balanceOfTx(tx, token, holder);
  if (bal < amt) return err('INSUFFICIENT_BALANCE', `Holder has ${bal} ${token} minor units, ${amt} needed`);
  tx.put(K.balance(token, holder), (bal - amt).toString());
  tx.put(K.supply(token), (BigInt(tx.get(K.supply(token)) ?? '0') - amt).toString());
  tx.emit('Burned', { token, holder, amountMinor });
  return ok((bal - amt).toString());
}

function move(tx: TxContext, token: Token, from: string, to: string, amt: bigint): R<true> {
  if (!allowed(tx, token, from)) return err('NOT_ALLOWLISTED', `The sending holder is not allow-listed for ${token}`);
  if (!allowed(tx, token, to)) return err('NOT_ALLOWLISTED', `The receiving holder is not allow-listed for ${token}`);
  const fromBal = balanceOfTx(tx, token, from);
  if (fromBal < amt) return err('INSUFFICIENT_BALANCE', `Sending holder has ${fromBal} ${token} minor units, ${amt} needed`);
  tx.put(K.balance(token, from), (fromBal - amt).toString());
  tx.put(K.balance(token, to), (balanceOfTx(tx, token, to) + amt).toString());
  return ok(true);
}

/** A plain transfer. Key-level endorsement means only the token's issuer can move its balances. */
export function transfer(tx: TxContext, token: Token, from: string, to: string, amountMinor: string): R<true> {
  if (tx.caller !== ISSUER[token]) return err('NOT_ISSUER', `${token} balances change only with ${ISSUER[token]}'s endorsement`);
  if (!AMOUNT_RE.test(amountMinor)) return err('INVALID_AMOUNT', 'Amount must be a positive integer of minor units');
  const r = move(tx, token, from, to, BigInt(amountMinor));
  if (r.ok) tx.emit('Transferred', { token, from, to, amountMinor });
  return r;
}

export const balanceOf = (tx: TxContext, token: Token, holder: string): R<string> => ok(balanceOfTx(tx, token, holder).toString());

// ---------------------------------------------------------------- ComplianceAttestation

export function attest(tx: TxContext, subject: string, scope: string, attestationHash: string, expiresOn: string): R<Attestation> {
  const denied = readOnly(tx);
  if (denied) return denied;
  const a: Attestation = { subject, msp: tx.caller, scope, attestationHash, expiresOn, revoked: false };
  putJson(tx, K.attestation(subject, tx.caller), a);
  tx.emit('Attested', { subject, msp: tx.caller, scope, expiresOn });
  return ok(a);
}

export function revokeAttestation(tx: TxContext, subject: string): R<Attestation> {
  const a = getJson<Attestation>(tx, K.attestation(subject, tx.caller));
  if (!a) return err('ATTESTATION_MISSING', `${tx.caller} has no attestation for this subject`);
  const next = { ...a, revoked: true };
  putJson(tx, K.attestation(subject, tx.caller), next);
  tx.emit('AttestationRevoked', { subject, msp: tx.caller });
  return ok(next);
}

function attestationValid(tx: TxContext, subject: string, msp: Org): boolean {
  const a = getJson<Attestation>(tx, K.attestation(subject, msp));
  return !!a && !a.revoked && a.expiresOn >= day(tx.time);
}

export const isAttested = (tx: TxContext, subject: string, msp: Org): R<boolean> => ok(attestationValid(tx, subject, msp));

// ---------------------------------------------------------------- PvPSettlement

export function proposePvp(tx: TxContext, settlementId: string, termsJson: string, expiresAt: string): R<PvpRecord> {
  if (tx.caller !== 'ADBankINMSP') return err('FORBIDDEN', 'Only ADBankIN proposes PvP settlements for its exporters');
  if (getJson<PvpRecord>(tx, K.pvp(settlementId))) return err('ALREADY_FINAL', `Settlement ${settlementId} already exists`);
  const terms = JSON.parse(termsJson) as PvpTerms;
  const rec: PvpRecord = {
    settlementId,
    invoiceHash: terms.invoiceHash,
    termsHash: termsHash(terms),
    expiresAt,
    status: 'PROPOSED',
    proposedBy: tx.caller,
  };
  tx.putPrivate(PVP_TERMS_COLLECTION, settlementId, termsJson);
  putJson(tx, K.pvp(settlementId), rec);
  tx.emit('PvpProposed', { settlementId, invoiceHash: terms.invoiceHash, termsHash: rec.termsHash, expiresAt });
  return ok(rec);
}

/**
 * The atomic swap. Every check runs first; then tSGD moves buyer -> FX provider and tINR moves
 * FX provider -> exporter. If any check or either leg fails, the transaction returns an error and the
 * buffered writes are discarded: both legs or neither.
 */
export function executePvp(tx: TxContext, settlementId: string): R<PvpRecord> {
  if (tx.caller !== 'ADBankINMSP') return err('FORBIDDEN', 'Only ADBankIN submits PvP execution');
  const cfgR = config(tx);
  if (!cfgR.ok) return cfgR;
  const cfg = cfgR.value;
  const rec = getJson<PvpRecord>(tx, K.pvp(settlementId));
  if (!rec) return err('UNKNOWN_SETTLEMENT', `No settlement ${settlementId}`);
  if (rec.status !== 'PROPOSED') return err('ALREADY_FINAL', `Settlement is already ${rec.status}`);
  if (tx.time.getTime() > Date.parse(rec.expiresAt)) return err('EXPIRED', `Settlement expired at ${rec.expiresAt}`);

  const termsJson = tx.getPrivate(PVP_TERMS_COLLECTION, settlementId);
  if (!termsJson) return err('TERMS_MISMATCH', 'Private terms are missing');
  const t = JSON.parse(termsJson) as PvpTerms;
  if (termsHash(t) !== rec.termsHash) return err('TERMS_MISMATCH', 'Private terms do not match the proposed terms hash');

  const inv = getJson<InvoiceRecord>(tx, K.invoice(t.invoiceHash));
  if (!inv) return err('UNKNOWN_INVOICE', 'The invoice is not registered');
  if (INVOICE_STATUS_ORDER.indexOf(inv.status) >= INVOICE_STATUS_ORDER.indexOf('SETTLED')) {
    return err('INVALID_STATUS', `The invoice is already ${inv.status}`);
  }

  const members = new Set(cfg.members.map((m) => m.msp));
  for (const bank of [t.payerBank, t.payeeBank]) {
    if (!members.has(bank)) return err('NOT_MEMBER', `${bank} is not a network member`);
  }
  if (!attestationValid(tx, t.exporterSubject, t.payeeBank)) {
    return err('ATTESTATION_MISSING', `${t.payeeBank} has no valid attestation for the exporter`);
  }
  if (!attestationValid(tx, t.buyerSubject, t.payerBank)) {
    return err('ATTESTATION_MISSING', `${t.payerBank} has no valid attestation for the buyer`);
  }
  if (!AMOUNT_RE.test(t.tsgdMinor) || !AMOUNT_RE.test(t.tinrMinor)) return err('INVALID_AMOUNT', 'Both legs must be positive');
  const tsgd = BigInt(t.tsgdMinor);
  const tinr = BigInt(t.tinrMinor);
  if (tsgd > BigInt(cfg.pvpLimitTsgdMinor)) return err('LIMIT_EXCEEDED', 'The tSGD leg is above the per-settlement PvP limit');

  const leg1 = move(tx, 'tSGD', t.payerHolder, cfg.fxHolder, tsgd);
  if (!leg1.ok) return leg1;
  const leg2 = move(tx, 'tINR', cfg.fxHolder, t.payeeHolder, tinr);
  if (!leg2.ok) return leg2; // leg 1 is in the same buffered write set and is discarded too

  const advanced = advanceStatus(tx, inv, 'SETTLED');
  if (!advanced.ok) return advanced;
  const done: PvpRecord = { ...rec, status: 'EXECUTED', executedTxId: tx.txId };
  putJson(tx, K.pvp(settlementId), done);
  tx.emit('PvpExecuted', { settlementId, invoiceHash: t.invoiceHash, tsgdMinor: t.tsgdMinor, tinrMinor: t.tinrMinor });
  return ok(done);
}

export function cancelPvp(tx: TxContext, settlementId: string): R<PvpRecord> {
  const denied = readOnly(tx);
  if (denied) return denied;
  const rec = getJson<PvpRecord>(tx, K.pvp(settlementId));
  if (!rec) return err('UNKNOWN_SETTLEMENT', `No settlement ${settlementId}`);
  if (rec.status !== 'PROPOSED') return err('ALREADY_FINAL', `Settlement is already ${rec.status}`);
  const next: PvpRecord = { ...rec, status: 'CANCELLED' };
  putJson(tx, K.pvp(settlementId), next);
  tx.emit('PvpCancelled', { settlementId, by: tx.caller });
  return ok(next);
}

export function getPvp(tx: TxContext, settlementId: string): R<PvpRecord> {
  const rec = getJson<PvpRecord>(tx, K.pvp(settlementId));
  return rec ? ok(rec) : err('UNKNOWN_SETTLEMENT', `No settlement ${settlementId}`);
}

// ---------------------------------------------------------------- AuditAnchor

export function anchor(tx: TxContext, workflowId: string, seq: number, headHash: string): R<AnchorRecord> {
  const denied = readOnly(tx);
  if (denied) return denied;
  const latest = latestAnchorTx(tx, workflowId);
  if (latest && seq <= latest.seq) {
    return err('ANCHOR_NOT_INCREASING', `Anchor sequence must increase (latest is ${latest.seq}, got ${seq})`);
  }
  const rec: AnchorRecord = { workflowId, seq, headHash, signerMsp: tx.caller, anchoredAt: tx.time.toISOString(), txId: tx.txId };
  putJson(tx, K.anchor(workflowId, seq), rec);
  tx.emit('AuditAnchored', { workflowId, seq, headHash });
  return ok(rec);
}

function latestAnchorTx(tx: TxContext, workflowId: string): AnchorRecord | undefined {
  const all = tx.range(`AUD~${workflowId}~`);
  const last = all.at(-1);
  return last ? (JSON.parse(last[1]) as AnchorRecord) : undefined;
}

export const latestAnchor = (tx: TxContext, workflowId: string): R<AnchorRecord | null> => ok(latestAnchorTx(tx, workflowId) ?? null);

// ---------------------------------------------------------------- read models (range queries)

export function listAllowList(tx: TxContext): R<AllowListEntry[]> {
  return ok(tx.range('ALLOW~').map(([, v]) => JSON.parse(v) as AllowListEntry));
}
export function listAttestations(tx: TxContext): R<Attestation[]> {
  return ok(tx.range('ATT~').map(([, v]) => JSON.parse(v) as Attestation));
}

/** Function table: the names the Gateway client uses (`Contract:function`). */
export const CONTRACTS = {
  'Network:init': initNetwork,
  'Network:get': getNetwork,
  'InvoiceRegistry:register': registerInvoice,
  'InvoiceRegistry:setStatus': setInvoiceStatus,
  'InvoiceRegistry:get': getInvoice,
  'TokenizedDeposit:allowList': allowList,
  'TokenizedDeposit:mint': mint,
  'TokenizedDeposit:burn': burn,
  'TokenizedDeposit:transfer': transfer,
  'TokenizedDeposit:balanceOf': balanceOf,
  'TokenizedDeposit:listAllowList': listAllowList,
  'ComplianceAttestation:attest': attest,
  'ComplianceAttestation:revoke': revokeAttestation,
  'ComplianceAttestation:isValid': isAttested,
  'ComplianceAttestation:list': listAttestations,
  'PvPSettlement:propose': proposePvp,
  'PvPSettlement:execute': executePvp,
  'PvPSettlement:cancel': cancelPvp,
  'PvPSettlement:get': getPvp,
  'AuditAnchor:anchor': anchor,
  'AuditAnchor:latest': latestAnchor,
} as const;

export type ContractFn = keyof typeof CONTRACTS;
type Fn<F extends ContractFn> = (typeof CONTRACTS)[F];
export type ArgsOf<F extends ContractFn> = Fn<F> extends (tx: TxContext, ...args: infer A) => unknown ? A : never;
export type ValueOf<F extends ContractFn> = Fn<F> extends (...a: never[]) => Result<infer T, LedgerErrorCode> ? T : never;
