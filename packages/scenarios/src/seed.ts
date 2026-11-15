import type { ComplianceRefData } from '@corridor/core';
import type { LedgerSeed } from '@corridor/ledger';
import type { MarketData } from '@corridor/routes';

/** ILLUSTRATIVE mid rates. Not market data. */
export const SEED_MARKET: MarketData = {
  asOf: '2026-11-18',
  midInr: { SGD: '64.85', USD: '84.10' },
  source: 'Illustrative seed rates (not market data)',
};

/** Synthetic reference data for the compliance engine. On-chain attestations come from the ledger (LEDGER_SEED). */
export const SEED_REF_DATA: Omit<ComplianceRefData, 'tokenizedAttestations'> = {
  sanctions: [
    { name: 'Blocked Trading LLC', listId: 'SYNTH-SDN-0007' },
    { name: 'Northwind Shadow Shipping', listId: 'SYNTH-UN-0112' },
  ],
  hsRestrictions: [{ prefix: '9301', reason: 'military weapons need an export licence (synthetic rule)' }],
  buyerKyb: {
    'BUY-SG-001': { status: 'verified', verifiedBy: 'BuyerBankSG', expiresOn: '2027-06-30' },
    'BUY-SG-002': { status: 'verified', verifiedBy: 'BuyerBankSG', expiresOn: '2027-03-31' },
    'BUY-SG-003': { status: 'verified', verifiedBy: 'BuyerBankSG', expiresOn: '2027-01-31' },
    'BUY-SG-004': { status: 'verified', verifiedBy: 'BuyerBankSG', expiresOn: '2027-09-30' },
  },
  realisationMonths: 9,
};

/**
 * Start-of-demo state of the shared ledger. Every party and balance is synthetic.
 * BUY-SG-003 is KYB-verified at its bank and allow-listed, but BuyerBankSG has written no on-chain
 * attestation for it, so the tokenized route is removed for scenario c.
 */
export const LEDGER_SEED: LedgerSeed = {
  members: [
    { msp: 'ADBankINMSP', bic: 'ADBKINBBXXX', role: 'ad_bank' },
    { msp: 'BuyerBankSGMSP', bic: 'BYBKSGSGXXX', role: 'buyer_bank' },
    { msp: 'FXProviderMSP', bic: null, role: 'fx_provider' },
    { msp: 'AuditorMSP', bic: null, role: 'auditor' },
  ],
  pvpLimitTsgdMinor: 25_000_000n, // SGD 2,50,000 per settlement
  fxProvider: { id: 'FXP-SYNTH-01', tinrMinor: 5_00_00_000_00n }, // Rs 5 crore of tINR liquidity
  exporters: [
    { iec: 'AABCK4821M', attested: true },
    { iec: 'AAJFS7712Q', attested: true },
    { iec: 'AAECP3307H', attested: true },
    { iec: 'AAMPD5520L', attested: true },
  ],
  buyers: [
    { id: 'BUY-SG-001', tsgdMinor: 10_000_000n, attested: true }, // SGD 1,00,000 each
    { id: 'BUY-SG-002', tsgdMinor: 10_000_000n, attested: true },
    { id: 'BUY-SG-003', tsgdMinor: 10_000_000n, attested: false },
    { id: 'BUY-SG-004', tsgdMinor: 10_000_000n, attested: true },
  ],
  expiresOn: '2027-12-31',
};
