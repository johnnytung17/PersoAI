/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  eslint: { ignoreDuringBuilds: true },
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // Published app: plain http goes to https (Cloudflare passes the visitor's scheme on), and browsers are told to remember it.
  // Requests on this computer have no certificate and stay as they are.
  async redirects() {
    return [
      {
        source: "/:path*",
        has: [
          { type: "header", key: "x-forwarded-proto", value: "http" },
          { type: "host", value: "(?<name>.+)" },
        ],
        missing: [{ type: "host", value: "(localhost|127\\.0\\.0\\.1)" }],
        destination: "https://:name/:path*",
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: [{ key: "Strict-Transport-Security", value: "max-age=2592000" }] },
      {
        // Pages only: the API sets its own (the email-button pages have a stricter policy). No other site may show PersoAI in a frame.
        source: "/((?!api/).*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
  // One address for pages and API, used when the app is published (NEXT_PUBLIC_API_URL=same-origin).
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${process.env.API_PROXY_TARGET || "http://127.0.0.1:4000"}/api/:path*` }];
  },
  // The default of 30 seconds would cut off a plan or roadmap that the AI is still writing.
  // The second limit matches the backend: documents arrive as base64 in JSON, and Next.js would cut them at 10 MB.
  experimental: { proxyTimeout: 300_000, middlewareClientMaxBodySize: "28mb" },
};

export default nextConfig;
