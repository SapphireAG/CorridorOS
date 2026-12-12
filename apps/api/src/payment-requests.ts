import { randomBytes, randomUUID } from 'node:crypto';
import { canonicalJson, invoiceHash, sha256Hex, type Invoice, type Money, type Profile, type Quote, type RouteCandidate, type RouteId } from '@corridor/core';
import type { StoredInvoice } from './store';

export interface BuyerAuthorization {
  requestId: string;
  invoiceId: string;
  invoiceHash: string;
  invoiceNumber: string;
  buyerId: string;
  buyerName: string;
  debit: Money;
  routeId: RouteId;
  quoteHash: string;
  requestedAt: string;
  expiresAt: string;
  approvedAt: string;
}

interface PaymentRequest extends Omit<BuyerAuthorization, 'approvedAt'> {
  tokenHash: string;
  profile: Profile;
  routeLabel: string;
  exporterName: string;
  approvedAt?: string;
  reviewReason?: string;
}

const termsHash = (quote: Quote) => sha256Hex(canonicalJson(quote));

export function checkPaymentQuote(
  request: Pick<BuyerAuthorization, 'invoiceHash' | 'buyerId' | 'routeId' | 'debit' | 'quoteHash'>,
  invoice: Invoice,
  candidates: RouteCandidate[],
): string | undefined {
  if (request.buyerId !== invoice.buyer.id || request.invoiceHash !== invoiceHash(invoice)) {
    return 'The invoice or buyer changed. Review the invoice and create a new payment request.';
  }
  const candidate = candidates.find((c) => c.routeId === request.routeId);
  if (!candidate?.eligible || !candidate.quote) {
    return ['The requested route is no longer eligible.', ...(candidate?.reasons ?? [])].join(' ');
  }
  const { quote } = candidate;
  if (quote.payerDebit.currency !== request.debit.currency || quote.payerDebit.minor !== request.debit.minor || termsHash(quote) !== request.quoteHash) {
    return 'The selected quote changed. Review the updated terms and create a new payment request.';
  }
}

export function requestStatus(request: PaymentRequest, now: Date) {
  if (request.approvedAt) return 'approved';
  if (request.reviewReason) return 'review_required';
  return now.getTime() >= Date.parse(request.expiresAt) ? 'expired' : 'pending';
}

export function requestView(request: PaymentRequest, now: Date) {
  return {
    id: request.requestId,
    status: requestStatus(request, now),
    routeId: request.routeId,
    routeLabel: request.routeLabel,
    profile: request.profile,
    debit: request.debit,
    requestedAt: request.requestedAt,
    expiresAt: request.expiresAt,
    approvedAt: request.approvedAt ?? null,
    reviewReason: request.reviewReason ?? null,
  };
}

export function authorizationOf(request: PaymentRequest, now: Date): BuyerAuthorization {
  return {
    requestId: request.requestId,
    invoiceId: request.invoiceId,
    invoiceHash: request.invoiceHash,
    invoiceNumber: request.invoiceNumber,
    buyerId: request.buyerId,
    buyerName: request.buyerName,
    debit: request.debit,
    routeId: request.routeId,
    quoteHash: request.quoteHash,
    requestedAt: request.requestedAt,
    expiresAt: request.expiresAt,
    approvedAt: now.toISOString(),
  };
}

/** The invoice catalog and request tokens share the lifetime of a single demo session. */
export class PaymentRequests {
  private readonly byInvoice = new Map<string, PaymentRequest>();
  private readonly byToken = new Map<string, PaymentRequest>();

  get(invoiceId: string) {
    return this.byInvoice.get(invoiceId);
  }

  lookup(token: string) {
    return this.byToken.get(sha256Hex(token));
  }

  create(si: StoredInvoice, profile: Profile, quote: Quote, now: Date) {
    const token = randomBytes(32).toString('base64url');
    const tokenHash = sha256Hex(token);
    const previous = this.get(si.id);
    if (previous) this.byToken.delete(previous.tokenHash);
    const validityMs = Date.parse(quote.expiresAt) - Date.parse(quote.createdAt);
    const request: PaymentRequest = {
      requestId: randomUUID(),
      tokenHash,
      invoiceId: si.id,
      invoiceHash: invoiceHash(si.invoice),
      invoiceNumber: si.invoice.invoiceNumber,
      exporterName: si.invoice.exporter.name,
      buyerId: si.invoice.buyer.id,
      buyerName: si.invoice.buyer.name,
      profile,
      routeId: quote.routeId,
      routeLabel: quote.routeLabel,
      debit: quote.payerDebit,
      quoteHash: termsHash(quote),
      requestedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + validityMs).toISOString(),
    };
    this.byInvoice.set(si.id, request);
    this.byToken.set(tokenHash, request);
    return { request, buyerPath: `/pay#${token}` };
  }
}
