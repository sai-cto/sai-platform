/** Where a manager's "Open portal" link leads (auth.ts createOpenLink): signs in and shows the home page. */
import { redirect } from 'next/navigation';
import { signInWithOpenLink } from './auth';
import { PORTAL_PATH } from './config';
import { deviceName, keepSignedIn, openPortal } from './session';

export async function enterPortal(token: string): Promise<never> {
  const portal = await openPortal();
  const result = portal && (await signInWithOpenLink(portal.ctx, token, await deviceName()));
  if (!result?.ok) redirect(`${PORTAL_PATH}/sign-in?link=used`);
  await keepSignedIn(result.token, result.expiresAt);
  redirect(PORTAL_PATH);
}
