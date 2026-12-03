/** Shown at once while an app page loads (a calm skeleton instead of a frozen screen). */
export default function Loading() {
  return (
    <div role="status" aria-live="polite" className="animate-pulse space-y-4" data-testid="page-loading">
      <span className="sr-only">Loading…</span>
      <div className="h-7 w-56 rounded bg-zinc-200" />
      <div className="h-4 w-80 max-w-full rounded bg-zinc-200/70" />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="h-40 rounded-lg border border-zinc-200 bg-white lg:col-span-2" />
        <div className="h-40 rounded-lg border border-zinc-200 bg-white" />
      </div>
      <div className="h-64 rounded-lg border border-zinc-200 bg-white" />
    </div>
  );
}
