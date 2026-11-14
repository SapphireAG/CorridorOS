import type { ComplianceResult } from '@corridor/core';
import { Card } from './ui';

const SCOPE: Record<string, string> = { invoice: 'Invoice', tokenized: 'Tokenized route', correspondent: 'Correspondent route' };

export function CompliancePanel({ c, invoiceHash }: { c: ComplianceResult; invoiceHash: string }) {
  return (
    <Card className="p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">Compliance gate</h2>
        <span className={`text-sm font-medium ${c.passed ? 'text-pass' : 'text-fail'}`}>
          {c.passed ? 'Invoice passed' : 'Invoice failed: no route may proceed'}
        </span>
      </div>
      <p className="mt-1 text-sm text-muted">A failed check removes the route (or the invoice) before scoring. It is never outscored.</p>
      <ul className="mt-4 divide-y divide-line text-sm">
        {c.checks.map((k) => (
          <li key={k.id} className="flex gap-3 py-2">
            <span aria-label={k.status} className={`w-4 shrink-0 font-semibold ${k.status === 'pass' ? 'text-pass' : 'text-fail'}`}>
              {k.status === 'pass' ? '✓' : '✕'}
            </span>
            <span className="min-w-0 flex-1">
              <span className="font-medium">{k.label}</span>
              <span className="block text-muted">{k.detail}</span>
            </span>
            <span className="shrink-0 text-xs text-muted">{SCOPE[k.scope] ?? k.scope}</span>
          </li>
        ))}
      </ul>
      <dl className="mt-4 grid gap-4 border-t border-line pt-4 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs text-muted">Purpose code</dt>
          <dd className="font-medium">
            {c.purposeCode} <span className="block text-xs font-normal text-muted">{c.purposeCodeLabel}</span>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">Realisation deadline</dt>
          <dd className="font-medium">{c.realisationDeadline}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-muted">Invoice hash (the only invoice data on the shared ledger)</dt>
          <dd className="truncate font-mono text-xs" title={invoiceHash}>
            {invoiceHash}
          </dd>
        </div>
      </dl>
    </Card>
  );
}
