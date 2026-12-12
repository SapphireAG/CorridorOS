import type { ReactNode } from 'react';

export function SimulatedTag({ className = '' }: { className?: string }) {
  return (
    <span
      title="Illustrative seed data, not real fees or rates"
      className={`inline-flex items-center rounded border border-line px-1.5 py-px text-[10px] font-medium uppercase tracking-wide text-muted ${className}`}
    >
      simulated
    </span>
  );
}

const STATUS: Record<string, { label: string; cls: string }> = {
  BUYER_REQUEST_PENDING: { label: 'Waiting for buyer', cls: 'bg-amber-50 text-amber-800' },
  BUYER_REQUEST_EXPIRED: { label: 'Payment link expired', cls: 'bg-amber-50 text-amber-800' },
  BUYER_REQUEST_REVIEW_REQUIRED: { label: 'Request needs review', cls: 'bg-fail-soft text-fail' },
  BUYER_REQUEST_APPROVED: { label: 'Buyer approved', cls: 'bg-emerald-50 text-pass' },
  BUYER_AUTHORIZED: { label: 'Buyer authorized', cls: 'bg-emerald-50 text-pass' },
  QUOTED: { label: 'Quoted', cls: 'bg-accent-soft text-accent' },
  COMPLIANCE_FAILED: { label: 'Compliance failed', cls: 'bg-fail-soft text-fail' },
  INVOICE_RECEIVED: { label: 'Received', cls: 'bg-accent-soft text-accent' },
  COMPLIANCE_PASSED: { label: 'Compliance passed', cls: 'bg-accent-soft text-accent' },
  ROUTE_SELECTED: { label: 'Route selected', cls: 'bg-accent-soft text-accent' },
  SETTLING: { label: 'Settling', cls: 'bg-amber-50 text-amber-800' },
  FALLBACK_REQUOTE: { label: 'Falling back', cls: 'bg-amber-50 text-amber-800' },
  SETTLED: { label: 'Settled', cls: 'bg-emerald-50 text-pass' },
  PAID_OUT: { label: 'INR credited', cls: 'bg-emerald-50 text-pass' },
  RECONCILED: { label: 'Reconciled', cls: 'bg-emerald-50 text-pass' },
  AUDITED: { label: 'Realised and audited', cls: 'bg-emerald-50 text-pass' },
  SHORT_PAYMENT: { label: 'Short payment', cls: 'bg-amber-50 text-amber-800' },
  DUPLICATE_REJECTED: { label: 'Duplicate rejected', cls: 'bg-fail-soft text-fail' },
  SETTLEMENT_FAILED: { label: 'Settlement failed', cls: 'bg-fail-soft text-fail' },
};

export function StatusChip({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, cls: 'bg-slate-100 text-slate-700' };
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${s.cls}`}>{s.label}</span>;
}

export function ScenarioChip({ letter }: { letter: string }) {
  return (
    <span className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-line bg-white text-xs font-semibold text-muted">
      {letter}
    </span>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-xl border border-line bg-white ${className}`}>{children}</div>;
}

export function PageTitle({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {sub ? <p className="mt-1 text-sm text-muted">{sub}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export const buttonCls =
  'inline-flex items-center gap-1.5 rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium text-ink hover:bg-slate-50 disabled:opacity-50';
export const primaryButtonCls =
  'inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50';
