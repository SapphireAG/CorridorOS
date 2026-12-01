import { humanizeDuration } from '@corridor/core/time';
import type { DemoMetrics } from '@/lib/types';
import { Card, SimulatedTag } from './ui';

const hours = (h: string | null) => (h === null ? '-' : humanizeDuration(Number(h) * 3_600_000));

function Tile({ label, children, foot, simulated = false }: { label: string; children: React.ReactNode; foot?: React.ReactNode; simulated?: boolean }) {
  return (
    <Card className="flex flex-col p-5">
      <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted">
        {label}
        {simulated ? <SimulatedTag /> : null}
      </div>
      <div className="mt-3 flex-1">{children}</div>
      {foot ? <div className="mt-3 border-t border-line pt-3 text-xs text-muted">{foot}</div> : null}
    </Card>
  );
}

function PerRoute({ m, value }: { m: DemoMetrics; value: (r: DemoMetrics['routes'][number]) => string }) {
  return (
    <dl className="space-y-2">
      {m.routes.map((r) => (
        <div key={r.routeId} className="flex items-baseline justify-between gap-3">
          <dt className="text-sm text-muted" title={r.routeLabel}>{r.routeLabel.split(' ')[0]}</dt>
          <dd className="whitespace-nowrap text-xl font-semibold tabular-nums">{value(r)}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The four numbers the demo must show, across every invoice on the desk. Quotes are the balanced
 * profile at each invoice's own demo instant; the bottom two fill in as payments run.
 */
export function Scorecard({ m }: { m: DemoMetrics }) {
  const { reconciliation: rec, audit } = m;
  const wins = m.routes.map((r) => `${r.routeLabel.split(' ')[0]} ${r.recommended}`).join(' · ');
  return (
    <section aria-label="Corridor scorecard" className="mb-8 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      <Tile label="All-in cost, average" simulated foot={<>Recommended (balanced): {wins}</>}>
        <PerRoute m={m} value={(r) => (r.avgAllInCostBps === null ? '-' : `${r.avgAllInCostBps} bps`)} />
      </Tile>
      <Tile label="Time until INR lands" simulated foot="From invoice received to INR credited, bank payout windows included">
        <PerRoute m={m} value={(r) => hours(r.avgHoursToInr)} />
      </Tile>
      <Tile
        label="Short payments caught"
        foot={rec.reconciled ? `${rec.reconciled} payment${rec.reconciled === 1 ? '' : 's'} reconciled against the quote` : 'Fills in as payments settle. Scenario e has a short payment.'}
      >
        <div className="text-3xl font-semibold tabular-nums">
          {rec.creditsBelowQuote ? `${rec.shortFlagged} of ${rec.creditsBelowQuote}` : '-'}
        </div>
        <div className="mt-1 text-sm text-muted">credits below the quoted amount, flagged and attributed</div>
      </Tile>
      <Tile
        label="Audit records verified"
        foot={audit.completed ? 'Hash chain recomputed and matched to the anchor on the shared ledger' : 'Fills in as workflows finish.'}
      >
        <div className={`text-3xl font-semibold tabular-nums ${audit.completed && audit.verified === audit.completed ? 'text-pass' : ''}`}>
          {audit.completed ? `${audit.verified} of ${audit.completed}` : '-'}
        </div>
        <div className="mt-1 text-sm text-muted">completed workflows, independently verifiable</div>
      </Tile>
    </section>
  );
}
