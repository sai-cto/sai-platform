/**
 * What someone sees when a customer link does not work: mistyped, expired, replaced or never
 * real. It says nothing about why, or whose link it was.
 */
export function LinkNotFound() {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center px-4 text-center" data-testid="link-not-found">
      <h1 className="text-2xl font-semibold text-zinc-900">This link isn’t working</h1>
      <p className="mt-3 text-lg text-zinc-700">
        It may have expired, or part of it may be missing. Please use the most recent link you were sent, or contact the company that sent it for a new one.
      </p>
    </main>
  );
}
