"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  Activity,
  Bell,
  Building2,
  ChevronRight,
  CreditCard,
  Headphones,
  Landmark,
  LayoutDashboard,
  Lock,
  LogOut,
  MapPinned,
  Megaphone,
  Menu,
  Search,
  Shield,
  ShieldCheck,
  Sliders,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { useOptimisticNav, type PlatformRole } from "@smartpark/ui";
import { useControlRole } from "@/providers/RoleContext";
import { isOverviewConfirmed, overviewStatusText, type OverviewReadStatus } from "@/features/lot/types/control-overview-sources";
import { controlSessionSearchStatus } from "@/features/lot/types/control-system-session";

interface NavItem {
  href: string;
  label: string;
  breadcrumb: string;
  icon: typeof LayoutDashboard;
}

const CONTROL_NAV_ITEMS: NavItem[] = [
  { href: "/", label: "1. Tổng quan và điều hành", breadcrumb: "Tổng quan & điều hành", icon: LayoutDashboard },
  { href: "/partners", label: "2. Quản lý đối tác", breadcrumb: "Quản lý đối tác", icon: Building2 },
  { href: "/lots", label: "3. Mạng lưới bãi xe", breadcrumb: "Mạng lưới bãi xe", icon: MapPinned },
  { href: "/customers", label: "4. Người dùng & phương tiện", breadcrumb: "Người dùng & phương tiện", icon: Users },
  { href: "/staff", label: "5. Nhân sự và phân quyền", breadcrumb: "Nhân sự và phân quyền", icon: ShieldCheck },
  { href: "/finance", label: "6. Tài chính và kế toán", breadcrumb: "Tài chính và kế toán", icon: Landmark },
  { href: "/payments", label: "7. Cấu hình thanh toán", breadcrumb: "Cấu hình thanh toán", icon: CreditCard },
  { href: "/postpaid", label: "8. Ví trả sau và công nợ", breadcrumb: "Ví trả sau và công nợ", icon: Wallet },
  { href: "/support", label: "9. Chăm sóc khách hàng", breadcrumb: "Chăm sóc khách hàng", icon: Headphones },
  { href: "/marketing", label: "10. Marketing và Loyalty", breadcrumb: "Marketing và Loyalty", icon: Megaphone },
  { href: "/monitoring", label: "11. Giám sát kỹ thuật", breadcrumb: "Giám sát kỹ thuật", icon: Activity },
  { href: "/security", label: "12. Bảo mật và kiểm toán", breadcrumb: "Bảo mật và kiểm toán", icon: Lock },
  { href: "/settings", label: "13. Cấu hình nền tảng", breadcrumb: "Cấu hình nền tảng", icon: Sliders },
];

const normalizeNavSearch = (value: string) => value.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");

const ROLE_PROFILES: Record<PlatformRole, { initials: string; fullName: string; label: string }> = {
  SYS_ADMIN: { initials: "TH", fullName: "Trần Hoàng Nam", label: "Quản trị hệ thống" },
  SYS_ACCOUNTANT: { initials: "PH", fullName: "Phạm Thu Hà", label: "Kế toán nền tảng" },
  SYS_SUPPORT: { initials: "NT", fullName: "Nguyễn Minh Tâm", label: "CSKH nền tảng" },
};

export function ControlShell({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const {
    role,
    setRole,
    backendConnected,
    overviewReadStates,
    monitoringState,
    liveLots,
    liveSessions,
    liveCustomers,
    livePartners,
    liveKycVehicles,
    livePostpaid,
    liveDisputes,
    liveMonitoring,
    livePolicies,
  } = useControlRole();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [navSearch, setNavSearch] = useState("");
  const [globalSearch, setGlobalSearch] = useState("");
  const [notifOpen, setNotifOpen] = useState(false);
  const notificationButtonRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDialogElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  const closeDrawer = useCallback(() => {
    const dialog = drawerRef.current;
    if (dialog?.open) {
      dialog.close();
      menuButtonRef.current?.focus();
    }
    setDrawerOpen(false);
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;
    const dialog = drawerRef.current;
    if (!dialog) return;
    const desktop = window.matchMedia("(min-width: 1280px)");
    if (desktop.matches) { closeDrawer(); return; }
    if (!dialog.open) dialog.showModal();
    dialog.querySelector<HTMLButtonElement>('[aria-label="Đóng menu điều hướng"]')?.focus();
    const closeOnDesktop = () => { if (desktop.matches) closeDrawer(); };
    desktop.addEventListener("change", closeOnDesktop);
    return () => {
      desktop.removeEventListener("change", closeOnDesktop);
      if (dialog.open) dialog.close();
    };
  }, [drawerOpen, closeDrawer]);


  function closeNotifications() {
    setNotifOpen(false);
    notificationButtonRef.current?.focus();
  }
  function handleNotificationKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (notifOpen && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeNotifications();
    }
  }
  const { isTransitioning, isItemActive, isItemPending, handleNavClick } = useOptimisticNav(pathname);

  const profile = ROLE_PROFILES[role];
  const currentItem = CONTROL_NAV_ITEMS.find((i) => i.href === pathname);
  const deferredNavSearch = useDeferredValue(navSearch);
  const deferredGlobalSearch = useDeferredValue(globalSearch);

  const filteredNav = useMemo(() => {
    const nq = normalizeNavSearch(deferredNavSearch);
    return CONTROL_NAV_ITEMS.filter((i) => normalizeNavSearch(i.label).includes(nq));
  }, [deferredNavSearch]);

  const q = deferredGlobalSearch.trim().toLowerCase();
  const searchResults = useMemo(
    () =>
      q.length >= 2
        ? [
            ...liveLots
              .filter((l) => l.name.toLowerCase().includes(q) || l.address.toLowerCase().includes(q))
              .slice(0, 3)
              .map((l) => ({ key: `lot-${l.id}`, label: l.name, sub: `Bãi xe • Còn ${l.available}/${l.capacity}`, href: "/lots" })),
            ...liveSessions
              .filter((s) => s.plate.toLowerCase().includes(q) || s.smartId.toLowerCase().includes(q))
              .slice(0, 3)
              .map((s) => ({ key: `ses-${s.id}`, label: s.plate, sub: `Phiên • ${s.lotName} (${controlSessionSearchStatus(s)})`, href: "/lots" })),
            ...liveCustomers
              .filter((c) => c.fullName.toLowerCase().includes(q) || c.smartId.toLowerCase().includes(q) || c.email.toLowerCase().includes(q))
              .slice(0, 3)
              .map((c) => ({ key: `cus-${c.userId}`, label: `${c.fullName} (${c.smartId})`, sub: `Khách hàng • ${c.email}`, href: "/customers" })),
          ]
        : [],
    [q, liveLots, liveSessions, liveCustomers]
  );

  const confirmed = (status: OverviewReadStatus) => backendConnected && isOverviewConfirmed(status);
  const pendingPartners = confirmed(overviewReadStates.partners) ? livePartners.filter(p => p.status === "PENDING_APPROVAL").length : null;
  const pendingKyc = confirmed(overviewReadStates.kyc) ? liveKycVehicles.filter(v => v.status === "PENDING").length : null;
  const overduePostpaid = confirmed(overviewReadStates.postpaid) ? livePostpaid.filter(a => a.creditStatus === "OVERDUE" || a.creditStatus === "SUSPENDED").length : null;
  const openDisputes = confirmed(overviewReadStates.disputes) ? liveDisputes.filter(d => d.status === "OPEN" || d.status === "IN_PROGRESS").length : null;
  const monitoringConfirmed = backendConnected && monitoringState === "ready" && liveMonitoring !== null;
  const warnDevices = monitoringConfirmed ? liveMonitoring.warningDevices : null;
  const openIncidents = monitoringConfirmed ? liveMonitoring.openIncidents : null;
  const alertSources = [
    { label: "Đối tác", status: overviewReadStates.partners, confirmed: pendingPartners !== null },
    { label: "KYC phương tiện", status: overviewReadStates.kyc, confirmed: pendingKyc !== null },
    { label: "Ví trả sau", status: overviewReadStates.postpaid, confirmed: overduePostpaid !== null },
    { label: "Tranh chấp / CSKH", status: overviewReadStates.disputes, confirmed: openDisputes !== null },
    { label: "Thiết bị", status: monitoringState === "unavailable" ? "error" as const : monitoringState, confirmed: monitoringConfirmed },
  ];
  const unknownAlerts = alertSources.filter(source => !source.confirmed);

  const liveNotifications = [
    pendingPartners !== null && pendingPartners > 0
      ? { key: "partners", href: "/partners", title: `${pendingPartners} hồ sơ đối tác mới`, desc: "đang chờ phê duyệt kích hoạt." }
      : null,
    pendingKyc !== null && pendingKyc > 0
      ? { key: "kyc", href: "/customers", title: `${pendingKyc} hồ sơ KYC phương tiện`, desc: "đang chờ kiểm duyệt giấy đăng ký xe." }
      : null,
    overduePostpaid !== null && overduePostpaid > 0
      ? { key: "postpaid", href: "/postpaid", title: `${overduePostpaid} tài khoản Ví trả sau`, desc: "đang quá hạn hoặc tạm khóa cần đối soát." }
      : null,
    openDisputes !== null && openDisputes > 0
      ? { key: "disputes", href: "/support", title: `${openDisputes} phiếu tranh chấp / CSKH`, desc: "đang mở chờ xử lý." }
      : null,
    warnDevices !== null && warnDevices > 0
      ? { key: "devices", href: "/monitoring?attention=1", title: `${warnDevices} thiết bị cần chú ý`, desc: "đang suy giảm, ngoại tuyến hoặc bảo trì." }
      : null,
    openIncidents !== null && openIncidents > 0
      ? { key: "incidents", href: "/monitoring", title: `${openIncidents} sự cố kỹ thuật đang mở`, desc: "tổng toàn mạng; chưa có chi tiết từng sự cố." }
      : null,
  ].filter((x): x is { key: string; href: string; title: string; desc: string } => x !== null);

  const renderSidebarBody = () => (
    <>
      {/* Fixed Logo Header — Stitch V22 Master Logo */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
        <Link href="/" className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/smartpark-logo.png"
            alt="SmartPark"
            className="h-10 w-10 shrink-0 rounded-lg object-contain ring-1 ring-white/15"
          />
          <div>
            <div className="font-title text-card-title text-on-primary-navy">SmartPark</div>
            <div className="text-label-sm text-on-primary-navy/75">Control</div>
          </div>
        </Link>
        <button
          type="button"
          aria-label="Đóng menu điều hướng"
          onClick={closeDrawer}
          className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-sm hover:bg-primary-navy-hover xl:hidden"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {/* Navigation Search */}
      <div className="shrink-0 border-b border-white/10 px-4 py-3">
        <label className="relative flex items-center">
          <span className="sr-only">Tìm nhanh danh mục điều hướng</span>
          <Search
            className="pointer-events-none absolute left-3 h-4 w-4 text-on-primary-navy/70"
            aria-hidden="true"
          />
          <input
            type="search"
            value={navSearch}
            onChange={(e) => setNavSearch(e.target.value)}
            placeholder="Tìm nhanh mục quản trị..."
            className="w-full rounded-sm border border-white/20 bg-primary-navy-hover py-2 pl-9 pr-3 text-body-sm text-on-primary-navy placeholder:text-on-primary-navy/60 focus:border-brand-yellow focus:outline-none focus:ring-2 focus:ring-brand-yellow/40"
          />
        </label>
      </div>

      {/* Scrollable 13 Business Centers */}
      <nav
        aria-label="Điều hướng SmartPark Control"
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-3 py-4"
      >
        {filteredNav.map((item) => {
          const Icon = item.icon;
          const active = isItemActive(item.href);
          const pending = isItemPending(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              prefetch
              onClick={(e) => {
                handleNavClick(item.href, e);
                closeDrawer();
              }}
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

      {/* Fixed Account Footer — Stitch V22 */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-white/10 p-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-yellow font-label text-label-md text-on-brand-yellow">
            {profile.initials}
          </div>
          <div className="min-w-0">
            <div className="truncate text-label-md text-on-primary-navy">{profile.fullName}</div>
            <div className="truncate text-label-sm text-on-primary-navy/75">{profile.label}</div>
          </div>
        </div>
        <Link
          href="/login"
          aria-label="Đăng xuất"
          className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-sm text-on-primary-navy hover:bg-primary-navy-hover"
        >
          <LogOut className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
    </>
  );

  return (
    <div className="flex min-h-screen bg-surface-bg text-text-main xl:h-screen xl:overflow-hidden">
      {/* SHELL A: CONTROL DESKTOP SIDEBAR (280px — độc lập 100% với cột nội dung phải) */}
      <aside className="hidden h-full w-[280px] shrink-0 flex-col overflow-hidden border-r border-border-default bg-primary-navy text-on-primary-navy xl:flex">
        {renderSidebarBody()}
      </aside>

      {/* Responsive Drawer for <= 1279px */}
      {drawerOpen ? (
        <dialog
          id="control-navigation-drawer"
          ref={drawerRef}
          className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none border-0 bg-transparent p-0 backdrop:bg-text-main/50 xl:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Menu điều hướng Control"
          onCancel={(event) => { event.preventDefault(); closeDrawer(); }}
          onClick={(event) => { if (event.target === event.currentTarget) closeDrawer(); }}
        >
          <aside className="flex h-full w-[280px] max-w-[85vw] flex-col overflow-hidden bg-primary-navy text-on-primary-navy shadow-xl">
            {renderSidebarBody()}
          </aside>
        </dialog>
      ) : null}

      {/* MAIN WORKSPACE (cuộn độc lập bên phải) */}
      <div className="relative flex min-w-0 flex-1 flex-col xl:h-full xl:overflow-hidden">
        {isTransitioning ? (
          <div
            role="progressbar"
            aria-label="Đang chuyển trang"
            className="pointer-events-none absolute left-0 right-0 top-0 z-50 h-0.5 animate-pulse bg-brand-yellow"
          />
        ) : null}
        {/* Topbar — Stitch V22 exact layout (360px safe: bell stays inside viewport with 0 horizontal clip) */}
        <header className="sticky top-0 z-30 flex shrink-0 items-center justify-between gap-2 border-b border-border-default bg-surface px-3 py-3 sm:gap-4 sm:px-6 xl:static">
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
            <button
              type="button"
              ref={menuButtonRef}
              aria-label="Mở menu điều hướng"
              aria-haspopup="dialog"
              aria-expanded={drawerOpen}
              aria-controls="control-navigation-drawer"
              onClick={() => setDrawerOpen(true)}
              className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-md border border-border-default bg-surface text-text-main hover:bg-surface-subtle xl:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <div className="relative flex min-w-0 max-w-xl flex-1 items-center">
              <Search
                className="pointer-events-none absolute left-2.5 h-4 w-4 text-text-secondary sm:left-3"
                aria-hidden="true"
              />
              <input
                type="search"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                aria-label="Tìm kiếm toàn cục"
                placeholder="Tìm kiếm toàn cục: Biển số, SmartID, Đối tác, Bãi xe..."
                className="min-h-[40px] w-full min-w-0 rounded-md border border-border-default bg-surface-bg py-2 pl-8 pr-2 text-body-sm text-text-main placeholder:text-text-secondary focus:border-action-blue focus:outline-none focus:ring-2 focus:ring-action-blue/20 sm:pl-10 sm:pr-4"
              />
              {searchResults.length > 0 ? (
                <div className="absolute left-0 right-0 top-11 z-50 rounded-xl border border-border-default bg-surface p-2 shadow-lg">
                  {searchResults.map((r) => (
                    <Link
                      key={r.key}
                      href={r.href}
                      onClick={() => setGlobalSearch("")}
                      className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs hover:bg-surface-bg"
                    >
                      <span className="font-semibold text-primary-navy">{r.label}</span>
                      <span className="text-text-secondary">{r.sub}</span>
                    </Link>
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          <div className="relative flex shrink-0 items-center gap-2 sm:gap-3">
            <label className="inline-flex min-w-0 max-w-[124px] items-center gap-1.5 rounded-sm bg-primary-tint px-2 py-1.5 text-label-sm text-on-primary-tint sm:max-w-none sm:gap-2 sm:px-3">
              <Shield className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Vai trò:</span>
              <select
                aria-label="Chọn vai trò quản trị"
                value={role}
                onChange={(e) => setRole(e.target.value as PlatformRole)}
                className="min-w-0 max-w-full cursor-pointer truncate bg-transparent text-xs font-semibold text-on-primary-tint focus:outline-none sm:text-label-sm"
              >
                <option value="SYS_ADMIN">Quản trị hệ thống</option>
                <option value="SYS_ACCOUNTANT">Kế toán nền tảng</option>
                <option value="SYS_SUPPORT">CSKH nền tảng</option>
              </select>
            </label>

            <button
              type="button"
              ref={notificationButtonRef}
              aria-label="Thông báo hệ thống"
              aria-expanded={notifOpen}
              aria-controls="control-notifications-popover"
              onKeyDown={handleNotificationKeyDown}
              onClick={() => setNotifOpen((v) => !v)}
              className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-border-default bg-surface hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action-blue"
            >
              <Bell className="h-5 w-5 text-text-main" aria-hidden="true" />
              {liveNotifications.length > 0 ? (
                <span className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-error text-label-sm text-on-error">
                  {liveNotifications.length}
                </span>
              ) : null}
            </button>

            {notifOpen ? (
              <div
                id="control-notifications-popover"
                role="region"
                aria-label="Danh sách cảnh báo vận hành"
                onKeyDown={handleNotificationKeyDown}
                className="absolute right-0 top-12 z-40 w-[min(20rem,calc(100vw-1.5rem))] rounded-xl border border-border-default bg-surface p-4 shadow-lg"
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-title text-sm font-semibold text-text-main">
                    Nhóm cảnh báo đã xác nhận ({liveNotifications.length})
                  </span>
                  <button
                    type="button"
                    onClick={closeNotifications}
                    className="min-h-[44px] min-w-[44px] rounded-md text-xs font-semibold text-action-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action-blue"
                  >
                    Đóng
                  </button>
                </div>
                {unknownAlerts.length > 0 ? <p role="status" className="mb-2 break-words rounded-md bg-warning-bg p-2.5 text-xs text-warning-text">
                  Chưa xác nhận đầy đủ nguồn cảnh báo: {unknownAlerts.map(source => `${source.label}: ${overviewStatusText(backendConnected ? source.status : "idle")}`).join(" • ")}.
                </p> : null}
                {liveNotifications.length === 0 ? (
                  <p className="rounded-md bg-surface-bg p-3 text-xs text-text-secondary">
                    {unknownAlerts.length > 0 ? "Chưa xác nhận đầy đủ cảnh báo; không thể kết luận không có vấn đề." : "Không có nhóm cảnh báo trong các nguồn đang theo dõi đã xác nhận."}
                  </p>
                ) : (
                  <>
                    <p className="mb-2 text-xs text-text-secondary">
                      Chỉ hiển thị nhóm cảnh báo từ dữ liệu đã xác nhận trong phiên hiện tại.
                    </p>
                    <ul className="flex flex-col gap-2 text-xs text-text-secondary">
                      {liveNotifications.map((n) => (
                        <li key={n.key}>
                          <Link
                            href={n.href}
                            onClick={() => setNotifOpen(false)}
                            className="block rounded-md bg-surface-bg p-2.5 hover:bg-surface-subtle"
                          >
                            <strong className="text-text-main">{n.title}</strong> {n.desc}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            ) : null}
          </div>
        </header>

        {/* Main Content — Stitch V22 Breadcrumb + Page Header + Content (khung cuộn độc lập) */}
        <main className="flex min-h-0 flex-1 flex-col gap-6 p-4 sm:p-6 xl:overflow-y-auto">
          {livePolicies?.announcementActive && livePolicies.systemAnnouncement ? (
            <div className="rounded-lg border border-action-blue/25 bg-primary-tint px-4 py-2.5 text-xs font-medium text-on-primary-tint">
              <strong>Thông báo nền tảng:</strong> {livePolicies.systemAnnouncement}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <nav
                aria-label="Breadcrumb"
                className="mb-1 flex items-center gap-2 text-body-sm text-on-surface-subtle"
              >
                <span>SmartPark Control</span>
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
                <span className="text-text-main">{currentItem?.breadcrumb ?? title}</span>
              </nav>
              <h1 className="font-title text-page-title text-text-main">{title}</h1>
              <p className="text-body-sm text-on-surface-subtle">{subtitle}</p>
            </div>
            {actions ? <div className="flex flex-wrap items-center gap-3">{actions}</div> : null}
          </div>

          {children}
        </main>
      </div>
    </div>
  );
}
