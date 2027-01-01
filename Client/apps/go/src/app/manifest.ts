import type { MetadataRoute } from "next";

// Public install metadata only. No worker, offline cache, authentication or permissions.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "SmartPark Go",
    short_name: "SmartPark",
    description: "Tìm bãi, đặt chỗ và quản lý gửi xe SmartPark Go.",
    lang: "vi",
    start_url: "/",
    scope: "/",
    display: "standalone",
    theme_color: "#142D50",
    background_color: "#F5F7FA",
    icons: [
      { src: "/icons/smartpark-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/smartpark-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}
