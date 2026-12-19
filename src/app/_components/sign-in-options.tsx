import { OAUTH_PROVIDERS, isDevLoginEnabled, listDevLoginUsers } from '@/core/auth/login';
import { ROLE_LABELS } from '@/core/rbac/roles';
import { isDemoMode } from '@/core/demo/demo';
import { demoLoginAction, devLoginAction } from '@/server/auth-actions';

/**
 * The ways to sign in on this site (Microsoft / Google, the demo password, the local dev login).
 * Shared by the console's login page and a portal's own sign-in page; `next` is where to land
 * afterwards (checked on the server: src/core/auth/return-path.ts).
 */
export async function SignInOptions({ next }: { next?: string }) {
  const devUsers = await listDevLoginUsers();
  const providers = OAUTH_PROVIDERS.filter((p) => p.isEnabled());
  return (
    <>
      {providers.length > 0 ? (
        <div className="mb-6 space-y-2">
          {providers.map((p) => (
            <a
              key={p.id}
              href={`/api/auth/${p.id}/start${next ? `?next=${encodeURIComponent(next)}` : ''}`}
              className="block rounded-md border border-neutral-300 bg-white px-3 py-2 text-center text-sm font-medium hover:bg-neutral-100"
            >
              Sign in with {p.label}
            </a>
          ))}
        </div>
      ) : null}

      {isDemoMode() ? (
        <section aria-labelledby="demo-login" className="rounded-lg border border-neutral-200 bg-white p-4">
          <h2 id="demo-login" className="text-sm font-semibold">
            Sign in to the test site
          </h2>
          <p className="mt-0.5 text-xs text-neutral-500">Use the email and password you were sent.</p>
          <form action={demoLoginAction} className="mt-3 space-y-3">
            {next ? <input type="hidden" name="next" value={next} /> : null}
            <div>
              <label htmlFor="demo-email" className="block text-xs font-medium text-neutral-700">Email</label>
              <input id="demo-email" name="email" type="email" autoComplete="username" required className="mt-1 h-9 w-full rounded-md border border-neutral-300 px-2.5 text-sm" />
            </div>
            <div>
              <label htmlFor="demo-password" className="block text-xs font-medium text-neutral-700">Password</label>
              <input id="demo-password" name="password" type="password" autoComplete="current-password" required className="mt-1 h-9 w-full rounded-md border border-neutral-300 px-2.5 text-sm" />
            </div>
            <button type="submit" className="h-9 w-full rounded-md bg-neutral-900 text-sm font-medium text-white">Sign in</button>
          </form>
        </section>
      ) : isDevLoginEnabled() ? (
        <section
          aria-labelledby="dev-login"
          className="rounded-lg border border-neutral-200 bg-white"
        >
          <div className="border-b border-neutral-200 px-4 py-3">
            <h2 id="dev-login" className="text-sm font-semibold">
              Dev login
            </h2>
            <p className="mt-0.5 text-xs text-neutral-500">
              Local development only. Pick a fake test user to sign in as.
            </p>
          </div>
          <ul className="divide-y divide-neutral-100">
            {devUsers.map((u) => (
              <li key={u.id}>
                <form action={devLoginAction}>
                  <input type="hidden" name="userId" value={u.id} />
                  {next ? <input type="hidden" name="next" value={next} /> : null}
                  <button
                    type="submit"
                    className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm hover:bg-neutral-50 focus-visible:bg-neutral-100 focus-visible:outline-none"
                  >
                    <span>
                      <span className="font-medium">{u.name}</span>
                      <span className="block text-xs text-neutral-500">{u.email}</span>
                    </span>
                    <span className="shrink-0 rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] text-neutral-600">
                      {u.platformRole
                        ? ROLE_LABELS[u.platformRole as keyof typeof ROLE_LABELS]
                        : 'Business role'}
                    </span>
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      ) : providers.length === 0 ? (
        <p className="rounded-md border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-600">
          No sign-in method is configured. See the README (“Signing in”).
        </p>
      ) : null}
    </>
  );
}
