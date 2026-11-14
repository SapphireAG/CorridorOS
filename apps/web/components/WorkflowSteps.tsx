const STEPS = [
  { id: 'compare', label: 'Compare routes' },
  { id: 'timeline', label: 'Live timeline' },
  { id: 'settled', label: 'Settled and reconciled' },
] as const;

export type WorkflowStep = (typeof STEPS)[number]['id'];

export function WorkflowSteps({ current }: { current: WorkflowStep }) {
  return (
    <ol className="flex flex-wrap gap-2 text-sm" aria-label="Workflow step">
      {STEPS.map((s, i) => (
        <li
          key={s.id}
          aria-current={s.id === current ? 'step' : undefined}
          className={`flex items-center gap-2 rounded-full border px-4 py-1.5 ${s.id === current ? 'border-accent bg-accent-soft font-medium text-accent' : 'border-line text-muted'}`}
        >
          <span className="tabular-nums">{i + 1}</span> {s.label}
        </li>
      ))}
    </ol>
  );
}
