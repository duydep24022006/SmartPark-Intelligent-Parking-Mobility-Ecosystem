"use client";

// SRS Traceability: U30-U41 (Profile, Vehicles, Passes, Residential Bills, Loyalty, Tickets, Notifications, Password)
import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { LogOut } from "lucide-react";
import { AlertBanner } from "@smartpark/ui";
import { GoShell } from "@/components/GoShell";
import { useGo } from "@/providers/GoContext";
import { GoAccountTab } from "@/features/identity/components/GoAccountTab";
import { GoPassesSection } from "@/features/pass/components/GoPassesSection";
import { GoResidentialSection } from "@/features/residential/components/GoResidentialSection";
import { GoRewardsTab } from "@/features/marketing/components/GoRewardsTab";
import { GoSupportTab } from "@/features/support/components/GoSupportTab";

type ProfileTab = "ACCOUNT" | "PASSES" | "REWARDS" | "SUPPORT";

function GoProfileContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { userFullName, userSmartId, notifications, logoutGo } = useGo();

  const queryTab = searchParams.get("tab");
  const initialTab: ProfileTab =
    queryTab === "PASSES" || queryTab === "REWARDS" || queryTab === "SUPPORT" ? queryTab : "ACCOUNT";
  const [tab, setTab] = useState<ProfileTab>(initialTab);
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (queryTab === "ACCOUNT" || queryTab === "PASSES" || queryTab === "REWARDS" || queryTab === "SUPPORT") {
      setTab(queryTab);
    }
  }, [queryTab]);

  async function handleLogout() {
    await logoutGo();
    router.push("/login");
  }

  const unreadNotifCount = notifications.filter((n) => n.status === "UNREAD").length;

  return (
    <GoShell headerTitle="Cá nhân & Dịch vụ" headerSubtitle={`${userFullName} • ${userSmartId}`}>
      {notice ? <AlertBanner tone={notice.tone}>{notice.text}</AlertBanner> : null}
      <Link href="/statistics" className="flex min-h-11 items-center justify-between rounded-xl border border-border-default bg-surface px-4 py-3 text-sm font-semibold text-action-blue">Thống kê của tôi <span aria-hidden="true">›</span></Link>

      <div
        role="group"
        aria-label="Danh mục hồ sơ cá nhân"
        className="grid grid-cols-4 gap-1.5 rounded-xl bg-surface-subtle p-1 text-xs font-semibold"
      >
        {(
          [
            { id: "ACCOUNT", label: "Xe & Hồ sơ" },
            { id: "PASSES", label: "Vé & Cư dân" },
            { id: "REWARDS", label: unreadNotifCount > 0 ? `Ưu đãi (${unreadNotifCount})` : "Ưu đãi" },
            { id: "SUPPORT", label: "Hỗ trợ" },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`min-h-[44px] rounded-lg px-2 transition-colors ${
              tab === item.id
                ? "bg-primary-navy text-white"
                : "text-text-secondary hover:bg-surface"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === "ACCOUNT" ? <GoAccountTab onNotice={setNotice} /> : null}

      {tab === "PASSES" ? (
        <>
          <GoPassesSection onNotice={setNotice} />
          <GoResidentialSection onNotice={setNotice} />
        </>
      ) : null}

      {tab === "REWARDS" ? <GoRewardsTab onNotice={setNotice} /> : null}

      {tab === "SUPPORT" ? <GoSupportTab onNotice={setNotice} /> : null}

      <button
        type="button"
        onClick={() => void handleLogout()}
        className="flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-error text-label-md font-semibold text-error hover:bg-error-bg"
      >
        <LogOut className="h-4 w-4" aria-hidden="true" />
        <span>Đăng xuất tài khoản</span>
      </button>
    </GoShell>
  );
}

export default function GoProfilePage() {
  return (
    <Suspense fallback={null}>
      <GoProfileContent />
    </Suspense>
  );
}
