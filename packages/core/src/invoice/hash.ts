import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';

/** Deterministic JSON: sorted keys, bigint as decimal string, no whitespace. */
export function canonicalJson(value: unknown): string {
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export const sha256Hex = (s: string): string => bytesToHex(sha256(utf8ToBytes(s)));

/**
 * The invoice fingerprint registered on the shared ledger. Only this hash goes on-chain;
 * line items stay off-chain. Keyed on fields that identify a commercial invoice so the same
 * invoice presented to two banks collides.
 */
export function invoiceHash(inv: {
  invoiceNumber: string;
  issueDate: string;
  currency: string;
  amountMinor: bigint;
  exporter: { iec: string };
  buyer: { id: string };
}): string {
  return sha256Hex(
    canonicalJson({
      v: 1,
      invoiceNumber: inv.invoiceNumber.trim().toUpperCase(),
      issueDate: inv.issueDate,
      currency: inv.currency,
      amountMinor: inv.amountMinor,
      exporterIec: inv.exporter.iec,
      buyerId: inv.buyer.id,
    }),
  );
}
