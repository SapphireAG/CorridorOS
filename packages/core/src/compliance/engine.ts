import type { Invoice } from '../invoice/schema';
import type { RouteId } from '../quote/types';


export interface SanctionsEntry {
  name: string;
  listId: string;
}

export interface HsRestriction {
  /** HS code prefix (chapter, heading or subheading). */
  prefix: string;
  reason: string;
  /** If set, only these routes are blocked; otherwise the whole invoice fails. */
  routes?: RouteId[];
}

export interface BuyerKyb {
  status: 'verified' | 'expired' | 'missing';
  verifiedBy: string;
  expiresOn?: string;
}

/** Reference data the compliance engine reads. All synthetic in the prototype. */
export interface ComplianceRefData {
  sanctions: SanctionsEntry[];
  hsRestrictions: HsRestriction[];
  buyerKyb: Record<string, BuyerKyb>;
  /**
   * Parties with a ComplianceAttestation hash on the tokenized network. The tokenized route
   * requires both sides attested; documents themselves stay in the banks' private collections.
   */
  tokenizedAttestations: { exporterIecs: string[]; buyerIds: string[] };
  /** Illustrative realisation window in months from shipment. Not a regulatory statement. */
  realisationMonths: number;
}

export type CheckScope = 'invoice' | RouteId;

export interface ComplianceCheck {
  id: string;
  label: string;
  scope: CheckScope;
  status: 'pass' | 'fail';
  detail: string;
}

export interface ComplianceResult {
  /** False when any invoice-scoped check fails: no route may proceed. */
  passed: boolean;
  checks: ComplianceCheck[];
  /** Routes removed by route-scoped checks, with reasons. */
  blockedRoutes: Partial<Record<RouteId, string[]>>;
  purposeCode: string;
  purposeCodeLabel: string;
  realisationDeadline: string;
}

export const PAN_RE = /^[A-Z]{5}\d{4}[A-Z]$/;
export const IEC_RE = /^[A-Z0-9]{10}$/;
export const GSTIN_RE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const normName = (s: string) => s.toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const lastDay = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, lastDay)).padStart(2, '0')}`;
}

/**
 * The compliance gate. Pure and deterministic: same invoice + reference data + date => same result.
 * A failed invoice-scoped check stops the workflow; a failed route-scoped check removes that route.
 */
export function evaluateCompliance(inv: Invoice, ref: ComplianceRefData, asOfDate: string): ComplianceResult {
  const checks: ComplianceCheck[] = [];
  const add = (c: ComplianceCheck) => checks.push(c);
  const ex = inv.exporter;

  // Exporter KYB: identifier formats and cross-consistency.
  add({
    id: 'exporter.pan',
    label: 'Exporter PAN format',
    scope: 'invoice',
    status: PAN_RE.test(ex.pan) ? 'pass' : 'fail',
    detail: PAN_RE.test(ex.pan) ? `PAN ${ex.pan} is well-formed` : `PAN "${ex.pan}" is not in AAAAA9999A format`,
  });
  add({
    id: 'exporter.iec',
    label: 'Exporter IEC format',
    scope: 'invoice',
    status: IEC_RE.test(ex.iec) ? 'pass' : 'fail',
    detail: IEC_RE.test(ex.iec) ? `IEC ${ex.iec} is well-formed` : `IEC "${ex.iec}" must be 10 alphanumeric characters`,
  });
  const gstinOk = GSTIN_RE.test(ex.gstin);
  const gstinPanOk = gstinOk && ex.gstin.slice(2, 12) === ex.pan;
  add({
    id: 'exporter.gstin',
    label: 'Exporter GSTIN format and PAN match',
    scope: 'invoice',
    status: gstinPanOk ? 'pass' : 'fail',
    detail: !gstinOk
      ? `GSTIN "${ex.gstin}" is not a valid 15-character GSTIN`
      : gstinPanOk
        ? `GSTIN ${ex.gstin} embeds PAN ${ex.pan}`
        : `GSTIN ${ex.gstin} does not embed PAN ${ex.pan}`,
  });

  // Buyer KYB at the buyer's bank.
  const kyb = ref.buyerKyb[inv.buyer.id];
  const kybValid = kyb?.status === 'verified' && (!kyb.expiresOn || kyb.expiresOn >= asOfDate);
  add({
    id: 'buyer.kyb',
    label: 'Buyer KYB',
    scope: 'invoice',
    status: kybValid ? 'pass' : 'fail',
    detail: kybValid
      ? `${inv.buyer.name} verified by ${kyb!.verifiedBy}`
      : !kyb || kyb.status === 'missing'
        ? `No KYB record for ${inv.buyer.name}`
        : `KYB for ${inv.buyer.name} expired${kyb.expiresOn ? ` on ${kyb.expiresOn}` : ''}`,
  });

  // Sanctions screening on both parties (normalised exact-name match; real screening is fuzzier).
  const hit = [ex.name, inv.buyer.name]
    .map((n) => ({ n, e: ref.sanctions.find((s) => normName(s.name) === normName(n)) }))
    .find((x) => x.e);
  add({
    id: 'sanctions',
    label: 'Sanctions screening',
    scope: 'invoice',
    status: hit ? 'fail' : 'pass',
    detail: hit ? `${hit.n} matches ${hit.e!.listId}` : 'No match for exporter or buyer on the synthetic lists',
  });

  // HS-code restrictions.
  for (const li of inv.lineItems) {
    for (const r of ref.hsRestrictions.filter((r) => li.hsCode.startsWith(r.prefix))) {
      for (const scope of r.routes ?? (['invoice'] as const)) {
        add({
          id: `hs.${li.hsCode}.${scope}`,
          label: `HS ${li.hsCode} restriction`,
          scope,
          status: 'fail',
          detail: `${li.description} (HS ${li.hsCode}): ${r.reason}`,
        });
      }
    }
  }
  if (!checks.some((c) => c.id.startsWith('hs.'))) {
    add({ id: 'hs', label: 'HS-code restrictions', scope: 'invoice', status: 'pass', detail: 'No restricted HS codes' });
  }

  // Realisation deadline (illustrative window).
  const realisationDeadline = addMonths(inv.shipmentDate, ref.realisationMonths);
  add({
    id: 'realisation',
    label: 'Realisation deadline',
    scope: 'invoice',
    status: asOfDate <= realisationDeadline ? 'pass' : 'fail',
    detail:
      asOfDate <= realisationDeadline
        ? `Realise by ${realisationDeadline} (${ref.realisationMonths} months from shipment, illustrative)`
        : `Realisation deadline ${realisationDeadline} has passed`,
  });

  // Tokenized network: both parties must carry an on-chain attestation from their bank.
  const exAtt = ref.tokenizedAttestations.exporterIecs.includes(ex.iec);
  const buyerAtt = ref.tokenizedAttestations.buyerIds.includes(inv.buyer.id);
  add({
    id: 'tokenized.attestations',
    label: 'Tokenized network attestations',
    scope: 'tokenized',
    status: exAtt && buyerAtt ? 'pass' : 'fail',
    detail:
      exAtt && buyerAtt
        ? 'ADBankIN and BuyerBankSG attestations found on the ledger'
        : [
            !exAtt ? 'no ADBankIN attestation for the exporter' : null,
            !buyerAtt ? `no BuyerBankSG attestation for ${inv.buyer.name}` : null,
          ]
            .filter(Boolean)
            .join('; '),
  });

  const blockedRoutes: Partial<Record<RouteId, string[]>> = {};
  for (const c of checks) {
    if (c.status === 'fail' && c.scope !== 'invoice') {
      (blockedRoutes[c.scope] ??= []).push(`${c.label}: ${c.detail}`);
    }
  }

  const advance = inv.shipmentDate > asOfDate;
  return {
    passed: checks.every((c) => c.scope !== 'invoice' || c.status === 'pass'),
    checks,
    blockedRoutes,
    purposeCode: advance ? 'P0103' : 'P0102',
    purposeCodeLabel: advance
      ? 'Advance receipt against export (illustrative mapping)'
      : 'Realisation of export bill for goods (illustrative mapping)',
    realisationDeadline,
  };
}


