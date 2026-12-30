import Link from "next/link";
import type { ReactNode } from "react";

export const INPUT = "min-h-[48px] min-w-0 w-full rounded-lg border border-border-strong bg-surface px-3.5 text-text-main";
export const PRIMARY = "min-h-[48px] rounded-xl bg-primary-navy px-4 font-label text-label-md text-white hover:bg-primary-navy-hover disabled:opacity-60";
export const SECONDARY = "inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-strong px-3 font-label text-label-sm text-primary-navy disabled:opacity-50";
export const PASSWORD_HINT = "Tối thiểu 8 ký tự, gồm chữ và số (tối đa 72 byte UTF-8).";
export const validPassword = (value: string) => value.length >= 8 && /\p{L}/u.test(value) && /[0-9]/.test(value) && new TextEncoder().encode(value).length <= 72;
export const validEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) && /^[\x21-\x7e]+$/.test(value.trim()) && value.trim().length <= 254;

export function IdentityFormShell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return <div className="mx-auto flex min-h-screen max-w-[430px] flex-col justify-center bg-surface-bg p-4 sm:p-6">
    <main className="flex min-w-0 flex-col gap-4 rounded-2xl border border-border-default bg-surface p-5 shadow-sm sm:p-6">
      <Link href="/login" className="inline-flex min-h-[44px] items-center self-start font-label text-label-sm text-action-blue">← Về đăng nhập</Link>
      <div><p className="font-label text-label-sm text-text-secondary">SmartPark Go</p><h1 className="font-title text-card-title text-primary-navy">{title}</h1><p className="mt-1 text-body-sm text-text-secondary">{subtitle}</p></div>
      {children}
    </main>
  </div>;
}
export function FormMessage({ error, message }: { error?: boolean; message: string }) {
  return <p role={error ? "alert" : "status"} className={`rounded-lg border p-3 text-body-sm break-words ${error ? "border-error/40 bg-surface-bg text-error" : "border-border-default bg-surface-bg text-text-main"}`}>{message}</p>;
}
