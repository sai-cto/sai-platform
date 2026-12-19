import { stopActingAsAction } from '@/server/acting-as-actions';

/**
 * The bar across the top while a super admin acts as someone (src/core/auth/acting-as.ts): who is
 * acting as whom, and Stop. Shown in the console and in the field (crew) portals, so it can be
 * stopped from wherever the acted-as person's view is.
 */
export function ActingAsBar({ by, as, role }: { by: string; as: string; role: string }) {
  return (
    <form
      action={stopActingAsAction}
      role="note"
      data-testid="acting-as-banner"
      className="relative flex flex-wrap items-center justify-center gap-3 bg-amber-500 px-3 py-1.5 text-center text-sm font-semibold text-zinc-950 print:hidden"
    >
      <span>
        {by}, you are acting as {as} ({role}). What you change is real and logged as you.
      </span>
      <button
        type="submit"
        className="inline-flex min-h-9 items-center rounded bg-zinc-950 px-2.5 py-0.5 text-xs font-semibold text-white hover:bg-zinc-800"
      >
        Stop acting
      </button>
    </form>
  );
}
