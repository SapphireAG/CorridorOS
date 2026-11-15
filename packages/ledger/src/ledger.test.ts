import { fixedClock } from '@corridor/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { LedgerClient, subjectId } from './client';
import { InMemoryLedger } from './ledger';
import { seedLedger, type LedgerSeed } from './seed';
import type { Org } from './types';

const SEED: LedgerSeed = {
  members: [
    { msp: 'ADBankINMSP', bic: 'ADBKINBBXXX', role: 'ad_bank' },
    { msp: 'BuyerBankSGMSP', bic: 'BYBKSGSGXXX', role: 'buyer_bank' },
    { msp: 'FXProviderMSP', bic: null, role: 'fx_provider' },
    { msp: 'AuditorMSP', bic: null, role: 'auditor' },
  ],
  pvpLimitTsgdMinor: 25_000_000n,
  fxProvider: { id: 'FXP-001', tinrMinor: 5_00_00_000_00n },
  exporters: [{ iec: 'AABCK4821M', attested: true }],
  buyers: [
    { id: 'BUY-SG-001', tsgdMinor: 1_00_000_00n, attested: true },
    { id: 'BUY-SG-003', tsgdMinor: 1_00_000_00n, attested: false },
  ],
  expiresOn: '2027-12-31',
};

const H = 'a'.repeat(64);
let refuse: Org | undefined;
let ledger: InMemoryLedger;
let client: LedgerClient;
const clock = fixedClock('2026-11-20T10:30:00Z');

const pvp = (over: Partial<Parameters<LedgerClient['settlePvp']>[0]> = {}) =>
  client.settlePvp({
    settlementId: 'pvp_1',
    invoiceHash: H,
    payerBank: 'BYBKSGSGXXX',
    payeeBank: 'ADBKINBBXXX',
    buyerId: 'BUY-SG-001',
    exporterId: 'AABCK4821M',
    tsgdMinor: 1_231_500n,
    tinrMinor: 79_623_187n,
    rate: '64.655445',
    expiresAt: '2026-11-20T10:31:00Z',
    ...over,
  });

const bal = async (token: 'tSGD' | 'tINR', raw: string) => {
  const r = await ledger.evaluate('AuditorMSP', 'TokenizedDeposit:balanceOf', token, subjectId(raw));
  return r.ok ? BigInt(r.value) : -1n;
};

beforeEach(async () => {
  refuse = undefined;
  ledger = new InMemoryLedger({ clock, refuseEndorsement: (fn) => (fn === 'PvPSettlement:execute' ? refuse : undefined) });
  client = new LedgerClient(ledger);
  await seedLedger(ledger, SEED);
  await client.registerInvoice(H, 'wf_1');
});

describe('InvoiceRegistry', () => {
  it('rejects the same invoice registered twice, even by another bank', async () => {
    const again = await ledger.submit('BuyerBankSGMSP', 'InvoiceRegistry:register', H, 'wf_2');
    expect(again).toMatchObject({ ok: false, code: 'DUPLICATE_INVOICE' });
    expect(again.ok ? '' : again.message).toContain('ADBankINMSP');
  });

  it('only moves status forward', async () => {
    expect((await client.setInvoiceStatus(H, 'SETTLING')).ok).toBe(true);
    expect(await ledger.submit('ADBankINMSP', 'InvoiceRegistry:setStatus', H, 'REGISTERED')).toMatchObject({ code: 'INVALID_STATUS' });
  });

  it('never stores invoice contents: only the hash and an opaque reference', async () => {
    const r = await client.getInvoice(H);
    expect(r.ok && Object.keys(r.value).sort()).toEqual(['invoiceHash', 'registeredAt', 'registeredBy', 'status', 'workflowRef']);
  });
});

describe('TokenizedDeposit', () => {
  it('lets only the issuer mint', async () => {
    const r = await ledger.submit('BuyerBankSGMSP', 'TokenizedDeposit:mint', 'tINR', subjectId('AABCK4821M'), '100');
    expect(r).toMatchObject({ ok: false, code: 'NOT_ISSUER' });
  });

  it('refuses to mint to a holder that is not allow-listed', async () => {
    const r = await ledger.submit('ADBankINMSP', 'TokenizedDeposit:mint', 'tINR', subjectId('UNKNOWN'), '100');
    expect(r).toMatchObject({ ok: false, code: 'NOT_ALLOWLISTED' });
  });

  it('keeps holders pseudonymous on the ledger', async () => {
    const r = await ledger.evaluate('AuditorMSP', 'TokenizedDeposit:listAllowList');
    const holders = r.ok ? r.value.map((a) => a.holder) : [];
    expect(holders.every((h) => /^p_[0-9a-f]{24}$/.test(h))).toBe(true);
    expect(holders).not.toContain('AABCK4821M');
  });

  it('does not let the auditor submit anything', async () => {
    expect(await ledger.submit('AuditorMSP', 'InvoiceRegistry:register', 'b'.repeat(64), 'x')).toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('PvPSettlement', () => {
  it('moves both legs atomically and marks the invoice settled', async () => {
    const r = await pvp();
    expect(r.ok).toBe(true);
    expect(await bal('tSGD', 'BUY-SG-001')).toBe(1_00_000_00n - 1_231_500n);
    expect(await bal('tINR', 'AABCK4821M')).toBe(79_623_187n);
    expect(await bal('tINR', 'FXP-001')).toBe(5_00_00_000_00n - 79_623_187n);
    expect(await bal('tSGD', 'FXP-001')).toBe(1_231_500n);
    const inv = await client.getInvoice(H);
    expect(inv.ok && inv.value.status).toBe('SETTLED');
  });

  it('moves neither leg when the FX provider lacks tINR (leg 2 fails after leg 1 succeeded)', async () => {
    const r = await pvp({ tinrMinor: 6_00_00_000_00n });
    expect(r).toMatchObject({ ok: false, code: 'FAILED_BEFORE_FINALITY' });
    expect(r.ok ? '' : r.message).toContain('INSUFFICIENT_BALANCE');
    expect(await bal('tSGD', 'BUY-SG-001')).toBe(1_00_000_00n);
    expect(await bal('tSGD', 'FXP-001')).toBe(0n);
  });

  it('fails before finality when one endorsing peer refuses, and commits nothing (scenario d)', async () => {
    refuse = 'FXProviderMSP';
    const before = (await ledger.committed()).length;
    const r = await pvp();
    expect(r).toMatchObject({ ok: false, code: 'FAILED_BEFORE_FINALITY' });
    expect(r.ok ? '' : r.message).toContain('ENDORSEMENT_REFUSED');
    expect(await bal('tINR', 'AABCK4821M')).toBe(0n);
    // Only the proposal was committed; the swap never reached the orderer.
    expect((await ledger.committed()).slice(before).map((t) => t.fn)).toEqual(['PvPSettlement:propose']);
  });

  it('re-checks attestations on-chain: an unattested buyer cannot settle', async () => {
    const r = await pvp({ buyerId: 'BUY-SG-003' });
    expect(r.ok ? '' : r.message).toContain('ATTESTATION_MISSING');
  });

  it('enforces the PvP limit', async () => {
    const r = await pvp({ tsgdMinor: 25_000_001n });
    expect(r.ok ? '' : r.message).toContain('LIMIT_EXCEEDED');
  });

  it('refuses an expired settlement', async () => {
    const r = await pvp({ expiresAt: '2026-11-20T10:29:00Z' });
    expect(r.ok ? '' : r.message).toContain('EXPIRED');
  });

  it('is idempotent: retrying a settled PvP returns the same transaction', async () => {
    const a = await pvp();
    const b = await pvp();
    expect(a.ok && b.ok && a.value.txId === b.value.txId).toBe(true);
    expect(await bal('tINR', 'AABCK4821M')).toBe(79_623_187n);
  });

  it('records the AND endorsement of all three active orgs', async () => {
    await pvp();
    const exec = (await ledger.committed()).find((t) => t.fn === 'PvPSettlement:execute');
    expect(exec?.endorsedBy).toEqual(['ADBankINMSP', 'BuyerBankSGMSP', 'FXProviderMSP']);
  });

  it('keeps exact terms private: the public record only has their hash', async () => {
    await pvp();
    const r = await ledger.evaluate('AuditorMSP', 'PvPSettlement:get', 'pvp_1');
    expect(r.ok && JSON.stringify(r.value)).not.toContain('79623187');
  });

  it('redeems tINR on payout by burning it', async () => {
    await pvp();
    expect((await client.redeem('AABCK4821M', 79_623_187n)).ok).toBe(true);
    expect(await bal('tINR', 'AABCK4821M')).toBe(0n);
  });
});

describe('ledger view for routing', () => {
  it('reports membership, allow-listing, attestations and liquidity for an invoice', async () => {
    const v = await client.view(
      { currency: 'SGD', exporter: { iec: 'AABCK4821M', bankBic: 'ADBKINBBXXX' }, buyer: { id: 'BUY-SG-003', bankBic: 'BYBKSGSGXXX' } },
      clock.now(),
    );
    expect(v.status).toBe('up');
    expect(v.memberBics).toEqual(['ADBKINBBXXX', 'BYBKSGSGXXX']);
    expect(v.allowListedHolders).toEqual(['AABCK4821M', 'BUY-SG-003']);
    expect(v.attested).toEqual({ exporterIecs: ['AABCK4821M'], buyerIds: [] });
  });

  it('reports down when the network is unreachable', async () => {
    ledger.available = false;
    const v = await client.view(
      { currency: 'SGD', exporter: { iec: 'AABCK4821M', bankBic: 'ADBKINBBXXX' }, buyer: { id: 'BUY-SG-001', bankBic: 'BYBKSGSGXXX' } },
      clock.now(),
    );
    expect(v.status).toBe('down');
  });
});

describe('AuditAnchor', () => {
  it('is append-only with increasing sequence numbers', async () => {
    expect((await client.anchor('wf_1', 3, 'h3')).ok).toBe(true);
    expect(await client.anchor('wf_1', 3, 'hX')).toMatchObject({ code: 'ANCHOR_NOT_INCREASING' });
    expect((await client.anchor('wf_1', 7, 'h7')).ok).toBe(true);
    expect(await client.latestAnchor('wf_1')).toMatchObject({ seq: 7, headHash: 'h7', signerMsp: 'ADBankINMSP' });
  });
});
