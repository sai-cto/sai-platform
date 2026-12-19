import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { THEME_COOKIE, parseThemePreference, themeColorFor } from '@/core/theme';
import { ROLE_LABELS } from '@/core/rbac/roles';
import { listAccessibleBusinesses } from '@/core/tenancy/context';
import { logoutAction } from '@/server/auth-actions';
import { ActingAsBar } from '../_components/acting-as-bar';
import { requirePlatformContext } from '@/server/session';
import { APPLE_TOUCH_ICON, APP_MANIFEST_PATH, buildVersion } from '@/server/pwa';
import { AppRuntime } from '../_components/pwa';
import { Shell } from './_components/shell';
import { platformLinks, topLinks } from './_lib/nav';

/**
 * The installable app (docs/pwa.md). Only the signed-in console links the manifest and carries
 * the iPhone home-screen tags: customer pages (/l/…), sign-in and every other page do not, so
 * nobody but staff is ever offered to install it.
 */
export const metadata: Metadata = {
  manifest: APP_MANIFEST_PATH,
  icons: { icon: '/icon.svg', apple: APPLE_TOUCH_ICON },
  appleWebApp: { capable: true, title: 'SAI', statusBarStyle: 'default' },
};

/** Full-screen on iPhone: the page reaches under the notch and home bar; globals.css (--safe-*) keeps content clear of them. */
export async function generateViewport(): Promise<Viewport> {
  // The phone's status bar and the installed app's title bar match the light / dark choice.
  const theme = parseThemePreference((await cookies()).get(THEME_COOKIE)?.value);
  return { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: themeColorFor(theme) };
}

/**
 * The console frame. Everything it shows (links, businesses) is worked out on the server
 * from the signed-in person's permissions. Pages still check permissions themselves:
 * this layout is navigation, not security.
 */
export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const ctx = await requirePlatformContext();
  const businesses = await listAccessibleBusinesses(ctx.actor.id as string);
  const roleLabel = ctx.role
    ? ROLE_LABELS[ctx.role]
    : [...new Set(businesses.map((b) => ROLE_LABELS[b.role]))].join(' · ') || 'No access yet';

  const acting = ctx.actor.actingBy;
  const shell = (
    <Shell
      user={{ name: ctx.actor.name, email: ctx.actor.email, roleLabel }}
      top={topLinks(ctx, businesses.length)}
      platform={platformLinks(ctx)}
      businesses={businesses.map((b) => ({
        slug: b.slug,
        code: b.code,
        name: b.name,
        accentColor: b.accentColor,
      }))}
      signOut={logoutAction}
    >
      {children}
      <AppRuntime version={buildVersion()} enabled={process.env.NODE_ENV === 'production'} />
    </Shell>
  );
  if (!acting) return shell;
  return (
    <>
      <ActingAsBar by={acting.name} as={ctx.actor.name} role={roleLabel} />
      {shell}
    </>
  );
}
