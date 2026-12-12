import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { DemoClock, DemoClockProvider } from '@/components/DemoClock';
import { RoleNav } from '@/components/RoleNav';
import { api } from '@/lib/api';
import './globals.css';

export const metadata: Metadata = {
  title: 'CorridorOS',
  description: 'One export invoice, two payment rails, one explained decision.',
};

export const dynamic = 'force-dynamic';

export default async function RootLayout({ children }: { children: ReactNode }) {
  const clock = await api.clock().catch(() => null);
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen font-sans antialiased">
        <DemoClockProvider>
        <div role="status" className="bg-ink px-4 py-1.5 text-center text-xs font-medium text-white print:hidden">
          Prototype on synthetic data. Fees, FX rates and holiday calendars are illustrative. No real money moves.
        </div>
        <header className="border-b border-line bg-white print:hidden">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-6 py-3">
            <Link href="/exporter" className="flex items-baseline gap-2">
              <span className="text-lg font-semibold tracking-tight text-accent">CorridorOS</span>
              <span className="hidden text-xs text-muted sm:inline">Singapore to India export payments</span>
            </Link>
            <RoleNav><DemoClock globalNow={clock?.now ?? null} /></RoleNav>
          </div>
        </header>
        <main className="mx-auto max-w-7xl px-6 py-8 print:max-w-none print:p-0">{children}</main>
        </DemoClockProvider>
      </body>
    </html>
  );
}
