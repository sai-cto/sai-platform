/**
 * Who is using the resident portal: the cookie, the account behind it, and what is theirs. Every
 * page and action calls requireResident() or currentSession() itself; a layout is not a guard.
 */
import { cache } from 'react';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { accountPortalContext } from '@/core/accounts/account-portal';
import { NotFoundError } from '@/core/errors';
import type { BusinessContext } from '@/core/tenancy/context';
import { sessionCookieOptions } from '@/server/session-cookie';
import { loadSettings, type SareSettings } from '../settings';
import { loadResident, type Resident } from './access';
import { accountForToken } from './auth';
import { PORTAL_PATH, portalEnvironment } from './config';

const COOKIE = 'sa_resident';

export type PortalSession = { resident: Resident; sessionId: string };

/** The portal for this server, or null when the module or the portal is switched off. */
export const openPortal = cache(async (): Promise<{ ctx: BusinessContext; settings: SareSettings } | null> => {
  try {
    const ctx = await accountPortalContext('sare', portalEnvironment(), 'Resident portal');
    const settings = await loadSettings(ctx);
    return settings.residentPortal ? { ctx, settings } : null;
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
});

export const currentSession = cache(async (): Promise<PortalSession | null> => {
  const token = await sessionToken();
  if (!token) return null;
  const portal = await openPortal();
  const found = portal && (await accountForToken(portal.ctx, token));
  if (!found) return null;
  const resident = await loadResident(portal.ctx, found.account);
  return resident ? { resident, sessionId: found.sessionId } : null;
});

export async function requireResident(): Promise<PortalSession> {
  return (await currentSession()) ?? redirect(`${PORTAL_PATH}/sign-in`);
}

export async function sessionToken(): Promise<string | undefined> {
  return (await cookies()).get(COOKIE)?.value;
}

export async function keepSignedIn(token: string, expiresAt: Date): Promise<void> {
  (await cookies()).set(COOKIE, token, sessionCookieOptions(expiresAt));
}

export async function forgetSession(): Promise<void> {
  (await cookies()).delete(COOKIE);
}

/** "Safari on iPhone", for the list of signed-in devices. */
export async function deviceName(): Promise<string> {
  const agent = (await headers()).get('user-agent') ?? '';
  const browser = /Edg\//.test(agent) ? 'Edge' : /Firefox\//.test(agent) ? 'Firefox' : /Chrome\/|CriOS\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : 'A browser';
  const system = /iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) ? 'iPad' : /Android/.test(agent) ? 'Android' : /Mac OS X/.test(agent) ? 'Mac' : /Windows/.test(agent) ? 'Windows' : /Linux/.test(agent) ? 'Linux' : 'another device';
  return `${browser} on ${system}`;
}
