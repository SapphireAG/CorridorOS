/** The four organisations on the `corridor-sg-in` channel (docs/ARCHITECTURE.md §3). */
export const ORGS = ['ADBankINMSP', 'BuyerBankSGMSP', 'FXProviderMSP', 'AuditorMSP'] as const;
export type Org = (typeof ORGS)[number];

/** Permissioned tokenized bank deposits. Not crypto, not stablecoins: each unit is a claim on its issuing bank. */
export type Token = 'tSGD' | 'tINR';
export const ISSUER: Record<Token, Org> = { tINR: 'ADBankINMSP', tSGD: 'BuyerBankSGMSP' };

/** Orgs whose peers endorse PvPSettlement.execute: AND of all three. The Auditor never endorses. */
export const PVP_ENDORSERS: readonly Org[] = ['ADBankINMSP', 'BuyerBankSGMSP', 'FXProviderMSP'];

export type LedgerErrorCode =
  | 'DUPLICATE_INVOICE'
  | 'UNKNOWN_INVOICE'
  | 'INVALID_STATUS'
  | 'FORBIDDEN'
  | 'NOT_ISSUER'
  | 'NOT_ALLOWLISTED'
  | 'INSUFFICIENT_BALANCE'
  | 'INVALID_AMOUNT'
  | 'LIMIT_EXCEEDED'
  | 'NOT_MEMBER'
  | 'ATTESTATION_MISSING'
  | 'EXPIRED'
  | 'UNKNOWN_SETTLEMENT'
  | 'ALREADY_FINAL'
  | 'TERMS_MISMATCH'
  | 'ANCHOR_NOT_INCREASING'
  | 'NOT_CONFIGURED'
  /** The chaincode rejected an argument at its boundary (wrong format, unknown token, missing private input). */
  | 'INVALID_ARGUMENT'
  /** A required endorsing peer refused or timed out. Nothing was ordered or committed. */
  | 'ENDORSEMENT_REFUSED'
  | 'LEDGER_UNAVAILABLE';

export interface NetworkConfig {
  members: Array<{ msp: Org; bic: string | null; role: 'ad_bank' | 'buyer_bank' | 'fx_provider' | 'auditor' }>;
  /** Per-settlement PvP ceiling on the tSGD leg, minor units as a decimal string. */
  pvpLimitTsgdMinor: string;
  /** The FX provider's holder id: it receives tSGD and delivers tINR in every PvP. */
  fxHolder: string;
}

export type InvoiceStatus = 'REGISTERED' | 'SETTLING' | 'SETTLED' | 'REALISED';
export const INVOICE_STATUS_ORDER: readonly InvoiceStatus[] = ['REGISTERED', 'SETTLING', 'SETTLED', 'REALISED'];

export interface InvoiceRecord {
  invoiceHash: string;
  status: InvoiceStatus;
  registeredBy: Org;
  /** Opaque workflow reference; no commercial data. */
  workflowRef: string;
  registeredAt: string;
}

export interface AllowListEntry {
  token: Token;
  holder: string;
  expiresOn: string;
}

export interface Attestation {
  subject: string;
  msp: Org;
  scope: string;
  /** Hash of the KYB documents, which stay in the bank's implicit private collection. */
  attestationHash: string;
  expiresOn: string;
  revoked: boolean;
}

/** Exact PvP terms. Private: stored in the `pvpTerms` collection; only their hash is public. */
export interface PvpTerms {
  invoiceHash: string;
  payerBank: Org;
  payeeBank: Org;
  /** Buyer's tSGD holder id. */
  payerHolder: string;
  /** Exporter's tINR holder id (custodied by ADBankIN). */
  payeeHolder: string;
  /** Pseudonymous subjects whose attestations must be valid. */
  buyerSubject: string;
  exporterSubject: string;
  tsgdMinor: string;
  tinrMinor: string;
  /** INR per SGD, decimal string. */
  rate: string;
}

export interface PvpRecord {
  settlementId: string;
  invoiceHash: string;
  termsHash: string;
  expiresAt: string;
  status: 'PROPOSED' | 'EXECUTED' | 'CANCELLED';
  proposedBy: Org;
  executedTxId?: string;
}

export interface AnchorRecord {
  workflowId: string;
  seq: number;
  headHash: string;
  signerMsp: Org;
  anchoredAt: string;
  txId: string;
}

/** A chaincode event: the public part of a committed transaction. */
export interface LedgerEvent {
  name: string;
  payload: Record<string, unknown>;
}

/** One committed transaction, as every org's committing peer would see it. */
export interface CommittedTx {
  txId: string;
  blockNumber: number;
  fn: string;
  submitter: Org;
  endorsedBy: Org[];
  committedAt: string;
  events: LedgerEvent[];
}
