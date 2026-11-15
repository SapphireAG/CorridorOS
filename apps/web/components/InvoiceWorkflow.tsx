'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import type { Profile } from '@corridor/core/optimizer';
import type { QuotesResponse, WorkflowEvent } from '@/lib/types';
import { CompareView } from './CompareView';
import { SettledPanel } from './SettledPanel';
import { Timeline } from './Timeline';
import { Card } from './ui';
import { WorkflowSteps } from './WorkflowSteps';

const TERMINAL = 'AUDITED';

/**
 * The exporter's three steps for one invoice: compare and confirm, watch the live timeline (SSE),
 * then the settled and reconciled result.
 */
export function InvoiceWorkflow({ invoiceId, quotes, initialEvents }: { invoiceId: string; quotes: QuotesResponse; initialEvents: WorkflowEvent[] }) {
  const router = useRouter();
  const [events, setEvents] = useState(initialEvents);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = events.length > 0;
  const done = events.at(-1)?.type === TERMINAL;

  useEffect(() => {
    if (!started || done) return;
    const es = new EventSource(`/api/invoices/${encodeURIComponent(invoiceId)}/stream`);
    es.addEventListener('workflow', (m) => {
      const e = JSON.parse((m as MessageEvent<string>).data) as WorkflowEvent;
      setEvents((prev) => (prev.some((x) => x.seq === e.seq) ? prev : [...prev, e].sort((a, b) => a.seq - b.seq)));
      if (e.type === TERMINAL) router.refresh();
    });
    es.addEventListener('end', () => es.close());
    es.onerror = () => setError('Lost the live connection to the API. Reload the page to catch up.');
    return () => es.close();
  }, [invoiceId, started, done, router]);

  const confirm = useCallback(
    async (profile: Profile, routeId: string) => {
      setConfirming(true);
      setError(null);
      try {
        const r = await fetch(`/api/invoices/${encodeURIComponent(invoiceId)}/confirm`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ profile, routeId }),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const w = await fetch(`/api/invoices/${encodeURIComponent(invoiceId)}/workflow`, { cache: 'no-store' });
        const body = (await w.json()) as { events: WorkflowEvent[] };
        // Start the stream even if the first event has not been written yet.
        setEvents(body.events.length ? body.events : [{ seq: -1 } as WorkflowEvent]);
        router.refresh();
      } catch (e) {
        setError(`Could not start the payment (${(e as Error).message}).`);
      } finally {
        setConfirming(false);
      }
    },
    [invoiceId, router],
  );

  if (!started) {
    return (
      <div className="space-y-3">
        <CompareView invoiceId={invoiceId} initial={quotes} onConfirm={confirm} confirming={confirming} />
        {error ? (
          <p role="alert" className="text-sm text-fail">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  const real = events.filter((e) => e.seq >= 0);
  const reconciled = real.some((e) => e.type === 'RECONCILED');
  return (
    <div className="space-y-5">
      <WorkflowSteps current={reconciled ? 'settled' : 'timeline'} />
      {reconciled ? <SettledPanel invoiceId={invoiceId} events={real} /> : null}
      <Card className="px-6 py-5">
        <h2 className="mb-4 text-sm font-semibold">Live timeline</h2>
        <Timeline events={real} live={!done} />
        {error ? (
          <p role="alert" className="mt-3 text-sm text-fail">
            {error}
          </p>
        ) : null}
      </Card>
    </div>
  );
}
