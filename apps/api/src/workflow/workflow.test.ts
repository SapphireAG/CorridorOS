import { verifyAgainstAnchor, verifyChain } from '@corridor/core';
import { subjectId } from '@corridor/ledger';
import { createDemoEnv, getScenario, scenarioInvoiceId, workflowIdFor, type DemoEnv, type Scenario } from '@corridor/scenarios';
import { beforeEach, describe, expect, it } from 'vitest';
import { runWorkflow, type WorkflowRequest } from './engine';
import { MemoryEventStore } from './store';

let env: DemoEnv;
let store: MemoryEventStore;

beforeEach(async () => {
  env = await createDemoEnv();
  store = new MemoryEventStore();
});

const req = (letter: string, over: Partial<WorkflowRequest> = {}): WorkflowRequest => {
  const s = ['a-friday-evening', 'b-small-midweek', 'c-compliance-removes-route', 'd-tokenized-fallback', 'e-short-payment-usd', 'f-duplicate-invoice']
    .map((id) => getScenario(id)!)
    .find((x) => x.letter === letter) as Scenario;
  return { invoiceId: scenarioInvoiceId(s), invoice: s.invoice, asOf: s.clock, scenario: s, profile: 'balanced', ...over };
};
const run = (r: WorkflowRequest) => runWorkflow({ env, store }, r);
const types = (ev: { type: string }[]) => ev.map((e) => e.type);
const payload = <T>(ev: { type: string; payload: unknown }[], type: string) => ev.find((e) => e.type === type)?.payload as T;
const bal = async (token: 'tSGD' | 'tINR', raw: string) => {
  const r = await env.ledger.evaluate('AuditorMSP', 'TokenizedDeposit:balanceOf', token, subjectId(raw));
  return r.ok ? BigInt(r.value) : -1n;
};

const HAPPY = ['INVOICE_RECEIVED', 'COMPLIANCE_PASSED', 'QUOTED', 'ROUTE_SELECTED', 'SETTLING', 'SETTLED', 'PAID_OUT', 'RECONCILED', 'AUDITED'];

describe('workflow engine', () => {
  it('(a) settles on the tokenized route by PvP, redeems tINR on payout, reconciles and anchors', async () => {
    const ev = await run(req('a'));
    expect(types(ev)).toEqual(HAPPY);
    expect(payload<{ routeId: string }>(ev, 'SETTLED').routeId).toBe('tokenized');
    expect(payload<{ status: string }>(ev, 'RECONCILED').status).toBe('matched');
    // tINR was minted to the exporter by the PvP and burned again when ADBankIN credited INR.
    expect(await bal('tINR', 'AABCK4821M')).toBe(0n);
    expect(await bal('tSGD', 'BUY-SG-001')).toBe(10_000_000n - 1_231_500n);
    // PvP is final at 16:05 IST; INR lands in ADBankIN's next 30-minute payout slot (16:30 IST), not "instantly".
    expect(ev.find((e) => e.type === 'SETTLED')!.at).toBe('2026-11-20T10:35:00.000Z');
    expect(ev.find((e) => e.type === 'PAID_OUT')!.at).toBe('2026-11-20T11:00:00.000Z');
    const reg = await env.client.getInvoice(payload<{ invoiceHash: string }>(ev, 'INVOICE_RECEIVED').invoiceHash);
    expect(reg.ok && reg.value.status).toBe('REALISED');
  });

  it('(b) settles on the correspondent route when it wins', async () => {
    const ev = await run(req('b'));
    expect(types(ev)).toEqual(HAPPY);
    expect(payload<{ routeId: string }>(ev, 'SETTLED').routeId).toBe('correspondent');
  });

  it('(c) never settles on a route the compliance gate removed', async () => {
    const ev = await run(req('c', { profile: 'cheapest', routeId: 'tokenized' }));
    const quoted = payload<{ candidates: { routeId: string; blockedByCompliance: boolean }[] }>(ev, 'QUOTED');
    expect(quoted.candidates.find((x) => x.routeId === 'tokenized')?.blockedByCompliance).toBe(true);
    // The exporter asked for tokenized, but a blocked route cannot be chosen.
    expect(payload<{ routeId: string }>(ev, 'ROUTE_SELECTED').routeId).toBe('correspondent');
  });

  it('(d) falls back to the correspondent route when PvP fails before finality, and no leg moves', async () => {
    const ev = await run(req('d'));
    expect(types(ev)).toEqual([
      'INVOICE_RECEIVED', 'COMPLIANCE_PASSED', 'QUOTED',
      'ROUTE_SELECTED', 'SETTLING', 'FALLBACK_REQUOTE',
      'ROUTE_SELECTED', 'SETTLING', 'SETTLED', 'PAID_OUT', 'RECONCILED', 'AUDITED',
    ]);
    const fb = payload<{ failedRoute: string; code: string; explanation: string[] }>(ev, 'FALLBACK_REQUOTE');
    expect(fb).toMatchObject({ failedRoute: 'tokenized', code: 'FAILED_BEFORE_FINALITY' });
    expect(fb.explanation.join(' ')).toContain('Neither leg moved');
    expect(payload<{ routeId: string }>(ev, 'SETTLED').routeId).toBe('correspondent');
    expect(await bal('tSGD', 'BUY-SG-001')).toBe(10_000_000n);
    expect(await bal('tINR', 'AABCK4821M')).toBe(0n);
    const execs = (await env.ledger.committed()).filter((t) => t.fn === 'PvPSettlement:execute');
    expect(execs).toHaveLength(0);
  });

  it('(e) reconciliation catches the short payment and names the bank that deducted', async () => {
    const ev = await run(req('e'));
    const r = payload<{ status: string; breaks: { type: string; party?: string }[]; explanation: string[] }>(ev, 'RECONCILED');
    expect(r.status).toBe('short_payment');
    expect(r.breaks[0]).toMatchObject({ type: 'SHORT_PAYMENT', party: 'USD correspondent (New York)' });
  });

  it('(f) the shared registry rejects the duplicate presentation; the original still runs', async () => {
    const dup = await run(req('f'));
    expect(types(dup)).toEqual(['INVOICE_RECEIVED', 'DUPLICATE_REJECTED', 'AUDITED']);
    expect(payload<{ reason: string }>(dup, 'DUPLICATE_REJECTED').reason).toContain('already registered by ADBankINMSP');
    expect(types(await run(req('a')))).toEqual(HAPPY);
  });

  it('stops at the compliance gate when the invoice fails, and still anchors the record', async () => {
    const r = req('a');
    const bad = { ...r.invoice, invoiceNumber: 'KTX-BAD-1', exporter: { ...r.invoice.exporter, pan: 'BADPAN' } };
    const ev = await run({ ...r, invoiceId: 'inv_bad', invoice: bad });
    expect(types(ev)).toEqual(['INVOICE_RECEIVED', 'COMPLIANCE_FAILED', 'AUDITED']);
  });

  it('lets the exporter confirm an eligible route other than the recommendation', async () => {
    const ev = await run(req('a', { routeId: 'correspondent' }));
    const sel = payload<{ routeId: string; chosenBy: string; explanation: string[] }>(ev, 'ROUTE_SELECTED');
    expect(sel).toMatchObject({ routeId: 'correspondent', chosenBy: 'exporter' });
    expect(sel.explanation[0]).toContain('The exporter chose');
  });

  it('is idempotent: running the same workflow again writes nothing new and moves no money twice', async () => {
    const first = await run(req('a'));
    const txCount = (await env.ledger.committed()).length;
    const second = await run(req('a'));
    expect(second.map((e) => e.hash)).toEqual(first.map((e) => e.hash));
    expect((await env.ledger.committed()).length).toBe(txCount);
  });

  it('produces a chain the auditor can verify against the on-chain anchor, and detects tampering', async () => {
    const r = req('a');
    const ev = await run(r);
    const wf = workflowIdFor(r.invoiceId);
    const anchor = await env.client.latestAnchor(wf);
    expect(anchor).toMatchObject({ seq: ev.length - 1, headHash: ev.at(-1)!.hash });
    expect(verifyAgainstAnchor(ev, anchor)).toMatchObject({ ok: true, unanchoredEvents: 0 });

    // Survives a JSON round trip (as the browser receives it): bigints become strings, hashes still match.
    const wire = JSON.parse(JSON.stringify(ev, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
    expect(verifyChain(wire).ok).toBe(true);

    store.tamper(wf, 7, (e) => ({ ...e, payload: { ...(e.payload as object), status: 'matched', received: { currency: 'INR', minor: 99n } } }));
    const v = verifyAgainstAnchor(await store.list(wf), anchor);
    expect(v.ok).toBe(false);
  });

  it('rejects an illegal transition', async () => {
    await expect(store.append('wf_x', { type: 'SETTLED', at: '2026-11-20T00:00:00Z', actor: 't', payload: {} }, 'k')).rejects.toThrow(
      /Illegal workflow transition START -> SETTLED/,
    );
  });

  it('catches every short payment across the six scenarios (demo metric)', async () => {
    let shortSent = 0;
    let caught = 0;
    for (const letter of ['a', 'b', 'c', 'd', 'e']) {
      const ev = await run(req(letter));
      const settled = payload<{ settlement: { deductions: { label: string }[] } }>(ev, 'SETTLED');
      if (settled?.settlement.deductions.some((d) => d.label === 'Unadvertised deduction')) shortSent += 1;
      if (payload<{ status: string }>(ev, 'RECONCILED')?.status === 'short_payment') caught += 1;
    }
    expect(shortSent).toBe(1);
    expect(caught).toBe(shortSent);
  });
});
