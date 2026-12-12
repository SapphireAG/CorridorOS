'use client';

import { buttonCls } from './ui';

export function PrintButton({ children }: { children: string }) {
  return <button type="button" className={`${buttonCls} print:hidden`} onClick={() => window.print()}>{children}</button>;
}
