import type { Metadata } from 'next';
import { BuyerPayment } from '@/components/BuyerPayment';

export const metadata: Metadata = {
  title: 'Authorize payment | CorridorOS',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default function PayPage() {
  return <BuyerPayment />;
}
