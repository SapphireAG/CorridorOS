import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="py-24 text-center">
      <h1 className="text-xl font-semibold">Invoice not found</h1>
      <p className="mt-2 text-muted">It may have been cleared by a demo reset.</p>
      <Link href="/exporter" className="mt-6 inline-block text-accent hover:underline">
        Back to invoices
      </Link>
    </div>
  );
}
