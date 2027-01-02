/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  eslint: { ignoreDuringBuilds: true },
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // One address for pages and API, used when the app is published (NEXT_PUBLIC_API_URL=same-origin).
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${process.env.API_PROXY_TARGET || "http://127.0.0.1:4000"}/api/:path*` }];
  },
  // The default of 30 seconds would cut off a plan or roadmap that the AI is still writing.
  // The second limit matches the backend: documents arrive as base64 in JSON, and Next.js would cut them at 10 MB.
  experimental: { proxyTimeout: 300_000, middlewareClientMaxBodySize: "28mb" },
};

export default nextConfig;
