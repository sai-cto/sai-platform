/**
 * Which build is running. An open console asks now and then; when the answer differs from its
 * own build it shows "A new version is available. Refresh" (src/app/_components/pwa.tsx).
 * Not secret: it only says which build is running.
 */
import { buildVersion } from '@/server/pwa';

export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json({ version: buildVersion() }, { headers: { 'Cache-Control': 'no-store' } });
}
