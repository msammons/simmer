import { NextResponse } from "next/server";

const PROD_ORIGIN = "https://simmer-morales.vercel.app";
const DEV_ICON_VER = "2";

export function GET() {
  const isDev = process.env.NEXT_PUBLIC_SIMMER_ENV === "dev";
  const manifest = {
    name: isDev ? "Simmer Dev" : "Simmer",
    short_name: isDev ? "Simmer Dev" : "Simmer",
    start_url: "/",
    display: "standalone",
    background_color: "#FAF6F1",
    theme_color: "#D9512F",
    icons: isDev
      ? [
          { src: `${PROD_ORIGIN}/icon-dev-192.png?v=${DEV_ICON_VER}`, sizes: "192x192", type: "image/png" },
          { src: `${PROD_ORIGIN}/icon-dev-512.png?v=${DEV_ICON_VER}`, sizes: "512x512", type: "image/png" },
        ]
      : [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
        ],
  };
  return NextResponse.json(manifest, {
    headers: {
      "Content-Type": "application/manifest+json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
