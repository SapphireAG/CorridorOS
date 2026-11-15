import { money } from '@/lib/format';
import type { MoneyWire, WorkflowEvent } from '@/lib/types';
import { Card, SimulatedTag, buttonCls } from './ui';

interface Recon {
  status: string;
  expected: MoneyWire;
  received: MoneyWire;
  difference: MoneyWire;
  breaks: Array<{ type: string; detail: string; party?: string }>;
  unadvertisedDeductions: Array<{ label: string; party: string; amount: MoneyWire }>;
  explanation: string[];
}

/** Settled step: expected vs received, who deducted what, and the realisation record. */
export function SettledPanel({ invoiceId, events }: { invoiceId: string; events: WorkflowEvent[] }) {
  const rec = events.find((e) => e.type === 'RECONCILED')?.payload as unknown as Recon | undefined;
  const settled = events.filter((e) => e.type === 'SETTLED').at(-1)?.payload as
    | { settlement?: { deductions?: Array<{ label: string; party: string; amount: MoneyWire }> } }
    | undefined;
  if (!rec) return null;
  const ok = rec.status === 'matched';
  const deductions = settled?.settlement?.deductions ?? [];

  return (
    <Card className="px-6 py-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className={`text-xs font-semibold uppercase tracking-wide ${ok ? 'text-pass' : 'text-amber-800'}`}>
            {ok ? 'Reconciled: matched' : rec.status === 'short_payment' ? 'Short payment caught' : `Reconciliation: ${rec.status.replace('_', ' ')}`}
          </div>
          <h2 className="mt-1 text-xl font-semibold">{rec.explanation[0]}</h2>
        </div>
        <a className={buttonCls} href={`/api/invoices/${encodeURIComponent(invoiceId)}/realisation-record?download=1`}>
          Download realisation record
        </a>
      </div>

      <dl className="mt-5 grid gap-4 sm:grid-cols-3">
        <div>
          <dt className="text-xs text-muted">Expected (quoted)</dt>
          <dd className="text-2xl font-semibold tabular-nums">{money(rec.expected)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Received</dt>
          <dd className="text-2xl font-semibold tabular-nums">{money(rec.received)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Difference</dt>
          <dd className={`text-2xl font-semibold tabular-nums ${rec.difference.minor.startsWith('-') ? 'text-fail' : ''}`}>
            {money(rec.difference, { signed: true })}
          </dd>
        </div>
      </dl>

      {deductions.length ? (
        <div className="mt-5">
          <h3 className="text-sm font-semibold">
            Deductions by bank <SimulatedTag className="ml-1" />
          </h3>
          <table className="mt-2 w-full text-sm">
            <tbody>
              {deductions.map((d) => {
                const unexpected = rec.unadvertisedDeductions.some((u) => u.label === d.label && u.party === d.party);
                return (
                  <tr key={`${d.party}-${d.label}`} className="border-t border-line">
                    <td className="py-1.5">{d.party}</td>
                    <td className="py-1.5 text-muted">
                      {d.label}
                      {unexpected ? <span className="ml-2 rounded bg-amber-50 px-1.5 py-px text-xs font-medium text-amber-800">not on the quote</span> : null}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{money(d.amount)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {rec.explanation.length > 1 ? (
        <ul className="mt-4 space-y-1 text-sm text-ink/80">
          {rec.explanation.slice(1).map((l) => (
            <li key={l}>· {l}</li>
          ))}
        </ul>
      ) : null}
      <p className="mt-4 text-xs text-muted">
        The realisation record is a simulated e-BRC/FIRA-style record for the prototype. It is not issued by a bank or DGFT.
      </p>
    </Card>
  );
}
