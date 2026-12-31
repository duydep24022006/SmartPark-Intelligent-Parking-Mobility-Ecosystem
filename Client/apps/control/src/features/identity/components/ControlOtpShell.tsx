import type { ReactNode } from "react";
import { AlertBanner } from "@smartpark/ui";

export const INPUT = "min-h-[48px] w-full rounded-md border border-border-strong bg-surface px-4 text-body-md text-text-main focus:border-action-blue focus:outline-none focus:ring-2 focus:ring-action-blue/20";
export const PRIMARY = "flex min-h-[48px] w-full items-center justify-center rounded-md bg-primary-navy px-5 py-3 font-label text-label-lg text-on-primary-navy hover:bg-primary-navy-hover disabled:opacity-60";
export const SECONDARY = "flex min-h-[44px] w-full items-center justify-center rounded-md border border-border-strong px-4 py-2 text-label-md text-text-main hover:bg-surface-subtle disabled:opacity-60";
export function OtpMessage({ message, error = false }: { message: string; error?: boolean }) {
  return <AlertBanner tone={error ? "error" : "info"}>{message}</AlertBanner>;
}
export default function ControlOtpShell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return <div className="flex min-h-screen flex-col items-center justify-center bg-surface-bg p-4 sm:p-6">
    <main className="flex w-full max-w-md flex-col gap-5 rounded-2xl border border-border-default bg-surface p-5 shadow-sm sm:p-8">
      <div className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/smartpark-logo.png" alt="SmartPark" className="h-10 w-10 shrink-0 rounded-lg object-contain ring-1 ring-border-default" />
        <div><div className="font-title text-card-title text-primary-navy">SmartPark Control</div><div className="text-label-sm text-text-secondary">Cổng quản trị nội bộ</div></div>
      </div>
      <div><h1 className="mb-1 font-title text-page-title-mobile text-text-main">{title}</h1><p className="text-body-sm text-text-secondary">{subtitle}</p></div>
      {children}
    </main>
  </div>;
}
