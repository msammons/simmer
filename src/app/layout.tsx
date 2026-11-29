import type { Metadata, Viewport } from "next";
import "./globals.css";

const isDev = process.env.NEXT_PUBLIC_SIMMER_ENV === "dev";
const appName = isDev ? "Simmer Dev" : "Simmer";
const PROD_ORIGIN = "https://simmer-morales.vercel.app";
const DEV_ICON_VER = "2";

export const metadata: Metadata = {
  title: appName,
  appleWebApp: { capable: true, title: appName, statusBarStyle: "default" },
  icons: isDev
    ? {
        icon: [
          { url: `${PROD_ORIGIN}/icon-dev.svg?v=${DEV_ICON_VER}`, type: "image/svg+xml" },
          { url: `${PROD_ORIGIN}/icon-dev-192.png?v=${DEV_ICON_VER}` },
        ],
        apple: `${PROD_ORIGIN}/apple-touch-icon-dev.png?v=${DEV_ICON_VER}`,
      }
    : { icon: [{ url: "/icon.svg", type: "image/svg+xml" }, { url: "/icon-192.png" }], apple: "/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FAF6F1" },
    { media: "(prefers-color-scheme: dark)", color: "#110D0B" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="antialiased" suppressHydrationWarning>
      <head>
        <link rel="manifest" href="/manifest.webmanifest" crossOrigin="use-credentials" />
        {/* The saved theme, before anything paints (React would only set it after loading). Keep the key in step with client.ts. */}
        <script dangerouslySetInnerHTML={{ __html: `try{var t=JSON.parse(localStorage.getItem("sm.theme"));if(t)document.documentElement.dataset.theme=t}catch(e){}` }} />
      </head>
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
