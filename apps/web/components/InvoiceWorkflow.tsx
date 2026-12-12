'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { Profile, RouteId } from '@corridor/core';
import { ist, money } from '@/lib/format';
import type { QuotesResponse, WorkflowEvent, WorkflowResponse } from '@/lib/types';
import { CompareView } from './CompareView';
import { SettledPanel } from './SettledPanel';
import { Timeline } from './Timeline';
import { buttonCls, Card, StatusChip } from './ui';
import { WorkflowSteps } from './WorkflowSteps';

export function InvoiceWorkflow({ invoiceId, quotes, workflow, directDemo }: {
  invoiceId: string;
  quotes: QuotesResponse;
  workflow: WorkflowResponse | null;
  directDemo: boolean;
}) {
  const router = useRouter();
  const endpoint = `/api/invoices/${encodeURIComponent(invoiceId)}`;
  const [events, setEvents] = useState(workflow?.events ?? []);
  const [request, setRequest] = useState(workflow?.paymentRequest ?? null);
  const [running, setRunning] = useState(workflow?.running ?? false);
  const [buyerLink, setBuyerLink] = useState<{ requestId: string; url: string } | null>(null);
  const [copyMessage, setCopyMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const waiting = request?.status === 'pending';
  const buyerUrl = buyerLink && buyerLink.requestId === request?.id ? buyerLink.url : '';
  const started = running || events.length > 0 || request?.status === 'approved';
  const done = events.at(-1)?.type === 'AUDITED';

  useEffect(() => {
    if (!waiting) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch(`${endpoint}/workflow`, { cache: 'no-store' });
        if (!response.ok) throw new Error('Could not refresh the payment request.');
        const latest: WorkflowResponse = await response.json();
        if (stopped) return;
        setRequest(latest.paymentRequest);
        setEvents(latest.events);
        setRunning(latest.running);
        setError(null);
        if (latest.paymentRequest?.status !== 'pending') router.refresh();
      } catch {
        if (!stopped) setError('Could not refresh the payment request. Retrying…');
      } finally {
        if (!stopped) timer = setTimeout(poll, 1000);
      }
    }
    timer = setTimeout(poll, 1000);
    return () => { stopped = true; clearTimeout(timer); };
  }, [endpoint, waiting, router]);

  useEffect(() => {
    if (!started || done) return;
    const es = new EventSource(`${endpoint}/stream`);
    es.addEventListener('workflow', (m) => {
      const e: WorkflowEvent = JSON.parse((m as MessageEvent<string>).data);
      setEvents((prev) => (prev.some((x) => x.seq === e.seq) ? prev : [...prev, e].sort((a, b) => a.seq - b.seq)));
      setError(null);
      if (e.type === 'AUDITED') router.refresh();
    });
    es.addEventListener('end', () => es.close());
    es.onerror = () => setError('Lost the live connection to the API. Reload the page to catch up.');
    return () => es.close();
  }, [endpoint, started, done, router]);

  async function submit(profile: Profile, routeId: RouteId, action: 'request' | 'confirm', replace = false) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`${endpoint}/${action === 'request' ? 'payment-request' : 'confirm'}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ profile, routeId, ...(action === 'request' ? { replace } : {}) }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message ?? `HTTP ${response.status}`);
      if (action === 'request') {
        setRequest(body.paymentRequest);
        setBuyerLink({ requestId: body.paymentRequest.id, url: new URL(body.buyerPath, window.location.origin).href });
        setCopyMessage('');
      } else {
        setRunning(true);
      }
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(buyerUrl);
      setCopyMessage('Link copied.');
    } catch {
      setCopyMessage('Select the link field and copy it manually.');
    }
  }

  const reconciled = events.some((e) => e.type === 'RECONCILED');
  return (
    <div className="space-y-5">
      {started || waiting ? <WorkflowSteps current={reconciled ? 'settled' : 'timeline'} /> : null}
      {request ? (
        <Card className="space-y-3 px-6 py-5">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-semibold">Buyer payment request</h2>
            <StatusChip status={`BUYER_REQUEST_${request.status.toUpperCase()}`} />
          </div>
          <p className="text-sm text-muted">{money(request.debit)} buyer debit · {request.routeLabel}</p>
          {waiting ? (
            <>
              <p className="text-sm">Approval starts settlement. The link expires at {ist(request.expiresAt)} (wall clock).</p>
              {buyerUrl ? (
                <div className="flex flex-wrap gap-2">
                  <input aria-label="Buyer payment link" className="min-w-0 flex-1 rounded-lg border border-line px-3 py-2 text-sm" readOnly value={buyerUrl} onFocus={(e) => e.target.select()} />
                  <button type="button" className={buttonCls} onClick={() => void copyLink()}>Copy buyer link</button>
                </div>
              ) : <p className="text-sm text-muted">Replace the link to get a new copyable URL. The old link will stop working.</p>}
              {copyMessage ? <p role="status" className="text-sm">{copyMessage}</p> : null}
              <button type="button" className={buttonCls} disabled={busy} onClick={() => void submit(request.profile, request.routeId, 'request', true)}>Replace link</button>
            </>
          ) : null}
          {request.approvedAt ? <p className="text-sm">Approved {ist(request.approvedAt)} (wall clock).</p> : null}
          {request.status === 'expired' ? <p className="text-sm">Review the quotes below and create a new link.</p> : null}
          {request.reviewReason ? <p className="text-sm text-fail">{request.reviewReason}</p> : null}
        </Card>
      ) : null}
      {!started && !waiting ? (
        <CompareView key={request?.status ?? 'new'} invoiceId={invoiceId} initial={quotes} confirming={busy}
          onConfirm={directDemo && !request ? (profile, routeId) => void submit(profile, routeId, 'confirm') : undefined}
          onRequest={(profile, routeId) => void submit(profile, routeId, 'request')} />
      ) : null}
      {reconciled ? <SettledPanel invoiceId={invoiceId} events={events} /> : null}
      {started ? (
        <Card className="px-6 py-5">
          <h2 className="mb-4 text-sm font-semibold">Live timeline</h2>
          <Timeline events={events} live={!done} />
        </Card>
      ) : null}
      {error ? <p role="alert" className="text-sm text-fail">{error}</p> : null}
    </div>
  );
}
