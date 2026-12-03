// @ts-check

import { createRequire } from 'node:module';

// `allowedDevOrigins` (the dev-server origin allow-list used for physical-phone
// LAN testing) was added in Next.js 15.0.0. Read the installed Next version and
// only set the option when supported, so the Next 14 baseline remains warning-free.
const require = createRequire(import.meta.url);
const nextMajorVersion = Number.parseInt(
  require('next/package.json').version.split('.')[0] ?? '0',
  10,
);

/** @type {import('next').NextConfig} */
const nextConfig = {
  typescript: {
    ignoreBuildErrors: false,
  },
  // Run ESLint as its own required CI step. Next 15.5's bundled build-time
  // ESLint adapter passes options removed by newer ESLint APIs; avoid that
  // duplicate adapter while keeping the standalone `npm run lint` gate.
  eslint: {
    ignoreDuringBuilds: true,
  },
  
  // Enable React strict mode for development
  reactStrictMode: true,

  // Physical-phone LAN testing: allow the dev server to be reached from a phone
  // on the same Wi-Fi at https://10.174.123.177:3000. Newer Next.js releases
  // lock the dev server to known origins (localhost by default) and read this
  // allow-list; Next 14.2.x ignores it harmlessly. Keep it so upgrades keep
  // phone testing working.
  ...(nextMajorVersion >= 15
    ? { allowedDevOrigins: ['10.174.123.177'] }
    : {}),
  
  // Security mitigation: do not invoke the server-side image optimizer.
  // User-controlled AVIF uploads remain direct browser-served assets only.
  // The middleware.ts guard also returns 404 for direct /_next/image requests.
  images: {
    unoptimized: true,
    deviceSizes: [320, 480, 640, 750, 828, 1080, 1200, 1920, 2048],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
    minimumCacheTTL: 86400,
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**',
      },
    ],
  },
  
  compress: true,
  productionBrowserSourceMaps: false,
  
  experimental: {
    // Vercel Hobby build machines cap at 8 GB with no swap; a cold `next build`
    // of this app was getting OOM-killed silently during the compile phase.
    // Next 14.2 forks 4 static-generation workers by default (each loads the
    // whole app graph e.g. three.js) - limiting to 1 keeps peak memory well
    // below the cap. This machine reports 2 cores, so no parallelism is lost.
    cpus: 1,
    optimizePackageImports: [
      'lucide-react',
      'socket.io-client',
      '@vercel/analytics',
    ],
    serverActions: {
      bodySizeLimit: '2mb',
    },
  },
  
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-DNS-Prefetch-Control', value: 'on' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // VANTA Live needs camera + microphone. An empty allowlist `()` disables
          // getUserMedia for the site's OWN origin, blocking Go Live at the
          // Permissions-Policy layer before the browser permission prompt appears.
          // `(self)` grants the VANTA origin access while still denying third-party
          // iframes. FLoC (interest-cohort) stays disabled for privacy.
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), display-capture=(self), geolocation=(self), interest-cohort=()' },
        ],
      },
      {
        source: '/gomine-visit.html',
        headers: [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }, { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; sandbox allow-scripts; default-src 'none'; script-src https://app.gomine.social; connect-src https://app.gomine.social; img-src https://app.gomine.social" }],
      },
      {
        source: '/images/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        source: '/branding/pwa-192.png',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=86400, must-revalidate' }],
      },
      {
        source: '/sounds/vanta-ringtone.mp3',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=86400, must-revalidate' }],
      },
      {
        source: '/fonts/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        source: '/api/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' }],
      },
    ];
  },

  async redirects() {
    return [
      { source: '/wallet', destination: '/balance', permanent: false },
      { source: '/wallet/transactions', destination: '/balance/transactions', permanent: false },
      { source: '/wallet/withdraw', destination: '/balance/withdraw', permanent: false },
      { source: '/gift-store', destination: '/gifts', permanent: false },
    ];
  },

  poweredByHeader: false,
  distDir: '.next',
  trailingSlash: false,
  generateEtags: true,
};

// Next is also invoked directly by some hosting build configurations.
// Install the approved artwork before the production compiler snapshots public/.
export default async function config(phase) {
  if (phase === 'phase-production-build') {
    await import('./scripts/install-gift-reference-artwork.mjs');
  }
  return nextConfig;
}