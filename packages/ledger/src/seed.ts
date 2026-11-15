import { sha256Hex } from '@corridor/core';
import { subjectId } from './client';
import type { ContractFn } from './contracts';
import type { Ledger } from './ledger';
import type { NetworkConfig, Org } from './types';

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

/** Bring a fresh ledger to the seeded state through the same contract calls a real network would see. */
export async function seedLedger(ledger: Ledger, seed: LedgerSeed): Promise<void> {
  const must = async (r: Promise<{ ok: boolean; message?: string }>, what: string) => {
    const x = await r;
    if (!x.ok) throw new Error(`Ledger seed failed at ${what}: ${x.message ?? ''}`);
  };
  const fx = subjectId(seed.fxProvider.id);
  const cfg: NetworkConfig = { members: seed.members, pvpLimitTsgdMinor: seed.pvpLimitTsgdMinor.toString(), fxHolder: fx };
  await must(ledger.submit('ADBankINMSP', 'Network:init', JSON.stringify(cfg)), 'network config');

  const call = (as: Org, fn: ContractFn, ...args: Array<string | number>) =>
    must((ledger.submit as (as: Org, fn: ContractFn, ...a: unknown[]) => Promise<{ ok: boolean; message?: string }>)(as, fn, ...args), fn);

  // The FX provider holds both tokens: it receives tSGD and delivers tINR in every PvP.
  await call('ADBankINMSP', 'TokenizedDeposit:allowList', 'tINR', fx, seed.expiresOn);
  await call('BuyerBankSGMSP', 'TokenizedDeposit:allowList', 'tSGD', fx, seed.expiresOn);
  await call('ADBankINMSP', 'TokenizedDeposit:mint', 'tINR', fx, seed.fxProvider.tinrMinor.toString());

  for (const e of seed.exporters) {
    const s = subjectId(e.iec);
    await call('ADBankINMSP', 'TokenizedDeposit:allowList', 'tINR', s, seed.expiresOn);
    if (e.attested) {
      await call('ADBankINMSP', 'ComplianceAttestation:attest', s, 'exporter-kyb', sha256Hex(`synthetic-kyb|${e.iec}`), seed.expiresOn);
    }
  }
  for (const b of seed.buyers) {
    const s = subjectId(b.id);
    await call('BuyerBankSGMSP', 'TokenizedDeposit:allowList', 'tSGD', s, seed.expiresOn);
    if (b.tsgdMinor > 0n) await call('BuyerBankSGMSP', 'TokenizedDeposit:mint', 'tSGD', s, b.tsgdMinor.toString());
    if (b.attested) {
      await call('BuyerBankSGMSP', 'ComplianceAttestation:attest', s, 'buyer-kyb', sha256Hex(`synthetic-kyb|${b.id}`), seed.expiresOn);
    }
  }
}
