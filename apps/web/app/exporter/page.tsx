import Link from 'next/link';
import { DemoActions } from '@/components/DemoActions';
import { Card, PageTitle, ScenarioChip, StatusChip } from '@/components/ui';
import { api } from '@/lib/api';
import { ist, money } from '@/lib/format';

export default async function InvoicesPage() {
  const [invoices, scenarios] = await Promise.all([api.invoices(), api.scenarios()]);

  return (
    <>
      <PageTitle
        title="Invoices"
        sub="Export invoices awaiting payment. Open one to compare routes before you commit."
        actions={<DemoActions scenarios={scenarios} />}
      />
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
              <th className="px-5 py-3 font-medium">Scenario</th>
              <th className="px-5 py-3 font-medium">Invoice</th>
              <th className="px-5 py-3 font-medium">Exporter → Buyer</th>
              <th className="px-5 py-3 text-right font-medium">Amount</th>
              <th className="px-5 py-3 font-medium">Received</th>
              <th className="px-5 py-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {invoices.map((inv) => (
              <tr key={inv.id} className="border-b border-line last:border-0 hover:bg-canvas">
                <td className="px-5 py-3">{inv.scenarioLetter ? <ScenarioChip letter={inv.scenarioLetter} /> : <span className="text-muted">-</span>}</td>
                <td className="px-5 py-3">
                  <Link href={`/exporter/invoices/${inv.id}`} className="font-medium text-accent hover:underline">
                    {inv.invoiceNumber}
                  </Link>
                </td>
                <td className="px-5 py-3">
                  <div>{inv.exporter}</div>
                  <div className="text-muted">{inv.buyer}</div>
                </td>
                <td className="px-5 py-3 text-right font-medium tabular-nums">{money(inv.amount)}</td>
                <td className="px-5 py-3 tabular-nums text-muted">{ist(inv.asOf)}</td>
                <td className="px-5 py-3">
                  <StatusChip status={inv.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
