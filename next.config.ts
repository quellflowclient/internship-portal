import type { NextConfig } from "next";
import path from "node:path";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  // This project is its own root (a stray lockfile in the user's home dir confused Next's auto-detection).
  outputFileTracingRoot: path.join(__dirname),
  turbopack: { root: path.join(__dirname) },
  poweredByHeader: false,
  // Headless Chromium for PDFs of the HTML designs (docs/22 §12.5): kept out of the bundle, binary traced into the routes that print.
  serverExternalPackages: ["@sparticuz/chromium", "puppeteer-core"],
  outputFileTracingIncludes: {
    "/api/documents/[id]/pdf": ["./node_modules/.pnpm/@sparticuz+chromium@*/node_modules/@sparticuz/chromium/bin/**/*"],
    "/api/batches/[code]/zip": ["./node_modules/.pnpm/@sparticuz+chromium@*/node_modules/@sparticuz/chromium/bin/**/*"],
  },
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders },
      // Icons and images in /public change rarely: a day in the browser, a week on the CDN.
      {
        source: "/:file(favicon.ico|icon.png|apple-icon.png|logo.png|logo.svg|brand/.*)",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400" }],
      },
    ];
  },
};

export default nextConfig;
