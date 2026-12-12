import { AuditViewer } from '@/components/AuditViewer';
import { PageTitle } from '@/components/ui';
import { api } from '@/lib/api';

export const dynamic = 'force-dynamic';

export default async function AuditorPage({ searchParams }: { searchParams: Promise<{ workflowId?: string | string[] }> }) {
  const { workflowId } = await searchParams;
  const selected = typeof workflowId === 'string' ? workflowId : undefined;
  const rows = await api.audits();
  return (
    <>
      <PageTitle
        title="Auditor"
        sub="Read-only regulator / auditor observer (demo user). Verify any payment end to end without calling three banks."
      />
      <AuditViewer key={selected} rows={rows} initialWorkflowId={selected} />
    </>
  );
}
