import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  const isDev = process.env.NEXT_PUBLIC_SIMMER_ENV === "dev";
  return {
    name: isDev ? "Simmer Dev" : "Simmer",
    short_name: isDev ? "Simmer Dev" : "Simmer",
    start_url: "/",
    display: "standalone",
    background_color: "#FAF6F1",
    theme_color: "#D9512F",
    icons: isDev
      ? [
          { src: "/icon-dev-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-dev-512.png", sizes: "512x512", type: "image/png" },
        ]
      : [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
        ],
  };
}
