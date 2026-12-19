import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Every console page depends on who is logged in, so pages render on each
  // request. Cache Components is deliberately left off (see docs/DECISIONS.md).
  poweredByHeader: false,
  // The floating Next.js badge covers the sidebar's user menu in development.
  devIndicators: false,
  experimental: {
    // CSV imports are uploaded through a server action. The default cap is 1 MB; files may
    // be up to 10 MB (MAX_FILE_BYTES), plus a little room for the form's own overhead.
    serverActions: { bodySizeLimit: '11mb' },
  },
  serverExternalPackages: ['postgres'],
  // The installable app (docs/pwa.md). The console runs straight behind AWS's load balancer
  // (no CDN), so these headers reach the browser as written.
  async headers() {
    const noCache = [
      { key: 'Cache-Control', value: 'no-cache' },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
    ];
    return [
      {
        // The service worker: the browser must check for a new one on every visit, or a deploy
        // would not reach installed apps.
        source: '/sw.js',
        headers: [
          ...noCache,
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
          { key: 'Content-Security-Policy', value: "default-src 'self'; script-src 'self'" },
        ],
      },
      { source: '/offline.html', headers: noCache },
      {
        // Where residents pay: no other site may show it inside a frame.
        source: '/resident/:path*',
        headers: [
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        ],
      },
      {
        // The shops' pictures, styles and scripts (src/core/sites/shop-host.ts).
        source: '/shop/:file*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=3600' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
        ],
      },
      {
        // A customer site's own images, styles and scripts (src/core/sites).
        source: '/:business/site/:file*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=3600' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
        ],
      },
      {
        source: '/pwa/:file*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=86400' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
};

export default nextConfig;
