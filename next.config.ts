import type { NextConfig } from "next";

function r2RemotePatterns() {
  const url = process.env.R2_PUBLIC_URL;
  if (!url) return [];
  try {
    const parsed = new URL(url);
    return [{ protocol: parsed.protocol.replace(":", "") as "https" | "http", hostname: parsed.hostname, pathname: "/**" }];
  } catch {
    return [];
  }
}

function securityHeaders() {
  const scriptSrc =
    process.env.NODE_ENV === "production"
      ? "script-src 'self' 'unsafe-inline'"
      : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";
  const cspDirectives = [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data: https://fonts.gstatic.com",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self' https://sandbox.asaas.com",
    "object-src 'none'",
    ...(process.env.VERCEL === "1" ? ["upgrade-insecure-requests"] : []),
  ];
  return [
    { key: "Content-Security-Policy", value: cspDirectives.join("; ") },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  ];
}

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  distDir: process.env.PREVIEW_VALIDATION === "1" ? ".next-preview" : process.env.ADMIN_INTEGRATION_TEST === "1" ? ".next-integration" : ".next",
  images: {
    remotePatterns: r2RemotePatterns(),
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders(),
      },
    ];
  },
};
export default config;
