'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ist, money } from '@/lib/format';
import type { BankOverview } from '@/lib/types';
import { Card, PageTitle, SimulatedTag, StatusChip } from './ui';

const POLL_MS = 2000;

const Yes = ({ ok, label }: { ok: boolean; label: string }) => (
  <span className={`inline-flex items-center gap-1 text-xs ${ok ? 'text-pass' : 'text-fail'}`}>
    <span aria-hidden>{ok ? '✓' : '✗'}</span>
    {label}
  </span>
);

function Section({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <Card className="overflow-x-auto">
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </Card>
  );
}

function LiveSwitch({ live, setLive, error }: { live: boolean; setLive: (v: boolean) => void; error: boolean }) {
  return (
    <button
      type="button"
      onClick={() => setLive(!live)}
      aria-pressed={live}
      title={live ? 'Refreshing every 2 seconds. Click to pause.' : 'Paused. Click to resume live updates.'}
      className="inline-flex items-center gap-2 rounded-full border border-line bg-white px-3 py-1.5 text-xs font-medium"
    >
      <span
        aria-hidden
        className={`h-2 w-2 rounded-full ${error ? 'bg-fail' : live ? 'animate-pulse bg-pass' : 'bg-slate-300'}`}
      />
      {error ? 'API unreachable, retrying' : live ? 'Live' : 'Paused'}
    </button>
  );
}

/**
 * The bank desk, kept live: it re-reads /api/bank/overview every 2 seconds (paused while the tab is
 * hidden), so in-flight settlements, exceptions, liquidity and the ledger feed move as workflows run.
 * Transactions that arrive while you watch are highlighted.
 */
export function BankDesk({ initial }: { initial: BankOverview }) {
  const [b, setB] = useState(initial);
  const [live, setLive] = useState(true);
  const [error, setError] = useState(false);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const seen = useRef(new Set(initial.ledger.map((t) => t.txId)));

  useEffect(() => {
    if (!live) return;
    let stopped = false;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const r = await fetch('/api/bank/overview', { cache: 'no-store' });
        if (!r.ok) throw new Error(String(r.status));
        const next = (await r.json()) as BankOverview;
        if (stopped) return;
        let added = next.ledger.filter((t) => !seen.current.has(t.txId)).map((t) => t.txId);
        // After Reset demo the whole feed is new: take it as the baseline instead of flashing it.
        if (added.length === next.ledger.length && next.ledger.length > 1) {
          seen.current = new Set();
          added = [];
        }
        next.ledger.forEach((t) => seen.current.add(t.txId));
        setB(next);
        setError(false);
        if (added.length) {
          setFresh(new Set(added));
          setTimeout(() => !stopped && setFresh(new Set()), 2500);
        }
      } catch {
        if (!stopped) setError(true);
      }
    };
    const id = setInterval(tick, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [live]);

  const th = 'px-5 py-2 text-left text-xs font-medium text-muted';
  const td = 'px-5 py-2.5 align-top';
  return (
    <>
      <PageTitle
        title="Bank operations"
        sub={`ADBankIN operations desk (demo user) · as of ${ist(b.asOf)}`}
        actions={<LiveSwitch live={live} setLive={setLive} error={error} />}
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="p-5">
          <div className="text-xs text-muted">FX provider tINR liquidity</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{money(b.liquidity.fxProviderTinr, { trimZeroMinor: true })}</div>
          <div className="mt-1 text-xs text-muted">tSGD received: {money(b.liquidity.fxProviderTsgd)}</div>
        </Card>
        <Card className="p-5">
          <div className="text-xs text-muted">PvP limit per settlement</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">{money(b.liquidity.pvpLimit, { trimZeroMinor: true })}</div>
          <div className="mt-1 text-xs text-muted">
            Network {b.liquidity.network} · members {b.liquidity.members.join(', ')} <SimulatedTag className="ml-1" />
          </div>
        </Card>
        <Card className="p-5">
          <div className="text-xs text-muted">In flight / exceptions</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums">
            {b.inFlight.length} / {b.exceptions.length}
          </div>
          <div className="mt-1 text-xs text-muted">Settlements running now · items needing a look</div>
        </Card>
      </div>

      <div className="mt-6 space-y-6">
        <Section title="Exceptions and fallbacks">
          {b.exceptions.length === 0 ? (
            <p className="px-5 py-4 text-sm text-muted">None. Run scenarios d, e and f from the Exporter view to see a fallback, a short payment and a duplicate.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={th}>Invoice</th>
                  <th className={th}>Exception</th>
                  <th className={th}>Detail</th>
                  <th className={th}>When</th>
                </tr>
              </thead>
              <tbody>
                {b.exceptions.map((x) => (
                  <tr key={`${x.invoiceId}-${x.kind}`} className="border-t border-line">
                    <td className={td}>
                      <Link className="whitespace-nowrap font-medium text-accent hover:underline" href={`/exporter/invoices/${x.invoiceId}`}>
                        {x.invoiceNumber}
                      </Link>
                    </td>
                    <td className={td}>{x.label}</td>
                    <td className={`${td} text-ink/80`}>{x.detail}</td>
                    <td className={`${td} whitespace-nowrap tabular-nums text-muted`}>{ist(x.at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>

        <Section title="In-flight settlements">
          {b.inFlight.length === 0 ? (
            <p className="px-5 py-4 text-sm text-muted">Nothing is settling right now.</p>
          ) : (
            <table className="w-full text-sm">
              <tbody>
                {b.inFlight.map((x) => (
                  <tr key={x.invoiceId} className="border-t border-line">
                    <td className={td}>{x.invoiceNumber}</td>
                    <td className={td}>
                      <StatusChip status={x.state} />
                    </td>
                    <td className={`${td} tabular-nums text-muted`}>since {ist(x.since)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>

        <Section title="Compliance queue" aside={<span className="text-xs text-muted">Off-chain checks and on-chain attestations</span>}>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Invoice</th>
                <th className={th}>Checks</th>
                <th className={th}>On the shared ledger</th>
              </tr>
            </thead>
            <tbody>
              {b.complianceQueue.map((q) => (
                <tr key={q.invoiceId} className="border-t border-line">
                  <td className={td}>
                    <div className="font-medium">{q.invoiceNumber}</div>
                    <div className="text-xs text-muted">
                      {q.exporter} → {q.buyer}
                    </div>
                  </td>
                  <td className={td}>
                    {q.failed.length === 0 ? (
                      <span className="text-xs text-pass">All checks pass</span>
                    ) : (
                      <ul className="space-y-0.5 text-xs">
                        {q.failed.map((f) => (
                          <li key={f.label} className="text-fail">
                            {f.label}
                            {f.scope !== 'invoice' ? ` (removes ${f.scope})` : ''}: {f.detail}
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className={`${td} space-x-3 whitespace-nowrap`}>
                    <Yes ok={q.onChain.exporterAttested} label="exporter attested" />
                    <Yes ok={q.onChain.buyerAttested} label="buyer attested" />
                    <Yes ok={q.onChain.buyerAllowListed} label="buyer allow-listed" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>

        <Section title="Shared ledger: latest committed transactions" aside={
            <span className="text-xs text-muted">
              {b.ledgerKind === 'drunix' ? 'DRUNIX network (LEDGER=drunix): read from the blocks, committed in real time' : 'In-memory ledger (LEDGER=fake)'}
            </span>
          }>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Block</th>
                <th className={th}>Function</th>
                <th className={th}>Submitted by</th>
                <th className={th}>Endorsed by</th>
                <th className={th}>Committed</th>
              </tr>
            </thead>
            <tbody>
              {b.ledger.map((t) => (
                <tr
                  key={t.txId}
                  className={`border-t border-line transition-colors duration-[2000ms] ${fresh.has(t.txId) ? 'bg-accent-soft' : ''}`}
                >
                  <td className={`${td} tabular-nums text-muted`}>{t.blockNumber}</td>
                  <td className={`${td} font-mono text-xs`}>{t.fn}</td>
                  <td className={td}>{t.submitter}</td>
                  <td className={`${td} text-xs`}>{t.endorsedBy.join(', ')}</td>
                  <td className={`${td} whitespace-nowrap tabular-nums text-muted`}>{ist(t.committedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      </div>
    </>
  );
}
