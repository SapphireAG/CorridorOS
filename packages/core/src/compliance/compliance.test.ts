import { describe, expect, it } from 'vitest';
import { testInvoice, testRefData } from '../testing/fixtures';
import { evaluateCompliance } from './engine';

describe('compliance gate', () => {
  it('passes a clean invoice and assigns purpose code and deadline', () => {
    const r = evaluateCompliance(testInvoice(), testRefData(), '2026-11-20');
    expect(r.passed).toBe(true);
    expect(r.blockedRoutes).toEqual({});
    expect(r.purposeCode).toBe('P0102');
    expect(r.realisationDeadline).toBe('2027-08-05');
  });

  it('fails the invoice on malformed PAN, IEC or GSTIN', () => {
    const inv = testInvoice();
    const bad = { ...inv, exporter: { ...inv.exporter, pan: 'ABC123', iec: 'X', gstin: '29ZZZZZ9999Z1Z5' } };
    const r = evaluateCompliance(bad, testRefData(), '2026-11-20');
    expect(r.passed).toBe(false);
    const failed = r.checks.filter((c) => c.status === 'fail').map((c) => c.id);
    expect(failed).toEqual(expect.arrayContaining(['exporter.pan', 'exporter.iec', 'exporter.gstin']));
  });

  it('flags GSTIN that does not embed the PAN', () => {
    const inv = testInvoice();
    const r = evaluateCompliance({ ...inv, exporter: { ...inv.exporter, gstin: '29ABCPK9999F1Z5' } }, testRefData(), '2026-11-20');
    expect(r.checks.find((c) => c.id === 'exporter.gstin')?.status).toBe('fail');
  });

  it('fails on a sanctions match regardless of punctuation and case', () => {
    const inv = testInvoice();
    const r = evaluateCompliance({ ...inv, buyer: { ...inv.buyer, name: 'blocked trading, llc' } }, testRefData(), '2026-11-20');
    expect(r.passed).toBe(false);
    expect(r.checks.find((c) => c.id === 'sanctions')?.detail).toMatch(/SYNTH-SDN-0007/);
  });

  it('fails on expired buyer KYB', () => {
    const ref = testRefData({ buyerKyb: { 'BUY-SG-001': { status: 'verified', verifiedBy: 'BuyerBankSG', expiresOn: '2026-10-31' } } });
    expect(evaluateCompliance(testInvoice(), ref, '2026-11-20').passed).toBe(false);
  });

  it('removes only the tokenized route when an on-chain attestation is missing', () => {
    const ref = testRefData({ tokenizedAttestations: { exporterIecs: ['ABCPK1234F'], buyerIds: [] } });
    const r = evaluateCompliance(testInvoice(), ref, '2026-11-20');
    expect(r.passed).toBe(true);
    expect(Object.keys(r.blockedRoutes)).toEqual(['tokenized']);
    expect(r.blockedRoutes.tokenized?.[0]).toMatch(/no BuyerBankSG attestation/);
  });

  it('applies route-scoped HS restrictions to that route only', () => {
    const ref = testRefData({ hsRestrictions: [{ prefix: '6211', reason: 'pilot excludes apparel', routes: ['tokenized'] }] });
    const r = evaluateCompliance(testInvoice(), ref, '2026-11-20');
    expect(r.passed).toBe(true);
    expect(r.blockedRoutes.tokenized).toHaveLength(1);
  });

  it('fails after the realisation deadline', () => {
    expect(evaluateCompliance(testInvoice(), testRefData(), '2027-08-06').passed).toBe(false);
  });
});
