import Link from 'next/link';
import { ist, money } from '@/lib/format';
import type { BankAuditReport as Report } from '@/lib/types';
import { PrintButton } from './PrintButton';
import { buttonCls, Card, primaryButtonCls, StatusChip } from './ui';

const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const routeNames = { correspondent: 'Correspondent', tokenized: 'Tokenized deposits' };
const verificationNames = { verified: 'Verified', partly_anchored: 'Partly anchored', no_anchor: 'No anchor available', failed: 'Verification failed' };
const reconciliationNames: Record<string, string> = { matched: 'Matched', short_payment: 'Short credit', missing_credit: 'Missing credit', overpayment: 'Overpayment' };
const td = 'px-4 py-3 align-top print:px-2 print:py-1.5';

export function BankAuditReport({ report }: { report: Report }) {
  const { period, totals, rows } = report;
  const csvQuery = new URLSearchParams({ year: String(period.year), month: String(period.month), format: 'csv' });
  const stats = [
    ['Payouts', totals.payouts], ['INR credited', money(totals.credited)], ['Matched credits', totals.matched],
    ['Short credits', totals.shortCredits], ['INR shortfall', money(totals.shortfall)], ['Route fallbacks', totals.fallbacks],
    ['Duplicate rejections', totals.duplicateRejections], ['Verified report rows', `${totals.verified} / ${totals.verificationDenominator}`],
  ];

  return (
    <section id="audit-report" aria-labelledby="audit-report-heading" className="bank-audit-print my-6 space-y-4 print:my-0 print:space-y-2.5">
      <Card className="space-y-4 p-5 print:space-y-2 print:p-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="hidden text-xs text-muted print:block">CorridorOS · Synthetic demo</p>
            <h2 id="audit-report-heading" className="text-lg font-semibold">Bank audit report</h2>
          </div>
          <div className="flex flex-wrap gap-2 print:hidden">
            <PrintButton>Print report</PrintButton>
            <a className={buttonCls} href={`/api/bank/audit-report?${csvQuery}`} download>Download CSV</a>
          </div>
        </div>
        <form action="/bank#audit-report" method="get" className="flex flex-wrap items-end gap-3 print:hidden">
          <div className="space-y-1 text-sm font-medium">
            <label htmlFor="audit-month" className="block">Month</label>
            <select id="audit-month" name="month" defaultValue={period.month} className="rounded-lg border border-line bg-white px-3 py-2">
              {months.map((month, i) => <option key={month} value={i + 1}>{month}</option>)}
            </select>
          </div>
          <div className="space-y-1 text-sm font-medium">
            <label htmlFor="audit-year" className="block">Year</label>
            <input id="audit-year" name="year" type="number" min={1900} max={9998} defaultValue={period.year} required className="w-24 rounded-lg border border-line px-3 py-2" />
          </div>
          <button type="submit" className={primaryButtonCls}>Apply period</button>
        </form>
        <p className="text-sm text-muted print:text-xs">
          {months[period.month - 1]} {period.year} IST, from {ist(period.startAt)} inclusive to {ist(period.endAt)} exclusive. The table includes workflows with activity in this period.
          Payout totals use the INR credit time. Fallbacks and duplicate rejections use their own event time. Audit coverage is fully verified workflows out of all report rows.
        </p>
        <p className="text-sm text-muted print:text-xs">This synthetic report covers the current demo session. Restarting the API or resetting the demo clears the report history.</p>
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4 print:grid-cols-4 print:gap-2">
          {stats.map(([label, value]) => (
            <div key={label} className="rounded-lg bg-canvas p-3 print:p-2">
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums print:mt-0 print:text-base">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Card className="overflow-x-auto print:overflow-visible">
        {rows.length ? (
          <table aria-label="Audit report transactions" className="w-full min-w-[950px] text-left text-sm print:min-w-0 print:text-xs">
            <thead className="border-b border-line text-xs text-muted">
              <tr>{['Invoice and instruction', 'Routes', 'Expected INR', 'Credited INR', 'Credit reference and value date', 'Reconciliation', 'Buyer authorization', 'Audit'].map((heading) => (
                <th key={heading} scope="col" className={td}>{heading}</th>
              ))}</tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.workflowId} className="break-inside-avoid border-b border-line last:border-b-0">
                  <td className={td}>
                    {row.invoiceId ? <Link className="font-medium text-accent hover:underline" href={`/exporter/invoices/${encodeURIComponent(row.invoiceId)}`}>{row.invoiceNumber}</Link> : row.invoiceNumber}
                    {row.instructionAmount ? <div className="mt-1 text-xs text-muted">{money(row.instructionAmount)}</div> : null}
                    <div className="mt-1"><StatusChip status={row.state} /></div>
                  </td>
                  <td className={td}>
                    <div>Selected {row.selectedRoute ? routeNames[row.selectedRoute] : '—'}</div>
                    <div>Final {row.finalRoute ? routeNames[row.finalRoute] : '—'}</div>
                    {row.fallbacks ? <div className="text-xs text-muted">{row.fallbacks} in-period {row.fallbacks === 1 ? 'fallback' : 'fallbacks'}</div> : null}
                  </td>
                  <td className={`${td} whitespace-nowrap tabular-nums`}>{row.expected ? money(row.expected) : '—'}</td>
                  <td className={`${td} whitespace-nowrap tabular-nums`}>
                    {row.credited ? money(row.credited) : '—'}
                    {row.credited && !row.payoutInPeriod ? <div className="text-xs text-muted">Outside period</div> : null}
                  </td>
                  <td className={td}>
                    {row.payoutReference ?? '—'}
                    {row.valueDate ? <div className="whitespace-nowrap text-xs text-muted">{row.valueDate} IST</div> : null}
                  </td>
                  <td className={td}>
                    {row.reconciliation ? reconciliationNames[row.reconciliation] ?? row.reconciliation : '—'}
                    {row.shortfall ? <div className="whitespace-nowrap text-xs text-muted">{money(row.shortfall)} short</div> : null}
                  </td>
                  <td className={td}>
                    {row.buyerAuthorization ? <>{row.buyerAuthorization.buyerName}<div className="text-xs text-muted">{money(row.buyerAuthorization.debit)} · {ist(row.buyerAuthorization.approvedAt)} (wall clock)</div></> : '—'}
                  </td>
                  <td className={td}>
                    <div className={row.verification === 'failed' ? 'text-fail' : ''}>{verificationNames[row.verification]}</div>
                    <div className="mt-1 flex flex-col gap-1 whitespace-nowrap text-xs font-medium text-accent print:hidden">
                      <Link className="hover:underline" href={`/bank/audit/${encodeURIComponent(row.workflowId)}`}>Payment details</Link>
                      <Link className="hover:underline" href={{ pathname: '/auditor', query: { workflowId: row.workflowId } }}>View audit</Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="p-5 text-sm text-muted">No workflow activity in this period.</p>}
      </Card>
    </section>
  );
}
