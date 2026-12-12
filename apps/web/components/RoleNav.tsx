'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

const ROLES = [
  { href: '/exporter', label: 'Exporter', who: 'Kaveri Textiles (demo user)' },
  { href: '/bank', label: 'Bank operations', who: 'ADBankIN ops (demo user)' },
  { href: '/auditor', label: 'Auditor', who: 'Read-only auditor (demo user)' },
];

/** Role switcher. No real auth in the prototype: seeded demo users. */
export function RoleNav({ children }: { children: ReactNode }) {
  const path = usePathname();
  if (path === '/pay') return null;
  return (
    <>
      <nav aria-label="Role" className="flex rounded-lg border border-line bg-canvas p-0.5 text-sm">
        {ROLES.map((r) => {
          const active = path.startsWith(r.href);
          return (
            <Link
              key={r.href}
              href={r.href}
              title={r.who}
              aria-current={active ? 'page' : undefined}
              className={`rounded-md px-3 py-1.5 font-medium ${active ? 'bg-white text-ink shadow-sm' : 'text-muted hover:text-ink'}`}
            >
              {r.label}
            </Link>
          );
        })}
      </nav>
      {children}
    </>
  );
}
