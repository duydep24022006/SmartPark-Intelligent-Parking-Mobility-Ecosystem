"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  formatShortVnTime,
  runWithConcurrencyLimit,
  smartParkFetch,
  type ApiResult,
  type AuthLoginResponse,
  type LiveGoLoyaltyOverview,
  type LiveGoNotification,
  type LiveGoPassesOverview,
  type LiveGoResidentialOverview,
  type LiveGoSupportTicket,
  type LiveLotSummary,
  type LiveSmartPassQrResponse,
  type LiveWalletLimits,
} from "@smartpark/ui";
import { PUBLIC_GO_AUTH_ROUTES, type OtpChallenge, type EmailOtpStatus } from "@/features/identity/api/email-otp";
import { clearTopupRecovery, ensureTopupStorageOwner } from "@/features/wallet/lib/topup-order";
import { createTopupApi, type TopupApi } from "@/features/wallet/api/topup-api";
import { isWalkInQrResult, type WalkInQrResult } from "@/features/parking/api/walk-in-entry";
import type { GoStatistics, StatisticsPeriod } from "@/features/statistics/api/go-statistics";
import type { ReservationReminderSummary } from "@/features/parking/api/reservation-reminders";
import { readSessionFee, type GoDashboard as LiveGoDashboard, type GoPricingStatus, type SessionPricingFreshness } from "@/features/parking/lib/session-pricing";

interface GoTransaction {
  id: string;
  title: string;
  time: string;
  amount: number;
  type: "TOPUP" | "PAY";
}

export interface GoActiveSession {
  id: string;
  shortCode: string;
  lotName: string;
  plate: string;
  vehicleType: string;
  entryTime: string;
  fee: number | null;
  pricingStatus?: GoPricingStatus;
  status: string;
}

export interface GoCreditSummary {
  creditEnabled: boolean;
  creditLimit: number;
  creditUsed: number;
  creditStatus: string;
}

type GoSliceLoadState = "idle" | "loading" | "ready" | "error";
type GoTicketLoadState = GoSliceLoadState | "unauthorized" | "forbidden";

interface GoStateValue {
  backendConnected: boolean;
  userFullName: string;
  userSmartId: string;
  userEmail: string;
  userPhone: string;
  largeText: boolean;
  toggleLargeText: () => void;
  mainBalance: number;
  bonusBalance: number;
  creditSummary: GoCreditSummary;
  autoPay: boolean;
  toggleAutoPayLive: (enabled: boolean) => Promise<{ ok: boolean; message: string }>;
  sessionPaid: boolean;
  sessionPricingFreshness: SessionPricingFreshness;
  offlineVoucherReferenceAllowed: boolean;
  activeSessionId: string | null;
  activeSession: GoActiveSession | null;
  sessionHistory: LiveGoDashboard["sessions"];
  parkingNote: string;
  saveParkingNoteLive: (note: string) => Promise<{ ok: boolean; message: string }>;
  transactions: GoTransaction[];
  reservations: LiveGoDashboard["reservations"];
  publicLots: LiveLotSummary[];
  publicLotsStatus: "loading" | "ready" | "error";
  publicLotsError: string | null;
  reloadPublicLots: () => Promise<boolean>;
  vehicles: LiveGoDashboard["vehicles"];
  loginWithCredentials: (payload: {
    identifier: string;
    password: string;
  }) => Promise<{ ok: boolean; message: string }>;
  logoutGo: () => Promise<void>;
  getTopupCatalogLive: TopupApi["getTopupCatalogLive"];
  createTopupOrderLive: TopupApi["createTopupOrderLive"];
  getTopupOrderStatusLive: TopupApi["getTopupOrderStatusLive"];
  payCurrentSession: (usePostpaid?: boolean) => Promise<{ ok: boolean; message: string }>;
  repayPostpaidLive: (amount: number) => Promise<{ ok: boolean; message: string }>;
  walletSnapshotId: string | null;
  walletLimits: LiveWalletLimits | null;
  reloadWalletLimitsLive: () => Promise<void>;
  updateWalletLimitsLive: (payload: {
    oneTapLimit: number;
    dailyLimit: number;
    lowBalanceThreshold: number;
  }) => Promise<{ ok: boolean; message: string }>;
  passesOverview: LiveGoPassesOverview;
  purchasePassLive: (planId: string, vehicleId: string) => Promise<{ ok: boolean; message: string }>;
  residentialOverview: LiveGoResidentialOverview;
  payResidentBillLive: (billId: string) => Promise<{ ok: boolean; message: string }>;
  loyaltyOverview: LiveGoLoyaltyOverview | null;
  loyaltyStatus: GoSliceLoadState;
  tickets: LiveGoSupportTicket[];
  ticketsStatus: GoTicketLoadState;
  reloadTickets: () => Promise<void>;
  createTicketLive: (payload: {
    lotId?: string;
    sessionId?: string;
    subject: string;
    message: string;
  }) => Promise<{ ok: boolean; message: string }>;
  notifications: LiveGoNotification[];
  notificationsStatus: GoSliceLoadState;
  markNotificationReadLive: (notificationId: string) => Promise<{ ok: boolean; message: string }>;
  updateProfileNameLive: (fullName: string) => Promise<{ ok: boolean; message: string }>;
  changePasswordLive: (
    currentPassword: string,
    newPassword: string
  ) => Promise<{ ok: boolean; message: string }>;
  refreshExtrasLive: () => Promise<void>;
  getReservationRemindersLive: (expectedSmartId: string) => Promise<ApiResult<ReservationReminderSummary>>;
  getEmailOtpStatusLive: (expectedSmartId: string) => Promise<ApiResult<EmailOtpStatus>>;
  requestEmailEnrollmentLive: (expectedSmartId: string, currentPassword: string) => Promise<ApiResult<OtpChallenge>>;
  completeEmailEnrollmentLive: (expectedSmartId: string, challengeId: string, code: string, currentPassword: string) => Promise<ApiResult<{status: "EMAIL_VERIFIED"}>>;
  getStatisticsLive: (expectedSmartId: string, period: StatisticsPeriod) => Promise<ApiResult<GoStatistics>>;
  createReservationLive: (
    lotId: string,
    arrivalInMinutes?: number,
    vehicleId?: string
  ) => Promise<{ ok: boolean; message: string }>;
  cancelReservationLive: (reservationId: string) => Promise<{ ok: boolean; message: string }>;
  addVehicleLive: (plate: string, vehicleType: string) => Promise<{ ok: boolean; message: string }>;
  toggleTheftLockLive: (vehicleId: string, theftLocked: boolean) => Promise<{ ok: boolean; message: string }>;
  removeVehicleLive: (vehicleId: string) => Promise<{ ok: boolean; message: string }>;
  issueSmartPassQrLive: () => Promise<{ ok: boolean; message?: string; data?: LiveSmartPassQrResponse }>;
  walkInAuthRevision: number;
  walkInDriver: boolean;
  issueWalkInEntryQrLive: (lotId: string, expectedSmartId: string) => Promise<ApiResult<WalkInQrResult>>;
}

const GoContext = createContext<GoStateValue | null>(null);

const DEFAULT_CREDIT: GoCreditSummary = {
  creditEnabled: false,
  creditLimit: 0,
  creditUsed: 0,
  creditStatus: "INACTIVE",
};

const isUuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const isWalletAmount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function validDashboardWallet(wallet: LiveGoDashboard["wallet"] | undefined): boolean {
  return Boolean(wallet && (wallet.walletId === null || isUuid(wallet.walletId)) &&
    isWalletAmount(wallet.mainBalance) && isWalletAmount(wallet.bonusBalance) &&
    typeof wallet.oneTapEnabled === "boolean" && typeof wallet.creditEnabled === "boolean" &&
    isWalletAmount(wallet.creditLimit) && isWalletAmount(wallet.creditUsed) &&
    ["ACTIVE", "OVERDUE", "SUSPENDED", "INACTIVE"].includes(wallet.creditStatus) &&
    (wallet.walletId !== null || (wallet.mainBalance === 0 && wallet.bonusBalance === 0 &&
      wallet.creditLimit === 0 && wallet.creditUsed === 0 && !wallet.oneTapEnabled &&
      !wallet.creditEnabled && wallet.creditStatus === "INACTIVE")));
}

function readWalletLimits(data: LiveWalletLimits | undefined, expectedWalletId: string | null): LiveWalletLimits | null {
  // Stored limits have nonnegative DB constraints, not PATCH input minimums.
  if (!data || !isUuid(expectedWalletId) || data.walletId !== expectedWalletId ||
      !isWalletAmount(data.oneTapLimit) || !isWalletAmount(data.dailyLimit) ||
      !isWalletAmount(data.lowBalanceThreshold) || typeof data.oneTapEnabled !== "boolean") return null;
  return data;
}

type GoActor = { userId: string; smartId: string; grants: string };

function readGoActor(data: AuthLoginResponse | undefined): GoActor | null {
  // AuthTokenResponse is portal-filtered on the server. GO grants are DRIVER/GUEST
  // without a lot scope; both roles may legitimately be present.
  if (!data || typeof data.accessToken !== "string" || !data.accessToken.trim() ||
      data.tokenType !== "Bearer" || data.portal !== "GO" ||
      !isUuid(data.userId) ||
      typeof data.smartId !== "string" || !data.smartId.trim() || data.smartId === "-" ||
      data.smartId !== data.smartId.trim() || !Array.isArray(data.roles) || !data.roles.length ||
      !data.roles.every(grant => grant && (grant.role === "DRIVER" || grant.role === "GUEST") && grant.lotId === null)) {
    return null;
  }
  const roles = data.roles.map(grant => grant.role).sort();
  if (new Set(roles).size !== roles.length) return null;
  return { userId: data.userId.toLowerCase(), smartId: data.smartId, grants: roles.join("|") };
}

function sameGoActor(previous: GoActor | null, next: GoActor): boolean {
  return previous !== null && previous.userId === next.userId &&
    previous.smartId === next.smartId && previous.grants === next.grants;
}

function dashboardBelongsTo(actor: GoActor | null, dashboard: LiveGoDashboard): boolean {
  return actor !== null && dashboard != null && typeof dashboard.userId === "string" &&
    dashboard.userId.toLowerCase() === actor.userId && dashboard.smartId === actor.smartId &&
    Array.isArray(dashboard.sessions) && Array.isArray(dashboard.vehicles) && Array.isArray(dashboard.transactions);
}

export function GoProvider({ children }: { children: ReactNode }) {
  const [backendConnected, setBackendConnected] = useState(false);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [walkInAuthRevision,setWalkInAuthRevision]=useState(0);
  const tokenRef = useRef<string | null>(null);
  const actorRef = useRef<GoActor | null>(null);
  const walletSnapshotIdRef = useRef<string | null>(null);
  const walletLimitsReadGeneration = useRef(0);
  const authRefreshRef = useRef<{ epoch: number; promise: Promise<string | null> } | null>(null);
  const emailOtpScopeRef = useRef<string | null>(null);
  const sessionEpoch = useRef(0);
  const authTransition = useRef(false);
  const refreshGeneration = useRef(0);
  const loggedOutRef = useRef(false);

  const [userFullName, setUserFullName] = useState("Đang tải...");
  const [userSmartId, setUserSmartId] = useState("—");
  const [userEmail, setUserEmail] = useState("");
  const [userPhone, setUserPhone] = useState("");
  const [largeText, setLargeText] = useState(false);

  useEffect(() => {
    try {
      if (window.localStorage.getItem("smartpark_go_large_text") === "true") {
        setLargeText(true);
      }
    } catch {
      // Ignore storage access errors in restricted webviews.
    }
  }, []);

  useEffect(() => {
    document.documentElement.dataset.largeText = largeText ? "true" : "false";
    return () => {
      delete document.documentElement.dataset.largeText;
    };
  }, [largeText]);
  const [mainBalance, setMainBalance] = useState(0);
  const [bonusBalance, setBonusBalance] = useState(0);
  const [creditSummary, setCreditSummary] = useState<GoCreditSummary>(DEFAULT_CREDIT);
  const [autoPay, setAutoPay] = useState(false);
  const [sessionPaid, setSessionPaid] = useState(false);
  const [sessionPricingFreshness, setSessionPricingFreshnessState] = useState<SessionPricingFreshness>("idle");
  const [offlineVoucherReferenceAllowed, setOfflineVoucherReferenceAllowed] = useState(false);
  const sessionPricingFreshnessRef = useRef<SessionPricingFreshness>("idle");
  const sessionPricingSnapshotRef = useRef<GoActiveSession | null>(null);
  const dashboardResponseGeneration = useRef(new WeakMap<object, number>());
  const setSessionPricingFreshness = useCallback((freshness: SessionPricingFreshness) => {
    sessionPricingFreshnessRef.current = freshness;
    setSessionPricingFreshnessState(freshness);
  }, []);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [activeSession, setActiveSession] = useState<GoActiveSession | null>(null);
  const [sessionHistory, setSessionHistory] = useState<LiveGoDashboard["sessions"]>([]);
  const [parkingNote, setParkingNote] = useState("");
  const [transactions, setTransactions] = useState<GoTransaction[]>([]);
  const [reservations, setReservations] = useState<LiveGoDashboard["reservations"]>([]);
  const [publicLots, setPublicLots] = useState<LiveLotSummary[]>([]);
  const [publicLotsStatus, setPublicLotsStatus] = useState<"loading" | "ready" | "error">("loading");
  const [publicLotsError, setPublicLotsError] = useState<string | null>(null);
  const [vehicles, setVehicles] = useState<LiveGoDashboard["vehicles"]>([]);
  const [walletSnapshotId, setWalletSnapshotId] = useState<string | null>(null);
  const [walletLimits, setWalletLimits] = useState<LiveWalletLimits | null>(null);
  const [passesOverview, setPassesOverview] = useState<LiveGoPassesOverview>({
    myPasses: [],
    availablePlans: [],
  });
  const [residentialOverview, setResidentialOverview] = useState<LiveGoResidentialOverview>({
    units: [],
    bills: [],
  });
  const [loyaltyOverview, setLoyaltyOverview] = useState<LiveGoLoyaltyOverview | null>(null);
  const [loyaltyStatus, setLoyaltyStatus] = useState<GoSliceLoadState>("idle");
  const [tickets, setTickets] = useState<LiveGoSupportTicket[]>([]);
  const [ticketsStatus, setTicketsStatus] = useState<GoTicketLoadState>("idle");
  const ticketReadGeneration = useRef(0);
  const [notifications, setNotifications] = useState<LiveGoNotification[]>([]);
  const [notificationsStatus, setNotificationsStatus] = useState<GoSliceLoadState>("idle");

  const saveToken = useCallback((token: string | null) => {
    if (!token) {
      setSessionPricingFreshness("idle");
      setOfflineVoucherReferenceAllowed(false);
      sessionPricingSnapshotRef.current = null;
      setLoyaltyOverview(null);
      setLoyaltyStatus("idle");
      setNotifications([]);
      setNotificationsStatus("idle");
      ticketReadGeneration.current++;
      setTickets([]);
      setTicketsStatus("idle");
    } else if (tokenRef.current && tokenRef.current !== token) {
      // Old-token responses are ignored by refreshGoLive. Do not leave cancelled loads spinning.
      if (sessionPricingFreshnessRef.current === "loading") setSessionPricingFreshness("error");
      setLoyaltyStatus((status) => status === "loading" ? "error" : status);
      setNotificationsStatus((status) => status === "loading" ? "error" : status);
      ticketReadGeneration.current++;
      setTicketsStatus((status) => status === "loading" ? "error" : status);
    }
    if(tokenRef.current!==token)setWalkInAuthRevision(n=>n+1);
    tokenRef.current = token;
    setAccessToken(token);
  }, [setSessionPricingFreshness]);

  const clearPrivateSession = useCallback(() => {
    actorRef.current = null;
    walletSnapshotIdRef.current = null;
    walletLimitsReadGeneration.current++;
    setWalletSnapshotId(null);
    emailOtpScopeRef.current = null;
    loggedOutRef.current = true;
    refreshGeneration.current++;
    clearTopupRecovery();
    saveToken(null);
    try {
      window.localStorage.removeItem("smartpark_go_offline_snapshot");
    } catch {
      // ignore storage errors
    }
    setBackendConnected(false);
    setUserFullName("Chưa đăng nhập");
    setUserSmartId("—");
    setUserEmail("");
    setUserPhone("");
    setMainBalance(0);
    setBonusBalance(0);
    setCreditSummary(DEFAULT_CREDIT);
    setAutoPay(false);
    setSessionPaid(false);
    setActiveSessionId(null);
    setActiveSession(null);
    setSessionHistory([]);
    setParkingNote("");
    setTransactions([]);
    setReservations([]);
    setVehicles([]);
    setWalletLimits(null);
    setPassesOverview({ myPasses: [], availablePlans: [] });
    setResidentialOverview({ units: [], bills: [] });
    setLoyaltyOverview(null);
    setTickets([]);
    setNotifications([]);
  }, [saveToken]);

  const invalidatePrivateSession = useCallback(() => {
    sessionEpoch.current++;
    clearPrivateSession();
  }, [clearPrivateSession]);

  const applyDashboard = useCallback((data: LiveGoDashboard) => {
    if (!dashboardBelongsTo(actorRef.current, data) || !validDashboardWallet(data?.wallet)) {
      invalidatePrivateSession();
      return false;
    }
    const walletId = data.wallet.walletId;
    if (walletSnapshotIdRef.current !== walletId) {
      walletLimitsReadGeneration.current++;
      setWalletLimits(null);
    }
    walletSnapshotIdRef.current = walletId;
    setWalletSnapshotId(walletId);
    emailOtpScopeRef.current = data.smartId;
    setUserFullName(data.fullName);
    ensureTopupStorageOwner(data.smartId);
    setUserSmartId(data.smartId);
    setUserEmail(data.email ?? "");
    setUserPhone(data.phone ?? "");
    setMainBalance(data.wallet.mainBalance);
    setBonusBalance(data.wallet.bonusBalance);
    setAutoPay(data.wallet.oneTapEnabled);
    setCreditSummary({
      creditEnabled: data.wallet.creditEnabled,
      creditLimit: data.wallet.creditLimit,
      creditUsed: data.wallet.creditUsed,
      creditStatus: data.wallet.creditStatus,
    });
    setVehicles(data.vehicles);
    setReservations(data.reservations ?? []);
    // A mutation started before a newer dashboard refresh cannot overwrite its pricing snapshot.
    const responseGeneration = dashboardResponseGeneration.current.get(data);
    if (responseGeneration === undefined || responseGeneration === refreshGeneration.current) {
      setSessionHistory(data.sessions ?? []);

      const openSession = data.sessions.find(
        (s) => s.status === "ACTIVE" || s.status === "AWAITING_PAYMENT" || s.status === "PAID"
      );
      if (openSession) {
        const fee = readSessionFee(openSession.totalFee, openSession.pricingStatus);
        const paid = openSession.status === "PAID" && fee.kind === "known";
        const mappedActive: GoActiveSession = {
          id: openSession.id,
          shortCode: openSession.id.slice(0, 8).toUpperCase(),
          lotName: openSession.lotName,
          plate: openSession.plate,
          vehicleType: openSession.vehicleType,
          entryTime: formatShortVnTime(openSession.entryAt),
          fee: fee.amount,
          pricingStatus: openSession.pricingStatus,
          status: openSession.status,
        };
        setActiveSessionId(openSession.id);
        sessionPricingSnapshotRef.current = mappedActive;
        setActiveSession(mappedActive);
        setSessionPaid(paid);
        setParkingNote(openSession.parkingNote ?? "");
        try {
          window.localStorage.setItem(
            "smartpark_go_offline_snapshot",
            JSON.stringify({
              userSmartId: data.smartId,
              activeSession: mappedActive,
              sessionPaid: paid,
              savedAt: new Date().toISOString(),
            })
          );
        } catch {
          // Ignore storage quota errors
        }
      } else {
        setActiveSessionId(null);
        sessionPricingSnapshotRef.current = null;
        setActiveSession(null);
        setSessionPaid(false);
        setParkingNote("");
        try {
          window.localStorage.removeItem("smartpark_go_offline_snapshot");
        } catch {
          // Ignore storage errors
        }
      }
    }
    setTransactions(
      data.transactions.map((t) => ({
        id: t.id.slice(0, 8).toUpperCase(),
        title:
          t.type === "TOPUP"
            ? "Nạp ví SmartPark"
            : t.type === "TOPUP_BONUS"
              ? "Thưởng nạp ví SmartPark"
              : t.type === "POSTPAID_CHARGE"
                ? "Ghi nhận ví trả sau"
                : t.type === "POSTPAID_REPAY"
                  ? "Thanh toán dư nợ trả sau"
                  : t.type === "PASS_PURCHASE"
                    ? "Mua vé tháng SmartPark"
                    : t.type === "RESIDENT_BILL_PAY"
                      ? "Thanh toán hóa đơn cư dân"
                      : "Thanh toán phí gửi xe",
        time: formatShortVnTime(t.createdAt),
        amount: t.delta,
        type: t.delta >= 0 ? "TOPUP" : "PAY",
      }))
    );
    return true;
  }, [invalidatePrivateSession]);

  const applyPublicLotsResult = useCallback((lotsRes: ApiResult<LiveLotSummary[]>): boolean => {
    if (lotsRes.ok && Array.isArray(lotsRes.data)) {
      setPublicLots(lotsRes.data);
      setPublicLotsStatus("ready");
      setPublicLotsError(null);
      return true;
    }
    setPublicLots([]);
    setPublicLotsStatus("error");
    setPublicLotsError(
      lotsRes.errorMessage ?? "Không thể tải danh sách bãi xe lúc này. Vui lòng thử lại."
    );
    return false;
  }, []);

  const reloadPublicLots = useCallback(async (): Promise<boolean> => {
    setPublicLotsStatus("loading");
    setPublicLotsError(null);
    const lotsRes = await smartParkFetch<LiveLotSummary[]>("/api/v1/public/lots");
    return applyPublicLotsResult(lotsRes);
  }, [applyPublicLotsResult]);

  const loadTickets = useCallback(async (token: string, current: () => boolean) => {
    if (!current()) return;
    const request = ++ticketReadGeneration.current;
    const ownsRead = () => current() && ticketReadGeneration.current === request;
    setTickets([]);
    setTicketsStatus("loading");
    try {
      const res = await smartParkFetch<LiveGoSupportTicket[]>("/api/v1/me/tickets", { token });
      if (!ownsRead()) return;
      const rows = res.data;
      if (res.ok && Array.isArray(rows) && rows.every((ticket) => ticket &&
          typeof ticket.id === "string" && ticket.id.trim().length > 0 &&
          typeof ticket.subject === "string" && typeof ticket.status === "string" &&
          typeof ticket.lotName === "string" && (ticket.latestMessage === null || typeof ticket.latestMessage === "string")) &&
          new Set(rows.map((ticket) => ticket.id.trim())).size === rows.length) {
        setTickets(rows);
        setTicketsStatus("ready");
      } else {
        setTickets([]);
        setTicketsStatus(res.status === 401 ? "unauthorized" : res.status === 403 ? "forbidden" : "error");
      }
    } catch {
      if (ownsRead()) {
        setTickets([]);
        setTicketsStatus("error");
      }
    }
  }, []);

  const reloadTickets = useCallback(async () => {
    const token = tokenRef.current;
    const epoch = sessionEpoch.current;
    const generation = refreshGeneration.current;
    const current = () => !authTransition.current && !loggedOutRef.current &&
      sessionEpoch.current === epoch && tokenRef.current === token && refreshGeneration.current === generation;
    if (!token || !current()) return;
    await loadTickets(token, current);
  }, [loadTickets]);

  const loadWalletLimits = useCallback(async (token: string, current: () => boolean) => {
    if (!current()) return;
    const request = ++walletLimitsReadGeneration.current;
    const expectedWalletId = walletSnapshotIdRef.current;
    const res = await smartParkFetch<LiveWalletLimits>("/api/v1/me/wallet/limits", { token });
    if (!current() || request !== walletLimitsReadGeneration.current ||
        expectedWalletId !== walletSnapshotIdRef.current) return;
    if (res.ok) setWalletLimits(readWalletLimits(res.data, expectedWalletId));
    else if (res.status === 401 || res.status === 403 || res.status === 404) setWalletLimits(null);
    // Existing same-owner confirmed values may remain labelled last-loaded on ordinary outages.
  }, []);

  const reloadWalletLimitsLive = useCallback(async () => {
    const token = tokenRef.current, epoch = sessionEpoch.current;
    const current = () => !authTransition.current && !loggedOutRef.current &&
      sessionEpoch.current === epoch && tokenRef.current === token;
    if (token && walletSnapshotIdRef.current && current()) await loadWalletLimits(token, current);
  }, [loadWalletLimits]);

  const refreshGoLive = useCallback(
    async (token: string | null, skipPublicLots = false) => {
      const generation = ++refreshGeneration.current;
      const epoch = sessionEpoch.current;
      const current = () => !authTransition.current && sessionEpoch.current === epoch && !loggedOutRef.current && tokenRef.current === token && generation === refreshGeneration.current;
      if (token && current()) {
        setSessionPricingFreshness("loading");
        // Hide prior results while fetching so other consumers do not mistake stale data for current data.
        setNotifications([]);
        setNotificationsStatus("loading");
        setLoyaltyOverview(null);
        setLoyaltyStatus("loading");
        setTickets([]);
        setTicketsStatus("loading");
      }
      // Wave 1 (max 3 concurrent requests): core Home/Wallet/SmartPass dashboard + Shell notifications + Discover lots.
      const wave1: Promise<unknown>[] = [];
      if (!skipPublicLots) {
        wave1.push(
          smartParkFetch<LiveLotSummary[]>("/api/v1/public/lots").then((lotsRes) => {
            applyPublicLotsResult(lotsRes);
          })
        );
      }
      if (token) {
        wave1.push(
          smartParkFetch<LiveGoDashboard>("/api/v1/me/dashboard", { token }).then((dashRes) => {
            if (!current()) return;
            if (dashRes.ok && dashRes.data && Array.isArray(dashRes.data.sessions)) {
              if (applyDashboard(dashRes.data)) {
                setOfflineVoucherReferenceAllowed(true);
                setSessionPricingFreshness("ready");
              }
            } else {
              // Only a transient network/gateway outage may retain a previously
              // authorised reference. A denial stays revoked through later outages
              // until a new successful dashboard read for the current actor.
              if (![0, 502, 503, 504].includes(dashRes.status)) setOfflineVoucherReferenceAllowed(false);
              setSessionPricingFreshness("error");
            }
          }),
          smartParkFetch<LiveGoNotification[]>("/api/v1/me/notifications", { token }).then((notifRes) => {
            if (!current()) return;
            if (notifRes.ok && Array.isArray(notifRes.data)) {
              setNotifications(notifRes.data);
              setNotificationsStatus("ready");
            } else {
              setNotifications([]);
              setNotificationsStatus("error");
            }
          })
        );
      }
      await Promise.all(wave1);

      // Wave 2 (capped at 3 concurrent requests): secondary Profile & Wallet limit details without connection starvation.
      if (token && current()) {
        await runWithConcurrencyLimit(
          [
            async () => loadWalletLimits(token, current),
            async () => {
              if (!current()) return;
              const passesRes = await smartParkFetch<LiveGoPassesOverview>("/api/v1/me/passes", { token });
              if (current() && passesRes.ok && passesRes.data) setPassesOverview(passesRes.data);
            },
            async () => {
              if (!current()) return;
              const resiRes = await smartParkFetch<LiveGoResidentialOverview>("/api/v1/me/residential", { token });
              if (current() && resiRes.ok && resiRes.data) setResidentialOverview(resiRes.data);
            },
            async () => {
              if (!current()) return;
              const loyaltyRes = await smartParkFetch<LiveGoLoyaltyOverview>("/api/v1/me/loyalty", { token });
              if (!current()) return;
              const loyalty = loyaltyRes.data;
              if (loyaltyRes.ok && loyalty && typeof loyalty.tier === "string" &&
                  Number.isFinite(loyalty.pointsBalance) && Number.isFinite(loyalty.lifetimePoints) &&
                  Array.isArray(loyalty.activePromotions)) {
                setLoyaltyOverview(loyalty);
                setLoyaltyStatus("ready");
              } else {
                setLoyaltyOverview(null);
                setLoyaltyStatus("error");
              }
            },
            async () => {
              if (!current()) return;
              await loadTickets(token, current);
            },
          ],
          3
        );
      }
    },
    [applyDashboard, applyPublicLotsResult, loadTickets, loadWalletLimits, setSessionPricingFreshness]
  );

  const refreshOrReauthenticate = useCallback(async (): Promise<string | null> => {
    if (loggedOutRef.current || authTransition.current) return null;
    const epoch = sessionEpoch.current;
    const existing = authRefreshRef.current;
    if (existing?.epoch === epoch) return existing.promise;

    const promise = (async () => {
      const refreshRes = await smartParkFetch<AuthLoginResponse>("/api/v1/auth/refresh", {
        method: "POST",
        body: { deviceLabel: "SmartPark Go Web" },
      });
      if (loggedOutRef.current || authTransition.current || sessionEpoch.current !== epoch) return null;
      const actor = refreshRes.ok ? readGoActor(refreshRes.data) : null;
      if (!actor || !refreshRes.data) {
        invalidatePrivateSession();
        return null;
      }
      const ownerChanged = !sameGoActor(actorRef.current, actor);
      if (ownerChanged) invalidatePrivateSession();
      actorRef.current = actor;
      loggedOutRef.current = false;
      setBackendConnected(true);
      saveToken(refreshRes.data.accessToken);
      // Only an identity/scope change needs a new private read. Same-owner rotation
      // retains the current, explicitly last-loaded snapshot without extra requests.
      if (ownerChanged) void refreshGoLive(refreshRes.data.accessToken, true);
      return refreshRes.data.accessToken;
    })();
    const request = { epoch, promise };
    authRefreshRef.current = request;
    try {
      return await promise;
    } finally {
      if (authRefreshRef.current === request) authRefreshRef.current = null;
    }
  }, [invalidatePrivateSession, refreshGoLive, saveToken]);

  const authedFetch = useCallback(
    async <T,>(
      path: string,
      options: {
        method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
        idempotencyKey?: string | null;
        body?: unknown;
        retryUnauthorized?: boolean;
        beforeRequest?: () => boolean;
      } = {}
    ): Promise<ApiResult<T>> => {
      const epoch = sessionEpoch.current;
      const generation = refreshGeneration.current;
      const current = () => !authTransition.current && sessionEpoch.current === epoch;
      const stale = (): ApiResult<T> => ({ ok: false, status: 401, errorMessage: "Phiên làm việc đã thay đổi." });
      if (!current()) return stale();
      let token = tokenRef.current;
      if (!token) {
        token = await refreshOrReauthenticate();
      }
      if (!current()) return stale();
      if (!token) {
        return {
          ok: false,
          status: 401,
          errorMessage: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại SmartPark Go.",
        };
      }
      const pricingChanged = (): ApiResult<T> => ({ ok: false, status: 409, errorMessage: "Chưa xác nhận phí. Chưa thể thanh toán." });
      if (options.beforeRequest && !options.beforeRequest()) return pricingChanged();
      let res = await smartParkFetch<T>(path, { ...options, token });
      if (!current()) return stale();
      if (!res.ok && res.status === 401 && options.retryUnauthorized !== false) {
        const fresh = await refreshOrReauthenticate();
        if (!current()) return stale();
        if (fresh) {
          if (options.beforeRequest && !options.beforeRequest()) return pricingChanged();
          res = await smartParkFetch<T>(path, { ...options, token: fresh });
        }
      }
      if (current() && res.ok && res.data && typeof res.data === "object" && "sessions" in res.data) {
        if (!dashboardBelongsTo(actorRef.current, res.data as unknown as LiveGoDashboard) ||
            !validDashboardWallet((res.data as unknown as LiveGoDashboard).wallet)) {
          invalidatePrivateSession();
          return stale();
        }
        dashboardResponseGeneration.current.set(res.data, generation);
      }
      return current() ? res : stale();
    },
    [refreshOrReauthenticate, invalidatePrivateSession]
  );

  useEffect(() => {
    let active = true;
    async function connectGo() {
      const epoch = sessionEpoch.current;
      if (authTransition.current) return;
      // Publish the public result when its own request finishes; private bootstrap still waits as before.
      const [, refreshRes] = await Promise.all([
        smartParkFetch<LiveLotSummary[]>("/api/v1/public/lots").then((lotsRes) => {
          if (!active || authTransition.current || sessionEpoch.current !== epoch) return;
          applyPublicLotsResult(lotsRes);
        }),
        smartParkFetch<AuthLoginResponse>("/api/v1/auth/refresh", {
          method: "POST",
          body: { deviceLabel: "SmartPark Go Web" },
        }),
      ]);
      if (!active || authTransition.current || sessionEpoch.current !== epoch) return;
      const actor = refreshRes.ok ? readGoActor(refreshRes.data) : null;
      if (actor && refreshRes.data) {
        actorRef.current = actor;
        setBackendConnected(true);
        saveToken(refreshRes.data.accessToken);
        await refreshGoLive(refreshRes.data.accessToken, true);
        return;
      }
      if (loggedOutRef.current) return;
      invalidatePrivateSession();
      if (typeof window !== "undefined" && !PUBLIC_GO_AUTH_ROUTES.has(window.location.pathname)) {
        window.location.replace("/login");
      }
    }
    void connectGo();
    return () => {
      active = false;
    };
  }, [applyPublicLotsResult, invalidatePrivateSession, refreshGoLive, saveToken]);

  // Silent keep-alive refresh every 8 minutes (JWT TTL is 10 minutes)
  useEffect(() => {
    if (!accessToken) return;
    const timer = window.setInterval(() => {
      void refreshOrReauthenticate();
    }, 8 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [accessToken, refreshOrReauthenticate]);

  const loginWithCredentials = useCallback(
    async (payload: { identifier: string; password: string }): Promise<{ ok: boolean; message: string }> => {
      const epoch = ++sessionEpoch.current;
      authTransition.current = true;
      clearPrivateSession();
      const loginRes = await smartParkFetch<AuthLoginResponse>("/api/v1/auth/login", {
        method: "POST",
        body: {
          portal: "GO",
          identifier: payload.identifier.trim(),
          password: payload.password,
          deviceLabel: "SmartPark Go Web",
        },
      });
      if (sessionEpoch.current !== epoch) return { ok: false, message: "Phiên làm việc đã thay đổi." };
      authTransition.current = false;
      const actor = loginRes.ok ? readGoActor(loginRes.data) : null;
      if (!actor || !loginRes.data) {
        return {
          ok: false,
          message: loginRes.errorMessage ?? "Đăng nhập thất bại. Vui lòng kiểm tra tài khoản và mật khẩu.",
        };
      }
      actorRef.current = actor;
      loggedOutRef.current = false;
      setBackendConnected(true);
      saveToken(loginRes.data.accessToken);
      await refreshGoLive(loginRes.data.accessToken);
      if (sessionEpoch.current !== epoch) return { ok: false, message: "Phiên làm việc đã thay đổi." };
      return { ok: true, message: "Đăng nhập SmartPark Go thành công." };
    },
    [refreshGoLive, saveToken, clearPrivateSession]
  );

  const logoutGo = useCallback(async () => {
    const epoch = ++sessionEpoch.current;
    authTransition.current = true;
    const oldToken = tokenRef.current;
    clearPrivateSession();
    if (oldToken) {
      await smartParkFetch("/api/v1/auth/logout", { method: "POST", token: oldToken });
    }
    if (sessionEpoch.current === epoch) authTransition.current = false;
  }, [clearPrivateSession]);

  const toggleLargeText = useCallback(() => {
    setLargeText((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("smartpark_go_large_text", next ? "true" : "false");
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  }, []);

  const { getTopupCatalogLive, createTopupOrderLive, getTopupOrderStatusLive } = useMemo(
    () => createTopupApi(authedFetch), [authedFetch]
  );

  async function toggleAutoPayLive(enabled: boolean): Promise<{ ok: boolean; message: string }> {
    const res = await authedFetch<LiveGoDashboard>("/api/v1/me/wallet/auto-pay", {
      method: "PATCH",
      body: { enabled },
    });
    if (!res.ok || !res.data) {
      return { ok: false, message: res.errorMessage ?? "Không thể cập nhật cài đặt Auto-Pay." };
    }
    applyDashboard(res.data);
    return {
      ok: true,
      message: enabled
        ? "Đã bật tự động trừ ví khi ra cổng (Auto-Pay)."
        : "Đã tắt tự động trừ ví khi ra cổng (Auto-Pay).",
    };
  }

  async function payCurrentSession(usePostpaid = false): Promise<{ ok: boolean; message: string }> {
    if (!activeSessionId || !activeSession || activeSession.id !== activeSessionId) {
      return { ok: false, message: "Hiện chưa có phiên gửi xe đang hoạt động để thanh toán." };
    }
    const latest = sessionPricingSnapshotRef.current;
    if (latest !== activeSession) return { ok: false, message: "Phiên gửi xe đã thay đổi. Vui lòng kiểm tra lại." };
    const fee = readSessionFee(activeSession.fee, activeSession.pricingStatus, sessionPricingFreshnessRef.current);
    if (fee.kind !== "known") return { ok: false, message: `${fee.label}. Chưa thể thanh toán.` };
    if (sessionPaid) {
      return { ok: true, message: "Phiên gửi xe đã được thanh toán trước đó." };
    }
    const query = usePostpaid ? "?usePostpaid=true" : "";
    const res = await authedFetch<LiveGoDashboard>(`/api/v1/me/sessions/${activeSessionId}/pay${query}`, {
      method: "POST",
      idempotencyKey: `go-pay-${activeSessionId}-${usePostpaid ? "pp" : "wl"}-${Date.now()}`,
      beforeRequest: () => sessionPricingFreshnessRef.current === "ready" && sessionPricingSnapshotRef.current === activeSession,
    });
    if (!res.ok || !res.data) {
      return { ok: false, message: res.errorMessage ?? "Thanh toán phiên gửi xe thất bại." };
    }
    applyDashboard(res.data);
    return {
      ok: true,
      message: usePostpaid
        ? "Đã thanh toán phiên gửi xe bằng Ví trả sau SmartPark! Vui lòng đưa mã SmartPass tại cổng ra để hoàn tất."
        : "Thanh toán thành công (ưu tiên trừ ví thưởng trước ví chính)! Lưu ý: Vui lòng đưa mã SmartPass tại cổng ra để hoàn tất.",
    };
  }

  async function repayPostpaidLive(amount: number): Promise<{ ok: boolean; message: string }> {
    const res = await authedFetch<LiveGoDashboard>("/api/v1/me/wallet/repay-postpaid", {
      method: "POST",
      idempotencyKey: `go-repay-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      body: { amount },
    });
    if (!res.ok || !res.data) {
      return { ok: false, message: res.errorMessage ?? "Thanh toán dư nợ ví trả sau thất bại." };
    }
    applyDashboard(res.data);
    return { ok: true, message: "Đã thanh toán dư nợ ví trả sau thành công." };
  }

  async function updateWalletLimitsLive(payload: {
    oneTapLimit: number;
    dailyLimit: number;
    lowBalanceThreshold: number;
  }): Promise<{ ok: boolean; message: string }> {
    const expectedWalletId = walletSnapshotIdRef.current, epoch = sessionEpoch.current;
    const actor = actorRef.current;
    const current = () => Boolean(actor && actorRef.current && sameGoActor(actorRef.current, actor) &&
      !authTransition.current && !loggedOutRef.current && tokenRef.current &&
      sessionEpoch.current === epoch && walletSnapshotIdRef.current === expectedWalletId);
    const unconfirmed = { ok: false, message: "Chưa xác nhận hạn mức đã lưu. Vui lòng tải lại hạn mức bảo vệ ví." };
    if (!isUuid(expectedWalletId) || !current()) return unconfirmed;
    walletLimitsReadGeneration.current++;
    const res = await authedFetch<LiveWalletLimits>("/api/v1/me/wallet/limits", {
      method: "PATCH",
      body: payload,
    });
    if (!current()) return unconfirmed;
    walletLimitsReadGeneration.current++;
    if (!res.ok) {
      if (res.status === 401 || res.status === 403 || res.status === 404) setWalletLimits(null);
      return { ok: false, message: res.errorMessage ?? "Cập nhật hạn mức bảo vệ ví thất bại." };
    }
    const confirmed = res.status === 200 ? readWalletLimits(res.data, expectedWalletId) : null;
    if (!confirmed || confirmed.oneTapLimit !== payload.oneTapLimit ||
        confirmed.dailyLimit !== payload.dailyLimit || confirmed.lowBalanceThreshold !== payload.lowBalanceThreshold) {
      setWalletLimits(null);
      return unconfirmed;
    }
    setWalletLimits(confirmed);
    return { ok: true, message: "Đã lưu hạn mức bảo vệ ví thành công." };
  }

  async function purchasePassLive(
    planId: string,
    vehicleId: string
  ): Promise<{ ok: boolean; message: string }> {
    const res = await authedFetch<LiveGoPassesOverview>("/api/v1/me/passes/purchase", {
      method: "POST",
      idempotencyKey: `go-pass-${planId.slice(0, 8)}-${Date.now()}`,
      body: { planId, vehicleId },
    });
    if (!res.ok || !res.data) {
      return { ok: false, message: res.errorMessage ?? "Mua vé tháng thất bại." };
    }
    setPassesOverview(res.data);
    await refreshGoLive(tokenRef.current);
    return { ok: true, message: "Đã mua và kích hoạt vé tháng thành công." };
  }

  async function payResidentBillLive(billId: string): Promise<{ ok: boolean; message: string }> {
    const res = await authedFetch<LiveGoResidentialOverview>(
      `/api/v1/me/residential/bills/${billId}/pay`,
      {
        method: "POST",
        idempotencyKey: `go-resbill-${billId.slice(0, 8)}-${Date.now()}`,
      }
    );
    if (!res.ok || !res.data) {
      return { ok: false, message: res.errorMessage ?? "Thanh toán hóa đơn cư dân thất bại." };
    }
    setResidentialOverview(res.data);
    await refreshGoLive(tokenRef.current);
    return { ok: true, message: "Đã thanh toán hóa đơn cư dân thành công." };
  }

  async function createTicketLive(payload: {
    lotId?: string;
    sessionId?: string;
    subject: string;
    message: string;
  }): Promise<{ ok: boolean; message: string }> {
    const res = await authedFetch<LiveGoSupportTicket>("/api/v1/me/tickets", {
      method: "POST",
      body: payload,
    });
    if (!res.ok || !res.data) {
      return { ok: false, message: res.errorMessage ?? "Gửi yêu cầu hỗ trợ thất bại." };
    }
    setTickets((prev) => [res.data!, ...prev]);
    return { ok: true, message: "Đã gửi yêu cầu hỗ trợ thành công (đã chuyển tới SmartPark Control)." };
  }

  async function markNotificationReadLive(
    notificationId: string
  ): Promise<{ ok: boolean; message: string }> {
    const res = await authedFetch<LiveGoNotification>(`/api/v1/me/notifications/${notificationId}/read`, {
      method: "PATCH",
    });
    if (!res.ok || !res.data) {
      return { ok: false, message: res.errorMessage ?? "Không thể đánh dấu đã đọc thông báo." };
    }
    setNotifications((prev) => prev.map((n) => (n.id === notificationId ? res.data! : n)));
    return { ok: true, message: "Đã đánh dấu thông báo đã đọc." };
  }

  async function updateProfileNameLive(fullName: string): Promise<{ ok: boolean; message: string }> {
    const res = await authedFetch<{ fullName: string }>("/api/v1/me/profile", {
      method: "PATCH",
      body: { fullName },
    });
    if (!res.ok || !res.data) {
      return { ok: false, message: res.errorMessage ?? "Cập nhật họ tên thất bại." };
    }
    setUserFullName(res.data.fullName);
    return { ok: true, message: "Đã cập nhật họ tên thành công." };
  }

  async function changePasswordLive(
    currentPassword: string,
    newPassword: string
  ): Promise<{ ok: boolean; message: string }> {
    const res = await authedFetch<{ message: string }>("/api/v1/me/change-password", {
      method: "POST",
      body: { currentPassword, newPassword },
    });
    if (!res.ok) {
      return { ok: false, message: res.errorMessage ?? "Đổi mật khẩu thất bại." };
    }
    return {
      ok: true,
      message: res.data?.message ?? "Đổi mật khẩu thành công. Các thiết bị khác đã được đăng xuất.",
    };
  }

  // OTP verification errors use 401 as well; do not refresh and replay a mutation.
  const emailOtpScopeCurrent = useCallback((expectedSmartId: string) => Boolean(
    tokenRef.current && !authTransition.current && !loggedOutRef.current && emailOtpScopeRef.current === expectedSmartId
  ), []);
  const getEmailOtpStatusLive = useCallback(async (expectedSmartId: string): Promise<ApiResult<EmailOtpStatus>> => {
    if (!emailOtpScopeCurrent(expectedSmartId)) return { ok: false, status: 401 };
    return authedFetch<EmailOtpStatus>("/api/v1/me/email-otp/status");
  }, [authedFetch,emailOtpScopeCurrent]);
  const requestEmailEnrollmentLive = useCallback(async (expectedSmartId: string,currentPassword: string): Promise<ApiResult<OtpChallenge>> => {
    if (!emailOtpScopeCurrent(expectedSmartId)) return { ok: false, status: 401 };
    return authedFetch<OtpChallenge>("/api/v1/me/email-otp/enroll/request",{method:"POST",body:{currentPassword},retryUnauthorized:false});
  }, [authedFetch,emailOtpScopeCurrent]);
  const completeEmailEnrollmentLive = useCallback(async (expectedSmartId: string,challengeId: string,code: string,currentPassword: string): Promise<ApiResult<{status:"EMAIL_VERIFIED"}>> => {
    if (!emailOtpScopeCurrent(expectedSmartId)) return { ok: false, status: 401 };
    return authedFetch<{status:"EMAIL_VERIFIED"}>("/api/v1/me/email-otp/enroll/complete",{method:"POST",body:{challengeId,code,currentPassword},retryUnauthorized:false});
  }, [authedFetch,emailOtpScopeCurrent]);

  // Bind this explicit read to the exact render/session, without exposing the token.
  const reminderEpoch = sessionEpoch.current;
  const getReservationRemindersLive = useCallback(async (expectedSmartId: string): Promise<ApiResult<ReservationReminderSummary>> => {
    const actor = actorRef.current;
    const current = () => Boolean(actor && actorRef.current && sameGoActor(actorRef.current, actor) &&
      actor.smartId === expectedSmartId && tokenRef.current && !authTransition.current &&
      !loggedOutRef.current && sessionEpoch.current === reminderEpoch);
    if (!current()) return { ok: false, status: 401 };
    const response = await authedFetch<ReservationReminderSummary>("/api/v1/me/reservation-reminders");
    return current() ? response : { ok: false, status: 401 };
  }, [authedFetch, reminderEpoch]);

  const refreshExtrasLive = useCallback(async () => {
    await refreshGoLive(tokenRef.current);
  }, [refreshGoLive]);

  const statisticsEpoch = sessionEpoch.current;
  const getStatisticsLive = useCallback(async (expectedSmartId: string, period: StatisticsPeriod): Promise<ApiResult<GoStatistics>> => {
    const actor = actorRef.current;
    const current = () => Boolean(actor && actorRef.current && sameGoActor(actorRef.current, actor) &&
      actor.smartId === expectedSmartId && tokenRef.current && !authTransition.current &&
      !loggedOutRef.current && sessionEpoch.current === statisticsEpoch);
    if (!current()) return { ok: false, status: 401 };
    const response = await authedFetch<GoStatistics>("/api/v1/me/statistics?period=" + encodeURIComponent(period));
    return current() ? response : { ok: false, status: 401 };
  }, [authedFetch, statisticsEpoch]);

  async function saveParkingNoteLive(note: string): Promise<{ ok: boolean; message: string }> {
    if (!activeSessionId) {
      return { ok: false, message: "Chưa có phiên gửi xe đang hoạt động để lưu vị trí đỗ." };
    }
    const res = await authedFetch<LiveGoDashboard>(`/api/v1/me/sessions/${activeSessionId}/note`, {
      method: "PATCH",
      body: { note },
    });
    if (!res.ok || !res.data) {
      return { ok: false, message: res.errorMessage ?? "Không thể lưu ghi chú vị trí đỗ." };
    }
    applyDashboard(res.data);
    return { ok: true, message: "Đã lưu ghi chú vị trí đỗ xe." };
  }

  async function createReservationLive(
    lotId: string,
    arrivalInMinutes = 30,
    vehicleId?: string
  ): Promise<{ ok: boolean; message: string }> {
    const res = await authedFetch<LiveGoDashboard>("/api/v1/me/reservations", {
      method: "POST",
      body: { lotId, vehicleId: vehicleId || undefined, arrivalInMinutes },
    });
    if (!res.ok || !res.data) {
      return { ok: false, message: res.errorMessage ?? "Đặt chỗ thất bại" };
    }
    applyDashboard(res.data);
    await refreshGoLive(tokenRef.current);
    return { ok: true, message: "Đã đặt chỗ & giữ suất thành công trên hệ thống." };
  }

  async function cancelReservationLive(reservationId: string): Promise<{ ok: boolean; message: string }> {
    const res = await authedFetch<LiveGoDashboard>(`/api/v1/me/reservations/${reservationId}`, {
      method: "DELETE",
    });
    if (!res.ok || !res.data) {
      return { ok: false, message: res.errorMessage ?? "Không thể hủy đặt chỗ." };
    }
    applyDashboard(res.data);
    await refreshGoLive(tokenRef.current);
    return { ok: true, message: "Đã hủy đặt chỗ và giải phóng suất giữ (-1 held)." };
  }

  async function addVehicleLive(plate: string, vehicleType: string): Promise<{ ok: boolean; message: string }> {
    const res = await authedFetch<LiveGoDashboard>("/api/v1/me/vehicles", {
      method: "POST",
      body: { plate, vehicleType },
    });
    if (!res.ok || !res.data) return { ok: false, message: res.errorMessage ?? "Đăng ký xe thất bại" };
    applyDashboard(res.data);
    return { ok: true, message: "Đã đăng ký phương tiện mới thành công (chờ duyệt KYC tại Control)." };
  }

  async function toggleTheftLockLive(vehicleId: string, theftLocked: boolean): Promise<{ ok: boolean; message: string }> {
    const res = await authedFetch<LiveGoDashboard>(`/api/v1/me/vehicles/${vehicleId}/theft-lock`, {
      method: "PATCH",
      body: { theftLocked },
    });
    if (!res.ok || !res.data) return { ok: false, message: res.errorMessage ?? "Cập nhật khóa chống trộm thất bại" };
    applyDashboard(res.data);
    return { ok: true, message: theftLocked ? "Đã bật khóa chống trộm thành công." : "Đã tắt khóa chống trộm thành công." };
  }

  async function removeVehicleLive(vehicleId: string): Promise<{ ok: boolean; message: string }> {
    const res = await authedFetch<LiveGoDashboard>(`/api/v1/me/vehicles/${vehicleId}`, {
      method: "DELETE",
    });
    if (!res.ok || !res.data) return { ok: false, message: res.errorMessage ?? "Không thể gỡ phương tiện" };
    applyDashboard(res.data);
    return { ok: true, message: "Đã gỡ phương tiện khỏi tài khoản thành công." };
  }

  async function issueWalkInEntryQrLive(lotId:string,expectedSmartId:string):Promise<ApiResult<WalkInQrResult>>{
    const token=tokenRef.current,actor=actorRef.current,epoch=sessionEpoch.current;
    const current=()=>!authTransition.current&&!loggedOutRef.current&&tokenRef.current===token&&sessionEpoch.current===epoch&&
      actor!==null&&actorRef.current!==null&&sameGoActor(actor,actorRef.current)&&actor.smartId===expectedSmartId&&actor.grants.split("|").includes("DRIVER");
    if(!token||!current()||!isUuid(lotId))return {ok:false,status:403,errorMessage:"Chưa xác nhận tài khoản hoặc bãi xe."};
    // QR is bound to this exact auth session. Never refresh/replay the issue request.
    const res=await smartParkFetch<unknown>(`/api/v1/me/lots/${lotId}/walk-in-entry-qr`,{method:"POST",token});
    if(!current())return {ok:false,status:401,errorMessage:"Phiên đăng nhập đã thay đổi."};
    if(!res.ok)return {ok:false,status:res.status,errorMessage:"Chưa cấp được mã vào bãi. Kiểm tra kết nối hoặc đăng nhập."};
    if(!isWalkInQrResult(res.data,lotId))return {ok:false,status:502,errorMessage:"Mã nhận được không hợp lệ."};
    return {ok:true,status:res.status,data:res.data};
  }

  async function issueSmartPassQrLive(): Promise<{
    ok: boolean;
    message?: string;
    data?: LiveSmartPassQrResponse;
  }> {
    const res = await authedFetch<LiveSmartPassQrResponse>("/api/v1/me/smartpass-qr", {
      method: "POST",
    });
    if (!res.ok || !res.data) {
      return { ok: false, message: res.errorMessage ?? "Không thể cấp mã SmartPass QR mới" };
    }
    return { ok: true, data: res.data };
  }

  const contextValue = useMemo<GoStateValue>(
    () => ({
      backendConnected,
      userFullName,
      userSmartId,
      userEmail,
      userPhone,
      largeText,
      toggleLargeText,
      mainBalance,
      bonusBalance,
      creditSummary,
      autoPay,
      toggleAutoPayLive,
      sessionPaid,
      sessionPricingFreshness,
      offlineVoucherReferenceAllowed,
      activeSessionId,
      activeSession,
      sessionHistory,
      parkingNote,
      saveParkingNoteLive,
      transactions,
      reservations,
      publicLots,
      publicLotsStatus,
      publicLotsError,
      reloadPublicLots,
      vehicles,
      loginWithCredentials,
      logoutGo,
      getTopupCatalogLive,
      createTopupOrderLive,
      getTopupOrderStatusLive,
      payCurrentSession,
      repayPostpaidLive,
      walletSnapshotId,
      walletLimits,
      reloadWalletLimitsLive,
      updateWalletLimitsLive,
      passesOverview,
      purchasePassLive,
      residentialOverview,
      payResidentBillLive,
      loyaltyOverview,
      loyaltyStatus,
      tickets,
      ticketsStatus,
      reloadTickets,
      createTicketLive,
      notifications,
      notificationsStatus,
      markNotificationReadLive,
      updateProfileNameLive,
      changePasswordLive,
      refreshExtrasLive,
      getReservationRemindersLive,
      getEmailOtpStatusLive,
      requestEmailEnrollmentLive,
      completeEmailEnrollmentLive,
      getStatisticsLive,
      createReservationLive,
      cancelReservationLive,
      addVehicleLive,
      toggleTheftLockLive,
      removeVehicleLive,
      issueSmartPassQrLive,
      walkInAuthRevision,
      walkInDriver: Boolean(actorRef.current?.grants.split("|").includes("DRIVER")),
      issueWalkInEntryQrLive,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      backendConnected,
      walkInAuthRevision,
      userFullName,
      userSmartId,
      userEmail,
      userPhone,
      largeText,
      mainBalance,
      bonusBalance,
      creditSummary,
      autoPay,
      sessionPaid,
      sessionPricingFreshness,
      offlineVoucherReferenceAllowed,
      activeSessionId,
      activeSession,
      sessionHistory,
      parkingNote,
      transactions,
      reservations,
      publicLots,
      publicLotsStatus,
      publicLotsError,
      reloadPublicLots,
      vehicles,
      loginWithCredentials,
      logoutGo,
      getTopupCatalogLive,
      createTopupOrderLive,
      getTopupOrderStatusLive,
      toggleLargeText,
      walletSnapshotId,
      walletLimits,
      reloadWalletLimitsLive,
      passesOverview,
      residentialOverview,
      loyaltyOverview,
      loyaltyStatus,
      tickets,
      ticketsStatus,
      reloadTickets,
      notifications,
      notificationsStatus,
      refreshExtrasLive,
      getReservationRemindersLive,
      getEmailOtpStatusLive,
      requestEmailEnrollmentLive,
      completeEmailEnrollmentLive,
      getStatisticsLive,
    ]
  );

  return <GoContext.Provider value={contextValue}>{children}</GoContext.Provider>;
}

export function useGo(): GoStateValue {
  const ctx = useContext(GoContext);
  if (!ctx) throw new Error("useGo must be used within GoProvider");
  return ctx;
}
