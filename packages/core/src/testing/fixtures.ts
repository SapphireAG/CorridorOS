import type { ComplianceRefData } from '../compliance/engine';
import { InvoiceSchema, type Invoice } from '../invoice/schema';
import { money } from '../money/types';
import type { Quote, RouteCandidate, RouteId } from '../quote/types';

/** Synthetic exporter and buyer used across unit tests. */
export function testInvoice(overrides: Partial<Record<string, unknown>> = {}): Invoice {
  return InvoiceSchema.parse({
    invoiceNumber: 'KTX-2026-0142',
    issueDate: '2026-11-02',
    shipmentDate: '2026-11-05',
    dueDate: '2026-11-20',
    currency: 'SGD',
    amountMinor: '1234000',
    exporter: {
      name: 'Kaveri Textiles Pvt Ltd',
      iec: 'ABCPK1234F',
      gstin: '29ABCPK1234F1Z5',
      pan: 'ABCPK1234F',
      bankBic: 'ADBKINBBXXX',
      accountRef: 'CA-00042',
    },
    buyer: { id: 'BUY-SG-001', name: 'Lion City Apparel Pte Ltd', country: 'SG', bankBic: 'BYBKSGSGXXX' },
    lineItems: [{ description: 'Cotton kurtas', hsCode: '62114210', quantity: 1234, unitPriceMinor: '1000' }],
    ...overrides,
  });
}

export function testRefData(overrides: Partial<ComplianceRefData> = {}): ComplianceRefData {
  return {
    sanctions: [{ name: 'Blocked Trading LLC', listId: 'SYNTH-SDN-0007' }],
    hsRestrictions: [{ prefix: '9301', reason: 'military weapons need an export licence (synthetic rule)' }],
    buyerKyb: { 'BUY-SG-001': { status: 'verified', verifiedBy: 'BuyerBankSG', expiresOn: '2027-06-30' } },
    tokenizedAttestations: { exporterIecs: ['ABCPK1234F'], buyerIds: ['BUY-SG-001'] },
    realisationMonths: 9,
    ...overrides,
  };
}

/** A hand-built candidate for optimizer tests: amounts in rupees, times as ISO. */
export function candidate(
  routeId: RouteId,
  o: { net: bigint; worst?: bigint; eta: string; latest?: string; notes?: string[] },
): RouteCandidate {
  const label = routeId === 'tokenized' ? 'Tokenized' : 'Correspondent';
  const q: Quote = {
    quoteId: `q-${routeId}`,
    routeId,
    routeLabel: label,
    invoiceId: 'inv-1',
    createdAt: '2026-11-20T10:30:00.000Z',
    expiresAt: '2026-11-20T10:31:00.000Z',
    send: money('SGD', 1_234_000n),
    payerDebit: money('SGD', 1_234_000n),
    midRate: '64.85',
    appliedRate: '64.85',
    spreadBps: '0',
    fees: [],
    grossInrAtMid: money('INR', 80_024_900n),
    netInr: money('INR', o.net * 100n),
    worstCaseNetInr: money('INR', (o.worst ?? o.net) * 100n),
    allInCostBps: '0.0',
    etaAt: o.eta,
    latestEtaAt: o.latest ?? o.eta,
    steps: [],
    notes: o.notes ?? [],
    simulated: true,
  };
  return { routeId, routeLabel: label, eligible: true, reasons: [], blockedByCompliance: false, quote: q };
}
