import type { Metadata } from "next";
import type { ReactNode } from "react";
import { RoleProvider } from "@/providers/RoleContext";
import "./globals.css";

export const metadata: Metadata = {
  title: "SmartPark Control — Quản trị Nền tảng",
  description: "Cổng Quản trị Hệ thống SmartPark Control.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const emailOtpEnabled = process.env.SMARTPARK_CONTROL_EMAIL_OTP_UI_ENABLED === "true" &&
    process.env.SMARTPARK_STAGING_PRIVILEGED_EMAIL_OTP_ENABLED === "true" &&
    process.env.SMARTPARK_STAGING_GATE_ENABLED === "true";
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
      <body>
        <RoleProvider emailOtpEnabled={emailOtpEnabled}>{children}</RoleProvider>
      </body>
    </html>
  );
}
