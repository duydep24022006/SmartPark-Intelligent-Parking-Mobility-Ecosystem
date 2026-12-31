"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Banknote,
  Building2,
  CarFront,
  Cctv,
  ChevronRight,
  Clock,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  MapPin,
  Menu,
  Settings,
  Sparkles,
  UsersRound,
  WifiOff,
  X,
} from "lucide-react";
import { computeAvailableCapacity, useOptimisticNav, type PartnerRole } from "@smartpark/ui";
import { usePartner } from "@/providers/PartnerContext";

const PARTNER_NAV = [
  { href: "/", label: "1. Tổng quan", breadcrumb: "Tổng quan", icon: LayoutDashboard },
  { href: "/operations", label: "2. Vận hành bãi xe", breadcrumb: "Vận hành bãi xe", icon: CarFront },
  { href: "/residents", label: "3. Khách hàng và cư dân", breadcrumb: "Khách hàng & cư dân", icon: Building2 },
  { href: "/finance", label: "4. Tài chính", breadcrumb: "Tài chính", icon: Banknote },
  { href: "/services", label: "5. Dịch vụ và kinh doanh", breadcrumb: "Dịch vụ & kinh doanh", icon: Sparkles },
  { href: "/staff", label: "6. Nhân sự và ca trực", breadcrumb: "Nhân sự & ca trực", icon: UsersRound },
  { href: "/settings", label: "7. Thiết lập bãi", breadcrumb: "Thiết lập bãi", icon: Settings },
  { href: "/tariffs", label: "Biểu phí & lịch sử giá", breadcrumb: "Biểu phí", icon: Banknote },
  { href: "/devices", label: "8. Thiết bị và bảo mật", breadcrumb: "Thiết bị & bảo mật", icon: Cctv },
  { href: "/support", label: "9. Hỗ trợ", breadcrumb: "Hỗ trợ", icon: LifeBuoy },
];

const MOBILE_BOTTOM_NAV = [
  { href: "/", label: "Trang chủ", icon: LayoutDashboard },
  { href: "/operations", label: "Vận hành", icon: CarFront },
  { href: "/residents", label: "Khách hàng", icon: Building2 },
  { href: "/finance", label: "Tài chính", icon: Banknote },
];

const ROLE_LABELS: Record<PartnerRole, string> = {
  OWNER: "Chủ bãi xe",
  MANAGER: "Quản lý bãi",
  GUARD: "Bảo vệ trực cổng",
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "SP";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}

export function PartnerShell({
  title,
  actions,
  children,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    role,
    currentUser,
    lots,
    selectedLotId,
    setSelectedLotId,
    currentLot,
    backendConnected,
    loadState,
    offlineMode,
    offlineQueueCount,
    recordVehicleEntryLive,
    readGateWorkspace,
    gateWorkspaceRevision,
    entryAdmission,
    logoutPartner,
  } = usePartner();

  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  const moreDialog = useRef<HTMLDialogElement>(null);
  const tariffNavAllowed = backendConnected && !offlineMode && loadState.lots === "ready" &&
    Boolean(selectedLotId && currentLot.id === selectedLotId && currentUser?.grants.some(g =>
      g.lotId === selectedLotId && g.role === role && (g.role === "OWNER" || g.role === "MANAGER")));
  const moreItems = PARTNER_NAV.filter(item =>
    !MOBILE_BOTTOM_NAV.some(primary => primary.href === item.href) &&
    (item.href !== "/settings" || role !== "GUARD") && (item.href !== "/tariffs" || tariffNavAllowed)
  );
  const closeMore = useCallback(() => {
    if (moreDialog.current?.open) {
      moreDialog.current.close();
      moreButton.current?.focus();
    }
    setMoreOpen(false);
  }, []);

  useEffect(() => {
    if (moreOpen && moreDialog.current && !moreDialog.current.open) {
      moreDialog.current.showModal();
    }
  }, [moreOpen]);

  useEffect(() => { closeMore(); }, [pathname, role, closeMore]);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1024px)");
    const closeOnDesktop = () => { if (desktop.matches) closeMore(); };
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, [closeMore]);
  const [plate, setPlate] = useState("");
  const [vehicleType, setVehicleType] = useState("Xe máy");
  const [entryFeedback, setEntryFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [entryPending, setEntryPending] = useState(false);
  const quickEntryLock = useRef(false);
  const quickEntryScope = JSON.stringify([selectedLotId, currentUser?.userId ?? "", role, gateWorkspaceRevision, offlineMode]);
  const quickEntryScopeRef = useRef(quickEntryScope);
  quickEntryScopeRef.current = quickEntryScope;
  const quickEntryReady = currentLot.id === selectedLotId && entryAdmission === "allowed" &&
    (offlineMode || (backendConnected && loadState.lots === "ready"));
  useEffect(() => {
    if (entryModalOpen && backendConnected && !offlineMode && loadState.lots === "ready" && selectedLotId) {
      void readGateWorkspace(selectedLotId, role);
    }
  }, [entryModalOpen, backendConnected, offlineMode, loadState.lots, selectedLotId, role, gateWorkspaceRevision, readGateWorkspace]);
  useEffect(() => { setEntryFeedback(null); setPlate(""); }, [quickEntryScope]);
  const { isTransitioning, isItemActive, isItemPending, handleNavClick } = useOptimisticNav(pathname);

  const statuses = Object.values(loadState);
  const dataFailed = statuses.some(status => status === "error" || status === "forbidden");
  const dataLoading = statuses.some(status => status === "idle" || status === "loading");
  const dataLabel = !backendConnected ? "Chưa kết nối dữ liệu"
    : dataFailed ? "Dữ liệu chưa tải đầy đủ"
    : loadState.lots === "empty" ? "Chưa có bãi xe được cấp quyền"
    : dataLoading ? "Đang tải dữ liệu"
    : "Đã tải dữ liệu";

  const displayName = currentUser?.fullName ?? "Chưa đăng nhập";
  const displayInitials = getInitials(displayName);
  const roleLabel = ROLE_LABELS[role];
  const currentNav = PARTNER_NAV.find((n) => n.href === pathname);

  async function handleLogout() {
    await logoutPartner();
    router.push("/login");
  }

  async function handleQuickEntry(e: FormEvent) {
    e.preventDefault();
    if (!quickEntryReady || quickEntryLock.current) return;
    quickEntryLock.current = true;
    setEntryPending(true);
    setEntryFeedback(null);
    const scope = quickEntryScopeRef.current;
    try {
      const res = await recordVehicleEntryLive(plate, vehicleType);
      if (quickEntryScopeRef.current === scope) setEntryFeedback(res);
    } catch {
      if (quickEntryScopeRef.current === scope) setEntryFeedback({ ok: false, message: "Chưa nhận được xác nhận từ máy chủ. Kiểm tra lại phiên xe trước khi thử tiếp." });
    } finally { quickEntryLock.current = false; setEntryPending(false); }
  }

  return (
    <div className="flex min-h-screen bg-surface-bg text-text-main pb-20 lg:h-screen lg:overflow-hidden lg:pb-0">
      {/* SHELL C: PARTNER DESKTOP SIDEBAR (280px — độc lập 100% với cột nội dung phải) */}
      <aside className="hidden h-full w-[280px] shrink-0 flex-col overflow-hidden border-r border-border-default bg-primary-navy text-on-primary-navy lg:flex">
        <div className="flex shrink-0 items-center gap-3 border-b border-white/10 px-5 py-4">
          <Link href="/" className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/smartpark-logo.png"
              alt="SmartPark"
              className="h-10 w-10 shrink-0 rounded-lg object-contain ring-1 ring-white/15"
            />
            <div>
              <div className="font-title text-card-title text-on-primary-navy">SmartPark Partner</div>
              <div className="text-label-sm text-on-primary-navy/75">Quản trị bãi xe</div>
            </div>
          </Link>
        </div>

        {/* 9 Partner Business Centers */}
        <nav
          aria-label="Điều hướng SmartPark Partner"
          className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-3 py-4"
        >
          {PARTNER_NAV.filter(item => item.href !== "/tariffs" || tariffNavAllowed).map((item) => {
            const Icon = item.icon;
            const active = isItemActive(item.href);
            const pending = isItemPending(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch
                onClick={(e) => handleNavClick(item.href, e)}
                aria-current={pathname === item.href ? "page" : undefined}
                aria-busy={pending ? "true" : undefined}
                data-nav-pending={pending ? "true" : undefined}
                className={`flex min-h-[40px] items-center gap-3 rounded-sm px-3 py-2 transition-colors ${
                  active
                    ? "bg-brand-yellow font-label text-label-md text-on-brand-yellow"
                    : "text-body-sm text-on-primary-navy/90 hover:bg-primary-navy-hover"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-white/10 p-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-yellow font-label text-label-md text-on-brand-yellow">
              {displayInitials}
            </div>
            <div className="min-w-0">
              <div className="truncate text-label-md text-on-primary-navy">{displayName}</div>
              <div className="truncate text-label-sm text-on-primary-navy/75">
                {roleLabel} {currentUser?.smartId ? `• ${currentUser.smartId}` : ""}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            aria-label="Đăng xuất Partner"
            title="Đăng xuất để đổi tài khoản bãi khác"
            className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-sm text-on-primary-navy/80 hover:bg-primary-navy-hover hover:text-white"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </aside>

      {/* MAIN WORKSPACE (cuộn độc lập bên phải) */}
      <div className="relative flex min-w-0 flex-1 flex-col lg:h-full lg:overflow-hidden">
        {isTransitioning ? (
          <div
            role="progressbar"
            aria-label="Đang chuyển trang"
            className="pointer-events-none absolute left-0 right-0 top-0 z-50 h-0.5 animate-pulse bg-brand-yellow"
          />
        ) : null}
        {/* Topbar with Lot Selector + Shift + XE VÀO / XE RA */}
        <header className="sticky top-0 z-30 flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border-default bg-surface px-4 py-3 lg:static lg:px-6">
          <div className="flex flex-wrap items-center gap-2.5">
            {lots.length > 1 ? (
              <label className="flex items-center gap-2 rounded-md border border-border-strong bg-surface-bg px-3 py-2">
                <MapPin className="h-4 w-4 shrink-0 text-action-blue" aria-hidden="true" />
                <select
                  aria-label="Chọn bãi xe đang quản lý"
                  value={selectedLotId}
                  onChange={(e) => setSelectedLotId(e.target.value)}
                  className="bg-transparent pr-2 text-label-md text-text-main focus:outline-none"
                >
                  {lots.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} ({computeAvailableCapacity(l)}/{l.capacity} trống{offlineMode || offlineQueueCount > 0 ? " (tạm)" : ""})
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <div className="flex items-center gap-2 rounded-md border border-border-strong bg-surface-bg px-3 py-2 text-label-md font-semibold text-text-main">
                <MapPin className="h-4 w-4 shrink-0 text-action-blue" aria-hidden="true" />
                <span>
                  {currentLot.name} ({computeAvailableCapacity(currentLot)}/{currentLot.capacity} trống{offlineMode || offlineQueueCount > 0 ? " (tạm)" : ""})
                </span>
              </div>
            )}

            <span
              className={`inline-flex items-center gap-2 rounded-sm px-3 py-1.5 text-label-sm ${
                offlineMode || !backendConnected || dataFailed || dataLoading || loadState.lots === "empty"
                  ? "bg-warning-bg text-on-warning-bg"
                  : "bg-success-bg text-on-success-bg"
              }`}
            >
              {offlineMode ? (
                <>
                  <WifiOff className="h-4 w-4" aria-hidden="true" />
                  <span>Ngoại tuyến</span>
                </>
              ) : (
                <>
                  <Clock className="h-4 w-4" aria-hidden="true" />
                  <span role="status">{dataLabel}</span>
                </>
              )}
            </span>

            {offlineQueueCount > 0 && <span role="status" className="max-w-full rounded-sm bg-warning-bg px-3 py-1.5 text-label-sm text-on-warning-bg">
              Ghi tạm trong phiên: {offlineQueueCount}. Chưa đồng bộ tự động; tải lại có thể mất.
            </span>}
            <span className="inline-flex items-center gap-1.5 rounded-sm bg-primary-tint px-3 py-1.5 text-label-sm text-on-primary-tint">
              <span className="hidden sm:inline">Quyền tại bãi này:</span>
              <strong className="font-semibold">{roleLabel}</strong>
              <span className="text-xs opacity-75">({lots.length} bãi được cấp quyền)</span>
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setEntryFeedback(null);
                setPlate("");
                setEntryModalOpen(true);
              }}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-brand-yellow px-4 py-2 font-label text-label-md text-on-brand-yellow hover:opacity-95"
            >
              <ArrowDownCircle className="h-4 w-4" aria-hidden="true" />
              <span>XE VÀO</span>
            </button>
            <Link
              href="/operations"
              prefetch
              onClick={(e) => handleNavClick("/operations", e)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-md bg-action-blue px-4 py-2 font-label text-label-md text-on-action-blue hover:bg-action-blue-hover"
            >
              <ArrowUpCircle className="h-4 w-4" aria-hidden="true" />
              <span>XE RA</span>
            </Link>
          </div>
        </header>

        <main className="flex min-h-0 flex-1 flex-col gap-6 p-4 lg:overflow-y-auto lg:p-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <nav
                aria-label="Breadcrumb"
                className="mb-1 flex items-center gap-2 text-body-sm text-on-surface-subtle"
              >
                <span>{currentLot.name}</span>
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
                <span className="text-text-main">{currentNav?.breadcrumb ?? title}</span>
              </nav>
              <h1 className="font-title text-page-title-mobile text-text-main lg:text-page-title">
                {title}
              </h1>
            </div>
            {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
          </div>

          {children}
        </main>
      </div>

      {/* SHELL D: PARTNER MOBILE 5-ITEM BOTTOM NAV */}
      <nav
        aria-label="Điều hướng Partner Mobile"
        className="fixed bottom-0 left-0 right-0 z-40 grid grid-cols-5 border-t border-border-default bg-surface px-2 py-2 lg:hidden"
      >
        {MOBILE_BOTTOM_NAV.map((item) => {
          const Icon = item.icon;
          const active = isItemActive(item.href);
          const pending = isItemPending(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              prefetch
              onClick={(e) => handleNavClick(item.href, e)}
              aria-current={pathname === item.href ? "page" : undefined}
              aria-busy={pending ? "true" : undefined}
              data-nav-pending={pending ? "true" : undefined}
              className={`flex min-h-[48px] flex-col items-center justify-center gap-1 ${
                active ? "font-semibold text-action-blue" : "text-on-surface-subtle"
              }`}
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span className="text-[12px]">{item.label}</span>
            </Link>
          );
        })}
        <button
          ref={moreButton}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          aria-controls={moreOpen ? "partner-more-navigation" : undefined}
          onClick={() => setMoreOpen(true)}
          className={`flex min-h-[48px] flex-col items-center justify-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action-blue ${moreOpen || moreItems.some(item => isItemActive(item.href)) ? "font-semibold text-action-blue" : "text-on-surface-subtle"}`}
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
          <span className="text-[12px]">Thêm</span>
        </button>
      </nav>

      {moreOpen ? (
        <dialog
          ref={moreDialog}
          id="partner-more-navigation"
          aria-labelledby="partner-more-title"
          onCancel={(e) => { e.preventDefault(); closeMore(); }}
          onClick={(e) => { if (e.target === e.currentTarget) closeMore(); }}
          className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[85dvh] w-full max-w-none overflow-y-auto rounded-t-2xl border border-border-default bg-surface p-0 text-text-main shadow-xl backdrop:bg-text-main/50 lg:hidden"
        >
          <div className="p-4 pb-6">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <h2 id="partner-more-title" className="font-title text-section-title">Chức năng khác</h2>
                <p className="mt-1 text-label-sm text-text-secondary">Chọn mục cần sử dụng</p>
              </div>
              <button type="button" aria-label="Đóng danh mục" onClick={closeMore}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-border-default hover:bg-surface-subtle focus-visible:ring-2 focus-visible:ring-action-blue">
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <nav aria-label="Các chức năng khác của Partner" className="flex flex-col gap-2">
              {moreItems.map(item => {
                const Icon = item.icon;
                return (
                  <Link key={item.href} href={item.href} prefetch
                    aria-current={pathname === item.href ? "page" : undefined}
                    onClick={(e) => { handleNavClick(item.href, e); closeMore(); }}
                    className={`flex min-h-[52px] items-center gap-3 rounded-lg border border-border-default px-3 py-2 text-body-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action-blue ${pathname === item.href ? "bg-action-tint text-action-blue" : "bg-surface hover:bg-surface-subtle"}`}>
                    <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                    <span className="flex-1">{item.breadcrumb}</span>
                    <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                  </Link>
                );
              })}
            </nav>
          </div>
        </dialog>
      ) : null}

      {/* Quick Entry Modal — Stitch V22 */}
      {entryModalOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="quick-entry-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-text-main/50 p-4"
        >
          <div className="flex w-full max-w-md flex-col gap-4 rounded-2xl border border-border-default bg-surface p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 id="quick-entry-title" className="font-title text-section-title text-text-main">
                Ghi nhận xe vào nhanh
              </h2>
              <button
                type="button"
                onClick={() => setEntryModalOpen(false)}
                aria-label="Đóng hộp thoại"
                disabled={entryPending}
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-sm text-text-secondary hover:bg-surface-subtle"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <form onSubmit={handleQuickEntry} className="flex flex-col gap-4" aria-busy={entryPending}>
              {!quickEntryReady && <p role="status" className="text-sm text-warning-text">{entryAdmission === "denied" ? "Bãi chưa cấp quyền ghi nhận xe vào thủ công." : "Chưa xác nhận quyền ghi nhận xe vào của bãi và tài khoản hiện tại."}
                {!offlineMode && backendConnected && <button type="button" className="ml-2 min-h-11 underline" onClick={() => void readGateWorkspace(selectedLotId, role)}>Kiểm tra lại quyền</button>}</p>}
              {offlineMode && quickEntryReady && <p role="status" className="text-sm text-warning-text">Chỉ ghi tạm trong phiên, chưa xác nhận xe qua cổng hoặc cấp vé. Không tự đồng bộ; tải lại có thể mất dữ liệu tạm.</p>}
              <label className="flex flex-col gap-1">
                <span className="text-label-sm text-text-secondary">Biển số xe</span>
                <input
                  type="text"
                  required
                  disabled={entryPending}
                  value={plate}
                  onChange={(e) => setPlate(e.target.value)}
                  className="min-h-[44px] rounded-md border border-border-strong bg-surface-bg px-3 font-mono text-mono-md text-text-main"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-label-sm text-text-secondary">Loại phương tiện</span>
                <select
                  value={vehicleType}
                  disabled={entryPending}
                  onChange={(e) => setVehicleType(e.target.value)}
                  className="min-h-[44px] rounded-md border border-border-strong bg-surface-bg px-3 text-body-sm text-text-main"
                >
                  <option value="Xe máy">Xe máy</option>
                  <option value="Ô tô con">Ô tô con</option>
                </select>
              </label>
              {entryFeedback ? (
                <div
                  role="alert"
                  className={`rounded-md p-3 text-label-sm ${
                    entryFeedback.ok
                      ? "bg-success-bg text-on-success-bg"
                      : "bg-error-bg text-on-error-bg"
                  }`}
                >
                  {entryFeedback.message}
                </div>
              ) : null}
              <div className="flex items-center justify-end gap-2">
                <Link
                  href="/operations"
                  onClick={() => setEntryModalOpen(false)}
                  className="min-h-[44px] rounded-md border border-border-strong px-4 py-2.5 text-label-md text-text-main"
                >
                  Mở màn hình cổng
                </Link>
                <button
                  type="submit"
                  disabled={entryPending || !quickEntryReady}
                  className="min-h-[44px] rounded-md bg-brand-yellow px-4 py-2 font-label text-label-md text-on-brand-yellow disabled:opacity-50"
                >
                  {entryPending ? "Đang ghi nhận..." : offlineMode ? "Lưu tạm (chưa xác nhận)" : "Xác nhận xe vào"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
