"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { ArrowLeft, Bell, Home, QrCode, Search, User, Wallet } from "lucide-react";
import { useOptimisticNav } from "@smartpark/ui";
import { useGo } from "@/providers/GoContext";

const GO_BOTTOM_NAV = [
  { href: "/", label: "Trang chủ", icon: Home },
  { href: "/discover", label: "Tìm bãi", icon: Search },
  { href: "/smartpass", label: "SmartPass", icon: QrCode, center: true },
  { href: "/wallet", label: "Ví", icon: Wallet },
  { href: "/profile", label: "Cá nhân", icon: User },
];

export function GoShell({
  headerTitle,
  headerSubtitle,
  backHref,
  headerRight,
  showBottomNav = true,
  children,
}: {
  headerTitle?: string;
  headerSubtitle?: string;
  backHref?: string;
  headerRight?: ReactNode;
  showBottomNav?: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const { userFullName, userSmartId, largeText, toggleLargeText, notifications } = useGo();
  const { isTransitioning, isItemActive, isItemPending, handleNavClick } = useOptimisticNav(pathname);
  const isHome = pathname === "/";
  const unreadCount = notifications.filter((n) => n.status === "UNREAD").length;

  return (
    <div
      data-large-text={largeText ? "true" : "false"}
      className={`relative mx-auto flex min-h-screen max-w-[430px] flex-col bg-surface-bg text-text-main shadow-sm ${
        showBottomNav ? "pb-24" : "pb-6"
      } ${largeText ? "text-[18px]" : ""}`}
    >
      {isTransitioning ? (
        <div
          role="progressbar"
          aria-label="Đang chuyển trang"
          className="pointer-events-none fixed left-0 right-0 top-0 z-50 mx-auto h-0.5 max-w-[430px] animate-pulse bg-brand-yellow"
        />
      ) : null}
      {/* SHELL E: GO MOBILE TOPBAR */}
      {isHome ? (
        <header className="flex items-center justify-between gap-3 bg-primary-navy px-4 py-4 text-on-primary-navy">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/smartpark-logo.png"
              alt="SmartPark"
              className="h-9 w-9 shrink-0 rounded-lg object-contain ring-1 ring-white/15"
            />
            <div>
              <h1 className="text-label-sm font-normal text-on-primary-navy/80">Xin chào, {userFullName}</h1>
              <div className="font-mono text-mono-md text-on-primary-navy">{userSmartId}</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleLargeText}
              aria-pressed={largeText}
              aria-label="Chế độ chữ lớn cho người cao tuổi"
              className={`min-h-[44px] min-w-[44px] rounded-md px-3 py-2 font-label text-label-sm ${
                largeText
                  ? "bg-brand-yellow text-on-brand-yellow"
                  : "bg-primary-navy-hover text-on-primary-navy"
              }`}
            >
              A+
            </button>
            <Link
              href="/profile?tab=REWARDS"
              aria-label="Thông báo"
              className="relative flex h-11 w-11 items-center justify-center rounded-md bg-primary-navy-hover"
            >
              <Bell className="h-5 w-5 text-on-primary-navy" aria-hidden="true" />
              {unreadCount > 0 ? (
                <span className="absolute right-1 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-brand-yellow px-1 text-[0.625rem] font-bold text-on-brand-yellow">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              ) : null}
            </Link>
          </div>
        </header>
      ) : (
        <header className="flex items-center justify-between gap-3 bg-primary-navy px-4 py-3 text-on-primary-navy">
          <div className="flex min-w-0 items-center gap-3">
            {backHref ? (
              <Link
                href={backHref}
                aria-label="Quay lại"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-primary-navy-hover"
              >
                <ArrowLeft className="h-5 w-5" aria-hidden="true" />
              </Link>
            ) : null}
            <div className="min-w-0">
              <h1 className="truncate font-title text-card-title">{headerTitle}</h1>
              {headerSubtitle ? (
                <p className="truncate text-label-sm text-on-primary-navy/80">{headerSubtitle}</p>
              ) : null}
            </div>
          </div>
          {headerRight}
        </header>
      )}

      <main className="flex flex-1 flex-col gap-4 p-4">{children}</main>

      {/* SHELL E: 5-ITEM GO BOTTOM NAV */}
      {showBottomNav ? (
        <nav
          aria-label="Điều hướng SmartPark Go"
          className={`fixed bottom-0 left-0 right-0 z-40 mx-auto grid max-w-[430px] border-t border-border-default bg-surface px-2 py-2 ${largeText ? "grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)]" : "grid-cols-5"}`}
        >
          {GO_BOTTOM_NAV.map((item) => {
            const Icon = item.icon;
            const active = isItemActive(item.href);
            const pending = isItemPending(item.href);
            if (item.center) {
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  prefetch
                  onClick={(e) => handleNavClick(item.href, e)}
                  aria-current={pathname === item.href ? "page" : undefined}
                  aria-busy={pending ? "true" : undefined}
                  data-nav-pending={pending ? "true" : undefined}
                  className="flex min-h-[48px] min-w-0 flex-col items-center justify-center gap-1 text-center text-primary-navy"
                >
                  <span
                    className={`flex h-9 w-9 items-center justify-center rounded-full bg-brand-yellow ${
                      active ? "ring-2 ring-primary-navy" : ""
                    }`}
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="text-label-sm font-semibold">{item.label}</span>
                </Link>
              );
            }
            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch
                onClick={(e) => handleNavClick(item.href, e)}
                aria-current={pathname === item.href ? "page" : undefined}
                aria-busy={pending ? "true" : undefined}
                data-nav-pending={pending ? "true" : undefined}
                className={`flex min-h-[48px] min-w-0 flex-col items-center justify-center gap-1 text-center ${
                  active ? "font-semibold text-action-blue" : "text-text-secondary"
                }`}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span className="text-label-sm">{item.label}</span>
              </Link>
            );
          })}
        </nav>
      ) : null}
    </div>
  );
}
