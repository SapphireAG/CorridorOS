'use client';

import { useEffect, useState } from 'react';
import { ist, money } from '@/lib/format';
import type { MoneyWire } from '@/lib/types';
import { Card, primaryButtonCls } from './ui';

type BuyerView =
  | { status: 'pending'; invoiceNumber: string; exporter: string; debit: MoneyWire; expiresAt: string }
  | { status: 'approved' | 'expired' | 'review_required' | 'unavailable' };

const messages = {
  approved: 'Your simulated authorization was accepted. The exporter can follow settlement from their invoice.',
  expired: 'This link has expired. Ask the exporter for a new payment link.',
  review_required: 'The exporter needs to review the payment terms. Ask them for a new link.',
  unavailable: 'This link is unavailable. Ask the exporter to share an active payment link.',
};

export function BuyerPayment() {
  const [view, setView] = useState<BuyerView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState('');

  useEffect(() => {
    const load = () => setToken(window.location.hash.slice(1));
    load();
    window.addEventListener('hashchange', load);
    return () => window.removeEventListener('hashchange', load);
  }, []);

  useEffect(() => {
    setView(null);
    setError(null);
    if (!token) return;
    const controller = new AbortController();
    fetch('/api/buyer-requests/lookup', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }), signal: controller.signal,
    }).then(async (response) => {
      if (response.status === 404) setView({ status: 'unavailable' });
      else if (response.ok) setView(await response.json());
      else throw new Error('Could not load the payment request. Refresh to try again.');
    }).catch((e: Error) => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [token]);

  async function approve() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/buyer-requests/approve', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }),
      });
      const body = await response.json();
      if (response.status === 404) setView({ status: 'unavailable' });
      else if (body.status) setView(body as BuyerView);
      else throw new Error('Could not authorize the payment. Try again.');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="mx-auto max-w-xl space-y-5 p-6 sm:p-8">
      <h1 className="text-2xl font-semibold tracking-tight">Authorize payment</h1>
      {view?.status === 'pending' ? (
        <>
          <dl className="space-y-3 text-sm">
            <div><dt className="text-muted">Exporter</dt><dd className="font-medium">{view.exporter}</dd></div>
            <div><dt className="text-muted">Invoice reference</dt><dd className="font-medium">{view.invoiceNumber}</dd></div>
            <div><dt className="text-muted">Amount to authorize</dt><dd className="text-2xl font-semibold tabular-nums">{money(view.debit)}</dd></div>
            <div><dt className="text-muted">Link expires</dt><dd>{ist(view.expiresAt)}</dd></div>
          </dl>
          <p className="text-sm text-muted">This action authorizes a simulated debit and starts settlement.</p>
          <button type="button" className={primaryButtonCls} disabled={busy} onClick={() => void approve()}>{busy ? 'Authorizing…' : 'Approve simulated payment'}</button>
        </>
      ) : view ? <p role="status">{messages[view.status]}</p> : !error ? <p role="status">{token ? 'Loading payment request…' : 'Open the payment link shared by your exporter.'}</p> : null}
      {error ? <p role="alert" className="text-sm text-fail">{error}</p> : null}
    </Card>
  );
}
