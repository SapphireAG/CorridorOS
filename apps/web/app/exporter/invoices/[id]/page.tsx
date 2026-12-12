import Link from 'next/link';
import { notFound } from 'next/navigation';
import { InvoiceWorkflow } from '@/components/InvoiceWorkflow';
import { CompliancePanel } from '@/components/CompliancePanel';
import { UseDemoClock } from '@/components/DemoClock';
import { ScenarioChip, StatusChip } from '@/components/ui';
import { api } from '@/lib/api';
import { ist, money } from '@/lib/format';

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [inv, quotes, wf] = await Promise.all([api.invoice(id), api.quotes(id, 'balanced'), api.workflow(id)]);
  if (!inv || !quotes) notFound();

  return (
    <div className="space-y-5">
      <UseDemoClock at={inv.asOf} />
      <nav className="text-sm text-muted">
        <Link href="/exporter" className="hover:text-ink">
          Invoices
        </Link>{' '}
        / <span className="text-ink">{inv.invoiceNumber}</span>
      </nav>

      <header className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-3xl font-semibold tracking-tight">{inv.invoiceNumber}</h1>
            <StatusChip status={inv.status} />
          </div>
          <p className="mt-2 text-muted">
            {inv.exporter} <span aria-hidden>→</span> {inv.buyer} · received {ist(inv.asOf)}
          </p>
          {inv.scenario ? (
            <details className="mt-2 max-w-3xl text-sm">
              <summary className="flex cursor-pointer list-none items-center gap-2 text-muted hover:text-ink">
                <ScenarioChip letter={inv.scenario.letter} />
                Demo scenario: {inv.scenario.title} ▾
              </summary>
              <p className="mt-2 text-muted">{inv.scenario.story}</p>
            </details>
          ) : null}
        </div>
        <div className="text-right">
          <div className="text-xs text-muted">Invoice amount</div>
          <div className="text-3xl font-semibold tabular-nums">{money(inv.amount)}</div>
        </div>
      </header>

      <InvoiceWorkflow key={inv.id} invoiceId={inv.id} quotes={quotes} workflow={wf} directDemo={inv.scenario !== null} />

      <CompliancePanel c={inv.compliance} invoiceHash={inv.invoiceHash} />
    </div>
  );
}
