'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import type { ScenarioSummary } from '@/lib/types';
import { buttonCls, primaryButtonCls } from './ui';

export function DemoActions({ scenarios }: { scenarios: ScenarioSummary[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  const file = useRef<HTMLInputElement>(null);

  const post = async (url: string, body?: unknown) => {
    const r = await fetch(url, {
      method: 'POST',
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.message ?? `HTTP ${r.status}`);
    return j;
  };

  const loadScenario = (id: string) =>
    start(async () => {
      setError(null);
      menu.current?.removeAttribute('open');
      try {
        const j = await post(`/api/scenarios/${id}/load`);
        router.push(`/exporter/invoices/${j.invoiceId}`);
        router.refresh();
      } catch (e) {
        setError((e as Error).message);
      }
    });

  const upload = (f: File) =>
    start(async () => {
      setError(null);
      try {
        const j = await post('/api/invoices', JSON.parse(await f.text()));
        router.push(`/exporter/invoices/${j.id}`);
        router.refresh();
      } catch (e) {
        setError(e instanceof SyntaxError ? 'That file is not valid JSON.' : (e as Error).message);
      } finally {
        if (file.current) file.current.value = '';
      }
    });

  return (
    <>
      <details ref={menu} className="relative">
        <summary className={`${buttonCls} cursor-pointer list-none`}>Load demo scenario ▾</summary>
        <ul className="absolute right-0 z-10 mt-1 w-96 overflow-hidden rounded-lg border border-line bg-white shadow-lg">
          {scenarios.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                disabled={pending}
                onClick={() => loadScenario(s.id)}
                className="flex w-full gap-3 px-4 py-3 text-left text-sm hover:bg-canvas"
              >
                <span className="font-semibold text-muted">({s.letter})</span>
                <span>{s.title}</span>
              </button>
            </li>
          ))}
        </ul>
      </details>
      <button type="button" className={buttonCls} disabled={pending} onClick={() => start(async () => { await post('/api/demo/reset'); router.refresh(); })}>
        Reset demo
      </button>
      <label className={`${primaryButtonCls} cursor-pointer`}>
        New invoice (JSON)
        <input
          ref={file}
          type="file"
          accept="application/json,.json"
          className="sr-only"
          onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
        />
      </label>
      {error ? (
        <p role="alert" className="w-full text-right text-sm text-fail">
          {error}
        </p>
      ) : null}
    </>
  );
}
