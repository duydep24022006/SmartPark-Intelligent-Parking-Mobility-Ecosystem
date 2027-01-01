"use client";

import { sendTariffRequest, type TariffScope, type TariffAction } from "@/features/tariff/api/partner-tariff-api";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  computeAvailableCapacity,
  runWithConcurrencyLimit,
  smartParkFetch,
  type ApiResult,
  type AuthLoginResponse,
  type LiveAssistedTopupResponse,
  type LiveCapabilitiesResponse,
  type LivePartnerDevice,
  type LivePartnerDevicesOverview,
  type LivePartnerFinanceOverview,
  type LiveLotSummary,
  type LivePartnerLot,
  type LivePartnerSupportTicket,
  type LiveResidentRoom,
  type LiveServicePlan,
  type LiveStaffMember,
  type PartnerRole,
} from "@smartpark/ui";
import { hasConfirmedPricing, isPartnerSessionClosed, parsePartnerSessions, pendingPricingMessage, type PartnerSession, type PartnerSessionApi } from "@/features/parking/types/session-state";
import { gatePresentation, parseGateWorkspace, type GateWorkspace } from "@/features/parking/types/gate-workspace";
import { parseLotCapabilities, confirmedCapabilityReceipt, validCapabilityUpdate, type CapabilityScope, type CapabilityUpdate, type CapabilityMutationResult } from "@/features/lot/types/lot-capability-state";
export type { PartnerSession } from "@/features/parking/types/session-state";
import { verifyPartnerOtp, partnerOtpError } from "@/features/identity/partner-otp-api";
import { evidenceFailure, listGateEvidence, readGateEvidence, uploadGateEvidence, type EvidenceDirection, type EvidenceMeta, type EvidenceResult, type EvidenceScope } from "@/features/parking/api/gate-evidence";

export interface PartnerLot {
  id: string;
  name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  capacity: number;
  present: number;
  held: number;
  mode: "Tự động" | "Bán tự động" | "Thủ công";
  lotType: string;
  uiPreset: LivePartnerLot["uiPreset"] | null;
}

const LOT_TYPE_VI: Record<string, string> = {
  COMMERCIAL: "Thương mại",
  MINI_APARTMENT: "Chung cư mini",
  RESIDENTIAL: "Cư dân / Chung cư",
  OFFICE: "Văn phòng",
  PUBLIC: "Công cộng",
  HOUSEHOLD: "Hộ gia đình",
};

function parseLotUiPreset(value: unknown): PartnerLot["uiPreset"] {
  return value === "LITE" || value === "STANDARD" || value === "ADVANCED" ? value : null;
}

type DashboardView = "full" | "lite";

function mapApiModeToVi(mode: string): PartnerLot["mode"] {
  if (mode === "AUTOMATED") return "Tự động";
  if (mode === "SEMI_AUTOMATED") return "Bán tự động";
  return "Thủ công";
}


export interface PartnerUserInfo {
  userId: string;
  smartId: string;
  fullName: string;
  grants: Array<{ role: PartnerRole; lotId: string | null }>;
}

export type PartnerLoadStatus = "idle" | "loading" | "ready" | "empty" | "forbidden" | "error" | "skipped";
export type PartnerLoadSlice = "lots" | "publicLots" | "sessions" | "capabilities" | "residents" | "services" | "staff" | "finance" | "devices" | "support";
type PartnerLoadState = Record<PartnerLoadSlice, PartnerLoadStatus>;

const INITIAL_LOAD_STATE: PartnerLoadState = {
  lots: "idle", publicLots: "idle", sessions: "idle", capabilities: "idle", residents: "idle",
  services: "idle", staff: "idle", finance: "idle", devices: "idle", support: "idle",
};

function loadResult<T>(res: ApiResult<T>, valid: boolean, empty = false): PartnerLoadStatus {
  if (res.status === 403) return "forbidden";
  if (!res.ok || res.data == null || !valid) return "error";
  return empty ? "empty" : "ready";
}

// Staff list DTOs can contain optional contact fields and newer unknown role/status
// values. Keep those displayable but never infer an action or identity from them.
type StaffListMember = Omit<LiveStaffMember, "role" | "status"> & { role: string; status: string };

function parseStaffList(value: unknown): StaffListMember[] | null {
  if (!Array.isArray(value)) return null;
  const result: StaffListMember[] = [];
  const ids = new Set<string>();
  const present = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
  const optionalText = (v: unknown): v is string | null | undefined => v == null || typeof v === "string";
  for (const raw of value) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const row = raw as Record<string, unknown>;
    const { roleGrantId, userId, smartId, fullName, email, phone, role, status, mustChangePassword } = row;
    if (!present(roleGrantId) || roleGrantId !== roleGrantId.trim() || ids.has(roleGrantId) ||
        !present(userId) || userId !== userId.trim() || !present(smartId) || !present(fullName) ||
        !optionalText(email) || !optionalText(phone) || !optionalText(role) || !optionalText(status) ||
        (mustChangePassword !== undefined && typeof mustChangePassword !== "boolean")) return null;
    ids.add(roleGrantId);
    result.push({
      roleGrantId, userId, smartId, fullName,
      email: email ?? "", phone: phone ?? "", role: role ?? "", status: status ?? "",
      ...(mustChangePassword === undefined ? {} : { mustChangePassword }),
    });
  }
  return result;
}

export interface AssistedTopupInput {
  recipientSmartId: string;
  amount: number;
  note?: string;
  idempotencyKey?: string;
  expectedLotId?: string;
  expectedOperatorId?: string;
}

export interface AssistedTopupResult {
  ok: boolean;
  message: string;
  data?: LiveAssistedTopupResponse;
  outcome: "confirmed" | "rejected" | "unknown";
}

interface PartnerStateValue {
  role: PartnerRole;
  setRole: (role: PartnerRole) => void;
  currentUser: PartnerUserInfo | null;
  backendConnected: boolean;
  lots: PartnerLot[];
  selectedLotId: string;
  setSelectedLotId: (id: string) => void;
  currentLot: PartnerLot;
  dashboardView: DashboardView;
  setDashboardView: (view: DashboardView) => void;
  publicLots: LiveLotSummary[];
  sessions: PartnerSession[];
  sessionsConfirmed: boolean;
  canActOnSession: (id: string) => boolean;
  canSettleSession: (id: string) => boolean;
  reloadSessions: () => Promise<void>;
  liveCapabilities: LiveCapabilitiesResponse | null;
  capabilitiesConfirmed: boolean;
  reloadCapabilities: () => Promise<void>;
  gateWorkspaceRevision: string;
  entryAdmission: "allowed" | "denied" | "unknown";
  readGateWorkspace: (lotId: string, role: PartnerRole) => Promise<GateWorkspace | null>;
  readHandover: (lotId: string, role: PartnerRole, operatorId: string, signal?: AbortSignal) => Promise<ApiResult<unknown>>;
  readLotCapacity: (lotId: string, role: PartnerRole, operatorId: string, signal?: AbortSignal) => Promise<ApiResult<unknown>>;
  requestPlateOcrLive: (scope: EvidenceScope & { role: PartnerRole }, image: string, signal: AbortSignal) => Promise<Response>;
  liveResidents: LiveResidentRoom[];
  liveServices: LiveServicePlan[];
  liveStaff: StaffListMember[];
  liveFinance: LivePartnerFinanceOverview | null;
  liveDevices: LivePartnerDevicesOverview | null;
  liveSupportTickets: LivePartnerSupportTicket[];
  loadState: PartnerLoadState;
  reloadCurrentLot: () => Promise<void>;
  tariffRequestLive: (scope: TariffScope, action: TariffAction) => Promise<ApiResult<unknown>>;
  offlineMode: boolean;
  setOfflineMode: (v: boolean) => void;
  offlineQueueCount: number;
  loginWithCredentials: (payload: {
    identifier: string;
    password: string;
    otp?: { challengeId: string; code: string; signal: AbortSignal };
  }) => Promise<{ ok: boolean; role?: PartnerRole; message: string }>;
  logoutPartner: () => Promise<void>;
  recordVehicleEntry: (plate: string, vehicleType: string) => { ok: boolean; message: string };
  recordVehicleEntryLive: (
    plate: string,
    vehicleType: string
  ) => Promise<{ ok: boolean; message: string; session?: PartnerSessionApi }>;
  markSessionPaid: (id: string) => { ok: boolean; message: string };
  confirmVehicleExited: (id: string) => { ok: boolean; message: string };
  markSessionPaidLive: (
    id: string,
    verification: { exitPlate: string; qrToken?: string; manualOverrideReason?: string }
  ) => Promise<{ ok: boolean; message: string; session?: PartnerSessionApi }>;
  confirmVehicleExitedLive: (
    id: string,
    verification: { exitPlate: string; qrToken?: string; manualOverrideReason?: string }
  ) => Promise<{ ok: boolean; message: string; session?: PartnerSessionApi }>;
  listEvidenceLive: (scope: EvidenceScope, sessionId: string) => Promise<EvidenceResult<EvidenceMeta[]>>;
  readEvidenceLive: (scope: EvidenceScope, sessionId: string, imageId: string) => Promise<EvidenceResult<Blob>>;
  uploadEvidenceLive: (scope: EvidenceScope, sessionId: string, direction: EvidenceDirection, photo: Blob, requestId: string) => Promise<EvidenceResult<EvidenceMeta>>;
  updateCapabilitiesLive: (scope: CapabilityScope, payload: CapabilityUpdate) => Promise<CapabilityMutationResult>;
  createResidentLive: (payload: {
    roomCode: string;
    residentName: string;
    plate: string;
    vehicleType: string;
    monthlyFee: number;
  }) => Promise<{ ok: boolean; message: string }>;
  collectResidentFeeLive: (billingItemId: string) => Promise<{ ok: boolean; message: string }>;
  createServiceLive: (payload: {
    name: string;
    vehicleType: string;
    price: number;
    validDays: number;
  }) => Promise<{ ok: boolean; message: string }>;
  updateServiceLive: (
    planId: string,
    payload: { price?: number; active?: boolean }
  ) => Promise<{ ok: boolean; message: string }>;
  createStaffLive: (payload: {
    fullName: string;
    email: string;
    phone: string;
    role: "MANAGER" | "GUARD";
  }) => Promise<{ ok: boolean; message: string }>;
  updateStaffStatusLive: (
    roleGrantId: string,
    status: "ACTIVE" | "SUSPENDED"
  ) => Promise<{ ok: boolean; message: string }>;
  assistedTopupLive: (payload: AssistedTopupInput) => Promise<AssistedTopupResult>;
  performDeviceActionLive: (
    deviceId: string,
    action: "PING" | "RESTART" | "SET_DEGRADED" | "SET_MAINTENANCE",
    reason?: string
  ) => Promise<{ ok: boolean; message: string }>;
  createSupportTicketLive: (payload: {
    subject: string;
    message?: string;
  }) => Promise<{ ok: boolean; message: string }>;
  updateLotLocationLive: (payload: {
    address: string;
    latitude: number;
    longitude: number;
    locationSource?: "GPS" | "COORDINATE" | "GOOGLE_MAPS";
    reason?: string;
  }) => Promise<{ ok: boolean; message: string }>;
}

const EMPTY_LOT: PartnerLot = {
  id: "",
  name: "Đang tải danh sách bãi xe...",
  address: "",
  latitude: null,
  longitude: null,
  capacity: 0,
  present: 0,
  held: 0,
  mode: "Thủ công",
  lotType: "—",
  uiPreset: null,
};

const PartnerContext = createContext<PartnerStateValue | null>(null);

export function PartnerProvider({ children, privilegedOtpEnabled = false }: { children: ReactNode; privilegedOtpEnabled?: boolean }) {
  const [role, setRoleState] = useState<PartnerRole>("OWNER");
  const [currentUser, setCurrentUserState] = useState<PartnerUserInfo | null>(null);
  const currentUserRef = useRef<PartnerUserInfo | null>(null);
  const setCurrentUser = useCallback((user: PartnerUserInfo | null) => {
    const proof = verifiedSessionsRef.current;
    if (proof && (!user || user.userId !== proof.operatorId ||
      !user.grants.some(g => g.lotId === proof.lotId && g.role === proof.role))) {
      sessionReadVersion.current++;
      verifiedSessionsRef.current = null;
      lastLoadedLotKeyRef.current = "";
      setSessions([]);
      setLoadState(prev => ({ ...prev, sessions: "forbidden" }));
    }
    const admission = gateAdmissionProofRef.current;
    if (admission && (!user || user.userId !== admission.operatorId ||
        !user.grants.some(g => g.lotId === admission.lotId && g.role === admission.role))) {
      gateAdmissionProofRef.current = null;
      gateAdmissionRead.current++;
      setGateAdmissionVersion(n => n + 1);
    }
    currentUserRef.current = user;
    setCurrentUserState(user);
  }, []);
  const [backendConnected, setBackendConnected] = useState(false);
  const gateWorkspaceTokenRevision = useRef(0);
  const gateAdmissionProofRef = useRef<{ key: string; lotId: string; operatorId: string; role: PartnerRole; status: "allowed" | "denied" | "unknown"; configVersion: number | null } | null>(null);
  const gateAdmissionRead = useRef(0);
  const [, setGateAdmissionVersion] = useState(0);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const tokenRef = useRef<string | null>(null);
  const sessionEpoch = useRef(0);
  const authTransition = useRef(false);
  const loggedOutRef = useRef(false);
  const lastLoadedLotKeyRef = useRef<string>("");

  const [lots, setLots] = useState<PartnerLot[]>([]);
  const [dashboardPreference, setDashboardPreference] = useState<{ scope: string; view: DashboardView } | null>(null);
  const [publicLots, setPublicLots] = useState<LiveLotSummary[]>([]);
  const [selectedLotId, setSelectedLotIdState] = useState<string>("");
  const selectedLotRef = useRef("");
  const lotGeneration = useRef(0);
  const lotScopeEpoch = useRef(0);
  // Network-wide list requests are independent of individual lot detail generations.
  const listRequestRef = useRef<{ token: string; epoch: number; operatorId: string | undefined } | null>(null);
  const [loadState, setLoadState] = useState<PartnerLoadState>(INITIAL_LOAD_STATE);
  const lotLoadStatusRef = useRef(loadState.lots);
  lotLoadStatusRef.current = loadState.lots;
  const [sessions, setSessions] = useState<PartnerSession[]>([]);
  // A gate command must match the latest successfully validated slice, even before React rerenders.
  const sessionReadVersion = useRef(0);
  const verifiedSessionsRef = useRef<{ token: string; lotId: string; operatorId: string; role: PartnerRole; epoch: number; scopeEpoch: number; rows: PartnerSession[] } | null>(null);
  const [liveCapabilities, setLiveCapabilities] = useState<LiveCapabilitiesResponse | null>(null);
  const capabilityReadVersion = useRef(0);
  const capabilityProofRef = useRef<{ token: string; lotId: string; operatorId: string; role: PartnerRole; epoch: number; scopeEpoch: number; generation: number; snapshot: LiveCapabilitiesResponse } | null>(null);
  const capabilityMutations = useRef(new Set<string>());

  // A later explicit list denial or a newer confirmed lot configuration invalidates cached admission proof.
  const existingAdmission = gateAdmissionProofRef.current;
  if (existingAdmission && (["forbidden", "error", "empty"].includes(loadState.lots) ||
      (liveCapabilities?.lotId === existingAdmission.lotId && existingAdmission.configVersion !== null &&
        liveCapabilities.configVersion > existingAdmission.configVersion))) {
    gateAdmissionProofRef.current = null;
  }
  const [liveResidents, setLiveResidents] = useState<LiveResidentRoom[]>([]);
  const [liveServices, setLiveServices] = useState<LiveServicePlan[]>([]);
  const [liveStaff, setLiveStaff] = useState<StaffListMember[]>([]);
  const staffListProofRef = useRef<{ lotId: string; generation: number; rows: StaffListMember[] } | null>(null);
  const [liveFinance, setLiveFinance] = useState<LivePartnerFinanceOverview | null>(null);
  const [liveDevices, setLiveDevices] = useState<LivePartnerDevicesOverview | null>(null);
  const [liveSupportTickets, setLiveSupportTickets] = useState<LivePartnerSupportTicket[]>([]);
  const [offlineMode, setOfflineMode] = useState<boolean>(false);
  const offlineModeRef=useRef(offlineMode);offlineModeRef.current=offlineMode;
  const [offlineQueueCount, setOfflineQueueCount] = useState<number>(0);

  const clearLotDetails = useCallback(() => {
    sessionReadVersion.current++;
    verifiedSessionsRef.current = null;
    setLoadState(prev => ({ ...INITIAL_LOAD_STATE, lots: prev.lots, publicLots: prev.publicLots }));
    setSessions([]);
    capabilityReadVersion.current++;
    capabilityProofRef.current = null;
    setLiveCapabilities(null);
    setLiveResidents([]);
    setLiveServices([]);
    staffListProofRef.current = null;
    setLiveStaff([]);
    setLiveFinance(null);
    setLiveDevices(null);
    setLiveSupportTickets([]);
  }, []);
  const setSelectedLotId = useCallback((id: string) => {
    if (selectedLotRef.current !== id) {
      selectedLotRef.current = id;
      lotScopeEpoch.current++;
      lotGeneration.current++;
      lastLoadedLotKeyRef.current = "";
      clearLotDetails();
    }
    setSelectedLotIdState(id);
  }, [clearLotDetails]);

  const saveToken = useCallback((token: string | null) => {
    if (tokenRef.current !== token) {
      gateWorkspaceTokenRevision.current++;
      lastLoadedLotKeyRef.current = "";
      sessionReadVersion.current++;
      verifiedSessionsRef.current = null;
      setSessions([]);
      setLoadState(prev => ({ ...prev, sessions: token ? "loading" : "error" }));
    }
    if (!token && listRequestRef.current) {
      listRequestRef.current = null;
      setLoadState(prev => ({
        ...prev,
        lots: prev.lots === "loading" ? "error" : prev.lots,
        publicLots: prev.publicLots === "loading" ? "error" : prev.publicLots,
      }));
    }
    tokenRef.current = token;
    setAccessToken(token);
  }, []);

  const extractUserFromAuth = useCallback((data: AuthLoginResponse): PartnerUserInfo => {
    const rawRoles = data.roles ?? data.user?.grants ?? [];
    const grants: Array<{ role: PartnerRole; lotId: string | null }> = rawRoles
      .filter((g) => g.role === "OWNER" || g.role === "MANAGER" || g.role === "GUARD")
      .map((g) => ({ role: g.role as PartnerRole, lotId: g.lotId ?? null }));
    return {
      userId: data.userId ?? data.user?.id ?? "",
      smartId: data.smartId ?? data.user?.smartId ?? "—",
      fullName: data.fullName ?? data.user?.fullName ?? "Nhân sự bãi xe",
      grants,
    };
  }, []);

  const resolveRoleForLot = useCallback(
    (user: PartnerUserInfo | null, lotId: string | null): PartnerRole => {
      if (!user || user.grants.length === 0) return "GUARD";
      if (lotId) {
        const match = user.grants.find((g) => g.lotId === lotId);
        if (match) return match.role;
      }
      return user.grants[0]!.role;
    },
    []
  );

  const setRole = useCallback((nextRole: PartnerRole) => {
    if (nextRole === role) return;
    lotScopeEpoch.current++;
    lotGeneration.current++;
    lastLoadedLotKeyRef.current = "";
    clearLotDetails();
    setRoleState(nextRole);
  }, [clearLotDetails, role]);

  const refreshOrReauthenticate = useCallback(
    async (): Promise<string | null> => {
      if (loggedOutRef.current || authTransition.current) return null;
      const epoch = sessionEpoch.current;
      const refreshRes = await smartParkFetch<AuthLoginResponse>("/api/v1/auth/refresh", {
        method: "POST",
        body: { deviceLabel: "SmartPark Partner Web" },
      });
      if (loggedOutRef.current || authTransition.current || sessionEpoch.current !== epoch) return null;
      if (refreshRes.ok && refreshRes.data?.accessToken) {
        const user = extractUserFromAuth(refreshRes.data);
        setCurrentUser(user);
        setBackendConnected(true);
        saveToken(refreshRes.data.accessToken);
        return refreshRes.data.accessToken;
      }
      setBackendConnected(false);
      saveToken(null);
    lastLoadedLotKeyRef.current = "";
      return null;
    },
    [extractUserFromAuth, saveToken, setCurrentUser]
  );

  const authedFetch = useCallback(
    async <T,>(
      path: string,
      options: {
        method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
        ifMatch?: string | null;
        idempotencyKey?: string | null;
        body?: unknown;
      } = {},
      beforeSend?: () => boolean
    ): Promise<ApiResult<T>> => {
      const epoch = sessionEpoch.current;
      const current = () => !authTransition.current && sessionEpoch.current === epoch;
      const stale = (): ApiResult<T> => ({ ok: false, status: 401, errorMessage: "Phiên làm việc đã thay đổi." });
      if (!current()) return stale();
      let token = tokenRef.current;
      if (!token) {
        token = await refreshOrReauthenticate();
      }
      if (!current()) return stale();
      if (!token) {
        return { ok: false, status: 401, errorMessage: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại bằng tài khoản bãi xe của bạn." };
      }
      if (beforeSend && !beforeSend()) return stale();
      let res = await smartParkFetch<T>(path, { ...options, token });
      if (!current()) return stale();
      if (!res.ok && res.status === 401) {
        const fresh = await refreshOrReauthenticate();
        if (!current()) return stale();
        if (fresh) {
          if (beforeSend && !beforeSend()) return stale();
          res = await smartParkFetch<T>(path, { ...options, token: fresh });
        }
      }
      return current() ? res : stale();
    },
    [refreshOrReauthenticate]
  );

  const loadSessionSlice = useCallback(async (token: string, lotId: string, activeRole: PartnerRole, current: () => boolean) => {
    if (!current()) return;
    const version = ++sessionReadVersion.current;
    const userId = currentUserRef.current?.userId;
    const epoch = sessionEpoch.current;
    const scopeEpoch = lotScopeEpoch.current;
    const ownsRead = () => current() && sessionReadVersion.current === version;
    if (!ownsRead()) return;
    verifiedSessionsRef.current = null;
    setLoadState(prev => ownsRead() ? { ...prev, sessions: "loading" } : prev);
    const res = await smartParkFetch<unknown>(`/api/v1/partner/lots/${lotId}/sessions`, { token });
    if (!ownsRead()) return;
    const hasGrant = Boolean(userId && currentUserRef.current?.userId === userId &&
      currentUserRef.current?.grants.some(grant => grant.lotId === lotId && grant.role === activeRole));
    const rows = res.ok && hasGrant ? parsePartnerSessions(res.data, lotId) : null;
    const status: PartnerLoadStatus = !hasGrant || res.status === 403 ? "forbidden" : rows === null ? "error" : rows.length ? "ready" : "empty";
    if (rows !== null && userId) {
      verifiedSessionsRef.current = { token, lotId, operatorId: userId, role: activeRole, epoch, scopeEpoch, rows };
      setSessions(rows);
    } else {
      // No old row or actionable gate detail is retained after a failed/unauthorized read.
      setSessions([]);
    }
    setLoadState(prev => ownsRead() ? { ...prev, sessions: status } : prev);
  }, []);

  const readCapabilitySlice = useCallback(async (token: string, lotId: string, activeRole: PartnerRole, current: () => boolean) => {
    if (!current()) return;
    const version = ++capabilityReadVersion.current, epoch = sessionEpoch.current, scopeEpoch = lotScopeEpoch.current;
    const generation = lotGeneration.current, operatorId = currentUserRef.current?.userId;
    const ownsRead = () => current() && capabilityReadVersion.current === version &&
      sessionEpoch.current === epoch && lotScopeEpoch.current === scopeEpoch && lotGeneration.current === generation &&
      tokenRef.current === token && selectedLotRef.current === lotId && currentUserRef.current?.userId === operatorId &&
      Boolean(currentUserRef.current?.grants.some(g => g.lotId === lotId && g.role === activeRole));
    capabilityProofRef.current = null;
    setLiveCapabilities(null);
    const readable = activeRole === "OWNER" || activeRole === "MANAGER";
    setLoadState(prev => ({ ...prev, capabilities: readable ? "loading" : "skipped" }));
    if (!readable) return;
    if (!operatorId || !ownsRead() || offlineModeRef.current) {
      if (current()) setLoadState(prev => ({ ...prev, capabilities: "error" }));
      return;
    }
    const response = await smartParkFetch<unknown>(`/api/v1/partner/lots/${lotId}/capabilities`, { token });
    if (!ownsRead()) return;
    const snapshot = response.ok && !offlineModeRef.current ? parseLotCapabilities(response.data, lotId) : null;
    if (snapshot) {
      capabilityProofRef.current = { token, lotId, operatorId, role: activeRole, epoch, scopeEpoch, generation, snapshot };
      setLiveCapabilities(snapshot);
    }
    const status = snapshot ? "ready" : response.status === 403 ? "forbidden" : "error";
    setLoadState(prev => ownsRead() ? { ...prev, capabilities: status } : prev);
  }, []);

  const loadLotDetails = useCallback(async (token: string, lotId: string, activeRole: PartnerRole) => {
    const generation = ++lotGeneration.current;
    const epoch = sessionEpoch.current;
    const current = () => !authTransition.current && sessionEpoch.current === epoch && !loggedOutRef.current && tokenRef.current === token &&
      selectedLotRef.current === lotId && lotGeneration.current === generation;
    if (!current()) return;
    staffListProofRef.current = null;
    const report = (slice: PartnerLoadSlice, status: PartnerLoadStatus) => {
      if (current()) setLoadState(prev => current() ? { ...prev, [slice]: status } : prev);
    };
    setLoadState(prev => current() ? {
      ...prev, sessions: "loading", capabilities: activeRole === "GUARD" ? "skipped" : "loading",
      residents: "loading", services: "loading", staff: "loading", finance: "loading", devices: "loading", support: "loading",
    } : prev);
    // Wave 1 (max 2 concurrent requests): active parking sessions + lot capabilities (eliminates sequential waterfall).
    await Promise.all([
      loadSessionSlice(token, lotId, activeRole, current),
      readCapabilitySlice(token, lotId, activeRole, current),
    ]);
    if (!current()) return;

    // Wave 2 (capped at 3 concurrent requests): secondary operational tabs without blocking route transitions.
    await runWithConcurrencyLimit(
      [
        async () => {
          if (!current()) return;
          const resRes = await smartParkFetch<LiveResidentRoom[]>(`/api/v1/partner/lots/${lotId}/residents`, { token });
          report("residents", loadResult(resRes, Array.isArray(resRes.data), resRes.data?.length === 0));
          if (current() && resRes.ok && Array.isArray(resRes.data)) setLiveResidents(resRes.data);
        },
        async () => {
          if (!current()) return;
          const finRes = await smartParkFetch<LivePartnerFinanceOverview>(`/api/v1/partner/lots/${lotId}/finance`, { token });
          report("finance", loadResult(finRes, Boolean(finRes.data)));
          if (current() && finRes.ok && finRes.data) setLiveFinance(finRes.data);
        },
        async () => {
          if (!current()) return;
          const svcRes = await smartParkFetch<LiveServicePlan[]>(`/api/v1/partner/lots/${lotId}/services`, { token });
          report("services", loadResult(svcRes, Array.isArray(svcRes.data), svcRes.data?.length === 0));
          if (current() && svcRes.ok && Array.isArray(svcRes.data)) setLiveServices(svcRes.data);
        },
        async () => {
          if (!current()) return;
          const stfRes = await smartParkFetch<unknown>(`/api/v1/partner/lots/${lotId}/staff`, { token });
          if (!current()) return;
          const rows = stfRes.ok ? parseStaffList(stfRes.data) : null;
          staffListProofRef.current = rows === null ? null : { lotId, generation, rows };
          // Invalid or denied responses must clear previous rows, not just show a banner.
          setLiveStaff(prev => current() ? rows ?? [] : prev);
          report("staff", loadResult(stfRes, rows !== null, rows?.length === 0));
        },
        async () => {
          if (!current()) return;
          const devRes = await smartParkFetch<LivePartnerDevicesOverview>(`/api/v1/partner/lots/${lotId}/devices`, { token });
          const valid = Array.isArray(devRes.data?.devices);
          report("devices", loadResult(devRes, valid, devRes.data?.devices?.length === 0));
          if (current()) {
            if (devRes.ok && devRes.data && valid) setLiveDevices(devRes.data);
            else setLiveDevices(null);
          }
        },
        async () => {
          if (!current()) return;
          const supRes = await smartParkFetch<LivePartnerSupportTicket[]>(`/api/v1/partner/lots/${lotId}/support`, { token });
          report("support", loadResult(supRes, Array.isArray(supRes.data), supRes.data?.length === 0));
          if (current() && supRes.ok && Array.isArray(supRes.data)) setLiveSupportTickets(supRes.data);
        },
      ],
      3
    );
  }, [loadSessionSlice, readCapabilitySlice]);

  const refreshLotsAndSessions = useCallback(
    async (token: string, preferredLotId: string | null, activeRole: PartnerRole) => {
      if (authTransition.current || loggedOutRef.current || tokenRef.current !== token) return;
      const request = { token, epoch: sessionEpoch.current, operatorId: currentUserRef.current?.userId };
      listRequestRef.current = request;
      const current = () => listRequestRef.current === request && !authTransition.current &&
        sessionEpoch.current === request.epoch && !loggedOutRef.current &&
        tokenRef.current === token && currentUserRef.current?.userId === request.operatorId;
      setLoadState(prev => current() ? { ...prev, lots: "loading", publicLots: "loading" } : prev);
      let lotsRes: ApiResult<LivePartnerLot[]>;
      let pubRes: ApiResult<LiveLotSummary[]>;
      try {
        [lotsRes, pubRes] = await Promise.all([
          smartParkFetch<LivePartnerLot[]>("/api/v1/partner/lots", { token }),
          smartParkFetch<LiveLotSummary[]>("/api/v1/public/lots"),
        ]);
      } catch {
        if (current()) {
          listRequestRef.current = null;
          setLoadState(prev => ({ ...prev, lots: "error", publicLots: "error" }));
        }
        return;
      }
      // A token-rotated request remains marked unresolved until its replacement owns
      // the state. A superseded request never clears the newer request marker.
      if (!current()) return;
      listRequestRef.current = null;
      const publicStatus = loadResult(pubRes, Array.isArray(pubRes.data), pubRes.data?.length === 0);
      if (pubRes.ok && Array.isArray(pubRes.data)) {
        setPublicLots(pubRes.data);
      }
      const lotsStatus = loadResult(lotsRes, Array.isArray(lotsRes.data), lotsRes.data?.length === 0);
      // This result owns the current request. Selection of the returned lot below
      // changes the detail generation, not the already-confirmed lots result.
      setLoadState(prev => ({ ...prev, lots: lotsStatus, publicLots: publicStatus }));
      if (!lotsRes.ok || !Array.isArray(lotsRes.data)) return;
      if (lotsRes.data.length === 0) {
        setLots([]);
        setSelectedLotId("");
        clearLotDetails();
        return;
      }
      const mapped: PartnerLot[] = lotsRes.data.map((l) => ({
        id: l.id,
        name: l.name,
        address: l.address,
        latitude: typeof l.latitude === "number" ? l.latitude : null,
        longitude: typeof l.longitude === "number" ? l.longitude : null,
        capacity: l.capacity,
        present: l.present,
        held: l.held,
        mode: mapApiModeToVi(l.operatingMode),
        lotType: LOT_TYPE_VI[l.lotType] ?? l.lotType,
        uiPreset: parseLotUiPreset(l.uiPreset),
      }));
      setLots(mapped);
      // Respect a newer user selection while the network-wide list was loading.
      const latestLotId = selectedLotRef.current;
      const nextLotId = [latestLotId, preferredLotId].find(id => id && mapped.some(m => m.id === id)) || mapped[0]!.id;
      const nextRole = currentUserRef.current ? resolveRoleForLot(currentUserRef.current, nextLotId) : activeRole;
      const detailKey = `${nextLotId}:${nextRole}`;
      const changedWhileLoading = Boolean(latestLotId && preferredLotId && latestLotId !== preferredLotId);
      const alreadyLoadingCurrentDetails = changedWhileLoading && lastLoadedLotKeyRef.current === detailKey;
      setSelectedLotId(nextLotId);
      setRoleState(nextRole);
      if (!alreadyLoadingCurrentDetails) {
        lastLoadedLotKeyRef.current = detailKey;
        await loadLotDetails(token, nextLotId, nextRole);
      }
    },
    [loadLotDetails, setSelectedLotId, clearLotDetails, resolveRoleForLot]
  );

  useEffect(() => {
    let active = true;
    async function bootstrapPartnerSession() {
      const epoch = sessionEpoch.current;
      if (authTransition.current) return;
      // 1. Restore existing authenticated session via HttpOnly refresh cookie (preserves exact logged-in lot account)
      const refreshRes = await smartParkFetch<AuthLoginResponse>("/api/v1/auth/refresh", {
        method: "POST",
        body: { deviceLabel: "SmartPark Partner Web" },
      });
      if (!active || authTransition.current || sessionEpoch.current !== epoch) return;
      if (refreshRes.ok && refreshRes.data?.accessToken) {
        const user = extractUserFromAuth(refreshRes.data);
        const initialRole = resolveRoleForLot(user, null);
        setCurrentUser(user);
        setRoleState(initialRole);
        setBackendConnected(true);
        saveToken(refreshRes.data.accessToken);
        await refreshLotsAndSessions(refreshRes.data.accessToken, null, initialRole);
        return;
      }

      // Without a valid refresh cookie, require explicit login in every environment.
      if (loggedOutRef.current) return;
      setBackendConnected(false);
      saveToken(null);
      lastLoadedLotKeyRef.current = "";
      if (typeof window !== "undefined" && !["/login", ...(privilegedOtpEnabled ? ["/login/verify"] : [])].includes(window.location.pathname)) {
        window.location.replace("/login");
      }
    }
    void bootstrapPartnerSession();
    const keepAlive = window.setInterval(() => {
      void refreshOrReauthenticate();
    }, 8 * 60 * 1000);
    return () => {
      active = false;
      window.clearInterval(keepAlive);
    };
  }, [extractUserFromAuth, resolveRoleForLot, refreshLotsAndSessions, saveToken, refreshOrReauthenticate, setCurrentUser, privilegedOtpEnabled]);

  useEffect(() => {
    if (!backendConnected || !accessToken || !currentUser || tokenRef.current !== accessToken || authTransition.current || loggedOutRef.current) return;
    const pendingList = listRequestRef.current;
    if (pendingList && (pendingList.token !== accessToken || pendingList.epoch !== sessionEpoch.current || pendingList.operatorId !== currentUser.userId)) {
      const currentLotId = selectedLotRef.current || null;
      void refreshLotsAndSessions(accessToken, currentLotId, resolveRoleForLot(currentUser, currentLotId));
      return;
    }
    if (!selectedLotId) return;
    const lotRole = resolveRoleForLot(currentUser, selectedLotId);
    if (lotRole !== role) {
      setRoleState(lotRole);
    }
    const key = `${selectedLotId}:${lotRole}`;
    if (lastLoadedLotKeyRef.current === key) return;
    lastLoadedLotKeyRef.current = key;
    void loadLotDetails(accessToken, selectedLotId, lotRole);
  }, [backendConnected, accessToken, selectedLotId, currentUser, role, resolveRoleForLot, loadLotDetails, refreshLotsAndSessions]);

  const clearPrivateSession = useCallback(() => {
    loggedOutRef.current = true;
    listRequestRef.current = null;
    lotScopeEpoch.current++;
    lotGeneration.current++;
    saveToken(null);
    lastLoadedLotKeyRef.current = "";
    setLoadState(INITIAL_LOAD_STATE);
    clearLotDetails();
    setCurrentUser(null);
    setRoleState("GUARD");
    setLots([]);
    setSelectedLotId("");
    setBackendConnected(false);
    setOfflineMode(false);
    setOfflineQueueCount(0);
    try {
      window.localStorage.removeItem("smartpark_gate_live_state");
    } catch {
      // Ignore storage errors.
    }
  }, [saveToken, setSelectedLotId, clearLotDetails, setCurrentUser]);

  const loginWithCredentials = useCallback(
    async (payload: {
      identifier: string;
      password: string;
      otp?: { challengeId: string; code: string; signal: AbortSignal };
    }): Promise<{ ok: boolean; role?: PartnerRole; message: string }> => {
      const epoch = ++sessionEpoch.current;
      authTransition.current = true;
      clearPrivateSession();
      const loginRes = payload.otp ? await verifyPartnerOtp(payload.identifier.trim(), payload.password, payload.otp.challengeId, payload.otp.code, payload.otp.signal) : await smartParkFetch<AuthLoginResponse>("/api/v1/auth/login", {
        method: "POST",
        body: {
          portal: "PARTNER",
          identifier: payload.identifier.trim(),
          password: payload.password,
          deviceLabel: "SmartPark Partner Web",
        },
      });
      if (sessionEpoch.current !== epoch) return { ok: false, message: "Phiên làm việc đã thay đổi." };
      authTransition.current = false;
      if (payload.otp?.signal.aborted) return { ok: false, message: "Yêu cầu xác thực đã hủy." };
      if (!loginRes.ok || !loginRes.data?.accessToken) {
        return {
          ok: false,
          message: payload.otp ? partnerOtpError(loginRes.status, "verify") : loginRes.errorMessage ?? "Đăng nhập thất bại. Vui lòng kiểm tra tài khoản và mật khẩu.",
        };
      }
      loggedOutRef.current = false;
      const user = extractUserFromAuth(loginRes.data);
      const nextRole = resolveRoleForLot(user, null);
      setCurrentUser(user);
      setRoleState(nextRole);
      setBackendConnected(true);
      saveToken(loginRes.data.accessToken);
      await refreshLotsAndSessions(loginRes.data.accessToken, null, nextRole);
      if (sessionEpoch.current !== epoch) return { ok: false, message: "Phiên làm việc đã thay đổi." };
      return { ok: true, role: nextRole, message: "Đăng nhập thành công." };
    },
    [extractUserFromAuth, resolveRoleForLot, saveToken, refreshLotsAndSessions, clearPrivateSession, setCurrentUser]
  );

  const logoutPartner = useCallback(async () => {
    const epoch = ++sessionEpoch.current;
    authTransition.current = true;
    const oldToken = tokenRef.current;
    clearPrivateSession();
    if (oldToken) {
      await smartParkFetch("/api/v1/auth/logout", { method: "POST", token: oldToken });
    }
    if (sessionEpoch.current === epoch) authTransition.current = false;
  }, [clearPrivateSession]);

  const currentLot = lots.find((l) => l.id === selectedLotId) ?? lots[0] ?? EMPTY_LOT;

  const reloadCurrentLot = useCallback(async () => {
    const epoch = sessionEpoch.current;
    const lotId = selectedLotRef.current || null;
    const token = tokenRef.current ?? (await refreshOrReauthenticate());
    if (token && !authTransition.current && !loggedOutRef.current && sessionEpoch.current === epoch &&
        (selectedLotRef.current || null) === lotId) {
      const lotRole = resolveRoleForLot(currentUser, lotId);
      await refreshLotsAndSessions(token, lotId, lotRole);
    }
  }, [currentUser, refreshOrReauthenticate, resolveRoleForLot, refreshLotsAndSessions]);

  const sessionScopeConfirmed = useCallback(() => {
    const snapshot = verifiedSessionsRef.current;
    const user = currentUserRef.current;
    return Boolean(snapshot && user && !authTransition.current && !loggedOutRef.current &&
      lotLoadStatusRef.current === "ready" && !offlineModeRef.current && tokenRef.current === snapshot.token && user.userId === snapshot.operatorId &&
      selectedLotRef.current === snapshot.lotId && sessionEpoch.current === snapshot.epoch &&
      lotScopeEpoch.current === snapshot.scopeEpoch && user.grants.some(g => g.lotId === snapshot.lotId && g.role === snapshot.role));
  }, []);
  const sessionsConfirmed = backendConnected && loadState.lots === "ready" &&
    (loadState.sessions === "ready" || loadState.sessions === "empty") && sessionScopeConfirmed();
  const canActOnSession = useCallback((id: string) => {
    if (!sessionScopeConfirmed()) return false;
    const target = verifiedSessionsRef.current?.rows.find(s => s.id === id);
    return Boolean(target && !isPartnerSessionClosed(target.state));
  }, [sessionScopeConfirmed]);

  const canSettleSession = useCallback((id: string) => {
    if (!canActOnSession(id)) return false;
    return hasConfirmedPricing(verifiedSessionsRef.current?.rows.find(s => s.id === id));
  }, [canActOnSession]);

  const reloadSessions = useCallback(async () => {
    if (lotLoadStatusRef.current !== "ready") { await reloadCurrentLot(); return; }
    const token = tokenRef.current, lotId = selectedLotRef.current, user = currentUserRef.current;
    if (!token || !lotId || !user || offlineModeRef.current) return;
    const epoch = sessionEpoch.current, scopeEpoch = lotScopeEpoch.current;
    const activeRole = resolveRoleForLot(user, lotId);
    const current = () => !authTransition.current && !loggedOutRef.current && tokenRef.current === token &&
      selectedLotRef.current === lotId && sessionEpoch.current === epoch && lotScopeEpoch.current === scopeEpoch &&
      currentUserRef.current?.userId === user.userId;
    await loadSessionSlice(token, lotId, activeRole, current);
  }, [loadSessionSlice, resolveRoleForLot, reloadCurrentLot]);

  // Admission authorization is a scoped in-memory observation, never an offline permission granted by a toggle.
  const gateAdmissionKey = useCallback((lotId: string, requestedRole: PartnerRole) => {
    const user = currentUserRef.current;
    return tokenRef.current && user?.userId && !authTransition.current && !loggedOutRef.current &&
      selectedLotRef.current === lotId && resolveRoleForLot(user, lotId) === requestedRole &&
      user.grants.some(g => g.lotId === lotId && g.role === requestedRole)
      ? JSON.stringify([sessionEpoch.current, lotScopeEpoch.current, gateWorkspaceTokenRevision.current, user.userId, lotId, requestedRole])
      : null;
  }, [resolveRoleForLot]);

  const gateEntryStatus = useCallback((lotId: string, requestedRole: PartnerRole) => {
    const key = gateAdmissionKey(lotId, requestedRole), proof = gateAdmissionProofRef.current;
    return key && proof?.key === key && (lotLoadStatusRef.current === "ready" || lotLoadStatusRef.current === "loading")
      ? proof.status : "unknown";
  }, [gateAdmissionKey]);
  const entryAdmission = gateEntryStatus(selectedLotId, role);
  const admissionBlocked = "Chưa xác nhận quyền ghi nhận xe vào cho bãi và tài khoản hiện tại. Không tạo phiên hoặc lưu tạm.";

  const unconfirmedGateMessage = "Phiên xe chưa được xác nhận hoặc đã kết thúc. Hãy tải lại danh sách trước khi xử lý.";

  function recordVehicleEntry(plate: string, vehicleType: string): { ok: boolean; message: string } {
    if (!offlineModeRef.current || currentLot.id !== selectedLotRef.current || gateEntryStatus(currentLot.id, role) !== "allowed") {
      return { ok: false, message: admissionBlocked };
    }
    const norm = plate.trim().toUpperCase();
    if (!norm) return { ok: false, message: "Vui lòng nhập biển số xe hợp lệ." };
    const cleanNorm = norm.replace(/[^A-Z0-9]/g, "");
    const duplicate = sessions.some(
      (s) => s.plate.toUpperCase().replace(/[^A-Z0-9]/g, "") === cleanNorm && !isPartnerSessionClosed(s.state)
    );
    if (duplicate) {
      return {
        ok: false,
        message: `Xe ${norm} đang có phiên gửi chưa kết thúc tại bãi. Không thể tạo trùng phiên.`,
      };
    }
    const available = computeAvailableCapacity(currentLot);
    if (available <= 0) {
      return {
        ok: false,
        message: "Bãi xe đã hết sức chứa khả dụng (còn trống = 0). Không thể cho xe vào.",
      };
    }
    setLots((prev) =>
      prev.map((l) => (l.id === currentLot.id ? { ...l, present: l.present + 1 } : l))
    );
    setSessions((prev) => [
      {
        id: `SES-${904 + prev.length}`,
        plate: norm,
        customer: `Khách vào mới (${vehicleType})`,
        smartId: "Vãng lai",
        entryTime: "Hôm nay • Vừa vào",
        pricingStatus: "PENDING_CALCULATION",
        fee: null, // Local pending record: no confirmed fee or entry ticket.
        state: "ACTIVE",
        ticketQrCode: "",
        theftLocked: false,
        requiresSmartPassQr: false,
        exitQrVerified: false,
      },
      ...prev,
    ]);
    setOfflineQueueCount((c) => c + 1);
    return {
      ok: true,
      message: `Đã ghi tạm xe ${norm} trong phiên này. CHƯA được máy chủ xác nhận, chưa cấp vé và không xác nhận xe đã qua cổng. Không tự đồng bộ; tải lại có thể mất dữ liệu tạm.`,
    };
  }

  async function recordVehicleEntryLive(
    plate: string,
    vehicleType: string
  ): Promise<{ ok: boolean; message: string; session?: PartnerSessionApi }> {
    const norm = plate.trim().toUpperCase();
    if (!norm) return { ok: false, message: "Vui lòng nhập biển số phương tiện." };
    const lotId = currentLot.id;
    if (!lotId || lotId !== selectedLotRef.current || gateEntryStatus(lotId, role) !== "allowed") {
      return { ok: false, message: admissionBlocked };
    }
    if (offlineModeRef.current) return recordVehicleEntry(norm, vehicleType);
    const admissionKey = gateAdmissionKey(lotId, role);
    const canSend = () => Boolean(admissionKey && gateAdmissionKey(lotId, role) === admissionKey &&
      gateEntryStatus(lotId, role) === "allowed" && backendConnected && lotLoadStatusRef.current === "ready" && !offlineModeRef.current);
    if (!canSend()) return { ok: false, message: admissionBlocked };
    const res = await authedFetch<PartnerSessionApi>(
      `/api/v1/partner/lots/${lotId}/sessions/entry`,
      { method: "POST", body: { plate: norm, vehicleType } },
      canSend
    );
    if (!res.ok || !res.data) {
      // A server authorization denial removes the cached permission for this exact scope.
      if ((res.status === 403 || res.status === 401) && gateAdmissionKey(lotId, role) === admissionKey) {
        const proof = gateAdmissionProofRef.current;
        if (proof?.key === admissionKey) {
          gateAdmissionProofRef.current = { ...proof, status: "denied" };
          gateAdmissionRead.current++;
          setGateAdmissionVersion(n => n + 1);
        }
      }
      return { ok: false, message: res.errorMessage ?? "Không thể ghi nhận xe vào bãi." };
    }
    const parsed = parsePartnerSessions([res.data], lotId)?.[0];
    if (!parsed || parsed.state !== "ACTIVE") {
      await reloadCurrentLot();
      return { ok: false, message: "Chưa xác nhận được dữ liệu phiên xe phản hồi. Kiểm tra danh sách trước khi thử lại." };
    }
    await reloadCurrentLot();
    return {
      ok: true,
      message: `Đã ghi nhận xe ${res.data.plate} vào bãi thành công.`,
      session: res.data,
    };
  }

  function markSessionPaid(id: string): { ok: boolean; message: string } {
    if (!canActOnSession(id)) return { ok: false, message: unconfirmedGateMessage };
    if (!canSettleSession(id)) return { ok: false, message: pendingPricingMessage };
    const target = sessions.find((s) => s.id === id);
    if (!target) return { ok: false, message: "Không tìm thấy phiên gửi xe." };
    setSessions((prev) =>
      prev.map((s) => (s.id === id ? { ...s, state: "PAID_PENDING_EXIT" } : s))
    );
    if (currentLot.id && !id.startsWith("SES-")) {
      void authedFetch(`/api/v1/partner/lots/${currentLot.id}/sessions/${id}/pay`, {
        method: "POST",
        body: { exitPlate: target.plate, qrToken: target.ticketQrCode },
      }, () => canSettleSession(id)).then(() => reloadCurrentLot());
    }
    return {
      ok: true,
      message: `Bước 1 hoàn tất: Đã thu phí cho xe ${target.plate}. Vui lòng xác nhận xe qua barrier ở bước 2.`,
    };
  }

  async function markSessionPaidLive(
    id: string,
    verification: { exitPlate: string; qrToken?: string; manualOverrideReason?: string }
  ): Promise<{ ok: boolean; message: string; session?: PartnerSessionApi }> {
    if (!currentLot.id) return { ok: false, message: "Chưa chọn bãi xe" };
    if (!canActOnSession(id)) return { ok: false, message: unconfirmedGateMessage };
    if (!canSettleSession(id)) return { ok: false, message: pendingPricingMessage };
    const confirmedRead = verifiedSessionsRef.current;
    const res = await authedFetch<PartnerSessionApi>(
      `/api/v1/partner/lots/${currentLot.id}/sessions/${id}/pay`,
      {
        method: "POST",
        body: {
          exitPlate: verification.exitPlate.trim(),
          qrToken: verification.qrToken?.trim() || undefined,
          manualOverrideReason: verification.manualOverrideReason?.trim() || undefined,
        },
      },
      () => verifiedSessionsRef.current === confirmedRead && canSettleSession(id)
    );
    if (!res.ok) {
      return { ok: false, message: res.errorMessage ?? "Xác thực cổng ra / thu phí thất bại" };
    }
    const paid = parsePartnerSessions([res.data], currentLot.id)?.[0];
    if (!paid || paid.id !== id || paid.state !== "PAID_PENDING_EXIT" || !hasConfirmedPricing(paid)) {
      await reloadCurrentLot();
      return { ok: false, message: "Chưa xác nhận được kết quả thu phí. Kiểm tra phiên trước khi thử lại." };
    }
    await reloadCurrentLot();
    return {
      ok: true,
      message: paid.fee === 0 ? `Bước 1 hoàn tất: Đã đối chiếu Biển số + QR cho xe ${verification.exitPlate.trim().toUpperCase()}, phí 0 đồng, không phát sinh khoản thu. Tiếp tục Bước 2.` :
        `Bước 1 hoàn tất: Đã đối chiếu Biển số + QR và thu phí cho xe ${verification.exitPlate.trim().toUpperCase()}. Tiếp tục Bước 2 để xác nhận xe qua cổng.`,
      session: res.data,
    };
  }

  async function confirmVehicleExitedLive(
    id: string,
    verification: { exitPlate: string; qrToken?: string; manualOverrideReason?: string }
  ): Promise<{ ok: boolean; message: string; session?: PartnerSessionApi }> {
    if (!currentLot.id) return { ok: false, message: "Chưa chọn bãi xe" };
    if (!canActOnSession(id)) return { ok: false, message: unconfirmedGateMessage };
    if (!canSettleSession(id)) return { ok: false, message: pendingPricingMessage };
    const confirmedRead = verifiedSessionsRef.current;
    const res = await authedFetch<PartnerSessionApi>(
      `/api/v1/partner/lots/${currentLot.id}/sessions/${id}/exit`,
      {
        method: "POST",
        body: {
          exitPlate: verification.exitPlate.trim(),
          qrToken: verification.qrToken?.trim() || undefined,
          manualOverrideReason: verification.manualOverrideReason?.trim() || undefined,
        },
      },
      () => verifiedSessionsRef.current === confirmedRead && canSettleSession(id)
    );
    if (!res.ok) {
      return { ok: false, message: res.errorMessage ?? "Xác nhận xe ra khỏi bãi thất bại" };
    }
    const exited = parsePartnerSessions([res.data], currentLot.id)?.[0];
    if (!exited || exited.id !== id || exited.state !== "EXITED" || !hasConfirmedPricing(exited)) {
      await reloadCurrentLot();
      return { ok: false, message: "Chưa xác nhận được kết quả xe ra. Kiểm tra phiên trước khi thử lại." };
    }
    await reloadCurrentLot();
    return {
      ok: true,
      message: `Bước 2 hoàn tất: Đã đối chiếu an ninh, xác nhận xe ${verification.exitPlate.trim().toUpperCase()} qua cổng và giải phóng sức chứa.`,
      session: res.data,
    };
  }

  function confirmVehicleExited(id: string): { ok: boolean; message: string } {
    if (!canActOnSession(id)) return { ok: false, message: unconfirmedGateMessage };
    if (!canSettleSession(id)) return { ok: false, message: pendingPricingMessage };
    const target = sessions.find((s) => s.id === id);
    if (!target) return { ok: false, message: "Không tìm thấy phiên gửi xe." };
    if (!hasConfirmedPricing(target)) return { ok: false, message: pendingPricingMessage };
    if (target.state !== "PAID_PENDING_EXIT" && target.fee > 0) {
      return {
        ok: false,
        message: "Phiên chưa thanh toán phí gửi xe. Vui lòng hoàn tất bước 1 thu phí trước khi xác nhận xe ra.",
      };
    }
    setSessions((prev) => prev.map((s) => (s.id === id ? { ...s, state: "EXITED" } : s)));
    setLots((prev) =>
      prev.map((l) =>
        l.id === currentLot.id ? { ...l, present: Math.max(0, l.present - 1) } : l
      )
    );
    if (currentLot.id && !id.startsWith("SES-")) {
      void authedFetch(`/api/v1/partner/lots/${currentLot.id}/sessions/${id}/exit`, {
        method: "POST",
        body: { exitPlate: target.plate, qrToken: target.ticketQrCode },
      }, () => canSettleSession(id)).then(() => reloadCurrentLot());
    }
    return {
      ok: true,
      message: `Bước 2 hoàn tất: Đã xác nhận xe ${target.plate} ra khỏi bãi và cập nhật sức chứa.`,
    };
  }

  // Pricing commands are scoped to a confirmed lot and owner/manager. Never replay a
  // mutation after an expired session, a scope change, or an unknown network result.
  const tariffRequestLive = useCallback(async (scope: TariffScope, action: TariffAction): Promise<ApiResult<unknown>> => {
    const token = tokenRef.current, epoch = sessionEpoch.current, scopeEpoch = lotScopeEpoch.current;
    const current = () => !authTransition.current && !loggedOutRef.current && Boolean(tokenRef.current) &&
      sessionEpoch.current === epoch && lotScopeEpoch.current === scopeEpoch &&
      selectedLotRef.current === scope.lotId && currentUserRef.current?.userId === scope.operatorId &&
      lotLoadStatusRef.current === "ready" &&
      (scope.role === "OWNER" || scope.role === "MANAGER") &&
      Boolean(currentUserRef.current?.grants.some(g => g.lotId === scope.lotId && g.role === scope.role));
    if (offlineModeRef.current) return { ok:false, status:503, errorMessage:"Không thể thao tác biểu phí khi ngoại tuyến." };
    if (!token || !current()) return { ok:false, status:403, errorMessage:"Chưa xác nhận quyền quản lý biểu phí." };
    const result = await sendTariffRequest(token, scope, action);
    return current() && !offlineModeRef.current ? result : { ok:false, status:401, errorMessage:"Phạm vi phiên đã thay đổi." };
  }, []);

  // These two foreground reads share the existing in-memory token/grant epoch.
  // They do not refresh auth, mutate the global list, or grant gate authority.
  const readScopedSnapshot = useCallback(async (path: string, lotId: string, requestedRole: PartnerRole, operatorId: string, signal?: AbortSignal): Promise<ApiResult<unknown>> => {
    const token=tokenRef.current,key=gateAdmissionKey(lotId,requestedRole);
    const current=()=>Boolean(key && token && !signal?.aborted && tokenRef.current===token &&
      gateAdmissionKey(lotId,requestedRole)===key && currentUserRef.current?.userId===operatorId &&
      lotLoadStatusRef.current==="ready" && !offlineModeRef.current);
    if(!current())return {ok:false,status:403,errorMessage:"Phạm vi chưa được xác nhận"};
    const result=await smartParkFetch<unknown>(path,{token,...(signal?{signal}:{})});
    return current()?result:{ok:false,status:403,errorMessage:"Phạm vi đã thay đổi"};
  },[gateAdmissionKey]);

  const readHandover = useCallback((lotId: string, requestedRole: PartnerRole, operatorId: string, signal?: AbortSignal) =>
    readScopedSnapshot(`/api/v1/partner/lots/${lotId}/handover`,lotId,requestedRole,operatorId,signal),[readScopedSnapshot]);

  const readLotCapacity = useCallback((lotId: string, requestedRole: PartnerRole, operatorId: string, signal?: AbortSignal) =>
    readScopedSnapshot("/api/v1/partner/lots",lotId,requestedRole,operatorId,signal),[readScopedSnapshot]);

  // Read-only workspace with latest-request and exact actor/lot/role/epoch checks.
  // An in-flight response may revoke proof while offline, but can never establish fresh offline permission.
  const readGateWorkspace = useCallback(async (lotId: string, requestedRole: PartnerRole): Promise<GateWorkspace | null> => {
    const token = tokenRef.current, key = gateAdmissionKey(lotId, requestedRole);
    const operatorId = currentUserRef.current?.userId;
    if (!token || !key || !operatorId || offlineModeRef.current) return null;
    const sequence = ++gateAdmissionRead.current;
    const current = () => sequence === gateAdmissionRead.current && gateAdmissionKey(lotId, requestedRole) === key;
    try {
      const response = await smartParkFetch<unknown>(`/api/v1/partner/lots/${lotId}/workspace`, { token });
      if (!current()) return null;
      const workspace = response.ok ? parseGateWorkspace(response.data, lotId, requestedRole) : null;
      const status = workspace ? (gatePresentation(workspace).manualEntry ? "allowed" : "denied") : response.status === 403 ? "denied" : "unknown";
      if (!offlineModeRef.current || status !== "allowed") {
        gateAdmissionProofRef.current = { key, lotId, operatorId, role: requestedRole, status, configVersion: workspace?.configVersion ?? null };
        setGateAdmissionVersion(n => n + 1);
      }
      return offlineModeRef.current ? null : workspace;
    } catch {
      if (current()) {
        gateAdmissionProofRef.current = { key, lotId, operatorId, role: requestedRole, status: "unknown", configVersion: null };
        setGateAdmissionVersion(n => n + 1);
      }
      return null;
    }
  }, [gateAdmissionKey]);

  // Use the existing in-memory access token only; no refresh/replay for OCR.
  // The BFF independently checks the authoritative workspace on every image.
  const requestPlateOcrLive = useCallback(async (scope: EvidenceScope & { role: PartnerRole }, image: string, signal: AbortSignal): Promise<Response> => {
    const token = tokenRef.current, key = gateAdmissionKey(scope.lotId, scope.role);
    const current = () => key !== null && gateAdmissionKey(scope.lotId, scope.role) === key &&
      tokenRef.current === token && currentUserRef.current?.userId === scope.operatorId &&
      lotLoadStatusRef.current === "ready" && !offlineModeRef.current && !signal.aborted;
    const denied = () => new Response(JSON.stringify({ detected: false }), { status: 403, headers: { "content-type": "application/json" } });
    if (!token || !current()) return denied();
    const result = await fetch("/api/alpr", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      credentials: "omit", cache: "no-store", body: JSON.stringify({ image, lotId: scope.lotId, role: scope.role }), signal });
    return current() ? result : denied();
  }, [gateAdmissionKey]);

  // Evidence requests never silently refresh/replay under an identity or lot change.
  const withEvidenceScope = useCallback(async <T,>(scope: EvidenceScope, action: (token: string) => Promise<EvidenceResult<T>>): Promise<EvidenceResult<T>> => {
    const token=tokenRef.current, epoch=sessionEpoch.current, scopeEpoch=lotScopeEpoch.current;
    const current=()=>!authTransition.current && !loggedOutRef.current && Boolean(tokenRef.current) && sessionEpoch.current===epoch && lotScopeEpoch.current===scopeEpoch &&
      selectedLotRef.current===scope.lotId && currentUserRef.current?.userId===scope.operatorId &&
      Boolean(currentUserRef.current?.grants.some(grant=>grant.lotId===scope.lotId && ["OWNER","MANAGER","GUARD"].includes(grant.role)));
    if(offlineModeRef.current)return evidenceFailure(503,"Đang ở chế độ ngoại tuyến. Không gửi hoặc tải ảnh.");
    if(!token || !current())return evidenceFailure(403,"Chưa xác nhận quyền, bãi xe hoặc phiên đăng nhập. Không gửi ảnh.");
    const result=await action(token);
    return current()&&!offlineModeRef.current?result:evidenceFailure(401,"Phạm vi phiên thay đổi. Không hiển thị kết quả ảnh của bãi hoặc tài khoản khác.");
  },[]);
  const listEvidenceLive=useCallback((scope:EvidenceScope,sessionId:string)=>withEvidenceScope(scope,token=>listGateEvidence(token,scope,sessionId)),[withEvidenceScope]);
  const readEvidenceLive=useCallback((scope:EvidenceScope,sessionId:string,imageId:string)=>withEvidenceScope(scope,token=>readGateEvidence(token,scope,sessionId,imageId)),[withEvidenceScope]);
  const uploadEvidenceLive=useCallback((scope:EvidenceScope,sessionId:string,direction:EvidenceDirection,photo:Blob,requestId:string)=>withEvidenceScope(scope,token=>uploadGateEvidence(token,scope,sessionId,direction,photo,requestId)),[withEvidenceScope]);

  const capabilityScopeConfirmed = useCallback(() => {
    const proof = capabilityProofRef.current, user = currentUserRef.current;
    return Boolean(proof && user && !authTransition.current && !loggedOutRef.current && !offlineModeRef.current &&
      lotLoadStatusRef.current === "ready" && tokenRef.current === proof.token && selectedLotRef.current === proof.lotId &&
      user.userId === proof.operatorId && resolveRoleForLot(user, proof.lotId) === proof.role &&
      user.grants.some(g => g.lotId === proof.lotId && g.role === proof.role) &&
      sessionEpoch.current === proof.epoch && lotScopeEpoch.current === proof.scopeEpoch && lotGeneration.current === proof.generation);
  }, [resolveRoleForLot]);
  const capabilitiesConfirmed = backendConnected && loadState.capabilities === "ready" && capabilityScopeConfirmed();

  const reloadCapabilities = useCallback(async () => {
    const token = tokenRef.current, lotId = selectedLotRef.current, user = currentUserRef.current;
    if (!token || !lotId || !user || offlineModeRef.current) return;
    const activeRole = resolveRoleForLot(user, lotId), epoch = sessionEpoch.current, scopeEpoch = lotScopeEpoch.current, generation = lotGeneration.current;
    const current = () => !authTransition.current && !loggedOutRef.current && tokenRef.current === token &&
      selectedLotRef.current === lotId && currentUserRef.current?.userId === user.userId && sessionEpoch.current === epoch &&
      lotScopeEpoch.current === scopeEpoch && lotGeneration.current === generation;
    if (current()) await readCapabilitySlice(token, lotId, activeRole, current);
  }, [resolveRoleForLot, readCapabilitySlice]);

  const updateCapabilitiesLive = useCallback(async (scope: CapabilityScope, payload: CapabilityUpdate): Promise<CapabilityMutationResult> => {
    const proof = capabilityProofRef.current;
    const blocked = { ok: false, message: "Chưa xác nhận cấu hình hoặc quyền của bãi đang chọn. Vui lòng tải lại trước khi lưu." };
    const current = () => capabilityProofRef.current === proof && capabilityScopeConfirmed() &&
      proof?.lotId === scope.lotId && proof.operatorId === scope.operatorId && proof.role === "OWNER" &&
      scope.role === "OWNER" && proof.snapshot.configVersion === scope.expectedVersion;
    if (!proof || !current() || !validCapabilityUpdate(payload)) return blocked;
    const key = JSON.stringify([scope.operatorId, scope.lotId, scope.role]);
    if (capabilityMutations.current.has(key)) return { ok: false, message: "Đang lưu cấu hình. Không gửi lại yêu cầu." };
    capabilityMutations.current.add(key);
    try {
      // No refresh and no replay after an uncertain configuration mutation.
      const result = await smartParkFetch<unknown>(`/api/v1/partner/lots/${scope.lotId}/capabilities`, {
        method: "PATCH", token: proof.token, ifMatch: `"${scope.expectedVersion}"`, body: { ...payload, reason: payload.reason.trim() },
      });
      if (!current()) {
        // A completed old A command may have committed while the operator
        // switched A→B→A. Never display its old receipt or draft. If the
        // currently selected actor/lot is that same scope and its read is
        // absent/older than the command's expected next version, replace only
        // its stale proof with a fresh authoritative read. Other lots/actors
        // keep their own proof and no mutation is replayed.
        const user = currentUserRef.current, latest = capabilityProofRef.current;
        const sameLotActor = user?.userId === scope.operatorId && selectedLotRef.current === scope.lotId &&
          resolveRoleForLot(user, scope.lotId) === "OWNER" && user.grants.some(g => g.lotId === scope.lotId && g.role === "OWNER") &&
          !authTransition.current && !loggedOutRef.current && !offlineModeRef.current &&
          Boolean(tokenRef.current) && lotLoadStatusRef.current === "ready";
        if (sameLotActor && (!latest || latest.lotId !== scope.lotId || latest.operatorId !== scope.operatorId ||
            latest.snapshot.configVersion <= scope.expectedVersion)) {
          void reloadCapabilities();
        }
        return { ok: false, message: "Phạm vi phiên hoặc bãi xe đã thay đổi. Hãy tải lại cấu hình trước khi thao tác." };
      }
      const receipt = result.ok ? confirmedCapabilityReceipt(result.data, scope, payload) : null;
      if (!receipt) {
        capabilityReadVersion.current++;
        capabilityProofRef.current = null;
        setLiveCapabilities(null);
        setLoadState(prev => ({ ...prev, capabilities: result.status === 403 ? "forbidden" : "error" }));
        return { ok: false, message: result.status === 409
          ? "Phiên bản cấu hình đã thay đổi. Tải lại và kiểm tra trước khi lưu tiếp."
          : "Chưa xác nhận kết quả lưu cấu hình. Không tự gửi lại; vui lòng tải lại cấu hình." };
      }
      capabilityProofRef.current = { ...proof, snapshot: receipt };
      setLiveCapabilities(receipt);
      setLots(prev => prev.map(lot => lot.id === scope.lotId ? { ...lot, mode: mapApiModeToVi(receipt.operatingMode), uiPreset: receipt.uiPreset } : lot));
      return { ok: true, data: receipt, message: `Máy chủ xác nhận đã lưu cấu hình (phiên bản v${receipt.configVersion}).` };
    } finally { capabilityMutations.current.delete(key); }
  }, [capabilityScopeConfirmed, reloadCapabilities, resolveRoleForLot]);

  async function createResidentLive(payload: {
    roomCode: string;
    residentName: string;
    plate: string;
    vehicleType: string;
    monthlyFee: number;
  }): Promise<{ ok: boolean; message: string }> {
    if (!currentLot.id) return { ok: false, message: "Chưa chọn bãi xe" };
    const res = await authedFetch<LiveResidentRoom>(`/api/v1/partner/lots/${currentLot.id}/residents`, {
      method: "POST",
      body: payload,
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Thêm cư dân thất bại" };
    await reloadCurrentLot();
    return { ok: true, message: `Đã lưu cư dân phòng ${payload.roomCode} lên hệ thống.` };
  }

  async function collectResidentFeeLive(billingItemId: string): Promise<{ ok: boolean; message: string }> {
    if (!currentLot.id) return { ok: false, message: "Chưa chọn bãi xe" };
    const res = await authedFetch<LiveResidentRoom>(
      `/api/v1/partner/lots/${currentLot.id}/residents/billing/${billingItemId}/collect`,
      { method: "POST" }
    );
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Thu phí cư dân thất bại" };
    await reloadCurrentLot();
    return { ok: true, message: "Đã xác nhận thu phí tháng và lưu lên hệ thống." };
  }

  async function createServiceLive(payload: {
    name: string;
    vehicleType: string;
    price: number;
    validDays: number;
  }): Promise<{ ok: boolean; message: string }> {
    if (!currentLot.id) return { ok: false, message: "Chưa chọn bãi xe" };
    const res = await authedFetch<LiveServicePlan>(`/api/v1/partner/lots/${currentLot.id}/services`, {
      method: "POST",
      body: payload,
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Thêm gói dịch vụ thất bại" };
    await reloadCurrentLot();
    return { ok: true, message: `Đã thêm gói "${payload.name}" vào hệ thống.` };
  }

  async function updateServiceLive(
    planId: string,
    payload: { price?: number; active?: boolean }
  ): Promise<{ ok: boolean; message: string }> {
    if (!currentLot.id) return { ok: false, message: "Chưa chọn bãi xe" };
    const res = await authedFetch<LiveServicePlan>(
      `/api/v1/partner/lots/${currentLot.id}/services/${planId}`,
      { method: "PATCH", body: payload }
    );
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Cập nhật gói dịch vụ thất bại" };
    await reloadCurrentLot();
    return { ok: true, message: "Đã cập nhật biểu phí / trạng thái gói trên hệ thống." };
  }

  // Staff writes must use the exact actor and lot represented by this render.
  const staffScopeEpoch = lotScopeEpoch.current;
  const staffSessionEpoch = sessionEpoch.current;
  function staffMutationScope() {
    const lotId = selectedLotId;
    const operatorId = currentUser?.userId;
    const token = tokenRef.current;
    const current = () => Boolean(token && operatorId && lotId && role === "OWNER" &&
      !authTransition.current && !loggedOutRef.current && !offlineModeRef.current &&
      sessionEpoch.current === staffSessionEpoch && lotScopeEpoch.current === staffScopeEpoch &&
      selectedLotRef.current === lotId && currentUserRef.current?.userId === operatorId &&
      Boolean(currentUserRef.current?.grants.some(g => g.lotId === lotId && g.role === "OWNER")));
    const latest = staffListProofRef.current;
    return { lotId, operatorId, token, current, permitted: current() &&
      lotLoadStatusRef.current === "ready" && latest?.lotId === lotId &&
      latest.generation === lotGeneration.current && (loadState.staff === "ready" || loadState.staff === "empty") };
  }

  async function runStaffMutation(
    action: { method: "POST" | "PATCH"; suffix: string; body: unknown },
    matches: (data: StaffListMember) => boolean,
    successMessage: string,
  ): Promise<{ ok: boolean; message: string }> {
    const scope = staffMutationScope();
    if (!scope.permitted || !scope.token) {
      return { ok: false, message: "Chưa xác nhận quyền Chủ bãi, bãi xe hoặc dữ liệu nhân sự. Không gửi yêu cầu." };
    }
    const stale = { ok: false, message: "Phạm vi phiên đã thay đổi. Chưa xác nhận kết quả." };
    // A network error may follow a committed write. Do not implicitly retry.
    const res = await smartParkFetch<LiveStaffMember>(
      `/api/v1/partner/lots/${scope.lotId}/staff${action.suffix}`,
      { method: action.method, body: action.body, token: scope.token },
    );
    if (!scope.current()) return stale;
    const data = res.ok ? parseStaffList([res.data])?.[0] : undefined;
    const confirmed = Boolean(data && matches(data));
    // Only the authoritative list updates the row, even for an uncertain mutation response.
    try { await reloadCurrentLot(); } catch { /* The write receipt and the list load are distinct. */ }
    if (!scope.current()) return stale;
    if (!confirmed) {
      return { ok: false, message: (res.errorMessage ? res.errorMessage + ". " : "") +
        "Chưa xác nhận kết quả. Kiểm tra danh sách nhân sự trước khi thử lại." };
    }
    return { ok: true, message: successMessage };
  }

  async function createStaffLive(payload: {
    fullName: string;
    email: string;
    phone: string;
    role: "MANAGER" | "GUARD";
  }): Promise<{ ok: boolean; message: string }> {
    if (payload.role !== "MANAGER" && payload.role !== "GUARD") {
      return { ok: false, message: "Vai trò nhân sự không hợp lệ." };
    }
    return runStaffMutation(
      { method: "POST", suffix: "", body: payload },
      data => data.role === payload.role && data.status === "ACTIVE" &&
        data.fullName === payload.fullName.trim() &&
        data.email === payload.email.trim().toLowerCase() &&
        data.phone === payload.phone.trim().replace(/[\s.-]/g, "") &&
        data.mustChangePassword === true,
      `Đã tạo tài khoản nhân sự ${payload.fullName} với mật khẩu tạm ngẫu nhiên (yêu cầu đổi khi đăng nhập).`,
    );
  }

  async function updateStaffStatusLive(
    roleGrantId: string,
    status: "ACTIVE" | "SUSPENDED"
  ): Promise<{ ok: boolean; message: string }> {
    const target = staffListProofRef.current?.rows.find(row => row.roleGrantId === roleGrantId);
    if (!target || (target.role !== "MANAGER" && target.role !== "GUARD") ||
        (target.status !== "ACTIVE" && target.status !== "SUSPENDED") ||
        (status !== "ACTIVE" && status !== "SUSPENDED") || target.status === status ||
        (status === "SUSPENDED" && target.userId === currentUser?.userId)) {
      return { ok: false, message: "Không thể thay đổi trạng thái nhân sự này." };
    }
    return runStaffMutation(
      { method: "PATCH", suffix: `/${encodeURIComponent(roleGrantId)}`, body: { status } },
      data => data.roleGrantId === target.roleGrantId && data.userId === target.userId &&
        data.role === target.role && data.status === status,
      status === "SUSPENDED"
        ? "Đã tạm ngừng nhân sự & thu hồi ngay phiên đăng nhập đang mở."
        : "Đã kích hoạt lại nhân sự thành công.",
    );
  }

  async function assistedTopupLive(payload: AssistedTopupInput): Promise<AssistedTopupResult> {
    const lotId = selectedLotRef.current;
    const operatorId = currentUserRef.current?.userId;
    const token = tokenRef.current;
    const epoch = sessionEpoch.current;
    const scopeEpoch = lotScopeEpoch.current;
    const current = () => !authTransition.current && !loggedOutRef.current &&
      sessionEpoch.current === epoch && lotScopeEpoch.current === scopeEpoch &&
      selectedLotRef.current === lotId && currentUserRef.current?.userId === operatorId;
    const rejectBeforeSend = (message: string): AssistedTopupResult => ({ ok: false, outcome: "rejected", message });
    const unknown = (message: string): AssistedTopupResult => ({ ok: false, outcome: "unknown", message });
    const recipientSmartId = payload.recipientSmartId.trim().toUpperCase();
    if (!lotId || !operatorId || !token || !current()) {
      return rejectBeforeSend("Chưa xác nhận được phiên làm việc và bãi xe. Không gửi yêu cầu.");
    }
    if (payload.idempotencyKey !== undefined &&
        (!/^PT-[0-9a-f-]{36}$/i.test(payload.idempotencyKey) ||
          payload.expectedLotId !== lotId || payload.expectedOperatorId !== operatorId)) {
      return rejectBeforeSend("Mã yêu cầu hoặc phạm vi bãi xe, nhân viên không khớp. Không gửi yêu cầu.");
    }
    const idemKey = payload.idempotencyKey ?? `PT-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      // Do not silently refresh/retry a financial mutation under another authenticated identity.
      const res = await smartParkFetch<LiveAssistedTopupResponse>(
        `/api/v1/partner/lots/${lotId}/finance/assisted-topup`,
        {
          method: "POST",
          token,
          idempotencyKey: idemKey,
          body: {
            recipientSmartId,
            amount: payload.amount,
            idempotencyKey: idemKey,
            note: payload.note?.trim() || undefined,
          },
        }
      );
      if (!current()) return unknown("Phiên làm việc thay đổi trong lúc gửi yêu cầu. Chưa xác nhận được kết quả.");
      if (!res.ok || !res.data) {
        // The assisted-top-up transaction rejects missing recipients or invalid fields before
        // crediting; both are canonical business errors, not generic proxy/transport statuses.
        // The form still preserves an existing unresolved attempt even after such a rejection.
        const definitive = !res.offline && ((res.status === 404 && res.errorCode === "NOT_FOUND") ||
          (res.status === 422 && res.errorCode === "VALIDATION_ERROR"));
        const message = res.errorMessage ?? "Chưa xác nhận được kết quả nạp hộ.";
        return definitive ? { ok: false, outcome: "rejected", message } : unknown(message);
      }
      const data = res.data;
      if (typeof data.recipientSmartId !== "string" || data.recipientSmartId.toUpperCase() !== recipientSmartId ||
          data.amount !== payload.amount || typeof data.orderCode !== "string" || !data.orderCode.trim() ||
          typeof data.paymentId !== "string" || !data.paymentId.trim() ||
          typeof data.topupOrderId !== "string" || !data.topupOrderId.trim() ||
          typeof data.recipientName !== "string" || typeof data.idempotentReplay !== "boolean") {
        return { ...unknown("Kết quả trả về không khớp yêu cầu. Cần đối soát."), data };
      }
      // Refresh is presentation only. An authenticated matching receipt is already confirmed.
      try { await reloadCurrentLot(); } catch { /* Keep the confirmed receipt independent from a failed list refresh. */ }
      if (!current()) return unknown("Phiên làm việc thay đổi trong lúc cập nhật danh sách. Kiểm tra lại cùng mã yêu cầu.");
      return {
        ok: true,
        outcome: "confirmed",
        data,
        message: `Đã nạp hộ ${data.amount.toLocaleString("vi-VN")} đ vào Ví chính của ${data.recipientName} (${data.recipientSmartId}). Mã đơn: ${data.orderCode}.`,
      };
    } catch {
      return unknown("Không nhận được kết quả giao dịch. Kiểm tra lại cùng mã yêu cầu.");
    }
  }

  async function performDeviceActionLive(
    deviceId: string,
    action: "PING" | "RESTART" | "SET_DEGRADED" | "SET_MAINTENANCE",
    reason?: string
  ): Promise<{ ok: boolean; message: string }> {
    if (!currentLot.id) return { ok: false, message: "Chưa chọn bãi xe" };
    const res = await authedFetch<LivePartnerDevice>(
      `/api/v1/partner/lots/${currentLot.id}/devices/${deviceId}/action`,
      {
        method: "POST",
        body: { action, reason },
      }
    );
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Gửi lệnh thiết bị thất bại" };
    await reloadCurrentLot();
    return {
      ok: true,
      message:
        action === "PING" || action === "RESTART"
          ? `Đã gửi yêu cầu ${action} xuống thiết bị (đang chờ heartbeat thực tế xác nhận).`
          : `Đã cập nhật trạng thái thiết bị (${action}) thành công.`,
    };
  }

  async function createSupportTicketLive(payload: {
    subject: string;
    message?: string;
  }): Promise<{ ok: boolean; message: string }> {
    if (!currentLot.id) return { ok: false, message: "Chưa chọn bãi xe" };
    const res = await authedFetch<LivePartnerSupportTicket>(
      `/api/v1/partner/lots/${currentLot.id}/support`,
      {
        method: "POST",
        body: payload,
      }
    );
    if (!res.ok || !res.data) {
      return { ok: false, message: res.errorMessage ?? "Gửi yêu cầu hỗ trợ thất bại" };
    }
    await reloadCurrentLot();
    return {
      ok: true,
      message: `Đã gửi phiếu hỗ trợ #${res.data.code} tới bộ phận CSKH SmartPark Control.`,
    };
  }

  async function updateLotLocationLive(payload: {
    address: string;
    latitude: number;
    longitude: number;
    locationSource?: "GPS" | "COORDINATE" | "GOOGLE_MAPS";
    reason?: string;
  }): Promise<{ ok: boolean; message: string }> {
    if (!currentLot.id) return { ok: false, message: "Chưa chọn bãi xe" };
    const res = await authedFetch<{ lotId: string; address: string; latitude: number; longitude: number }>(
      `/api/v1/partner/lots/${currentLot.id}/location`,
      {
        method: "PATCH",
        body: payload,
      }
    );
    if (!res.ok || !res.data) {
      return { ok: false, message: res.errorMessage ?? "Cập nhật vị trí & tọa độ bãi xe thất bại" };
    }
    await reloadCurrentLot();
    return {
      ok: true,
      message: "Đã cập nhật địa chỉ và tọa độ định vị Google Maps của bãi xe thành công.",
    };
  }

  // Display preference is not an authorization grant. Scope epochs prevent an
  // A→B→A switch or new login from restoring an old display override; ordinary
  // token renewal and route navigation do not discard the current choice.
  const dashboardScope = currentUser?.userId && selectedLotId &&
    currentUser.grants.some(g => g.lotId === selectedLotId && g.role === role)
    ? JSON.stringify([sessionEpoch.current, lotScopeEpoch.current, currentUser.userId, selectedLotId, role]) : null;
  // Discard an override on any committed actor/role/scope transition, including
  // a silent refresh that changes identity without advancing the session epoch.
  // Returning to a previous key must use that lot's confirmed default.
  useEffect(() => {
    setDashboardPreference(previous => previous?.scope === dashboardScope ? previous : null);
  }, [dashboardScope]);
  const confirmedDashboardPreset = dashboardScope && backendConnected && !offlineMode && loadState.lots === "ready" &&
    currentLot.id === selectedLotId
    ? (capabilitiesConfirmed && liveCapabilities?.lotId === selectedLotId ? liveCapabilities.uiPreset : currentLot.uiPreset)
    : null;
  const dashboardView: DashboardView = dashboardScope && dashboardPreference?.scope === dashboardScope
    ? dashboardPreference.view : confirmedDashboardPreset === "LITE" ? "lite" : "full";
  const setDashboardView = useCallback((view: DashboardView) => {
    if (dashboardScope) setDashboardPreference({ scope: dashboardScope, view });
  }, [dashboardScope]);

  const gateWorkspaceRevision = `${sessionEpoch.current}:${lotScopeEpoch.current}:${gateWorkspaceTokenRevision.current}`;
  const contextValue = useMemo<PartnerStateValue>(
    () => ({
      role,
      setRole,
      currentUser,
      backendConnected,
      lots,
      selectedLotId,
      setSelectedLotId,
      currentLot,
      dashboardView,
      setDashboardView,
      publicLots,
      sessions,
      sessionsConfirmed,
      canActOnSession,
      canSettleSession,
      reloadSessions,
      liveCapabilities,
      capabilitiesConfirmed,
      reloadCapabilities,
      readGateWorkspace,
      readHandover,
      readLotCapacity,
      requestPlateOcrLive,
      gateWorkspaceRevision,
      entryAdmission,
      liveResidents,
      liveServices,
      liveStaff,
      liveFinance,
      liveDevices,
      liveSupportTickets,
      loadState,
      reloadCurrentLot,
      tariffRequestLive,
      offlineMode,
      setOfflineMode,
      offlineQueueCount,
      loginWithCredentials,
      logoutPartner,
      recordVehicleEntry,
      recordVehicleEntryLive,
      markSessionPaid,
      confirmVehicleExited,
      markSessionPaidLive,
      confirmVehicleExitedLive,
      listEvidenceLive,
      readEvidenceLive,
      uploadEvidenceLive,
      updateCapabilitiesLive,
      createResidentLive,
      collectResidentFeeLive,
      createServiceLive,
      updateServiceLive,
      createStaffLive,
      updateStaffStatusLive,
      assistedTopupLive,
      performDeviceActionLive,
      createSupportTicketLive,
      updateLotLocationLive,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      role,
      setRole,
      currentUser,
      backendConnected,
      lots,
      selectedLotId,
      currentLot,
      dashboardView,
      setDashboardView,
      publicLots,
      sessions,
      sessionsConfirmed,
      canActOnSession,
      canSettleSession,
      reloadSessions,
      liveCapabilities,
      capabilitiesConfirmed,
      reloadCapabilities,
      readGateWorkspace,
      readHandover,
      readLotCapacity,
      requestPlateOcrLive,
      gateWorkspaceRevision,
      entryAdmission,
      liveResidents,
      liveServices,
      liveStaff,
      liveFinance,
      liveDevices,
      liveSupportTickets,
      loadState,
      reloadCurrentLot,
      tariffRequestLive,
      offlineMode,
      offlineQueueCount,
      loginWithCredentials,
      logoutPartner,
      listEvidenceLive,
      readEvidenceLive,
      uploadEvidenceLive,
      updateCapabilitiesLive,
    ]
  );

  return <PartnerContext.Provider value={contextValue}>{children}</PartnerContext.Provider>;
}

export function usePartner(): PartnerStateValue {
  const ctx = useContext(PartnerContext);
  if (!ctx) throw new Error("usePartner must be used within PartnerProvider");
  return ctx;
}
