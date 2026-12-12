import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { PrintButton } from '@/components/PrintButton';
import { buttonCls, Card, StatusChip } from '@/components/ui';
import { api } from '@/lib/api';
import { ist, money } from '@/lib/format';

const routeLabels = { correspondent: 'Correspondent banking', tokenized: 'Tokenized deposits (PvP)' };
const cell = 'px-3 py-2 align-top print:px-1.5 print:py-1';

function Fields({ items }: { items: Array<[string, ReactNode]> }) {
  return (
    <dl className="mt-3 grid gap-x-5 gap-y-2 text-sm sm:grid-cols-2 print:mt-2 print:grid-cols-2 print:gap-y-1 print:text-xs">
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-muted">{label}</dt>
          <dd className="break-words">{value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export default async function PaymentEvidencePage({ params }: { params: Promise<{ workflowId: string }> }) {
  const { workflowId } = await params;
  const evidence = await api.paymentEvidence(workflowId);
  if (!evidence) notFound();
  const { payment, history, anchor, verification, exporter, buyer, unexpectedDeductions } = evidence;
  const approval = payment.buyerAuthorization;

  return (
    <article className="payment-evidence-print mx-auto max-w-5xl space-y-4 print:max-w-none print:space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-muted">CorridorOS · Synthetic demo</p>
          <h1 className="mt-1 text-2xl font-semibold print:text-xl">Payment audit evidence</h1>
          <p className="mt-1 text-sm text-muted">Invoice {payment.invoiceNumber} · {payment.workflowId}</p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <Link className={buttonCls} href="/bank#audit-report">Bank report</Link>
          <Link className={buttonCls} href={{ pathname: '/auditor', query: { workflowId } }}>Verify audit chain</Link>
          <PrintButton>Print evidence</PrintButton>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 print:grid-cols-2 print:gap-3">
        <Card className="break-inside-avoid p-4 print:p-2.5">
          <h2 className="text-sm font-semibold">Payment details</h2>
          <Fields items={[
            ['Status', <StatusChip key="status" status={payment.state} />],
            ['Instruction amount', payment.instructionAmount ? money(payment.instructionAmount) : null],
            ['Export beneficiary', exporter], ['Ordering party', buyer ?? approval?.buyerName],
            ['Selected route', payment.selectedRoute ? routeLabels[payment.selectedRoute] : null],
            ['Final route', payment.finalRoute ? routeLabels[payment.finalRoute] : null],
            ['Settlement reference', payment.settlementReference],
            ['Credit reference', payment.payoutReference],
            ['Credit value date (IST)', payment.valueDate],
            ['Credit time', payment.paidAt ? ist(payment.paidAt) : null],
          ]} />
        </Card>

        <Card className="break-inside-avoid p-4 print:p-2.5">
          <h2 className="text-sm font-semibold">Authorization and reconciliation</h2>
          <Fields items={[
            ['Buyer request ID', approval?.requestId],
            ['Approved debit', approval ? money(approval.debit) : null],
            ['Approved at (wall clock)', approval ? ist(approval.approvedAt) : null],
            ['Reconciliation', payment.reconciliation?.replaceAll('_', ' ')],
            ['Expected credit', payment.expected ? money(payment.expected) : null],
            ['Credited INR', payment.credited ? money(payment.credited) : null],
            ['Shortfall', payment.shortfall ? money(payment.shortfall) : null],
            ['Unexpected deductions', unexpectedDeductions.length ? unexpectedDeductions.map((d) => `${d.party} · ${money(d.amount)}`).join(', ') : null],
          ]} />
        </Card>
      </div>

      <Card className="break-inside-avoid p-4 print:p-2.5">
        <h2 className="text-sm font-semibold">Ledger verification</h2>
        <p className={`mt-1 text-sm print:text-xs ${verification.ok ? 'text-pass' : 'text-muted'}`}>{verification.explanation}</p>
        {anchor ? <Fields items={[
          ['Anchor transaction', anchor.txId], ['Submitting organization', anchor.signerMsp],
          ['Anchored sequence', anchor.seq], ['Anchor time', ist(anchor.anchoredAt)],
          ['Anchor hash', <span key="hash" className="break-all font-mono text-xs">{anchor.headHash}</span>],
        ]} /> : null}
      </Card>

      <Card className="overflow-x-auto print:overflow-visible">
        <h2 className="px-4 pt-3 text-sm font-semibold">Action history</h2>
        <table className="mt-2 w-full text-left text-xs print:text-[11px]">
          <thead className="border-y border-line text-muted">
            <tr>{['Seq', 'Event time (IST)', 'Action', 'Actor', 'Reference', 'Hash prefix'].map((label) => <th key={label} scope="col" className={cell}>{label}</th>)}</tr>
          </thead>
          <tbody>
            {history.map((event) => (
              <tr key={event.seq} className="break-inside-avoid border-b border-line last:border-b-0">
                <td className={cell}>{event.seq}</td>
                <td className={`${cell} whitespace-nowrap`}>{ist(event.at).replace(/ IST$/, '')}</td>
                <td className={`${cell} break-words`}>{event.action.replaceAll('_', ' ')}</td>
                <td className={cell}>{event.actor}</td>
                <td className={`${cell} max-w-40 break-all`}>{event.reference ?? '—'}</td>
                <td className={`${cell} font-mono`}>{event.hash.slice(0, 12)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <p className="text-xs text-muted">Workflow event times use the demo clock. Buyer approval uses the wall clock. Amounts and payment activity are simulated.</p>
    </article>
  );
}
