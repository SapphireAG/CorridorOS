import { money, type ComplianceRefData } from '@corridor/core';
import type { MarketData, TokenNetworkState } from '@corridor/routes';

/** ILLUSTRATIVE mid rates. Not market data. */
export const SEED_MARKET: MarketData = {
  asOf: '2026-11-18',
  midInr: { SGD: '64.85', USD: '84.10' },
  source: 'Illustrative seed rates (not market data)',
};

/** Synthetic reference data for the compliance engine. */
export const SEED_REF_DATA: ComplianceRefData = {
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
  // BUY-SG-003 is KYB-verified at its bank but has no attestation on the tokenized network (scenario c).
  tokenizedAttestations: {
    exporterIecs: ['AABCK4821M', 'AAJFS7712Q', 'AAECP3307H', 'AAMPD5520L'],
    buyerIds: ['BUY-SG-001', 'BUY-SG-002', 'BUY-SG-004'],
  },
  realisationMonths: 9,
};

export const SEED_NETWORK: TokenNetworkState = {
  status: 'up',
  memberBics: ['ADBKINBBXXX', 'BYBKSGSGXXX'],
  allowListedHolders: [
    'AABCK4821M',
    'AAJFS7712Q',
    'AAECP3307H',
    'AAMPD5520L',
    'BUY-SG-001',
    'BUY-SG-002',
    'BUY-SG-003',
    'BUY-SG-004',
  ],
  tokens: ['tSGD', 'tINR'],
  pvpLimit: money('SGD', 25_000_000n),
  fxProviderInrLiquidity: money('INR', 5_00_00_000_00n),
};
