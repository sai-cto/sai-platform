/** The installed app's manifest. Why it lives here and not in app/manifest.ts: src/server/pwa.ts. */
import { appManifest } from '@/server/pwa';

export function GET() {
  return new Response(JSON.stringify(appManifest()), {
    headers: {
      'Content-Type': 'application/manifest+json; charset=utf-8',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
