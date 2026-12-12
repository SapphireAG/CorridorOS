'use client';

import { useEffect, useMemo, useState } from 'react';
import { verifyAgainstAnchor, type AnchorVerification, type AuditEvent } from '@corridor/core/audit';
import { ist } from '@/lib/format';
import type { AuditResponse } from '@/lib/types';
import { buttonCls, Card, primaryButtonCls, StatusChip } from './ui';

export interface AuditRow {
  workflowId: string;
  invoiceId: string;
  invoiceNumber: string;
  exporter: string;
  events: number;
  state: string | null;
}

/**
 * Verify runs here, in the browser: the same core/audit code the API uses recomputes every hash from
 * genesis and compares the result with the AuditAnchor read from the Auditor org's peer.
 */
export function AuditViewer({ rows, initialWorkflowId }: { rows: AuditRow[]; initialWorkflowId?: string }) {
  const started = rows.filter((r) => r.events > 0);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(initialWorkflowId ?? started[0]?.workflowId ?? null);
  const [data, setData] = useState<AuditResponse | null>(null);
  const [result, setResult] = useState<AnchorVerification | null>(null);
  const [tampered, setTampered] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || r.invoiceNumber.toLowerCase().includes(q) || r.exporter.toLowerCase().includes(q));
  }, [rows, query]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    setResult(null);
    setTampered(false);
    setError(null);
    setData(null);
    fetch(`/api/audit/${encodeURIComponent(selected)}`, { cache: 'no-store', signal: controller.signal })
      .then((r) => (r.ok ? (r.json() as Promise<AuditResponse>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(setData)
      .catch((e: Error) => { if (!controller.signal.aborted) setError(`Could not load the audit chain (${e.message}).`); });
    return () => controller.abort();
  }, [selected]);

  const events = useMemo(() => {
    if (!data) return [];
    if (!tampered) return data.events;
    // Demo: an insider quietly edits the reconciliation result in the off-chain log.
    return data.events.map((e) =>
      e.type === 'RECONCILED' ? { ...e, payload: { ...e.payload, status: 'matched', explanation: ['Edited after the fact.'] } } : e,
    );
  }, [data, tampered]);

  const verify = () => {
    if (!data) return;
    setResult(verifyAgainstAnchor(events as unknown as AuditEvent[], data.anchor ? { seq: data.anchor.seq, headHash: data.anchor.headHash } : undefined));
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <Card className="p-4">
        <label className="block text-xs font-medium text-muted" htmlFor="audit-search">
          Search by invoice number or exporter
        </label>
        <input
          id="audit-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="KTX-2026-0142"
          className="mt-1 w-full rounded-lg border border-line px-3 py-2 text-sm"
        />
        <ul className="mt-3 divide-y divide-line">
          {visible.map((r) => (
            <li key={r.workflowId}>
              <button
                type="button"
                disabled={r.events === 0}
                onClick={() => setSelected(r.workflowId)}
                className={`flex w-full items-center justify-between gap-3 px-2 py-2.5 text-left text-sm disabled:opacity-50 ${selected === r.workflowId ? 'bg-accent-soft' : 'hover:bg-slate-50'}`}
              >
                <span>
                  <span className="font-medium">{r.invoiceNumber}</span>
                  <span className="block text-xs text-muted">{r.exporter}</span>
                </span>
                <span className="text-right text-xs text-muted">{r.events ? `${r.events} events` : 'not started'}</span>
              </button>
            </li>
          ))}
        </ul>
      </Card>

      <div className="space-y-4">
        {error ? <Card className="p-5 text-sm text-fail">{error}</Card> : null}
        {!selected ? (
          <Card className="p-8 text-sm text-muted">No payment has run yet. Confirm a route on an invoice in the Exporter view, then come back.</Card>
        ) : data ? (
          <>
            <Card className="px-6 py-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="text-xs text-muted">Workflow</div>
                  <div className="font-mono text-sm">{data.workflowId}</div>
                  <div className="mt-2 text-xs text-muted">On-chain anchor (read by AuditorMSP)</div>
                  <div className="text-sm">
                    {data.anchor ? (
                      <>
                        event {data.anchor.seq} · <span className="font-mono">{data.anchor.headHash.slice(0, 16)}…</span> · signed by {data.anchor.signerMsp}
                      </>
                    ) : (
                      'none yet'
                    )}
                  </div>
                </div>
                <div className="flex flex-col items-end gap-2">
                  <button type="button" className={primaryButtonCls} onClick={verify}>
                    Verify
                  </button>
                  <label className="flex items-center gap-2 text-xs text-muted">
                    <input type="checkbox" checked={tampered} onChange={(e) => (setTampered(e.target.checked), setResult(null))} />
                    Demo: tamper with the off-chain log
                  </label>
                </div>
              </div>
              {result ? (
                <div
                  role="status"
                  className={`mt-4 rounded-lg px-4 py-3 text-sm ${result.ok ? 'bg-emerald-50 text-pass' : 'bg-fail-soft text-fail'}`}
                >
                  <div className="font-semibold">{result.ok ? 'PASS: the log matches the shared ledger' : 'FAIL: the log does not match'}</div>
                  <div className="mt-0.5">{result.explanation}</div>
                </div>
              ) : null}
            </Card>

            <Card className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted">
                  <tr>
                    <th className="px-4 py-2 font-medium">#</th>
                    <th className="px-4 py-2 font-medium">Event</th>
                    <th className="px-4 py-2 font-medium">Time (IST)</th>
                    <th className="px-4 py-2 font-medium">Previous hash</th>
                    <th className="px-4 py-2 font-medium">Hash</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((e) => (
                    <tr key={e.seq} className={`border-t border-line ${tampered && e.type === 'RECONCILED' ? 'bg-fail-soft' : ''}`}>
                      <td className="px-4 py-2 tabular-nums text-muted">{e.seq}</td>
                      <td className="px-4 py-2">
                        <StatusChip status={e.type} />
                      </td>
                      <td className="px-4 py-2 tabular-nums">{ist(e.at)}</td>
                      <td className="px-4 py-2 font-mono text-xs text-muted">{e.prevHash.slice(0, 12)}</td>
                      <td className="px-4 py-2 font-mono text-xs">{e.hash.slice(0, 12)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
            <details className="text-sm">
              <summary className={`${buttonCls} cursor-pointer list-none`}>Show raw events (JSON)</summary>
              <pre className="mt-2 max-h-96 overflow-auto rounded-lg border border-line bg-white p-3 text-xs">{JSON.stringify(events, null, 2)}</pre>
            </details>
          </>
        ) : (
          <Card className="p-8 text-sm text-muted">Loading…</Card>
        )}
      </div>
    </div>
  );
}
