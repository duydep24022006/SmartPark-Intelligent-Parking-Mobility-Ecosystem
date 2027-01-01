import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { OtpFlowProvider } from "@/features/identity/components/OtpFlowProvider";
import { GoProvider } from "@/providers/GoContext";
import PwaInstallAction from "@/components/PwaInstallAction";
import "./globals.css";

export const metadata: Metadata = {
  title: "SmartPark Go — Ứng dụng Tài xế",
  description: "Tìm bãi, SmartPass QR, thanh toán không chạm và quản lý gửi xe SmartPark Go.",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [{ url: "/icons/smartpark-192.png", sizes: "192x192", type: "image/png" }, { url: "/icons/smartpark-512.png", sizes: "512x512", type: "image/png" }],
    apple: [{ url: "/icons/smartpark-192.png", sizes: "192x192", type: "image/png" }],
  },
};

export const viewport: Viewport = { themeColor: "#142D50" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="vi">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700&family=JetBrains+Mono:wght@500;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="bg-surface-subtle">
        <PwaInstallAction />
        <GoProvider><OtpFlowProvider>{children}</OtpFlowProvider></GoProvider>
      </body>
    </html>
  );
}
