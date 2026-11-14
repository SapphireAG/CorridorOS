'use client';

export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div className="mx-auto max-w-xl py-24 text-center">
      <h1 className="text-xl font-semibold">Something went wrong</h1>
      <p className="mt-2 text-muted">{error.message}</p>
      <button type="button" onClick={reset} className="mt-6 text-accent hover:underline">
        Try again
      </button>
    </div>
  );
}
