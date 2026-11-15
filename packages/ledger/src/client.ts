import { err, money, ok, sha256Hex, type Money, type Result } from '@corridor/core';
import type { Ledger } from './ledger';
import type { AnchorRecord, CommittedTx, InvoiceRecord, LedgerErrorCode, NetworkConfig, Org, PvpTerms } from './types';

/**
 * Pseudonymous id used on the ledger for an exporter (IEC) or buyer (buyer id). Names and IECs never go
 * on-chain. A production deployment would salt this per issuer; one namespace is enough for the prototype.
 */
export const subjectId = (raw: string): string => `p_${sha256Hex(`corridor-subject-v1|${raw}`).slice(0, 24)}`;

interface Parties {
  currency: string;
  exporter: { iec: string; bankBic: string };
  buyer: { id: string; bankBic: string };
}

/** What the routes and compliance engine need, read from the ledger for one invoice's parties. */
export interface LedgerView {
  status: 'up' | 'down';
  memberBics: string[];
  /** Raw ids (IEC, buyer id) among this invoice's parties that are allow-listed for their token. */
  allowListedHolders: string[];
  tokens: Array<'tSGD' | 'tINR'>;
  pvpLimit: Money;
  fxProviderInrLiquidity: Money;
  /** Raw ids among this invoice's parties with a valid on-chain attestation from their bank. */
  attested: { exporterIecs: string[]; buyerIds: string[] };
}

export type PvpError = 'FAILED_BEFORE_FINALITY' | 'LEDGER_UNAVAILABLE';

export interface LedgerClientOptions {
  /**
   * Prefix for every id this client writes to the ledger (invoice hashes, workflow ids, settlement ids).
   * A persistent network keeps its state when the demo is reset, so each demo session uses its own
   * namespace and can replay the same invoices. Within a session duplicates are still rejected. Leave it
   * unset for the in-memory ledger and in production.
   */
  namespace?: string;
}

/** Domain-level operations over a Ledger: what the orchestrator and the tokenized route call. */
export class LedgerClient {
  constructor(
    readonly ledger: Ledger,
    private readonly opts: LedgerClientOptions = {},
  ) {}

  /** The invoice fingerprint as stored on the ledger (namespaced when a namespace is set). */
  ledgerInvoiceHash(invoiceHash: string): string {
    return this.opts.namespace ? sha256Hex(`${this.opts.namespace}|${invoiceHash}`) : invoiceHash;
  }

  /** A workflow or settlement id as stored on the ledger. */
  ledgerId(id: string): string {
    return this.opts.namespace ? `${this.opts.namespace}.${id}` : id;
  }

  private async config(): Promise<NetworkConfig | undefined> {
    const r = await this.ledger.evaluate('AuditorMSP', 'Network:get');
    return r.ok ? r.value : undefined;
  }

  private mspForBic(cfg: NetworkConfig, bic: string): Org | undefined {
    return cfg.members.find((m) => m.bic === bic)?.msp;
  }

  async view(p: Parties, asOf: Date): Promise<LedgerView> {
    const down: LedgerView = {
      status: 'down',
      memberBics: [],
      allowListedHolders: [],
      tokens: [],
      pvpLimit: money('SGD', 0n),
      fxProviderInrLiquidity: money('INR', 0n),
      attested: { exporterIecs: [], buyerIds: [] },
    };
    const cfg = await this.config();
    if (!cfg) return down;
    const [allow, atts, fxBal] = await Promise.all([
      this.ledger.evaluate('AuditorMSP', 'TokenizedDeposit:listAllowList'),
      this.ledger.evaluate('AuditorMSP', 'ComplianceAttestation:list'),
      this.ledger.evaluate('AuditorMSP', 'TokenizedDeposit:balanceOf', 'tINR', cfg.fxHolder),
    ]);
    if (!allow.ok || !atts.ok || !fxBal.ok) return down;
    const today = asOf.toISOString().slice(0, 10);
    const isAllowed = (token: 'tSGD' | 'tINR', raw: string) =>
      allow.value.some((a) => a.token === token && a.holder === subjectId(raw) && a.expiresOn >= today);
    const isAttested = (raw: string, msp: Org | undefined) =>
      !!msp && atts.value.some((a) => a.subject === subjectId(raw) && a.msp === msp && !a.revoked && a.expiresOn >= today);

    return {
      status: 'up',
      memberBics: cfg.members.flatMap((m) => (m.bic ? [m.bic] : [])),
      allowListedHolders: [
        ...(isAllowed('tINR', p.exporter.iec) ? [p.exporter.iec] : []),
        ...(isAllowed('tSGD', p.buyer.id) ? [p.buyer.id] : []),
      ],
      tokens: ['tSGD', 'tINR'],
      pvpLimit: money('SGD', BigInt(cfg.pvpLimitTsgdMinor)),
      fxProviderInrLiquidity: money('INR', BigInt(fxBal.value)),
      attested: {
        exporterIecs: isAttested(p.exporter.iec, this.mspForBic(cfg, p.exporter.bankBic)) ? [p.exporter.iec] : [],
        buyerIds: isAttested(p.buyer.id, this.mspForBic(cfg, p.buyer.bankBic)) ? [p.buyer.id] : [],
      },
    };
  }

  /** InvoiceRegistry.register, by the exporter's AD bank. Every route does this (scenario f). */
  async registerInvoice(invoiceHash: string, workflowRef: string): Promise<Result<InvoiceRecord, LedgerErrorCode>> {
    const ref = this.ledgerId(workflowRef);
    const r = await this.ledger.submit('ADBankINMSP', 'InvoiceRegistry:register', this.ledgerInvoiceHash(invoiceHash), ref);
    if (!r.ok && r.code === 'DUPLICATE_INVOICE') {
      // A retry of our own registration is not a duplicate (idempotent step).
      const existing = await this.getInvoice(invoiceHash);
      if (existing.ok && existing.value.workflowRef === ref) return existing;
    }
    return r;
  }

  getInvoice(invoiceHash: string) {
    return this.ledger.evaluate('AuditorMSP', 'InvoiceRegistry:get', this.ledgerInvoiceHash(invoiceHash));
  }

  setInvoiceStatus(invoiceHash: string, status: 'SETTLING' | 'SETTLED' | 'REALISED') {
    return this.ledger.submit('ADBankINMSP', 'InvoiceRegistry:setStatus', this.ledgerInvoiceHash(invoiceHash), status);
  }

  /** PvpPort for the tokenized route: propose with private terms, then execute atomically. */
  async settlePvp(req: {
    settlementId: string;
    invoiceHash: string;
    payerBank: string;
    payeeBank: string;
    buyerId: string;
    exporterId: string;
    tsgdMinor: bigint;
    tinrMinor: bigint;
    rate: string;
    expiresAt: string;
  }): Promise<Result<{ txId: string; finalAt: string }, PvpError>> {
    const cfg = await this.config();
    if (!cfg) return err('LEDGER_UNAVAILABLE', 'The ledger network is not reachable or not configured');
    const payerBank = this.mspForBic(cfg, req.payerBank);
    const payeeBank = this.mspForBic(cfg, req.payeeBank);
    if (!payerBank || !payeeBank) return err('FAILED_BEFORE_FINALITY', 'A bank in this payment is not a network member');

    const settlementId = this.ledgerId(req.settlementId);
    const terms: PvpTerms = {
      invoiceHash: this.ledgerInvoiceHash(req.invoiceHash),
      payerBank,
      payeeBank,
      payerHolder: subjectId(req.buyerId),
      payeeHolder: subjectId(req.exporterId),
      buyerSubject: subjectId(req.buyerId),
      exporterSubject: subjectId(req.exporterId),
      tsgdMinor: req.tsgdMinor.toString(),
      tinrMinor: req.tinrMinor.toString(),
      rate: req.rate,
    };
    const proposed = await this.ledger.submit('ADBankINMSP', 'PvPSettlement:propose', settlementId, JSON.stringify(terms), req.expiresAt);
    if (!proposed.ok && proposed.code !== 'ALREADY_FINAL') return this.beforeFinality(proposed);

    const executed = await this.ledger.submit('ADBankINMSP', 'PvPSettlement:execute', settlementId);
    if (!executed.ok) {
      // Retrying an already-executed settlement is safe: report the earlier result (idempotent step).
      const existing = await this.ledger.evaluate('AuditorMSP', 'PvPSettlement:get', settlementId);
      if (existing.ok && existing.value.status === 'EXECUTED' && existing.value.executedTxId) {
        return ok({ txId: existing.value.executedTxId, finalAt: await this.committedAt(existing.value.executedTxId) });
      }
      return this.beforeFinality(executed);
    }
    const txId = executed.value.executedTxId ?? '';
    return ok({ txId, finalAt: await this.committedAt(txId) });
  }

  private beforeFinality(r: { code: LedgerErrorCode; message: string }): Result<never, PvpError> {
    return r.code === 'LEDGER_UNAVAILABLE'
      ? err('LEDGER_UNAVAILABLE', r.message)
      : err('FAILED_BEFORE_FINALITY', `${r.code}: ${r.message}`);
  }

  private async committedAt(txId: string): Promise<string> {
    const tx = (await this.ledger.committed()).find((t) => t.txId === txId);
    return tx?.committedAt ?? '';
  }

  /** ADBankIN redeems the exporter's tINR into their INR account: burn on-chain, credit off-chain. */
  redeem(exporterId: string, tinrMinor: bigint) {
    return this.ledger.submit('ADBankINMSP', 'TokenizedDeposit:burn', 'tINR', subjectId(exporterId), tinrMinor.toString());
  }

  anchor(workflowId: string, seq: number, headHash: string): Promise<Result<AnchorRecord, LedgerErrorCode>> {
    return this.ledger.submit('ADBankINMSP', 'AuditAnchor:anchor', this.ledgerId(workflowId), seq, headHash);
  }

  /** Read by the Auditor org from its own peer. */
  async latestAnchor(workflowId: string): Promise<AnchorRecord | undefined> {
    const r = await this.ledger.evaluate('AuditorMSP', 'AuditAnchor:latest', this.ledgerId(workflowId));
    return r.ok ? (r.value ?? undefined) : undefined;
  }

  /** The FX provider's tSGD received and tINR still available. */
  async fxProviderBalances(): Promise<{ tsgd: bigint; tinr: bigint } | undefined> {
    const cfg = await this.config();
    if (!cfg) return undefined;
    const [s, i] = await Promise.all([
      this.ledger.evaluate('AuditorMSP', 'TokenizedDeposit:balanceOf', 'tSGD', cfg.fxHolder),
      this.ledger.evaluate('AuditorMSP', 'TokenizedDeposit:balanceOf', 'tINR', cfg.fxHolder),
    ]);
    return s.ok && i.ok ? { tsgd: BigInt(s.value), tinr: BigInt(i.value) } : undefined;
  }

  committed(): Promise<CommittedTx[]> {
    return this.ledger.committed();
  }
}
