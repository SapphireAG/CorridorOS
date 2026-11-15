import type { ContractFn } from './contracts';
import type { LedgerErrorCode } from './types';

/**
 * The wire format between a Fabric client and the corridor chaincode. The chaincode (chaincode/corridor),
 * its tests and the Gateway client (LEDGER=drunix) all use these helpers, so they cannot drift apart.
 */

/** The single chaincode event a transaction sets. Fabric keeps only one event per transaction. */
export const CHAINCODE_EVENT = 'corridor';

/** Transient-map key for the private PvP terms. */
export const TERMS_TRANSIENT_KEY = 'terms';

const ERROR_RE = /\[CORRIDOR:([A-Z_]+)\] ([\s\S]*)/;

/** A contract error as the chaincode throws it, so the client can recover the typed code. */
export const formatLedgerError = (code: LedgerErrorCode, message: string): string => `[CORRIDOR:${code}] ${message}`;

/** Find a corridor error inside a Gateway error message (it is wrapped in endorsement details). */
export function parseLedgerError(text: string): { code: LedgerErrorCode; message: string } | undefined {
  const m = ERROR_RE.exec(text);
  return m ? { code: m[1] as LedgerErrorCode, message: m[2] ?? '' } : undefined;
}

/**
 * Turn a contract call into public arguments plus a transient map. Transaction arguments are written into
 * the block, so private inputs must travel in the transient map instead. The only one today is the
 * PvP terms: the chaincode stores them in the `pvpTerms` collection, and only their hash is public.
 */
export function toWire(fn: ContractFn, args: readonly unknown[]): { args: string[]; transient: Record<string, string> } {
  if (fn === 'PvPSettlement:propose') {
    const [settlementId, termsJson, expiresAt] = args;
    return { args: [String(settlementId), String(expiresAt)], transient: { [TERMS_TRANSIENT_KEY]: String(termsJson) } };
  }
  return { args: args.map(String), transient: {} };
}

/** Every chaincode function returns its value as JSON. */
export const encodeResult = (value: unknown): string => JSON.stringify(value);
export const decodeResult = <T>(payload: string): T => JSON.parse(payload) as T;
