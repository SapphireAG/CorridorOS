import { BankDesk } from '@/components/BankDesk';
import { api } from '@/lib/api';

export const dynamic = 'force-dynamic';

export default async function BankPage() {
  const b = await api.bank();
  if (!b) return null;
  return <BankDesk initial={b} />;
}
