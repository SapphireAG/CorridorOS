import { canonicalJson, sha256Hex } from '@corridor/core';
import { subjectId } from './client';
import type { ContractFn } from './contracts';
import type { Ledger } from './ledger';
import type { NetworkConfig, Org, Token } from './types';

/** Start-of-demo ledger state. Every party and amount is synthetic. */
export interface LedgerSeed {
  members: NetworkConfig['members'];
  pvpLimitTsgdMinor: bigint;
  /** The FX provider's liquidity in tINR, held under its own holder id. */
  fxProvider: { id: string; tinrMinor: bigint };
  exporters: Array<{ iec: string; attested: boolean }>;
  buyers: Array<{ id: string; tsgdMinor: bigint; attested: boolean }>;
  /** Allow-list and attestation expiry. */
  expiresOn: string;
}

/**
 * Bring a ledger to the seeded state through the same contract calls a real network would see.
 *
 * It converges rather than replays: it reads what is already there and writes only what differs. On a fresh
 * ledger that is every call, in a fixed order. On a persistent network (LEDGER=drunix), resetting the demo
 * tops balances back up to the seed amounts instead of minting them a second time.
 */
export async function seedLedger(ledger: Ledger, seed: LedgerSeed): Promise<void> {
  const must = async (r: Promise<{ ok: boolean; message?: string }>, what: string) => {
    const x = await r;
    if (!x.ok) throw new Error(`Ledger seed failed at ${what}: ${x.message ?? ''}`);
  };
  const fx = subjectId(seed.fxProvider.id);
  const cfg: NetworkConfig = { members: seed.members, pvpLimitTsgdMinor: seed.pvpLimitTsgdMinor.toString(), fxHolder: fx };
  const current = await ledger.evaluate('AuditorMSP', 'Network:get');
  if (!current.ok || canonicalJson(current.value) !== canonicalJson(cfg)) {
    await must(ledger.submit('ADBankINMSP', 'Network:init', JSON.stringify(cfg)), 'network config');
  }

  const [allow, atts] = await Promise.all([
    ledger.evaluate('AuditorMSP', 'TokenizedDeposit:listAllowList'),
    ledger.evaluate('AuditorMSP', 'ComplianceAttestation:list'),
  ]);
  const call = (as: Org, fn: ContractFn, ...args: Array<string | number>) =>
    must((ledger.submit as (as: Org, fn: ContractFn, ...a: unknown[]) => Promise<{ ok: boolean; message?: string }>)(as, fn, ...args), fn);
  const allowListed = (token: Token, holder: string) =>
    allow.ok && allow.value.some((a) => a.token === token && a.holder === holder && a.expiresOn === seed.expiresOn);
  const allowList = (as: Org, token: Token, holder: string) =>
    allowListed(token, holder) ? Promise.resolve() : call(as, 'TokenizedDeposit:allowList', token, holder, seed.expiresOn);
  const topUp = async (as: Org, token: Token, holder: string, target: bigint) => {
    const bal = await ledger.evaluate('AuditorMSP', 'TokenizedDeposit:balanceOf', token, holder);
    const missing = target - (bal.ok ? BigInt(bal.value) : 0n);
    if (missing > 0n) await call(as, 'TokenizedDeposit:mint', token, holder, missing.toString());
  };
  const attest = (as: Org, subject: string, scope: string, hash: string) => {
    const has = atts.ok && atts.value.some((a) => a.subject === subject && a.msp === as && a.attestationHash === hash && !a.revoked && a.expiresOn === seed.expiresOn);
    return has ? Promise.resolve() : call(as, 'ComplianceAttestation:attest', subject, scope, hash, seed.expiresOn);
  };

  // The FX provider holds both tokens: it receives tSGD and delivers tINR in every PvP.
  await allowList('ADBankINMSP', 'tINR', fx);
  await allowList('BuyerBankSGMSP', 'tSGD', fx);
  await topUp('ADBankINMSP', 'tINR', fx, seed.fxProvider.tinrMinor);

  for (const e of seed.exporters) {
    const s = subjectId(e.iec);
    await allowList('ADBankINMSP', 'tINR', s);
    if (e.attested) await attest('ADBankINMSP', s, 'exporter-kyb', sha256Hex(`synthetic-kyb|${e.iec}`));
  }
  for (const b of seed.buyers) {
    const s = subjectId(b.id);
    await allowList('BuyerBankSGMSP', 'tSGD', s);
    if (b.tsgdMinor > 0n) await topUp('BuyerBankSGMSP', 'tSGD', s, b.tsgdMinor);
    if (b.attested) await attest('BuyerBankSGMSP', s, 'buyer-kyb', sha256Hex(`synthetic-kyb|${b.id}`));
  }
}
