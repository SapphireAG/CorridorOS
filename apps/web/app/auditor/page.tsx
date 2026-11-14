import { Card, PageTitle } from '@/components/ui';

export default function AuditorPage() {
  return (
    <>
      <PageTitle title="Auditor" sub="Read-only regulator / auditor observer (demo user)" />
      <Card className="p-8 text-sm text-muted">
        <p>Planned: search by invoice, the full event chain, and a Verify button that recomputes the hash chain in your browser and checks it against the on-chain AuditAnchor.</p>
        <p className="mt-2">This view needs the hash-chained audit log and the workflow engine (phase 5).</p>
      </Card>
    </>
  );
}
