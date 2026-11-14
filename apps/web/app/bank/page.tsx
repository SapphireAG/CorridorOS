import { Card, PageTitle } from '@/components/ui';

export default function BankPage() {
  return (
    <>
      <PageTitle title="Bank operations" sub="ADBankIN operations desk (demo user)" />
      <Card className="p-8 text-sm text-muted">
        <p>Planned: the compliance queue with attestations, in-flight settlements, the liquidity and limits panel, and exceptions and fallbacks.</p>
        <p className="mt-2">This view needs the workflow engine (phase 5) and the ledger fake (phase 4). The exporter view comes first.</p>
      </Card>
    </>
  );
}
