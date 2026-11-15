import { fixedClock } from '@corridor/core';
import {
  CONTRACTS,
  InMemoryLedger,
  LedgerClient,
  PVP_TERMS_COLLECTION,
  seedLedger,
  subjectId,
  toWire,
  type Ledger,
  type LedgerSeed,
  type Org,
} from '@corridor/ledger';
import { describe, expect, it } from 'vitest';
import { contracts } from './corridor';
import { ChaincodeLedger } from './testing';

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
const H2 = 'b'.repeat(64);
const clock = fixedClock('2026-11-20T10:30:00Z');
const parties = { currency: 'SGD', exporter: { iec: 'AABCK4821M', bankBic: 'ADBKINBBXXX' }, buyer: { id: 'BUY-SG-001', bankBic: 'BYBKSGSGXXX' } };

const pvp = (client: LedgerClient, over: Partial<Parameters<LedgerClient['settlePvp']>[0]> = {}) =>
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

/** The same sequence of calls, run against any Ledger. Covers every contract and the main failure paths. */
async function script(ledger: Ledger): Promise<unknown[]> {
  const client = new LedgerClient(ledger);
  const out: unknown[] = [];
  await seedLedger(ledger, SEED);
  out.push(await client.registerInvoice(H, 'wf_1'));
  out.push(await client.registerInvoice(H, 'wf_1')); // retry of our own registration
  out.push(await client.registerInvoice(H, 'wf_other')); // duplicate from another workflow
  out.push(await client.view(parties, clock.now()));
  out.push(await pvp(client)); // settles
  out.push(await pvp(client)); // retry: same result, nothing moves twice
  out.push(await pvp(client, { settlementId: 'pvp_2', invoiceHash: H2 })); // invoice not registered
  out.push(await client.registerInvoice(H2, 'wf_2'));
  out.push(await pvp(client, { settlementId: 'pvp_3', invoiceHash: H2, buyerId: 'BUY-SG-003' })); // buyer not attested
  out.push(await pvp(client, { settlementId: 'pvp_4', invoiceHash: H2, tsgdMinor: 30_000_000n })); // above the PvP limit
  out.push(await client.redeem('AABCK4821M', 1_000n));
  out.push(await client.setInvoiceStatus(H, 'REALISED'));
  out.push(await client.anchor('wf_1', 3, 'c'.repeat(64)));
  out.push(await client.anchor('wf_1', 2, 'd'.repeat(64))); // must increase
  out.push(await client.anchor('wf_1', 9, 'e'.repeat(64)));
  out.push(await client.latestAnchor('wf_1'));
  out.push(await ledger.submit('AuditorMSP', 'InvoiceRegistry:register', 'f'.repeat(64), 'wf_x')); // read-only org
  out.push(await ledger.submit('ADBankINMSP', 'TokenizedDeposit:mint', 'tSGD', subjectId('BUY-SG-001'), '100')); // not the issuer
  out.push(await ledger.evaluate('AuditorMSP', 'TokenizedDeposit:listAllowList'));
  out.push(await ledger.evaluate('AuditorMSP', 'ComplianceAttestation:list'));
  out.push(await client.fxProviderBalances());
  return out;
}

const json = (v: unknown) => JSON.stringify(v, (_k, x: unknown) => (typeof x === 'bigint' ? `${x}n` : x));
const sorted = (m: ReadonlyMap<string, string>) => Object.fromEntries([...m.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));

async function seeded(refuse?: Org) {
  const ledger = new ChaincodeLedger({ clock, refuseEndorsement: (fn) => (fn === 'PvPSettlement:execute' ? refuse : undefined) });
  const client = new LedgerClient(ledger);
  await seedLedger(ledger, SEED);
  await client.registerInvoice(H, 'wf_1');
  return { ledger, client };
}

describe('corridor chaincode', () => {
  it('exposes exactly the transaction names the client and the fake ledger use', () => {
    const names = contracts.flatMap((C) => {
      const c = new C();
      return Object.getOwnPropertyNames(Object.getPrototypeOf(c))
        .filter((n) => n !== 'constructor' && !n.startsWith('_'))
        .map((n) => `${c.getName()}:${n}`);
    });
    expect(names.sort()).toEqual(Object.keys(CONTRACTS).sort());
  });

  it('gives the same results, world state, private data and events as the in-memory ledger', async () => {
    const fake = new InMemoryLedger({ clock });
    const cc = new ChaincodeLedger({ clock });
    const [a, b] = [await script(fake), await script(cc)];
    expect(json(b)).toBe(json(a));

    const internals = fake as unknown as { world: Map<string, string>; privateWorld: Map<string, string> };
    expect(sorted(cc.world.state)).toEqual(sorted(internals.world));
    expect(sorted(cc.world.priv)).toEqual(sorted(internals.privateWorld));
    const strip = (txs: Awaited<ReturnType<Ledger['committed']>>) => txs.map((t) => ({ ...t, endorsedBy: [] }));
    expect(strip(await cc.committed())).toEqual(strip(await fake.committed()));
    expect((await cc.committed()).length).toBeGreaterThan(20);
  });

  it('keeps the PvP terms off the public ledger', async () => {
    const { ledger, client } = await seeded();
    const r = await pvp(client);
    expect(r.ok).toBe(true);

    // The terms travel in the transient map, never as arguments (which are written into the block).
    const wire = toWire('PvPSettlement:propose', ['pvp_1', '{"secret":1}', '2026-11-20T10:31:00Z']);
    expect(wire.args).toEqual(['pvp_1', '2026-11-20T10:31:00Z']);
    expect(wire.transient).toEqual({ terms: '{"secret":1}' });

    // Token movements are public by design (the resulting balances are on-chain). The terms record, which
    // ties the invoice to a rate and both amounts, is private: public state holds its hash only.
    const publicState = [...ledger.world.state.values()].join('\n');
    expect(publicState).not.toContain('64.655445');
    expect(JSON.parse(ledger.world.state.get('PVP~pvp_1')!)).not.toHaveProperty('tinrMinor');
    expect(ledger.world.priv.get(`${PVP_TERMS_COLLECTION}/pvp_1`)).toContain('64.655445');

    // Names and IECs never go on-chain: the chaincode accepts pseudonymous holder ids only.
    expect(publicState).not.toContain('AABCK4821M');
    expect(publicState).not.toContain('BUY-SG-001');
  });

  it('refuses a PvP whose terms are not in the transient map', async () => {
    const { ledger } = await seeded();
    const r = await ledger.invoke('ADBankINMSP', 'PvPSettlement:propose', ['pvp_9', '2026-11-20T10:31:00Z']);
    expect(r).toMatchObject({ ok: false, code: 'INVALID_ARGUMENT' });
  });

  it('sets key-level endorsement: balances need their issuer, a PvP needs all three banks', async () => {
    const { ledger, client } = await seeded();
    expect(ledger.world.policyOrgs(`BAL~tINR~${subjectId('FXP-001')}`)).toEqual(['ADBankINMSP']);
    expect(ledger.world.policyOrgs(`BAL~tSGD~${subjectId('BUY-SG-001')}`)).toEqual(['BuyerBankSGMSP']);

    expect((await pvp(client)).ok).toBe(true);
    expect(ledger.world.policyOrgs('PVP~pvp_1')).toEqual(['ADBankINMSP', 'BuyerBankSGMSP', 'FXProviderMSP']);
    const exec = (await ledger.committed()).find((t) => t.fn === 'PvPSettlement:execute');
    expect(exec?.endorsedBy).toEqual(['ADBankINMSP', 'BuyerBankSGMSP', 'FXProviderMSP']);
    // A key that is not a balance or a PvP follows the chaincode-level policy.
    expect(ledger.world.policyOrgs(`INV~${H}`)).toBeUndefined();
  });

  it('commits nothing when a required peer refuses to endorse (scenario d)', async () => {
    const { ledger, client } = await seeded('FXProviderMSP');
    const before = sorted(ledger.world.state);
    const r = await pvp(client);
    expect(r).toMatchObject({ ok: false, code: 'FAILED_BEFORE_FINALITY' });
    expect(r.ok ? '' : r.message).toContain('ENDORSEMENT_REFUSED');
    // Only the proposal (a separate, earlier transaction) is on the ledger. No balance moved.
    const after = sorted(ledger.world.state);
    const changed = Object.keys(after).filter((k) => after[k] !== before[k]);
    expect(changed).toEqual(['PVP~pvp_1']);
    expect(JSON.parse(after['PVP~pvp_1']!)).toMatchObject({ status: 'PROPOSED' });
  });

  it('writes nothing when a contract fails', async () => {
    const { ledger } = await seeded();
    const before = sorted(ledger.world.state);
    const blocks = (await ledger.committed()).length;
    const r = await ledger.submit('BuyerBankSGMSP', 'TokenizedDeposit:transfer', 'tSGD', subjectId('BUY-SG-001'), subjectId('FXP-001'), '999999999999');
    expect(r).toMatchObject({ ok: false, code: 'INSUFFICIENT_BALANCE' });
    expect(sorted(ledger.world.state)).toEqual(before);
    expect((await ledger.committed()).length).toBe(blocks);
  });

  it('validates every argument at the chaincode boundary', async () => {
    const { ledger } = await seeded();
    const bad = async (as: string, fn: keyof typeof CONTRACTS, args: string[], transient?: Record<string, string>) =>
      ledger.invoke(as, fn, args, transient);
    const terms = {
      invoiceHash: H,
      payerBank: 'BuyerBankSGMSP',
      payeeBank: 'ADBankINMSP',
      payerHolder: subjectId('BUY-SG-001'),
      payeeHolder: subjectId('AABCK4821M'),
      buyerSubject: subjectId('BUY-SG-001'),
      exporterSubject: subjectId('AABCK4821M'),
      tsgdMinor: '100',
      tinrMinor: '6400',
      rate: '64',
    };

    expect(await bad('ADBankINMSP', 'InvoiceRegistry:register', ['not-a-hash', 'wf_1'])).toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(await bad('ADBankINMSP', 'TokenizedDeposit:mint', ['tUSD', subjectId('X'), '1'])).toMatchObject({ code: 'INVALID_ARGUMENT' });
    // A raw IEC is refused as a holder id: only pseudonyms go on-chain.
    expect(await bad('ADBankINMSP', 'TokenizedDeposit:allowList', ['tINR', 'AABCK4821M', '2027-01-01'])).toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(await bad('ADBankINMSP', 'AuditAnchor:anchor', ['wf_1', '1.5', 'c'.repeat(64)])).toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(await bad('ADBankINMSP', 'Network:init', ['{"members":[],"extra":1}'])).toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(await bad('ADBankINMSP', 'Network:init', ['not json'])).toMatchObject({ code: 'INVALID_ARGUMENT' });
    // Extra fields in the private terms (a buyer's name, say) are refused, not stored.
    expect(
      await bad('ADBankINMSP', 'PvPSettlement:propose', ['pvp_9', '2026-11-20T10:31:00Z'], { terms: JSON.stringify({ ...terms, buyerName: 'X' }) }),
    ).toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(
      await bad('ADBankINMSP', 'PvPSettlement:propose', ['pvp_9', '2026-11-20T10:31:00Z'], { terms: JSON.stringify(terms) }),
    ).toMatchObject({ ok: true });
    expect(await bad('EvilMSP', 'InvoiceRegistry:get', [H])).toMatchObject({ code: 'FORBIDDEN' });
  });

  it('sets one chaincode event per transaction carrying every contract event', async () => {
    const { ledger, client } = await seeded();
    await pvp(client);
    const exec = (await ledger.committed()).find((t) => t.fn === 'PvPSettlement:execute');
    expect(exec?.events.map((e) => e.name)).toEqual(['InvoiceStatus', 'PvpExecuted']);
  });
});
