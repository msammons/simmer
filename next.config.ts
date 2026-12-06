import type { NextConfig } from "next";
import { execSync } from "node:child_process";

// The release as YY.M.D (Pacific), with .1, .2 for later releases the same day: counted from today's commits on main.
function version() {
  const now = new Date(new Date().toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
  const base = `${now.getFullYear() % 100}.${now.getMonth() + 1}.${now.getDate()}`;
  try {
    const n = Number(execSync("git rev-list --count --first-parent --since=midnight HEAD", { env: { ...process.env, TZ: "America/Los_Angeles" } }).toString().trim());
    return n > 1 ? `${base}.${n - 1}` : base;
  } catch { return base; }
}

/** Build timestamp in Pacific time, formatted once at build time so server and client always agree. */
function builtAt() {
  return new Date().toLocaleString("en-US", {
    timeZone: "America/Los_Angeles",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // Baked into both the app and the server at build time; the app compares them to notice a newer version (see App.tsx).
  env: {
    NEXT_PUBLIC_BUILD: process.env.VERCEL_GIT_COMMIT_SHA || `local-${Date.now()}`,
    NEXT_PUBLIC_VERSION: version(),
    NEXT_PUBLIC_BUILT_AT: builtAt(),
    NEXT_PUBLIC_SIMMER_ENV: process.env.VERCEL_ENV === "preview" || (process.env.SIMMER_DATA_PREFIX && process.env.SIMMER_DATA_PREFIX !== "simmer") ? "dev" : "prod",
  },
  partialPrefetching: true,
  // Simmer may be framed only by itself and by the Safeway helper's panel (a Chrome helper page), never by other sites.
  headers() {
    const dev = process.env.NODE_ENV === "development";
    const appCsp = [
      "default-src 'self'",
      `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'self' chrome-extension:",
    ].join("; ");
    const swCsp = "default-src 'self'; script-src 'self'; connect-src 'self' https:; frame-ancestors 'self' chrome-extension:";
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      { source: "/sw.js", headers: [{ key: "Content-Security-Policy", value: swCsp }] },
      { source: "/((?!sw\\.js$).*)", headers: [{ key: "Content-Security-Policy", value: appCsp }] },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
