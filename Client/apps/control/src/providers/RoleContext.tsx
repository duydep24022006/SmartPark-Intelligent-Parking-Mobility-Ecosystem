"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  formatShortVnTime,
  runWithConcurrencyLimit,
  smartParkFetch,
  type ApiResult,
  type AuthLoginResponse,
  type LiveAuditLog,
  type LiveAuthSessionItem,
  type LiveCampaignItem,
  type LiveControlStaff,
  type LiveCustomerSummary,
  type LiveDisputeTicket,
  type LiveFinanceOverview,
  type LiveKycVehicle,
  type LiveLotSummary,
  type LiveMaintenanceState,
  type LiveMarketingOverview,
  type LiveMonitoringDevice,
  type LiveMonitoringOverview,
  type LivePartnerKycProfile,
  type LivePartnerSummary,
  type LivePaymentConfig,
  type LivePaymentGatewayConfig,
  type LivePlatformPolicies,
  type LivePostpaidAccount,
  type LivePostpaidHistoryItem,
  type LiveSettlementItem,
  type LiveTopupDenominationConfig,
  type PlatformRole,
} from "@smartpark/ui";
import { completeControlEmailOtp, type ControlOtpLogin } from "@/features/identity/api/email-otp";
import { parseControlFinance, type FinanceReadState } from "@/features/finance/types/control-finance-read";
import type { AuditLogItem } from "@/lib/mock-data";
import type { ControlSystemSession } from "@/features/lot/types/control-system-session";
import { parseGovernance, confirmedGovernanceReceipt, validGovernanceUpdate, governanceFlags, type GovernanceRead, type GovernanceSnapshot, type GovernanceUpdate } from "@/features/lot/types/control-lot-governance";
import { parseControlLotList, type ControlLotListStatus } from "@/features/lot/types/control-lot-list";
import { OVERVIEW_PATHS, OVERVIEW_SOURCES, overviewReadStates, parseOverviewRows, type OverviewSource, type OverviewReadStatus, type OverviewReadStates, type OverviewRows } from "@/features/lot/types/control-overview-sources";

type GovernanceRequest = { lotId: string; token: string; epoch: number; role: PlatformRole };
const EMPTY_GOVERNANCE_READ: GovernanceRead = { lotId: "", status: "idle", snapshot: null };

export interface ActionResult {
  ok: boolean;
  message: string;
  newVersion?: number;
}

interface RoleContextValue {
  role: PlatformRole;
  setRole: (role: PlatformRole) => void;
  backendConnected: boolean;
  liveLots: LiveLotSummary[];
  lotListStatus: ControlLotListStatus;
  lotListRevision: number;
  liveSessions: ControlSystemSession[];
  overviewReadStates: OverviewReadStates;
  livePostpaid: LivePostpaidAccount[];
  liveCustomers: LiveCustomerSummary[];
  livePartners: LivePartnerSummary[];
  liveKycVehicles: LiveKycVehicle[];
  liveMaintenance: LiveMaintenanceState | null;
  liveControlStaff: LiveControlStaff[];
  liveFinance: LiveFinanceOverview | null;
  financeReadState: FinanceReadState;
  financeScopeRevision: number;
  refreshFinance: () => Promise<void>;
  livePaymentConfig: LivePaymentConfig | null;
  liveDisputes: LiveDisputeTicket[];
  liveMarketing: LiveMarketingOverview | null;
  liveMonitoring: LiveMonitoringOverview | null;
  monitoringState: "idle" | "loading" | "ready" | "unavailable";
  monitoringScopeRevision: number;
  monitoringActionPending: string | null;
  refreshMonitoring: () => Promise<void>;
  liveAuthSessions: LiveAuthSessionItem[];
  livePolicies: LivePlatformPolicies | null;
  auditLogs: AuditLogItem[];
  appendAuditLog: (screenCode: string, action: string, target: string) => void;
  refreshControlData: () => Promise<void>;
  loginWithCredentials: (payload: {
    identifier: string;
    password: string;
    totpCode: string;
  }) => Promise<{ ok: boolean; role?: PlatformRole; message: string }>;
  loginWithEmailOtp: (payload: ControlOtpLogin, signal: AbortSignal) => Promise<{ ok: boolean; role?: PlatformRole; message: string }>;
  createPartnerLotLive: (payload: {
    lotName: string;
    address: string;
    latitude?: number;
    longitude?: number;
    locationSource?: "GPS" | "COORDINATE" | "GOOGLE_MAPS";
    ownerFullName: string;
    ownerEmail: string;
    ownerPhone: string;
    lotType: string;
    operatingMode: string;
    environment: string;
    motorbikeCapacity: number;
    carCapacity: number;
    nationalIdNumber?: string;
    businessLicenseNo?: string;
    sitePermitRef?: string;
    bankName?: string;
    bankAccountNumber?: string;
    bankAccountHolder?: string;
    contractNumber?: string;
    securityDepositVnd?: number;
    liabilityPledgeSigned?: boolean;
    evidenceNotes?: string;
  }) => Promise<ActionResult>;
  fetchPartnerKycLive: (lotId: string) => Promise<LivePartnerKycProfile | null>;
  reviewPartnerKycLive: (
    lotId: string,
    payload: {
      decision: "APPROVED" | "REJECTED";
      identityVerified: boolean;
      sitePermitVerified: boolean;
      fieldInspectionDone: boolean;
      bankOwnerMatched: boolean;
      liabilityContractSigned: boolean;
      reviewNotes: string;
    }
  ) => Promise<ActionResult>;
  adjustLotCapacityLive: (lotId: string, newTotalCapacity: number, reason: string) => Promise<ActionResult>;
  lotGovernance: GovernanceRead;
  governanceSessionRevision: number;
  readLotGovernance: (lotId: string) => Promise<void>;
  clearLotGovernance: () => void;
  updateLotCapabilitiesLive: (lotId: string, configVersion: number, payload: GovernanceUpdate) => Promise<ActionResult>;
  updatePostpaidLive: (
    userId: string,
    payload: { creditLimit?: number; creditStatus?: string; reason: string }
  ) => Promise<ActionResult>;
  sendPostpaidReminderLive: (userId: string, message?: string) => Promise<ActionResult>;
  fetchPostpaidHistoryLive: (userId: string) => Promise<LivePostpaidHistoryItem[]>;
  updatePartnerStatusLive: (
    lotId: string,
    status: "ACTIVE" | "SUSPENDED",
    reason?: string
  ) => Promise<ActionResult>;
  updateCustomerStatusLive: (
    userId: string,
    status: "ACTIVE" | "SUSPENDED",
    reason?: string
  ) => Promise<ActionResult>;
  reviewKycVehicleLive: (vehicleId: string, decision: "APPROVED" | "REJECTED") => Promise<ActionResult>;
  createControlStaffLive: (payload: {
    fullName: string;
    email: string;
    phone: string;
    role: PlatformRole;
  }) => Promise<ActionResult>;
  updateControlStaffLive: (
    roleGrantId: string,
    payload: { status?: "ACTIVE" | "SUSPENDED"; role?: PlatformRole }
  ) => Promise<ActionResult>;
  settlePartnerLotLive: (
    lotId: string,
    transferRef: string,
    reason?: string,
    settlementId?: string | null
  ) => Promise<ActionResult>;
  updatePaymentConfigLive: (payload: {
    gateways: LivePaymentGatewayConfig[];
    denominations: LiveTopupDenominationConfig[];
    expectedVersion?: number;
    reason: string;
  }) => Promise<ActionResult>;
  createDisputeLive: (payload: {
    smartId: string;
    lotId?: string | null;
    subject: string;
    message: string;
  }) => Promise<ActionResult>;
  updateDisputeLive: (
    ticketId: string,
    payload: { status: "OPEN" | "IN_PROGRESS" | "RESOLVED" | "CLOSED"; resolutionNote: string }
  ) => Promise<ActionResult>;
  createCampaignLive: (payload: {
    code: string;
    title: string;
    discountType: "FIXED_VND" | "PERCENT";
    discountValue: number;
    maxDiscount?: number;
    usageLimit?: number;
    validDays?: number;
  }) => Promise<ActionResult>;
  updateCampaignLive: (
    promoId: string,
    payload: { active?: boolean; discountValue?: number }
  ) => Promise<ActionResult>;
  performDeviceActionLive: (
    deviceId: string,
    action: "PING" | "RESTART" | "SET_DEGRADED" | "SET_MAINTENANCE" | "SET_OFFLINE",
    reason?: string
  ) => Promise<ActionResult>;
  changeOwnPasswordLive: (currentPassword: string, newPassword: string) => Promise<ActionResult>;
  revokeAuthSessionLive: (sessionId: string, reason?: string) => Promise<ActionResult>;
  toggleMaintenanceLive: (enabled: boolean, reason?: string) => Promise<ActionResult>;
  updatePlatformPoliciesLive: (payload: {
    commissionRatePercent: number;
    defaultHoldMinutes: number;
    defaultPostpaidLimitVnd: number;
    overdueLockDays: number;
    announcementActive: boolean;
    systemAnnouncement: string;
    expectedVersion?: number;
    reason: string;
  }) => Promise<ActionResult>;
}

const RoleContext = createContext<RoleContextValue | null>(null);

function mapAuditRow(row: LiveAuditLog, idx: number): AuditLogItem {
  const actorRole: PlatformRole =
    row.actorRole === "SYS_ACCOUNTANT" || row.actorRole === "SYS_SUPPORT" ? row.actorRole : "SYS_ADMIN";
  return {
    id: `AUD-${String(idx + 1).padStart(4, "0")}`,
    timestamp: formatShortVnTime(row.createdAt),
    actorRole,
    screenCode: row.entityType,
    action: row.action,
    target: row.reason ?? row.entityId ?? "Hệ thống",
  };
}

// Validate the one monitoring slice before rendering data or permitting device commands.
const validMonitoringCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const validMonitoringDate = (value: unknown) => value == null ||
  (typeof value === "string" && Number.isFinite(Date.parse(value)));
const knownMonitoringStatuses = new Set(["ACTIVE", "DEGRADED", "OFFLINE", "MAINTENANCE"]);
const knownTelemetryModes = new Set(["LIVE_HEARTBEAT", "NO_HARDWARE_TELEMETRY", "SANDBOX_SIMULATED"]);
function validMonitoringDevice(value: unknown): value is LiveMonitoringDevice {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const d = value as LiveMonitoringDevice;
  return [d.id, d.name, d.lotId, d.lotName, d.gateCode, d.connectionType].every(v => typeof v === "string") &&
    d.id.length > 0 && d.lotId.length > 0 && knownMonitoringStatuses.has(d.status) &&
    typeof d.telemetryMode === "string" && knownTelemetryModes.has(d.telemetryMode) &&
    (d.latencyMs === null || validMonitoringCount(d.latencyMs)) && validMonitoringDate(d.lastHeartbeatAt) &&
    validMonitoringDate(d.lastSeenAt) && (d.pendingCommand == null || typeof d.pendingCommand === "string");
}
function validMonitoring(value: LiveMonitoringOverview | undefined | null): value is LiveMonitoringOverview {
  if (!value || !validMonitoringCount(value.totalDevices) || !validMonitoringCount(value.onlineDevices) ||
      !validMonitoringCount(value.warningDevices) || !validMonitoringCount(value.openIncidents) ||
      !Array.isArray(value.devices) || value.devices.length !== value.totalDevices || !value.devices.every(validMonitoringDevice)) return false;

  // The current server response is a complete list, not a paginated subset.
  // Its counters and measured average are calculated from these same device rows.
  const online = value.devices.filter(d => d.status === "ACTIVE").length;
  const latencies = value.devices.flatMap(d => d.latencyMs != null && d.latencyMs > 0 ? [d.latencyMs] : []);
  const expectedAverage = latencies.length ? Math.round((latencies.reduce((sum, ms) => sum + ms, 0) / latencies.length / 1000) * 100) / 100 : null;
  return new Set(value.devices.map(d => d.id)).size === value.totalDevices &&
    value.onlineDevices === online && value.warningDevices === value.totalDevices - online &&
    value.avgLatencySec === expectedAverage &&
    value.hasLiveHardwareTelemetry === value.devices.some(d => d.telemetryMode === "LIVE_HEARTBEAT");
}

export function RoleProvider({ children, emailOtpEnabled = false }: { children: ReactNode; emailOtpEnabled?: boolean }) {
  const onOtpLoginRoute = useCallback(() => emailOtpEnabled && typeof window !== "undefined" &&
    (window.location.pathname === "/login" || window.location.pathname === "/login/verify"), [emailOtpEnabled]);
  const [role, setRoleState] = useState<PlatformRole>("SYS_ADMIN");
  const roleRef = useRef<PlatformRole>("SYS_ADMIN");
  const loadGeneration = useRef(0);
  const [backendConnected, setBackendConnected] = useState(false);
  const tokenRef = useRef<string | null>(null);
  const sessionEpoch = useRef(0);
  const authTransition = useRef(false);
  const manualLoginRef = useRef(false);
  const [liveLots, setLiveLots] = useState<LiveLotSummary[]>([]);
  const [lotListStatus, setLotListStatus] = useState<ControlLotListStatus>("idle");
  const [lotListRevision, setLotListRevision] = useState(0);
  const lotListGeneration = useRef(0);
  const clearControlLots = useCallback(() => {
    lotListGeneration.current++;
    setLiveLots([]);
    setLotListStatus("idle");
  }, []);
  const governanceRequest = useRef<GovernanceRequest | null>(null);
  const governanceProof = useRef<{ request: GovernanceRequest; snapshot: GovernanceSnapshot } | null>(null);
  const governanceMutations = useRef(new Set<string>());
  const [lotGovernance, setLotGovernance] = useState<GovernanceRead>(EMPTY_GOVERNANCE_READ);
  const [governanceSessionRevision, setGovernanceSessionRevision] = useState(0);
  const clearLotGovernance = useCallback(() => {
    governanceRequest.current = null;
    governanceProof.current = null;
    setLotGovernance(EMPTY_GOVERNANCE_READ);
  }, []);
  const [liveSessions, setLiveSessions] = useState<ControlSystemSession[]>([]);
  const [livePostpaid, setLivePostpaid] = useState<LivePostpaidAccount[]>([]);
  const [liveCustomers, setLiveCustomers] = useState<LiveCustomerSummary[]>([]);
  const [livePartners, setLivePartners] = useState<LivePartnerSummary[]>([]);
  const [liveKycVehicles, setLiveKycVehicles] = useState<LiveKycVehicle[]>([]);
  const [liveMaintenance, setLiveMaintenance] = useState<LiveMaintenanceState | null>(null);
  const [liveControlStaff, setLiveControlStaff] = useState<LiveControlStaff[]>([]);
  const [liveFinance, setLiveFinance] = useState<LiveFinanceOverview | null>(null);
  const [financeReadState, setFinanceReadState] = useState<FinanceReadState>("idle");
  const [financeScopeRevision, setFinanceScopeRevision] = useState(0);
  const financeGeneration = useRef(0);
  const invalidateFinance = useCallback(() => {
    financeGeneration.current++;
    setLiveFinance(null);
    setFinanceReadState("idle");
    setFinanceScopeRevision(value => value + 1);
  }, []);
  const readFinance = useCallback(async (token: string, activeRole: PlatformRole) => {
    if (!token || authTransition.current || tokenRef.current !== token || roleRef.current !== activeRole) return;
    const epoch = sessionEpoch.current, generation = ++financeGeneration.current;
    const current = () => !authTransition.current && tokenRef.current === token && roleRef.current === activeRole &&
      sessionEpoch.current === epoch && financeGeneration.current === generation;
    setLiveFinance(null);
    if (activeRole !== "SYS_ADMIN" && activeRole !== "SYS_ACCOUNTANT") { setFinanceReadState("forbidden"); return; }
    setFinanceReadState("loading");
    try {
      const response = await smartParkFetch<unknown>("/api/v1/super-admin/finance/overview", { token });
      if (!current()) return;
      const parsed = response.ok ? parseControlFinance(response.data) : null;
      setLiveFinance(parsed);
      setFinanceReadState(parsed ? "ready" : response.status === 401 || response.status === 403 ? "forbidden" : "error");
    } catch {
      if (current()) setFinanceReadState("error");
    }
  }, []);
  const refreshFinance = useCallback(async () => {
    const token = tokenRef.current;
    if (!token || authTransition.current) return;
    await readFinance(token, roleRef.current);
  }, [readFinance]);
  const [livePaymentConfig, setLivePaymentConfig] = useState<LivePaymentConfig | null>(null);
  const [liveDisputes, setLiveDisputes] = useState<LiveDisputeTicket[]>([]);
  const [overviewStates, setOverviewStates] = useState<OverviewReadStates>(() => overviewReadStates("idle"));
  const overviewGenerations = useRef<Record<OverviewSource, number>>({ sessions: 0, partners: 0, kyc: 0, postpaid: 0, disputes: 0 });
  const clearOverviewRow = useCallback((source: OverviewSource) => {
    switch (source) {
      case "sessions": setLiveSessions([]); break;
      case "partners": setLivePartners([]); break;
      case "kyc": setLiveKycVehicles([]); break;
      case "postpaid": setLivePostpaid([]); break;
      case "disputes": setLiveDisputes([]); break;
    }
  }, []);
  const resetOverviewSources = useCallback((status: OverviewReadStatus = "idle") => {
    for (const source of OVERVIEW_SOURCES) {
      overviewGenerations.current[source]++;
      clearOverviewRow(source);
    }
    setOverviewStates(overviewReadStates(status));
  }, [clearOverviewRow]);
  const commitOverviewRows = useCallback((parsed: OverviewRows) => {
    switch (parsed.source) {
      case "sessions": setLiveSessions(parsed.rows); break;
      case "partners": setLivePartners(parsed.rows); break;
      case "kyc": setLiveKycVehicles(parsed.rows); break;
      case "postpaid": setLivePostpaid(parsed.rows); break;
      case "disputes": setLiveDisputes(parsed.rows); break;
    }
  }, []);
  const readOverviewSource = useCallback(async (source: OverviewSource, token: string, activeRole: PlatformRole) => {
    if (!token || authTransition.current || tokenRef.current !== token || roleRef.current !== activeRole) return;
    const epoch = sessionEpoch.current, generation = ++overviewGenerations.current[source];
    const current = () => !authTransition.current && tokenRef.current === token && roleRef.current === activeRole &&
      sessionEpoch.current === epoch && overviewGenerations.current[source] === generation;
    clearOverviewRow(source);
    setOverviewStates(previous => ({ ...previous, [source]: "loading" }));
    const response = await smartParkFetch<unknown>(OVERVIEW_PATHS[source], { token });
    if (!current()) return;
    const parsed = response.ok ? parseOverviewRows(source, response.data) : null;
    if (parsed) commitOverviewRows(parsed);
    setOverviewStates(previous => ({ ...previous, [source]: parsed ? parsed.rows.length > 0 ? "ready" : "empty" :
      response.status === 401 || response.status === 403 ? "forbidden" : "error" }));
  }, [clearOverviewRow, commitOverviewRows]);
  const [liveMarketing, setLiveMarketing] = useState<LiveMarketingOverview | null>(null);
  const [liveMonitoring, setLiveMonitoring] = useState<LiveMonitoringOverview | null>(null);
  const [monitoringState, setMonitoringState] = useState<"idle" | "loading" | "ready" | "unavailable">("idle");
  const monitoringGeneration = useRef(0);
  const monitoringProof = useRef<{ token: string; epoch: number; role: PlatformRole; generation: number; snapshot: LiveMonitoringOverview } | null>(null);
  const monitoringAction = useRef<string | null>(null);
  const [monitoringActionPending, setMonitoringActionPending] = useState<string | null>(null);
  const [monitoringScopeRevision, setMonitoringScopeRevision] = useState(0);
  const invalidateMonitoring = useCallback(() => {
    monitoringGeneration.current++;
    monitoringProof.current = null;
    setLiveMonitoring(null);
    setMonitoringState("idle");
    setMonitoringScopeRevision(revision => revision + 1);
  }, []);
  const [liveAuthSessions, setLiveAuthSessions] = useState<LiveAuthSessionItem[]>([]);
  const [livePolicies, setLivePolicies] = useState<LivePlatformPolicies | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);

  const clearProtected = useCallback(() => {
    clearLotGovernance();
    clearControlLots(); resetOverviewSources(); setLiveCustomers([]);
    setLiveMaintenance(null); setLiveControlStaff([]);
    invalidateFinance(); setLivePaymentConfig(null); setLiveMarketing(null);
    invalidateMonitoring();
    setLiveAuthSessions([]); setLivePolicies(null); setAuditLogs([]);
  }, [clearLotGovernance, clearControlLots, invalidateFinance, invalidateMonitoring, resetOverviewSources]);
  const setRole = useCallback((nextRole: PlatformRole) => {
    if (roleRef.current !== nextRole) {
      roleRef.current = nextRole;
      sessionEpoch.current++;
      loadGeneration.current++;
      clearProtected();
    }
    setRoleState(nextRole);
  }, [clearProtected]);

  const beginMonitoring = useCallback(() => {
    const generation = ++monitoringGeneration.current;
    monitoringProof.current = null;
    setLiveMonitoring(null);
    setMonitoringState("loading");
    return generation;
  }, []);
  const readMonitoring = useCallback(async (token: string, current: () => boolean, generation: number) => {
    const latest = () => current() && monitoringGeneration.current === generation;
    if (!latest()) return;
    try {
      const res = await smartParkFetch<LiveMonitoringOverview>("/api/v1/super-admin/monitoring", { token });
      if (!latest()) return;
      if (res.ok && validMonitoring(res.data)) {
        monitoringProof.current = { token, epoch: sessionEpoch.current, role: roleRef.current, generation, snapshot: res.data };
        setLiveMonitoring(res.data);
        setMonitoringState("ready");
        return;
      }
    } catch {
      if (!latest()) return;
    }
    setLiveMonitoring(null);
    setMonitoringState("unavailable");
  }, []);
  const refreshMonitoring = useCallback(async () => {
    const token = tokenRef.current, epoch = sessionEpoch.current, activeRole = roleRef.current;
    const generation = beginMonitoring();
    if (!token || authTransition.current) { setMonitoringState("unavailable"); return; }
    const current = () => !authTransition.current && sessionEpoch.current === epoch &&
      roleRef.current === activeRole && tokenRef.current === token;
    await readMonitoring(token, current, generation);
  }, [beginMonitoring, readMonitoring]);

  const readControlLots = useCallback(async (token: string, activeRole: PlatformRole) => {
    if (!token || authTransition.current || tokenRef.current !== token || roleRef.current !== activeRole) return;
    const epoch = sessionEpoch.current, generation = ++lotListGeneration.current;
    const current = () => !authTransition.current && tokenRef.current === token && sessionEpoch.current === epoch &&
      roleRef.current === activeRole && lotListGeneration.current === generation;
    setLiveLots([]);
    setLotListStatus("loading");
    clearLotGovernance();
    const response = await smartParkFetch<unknown>("/api/v1/super-admin/lots", { token });
    if (!current()) return;
    const rows = response.ok ? parseControlLotList(response.data) : null;
    setLiveLots(rows ?? []);
    setLotListStatus(rows ? rows.length ? "ready" : "empty" : response.status === 401 || response.status === 403 ? "forbidden" : "error");
    setLotListRevision(revision => revision + 1);
  }, [clearLotGovernance]);

  const loadWithToken = useCallback(async (token: string, activeRole: PlatformRole) => {
    const generation = ++loadGeneration.current;
    const epoch = sessionEpoch.current;
    const current = () => !authTransition.current && sessionEpoch.current === epoch && tokenRef.current === token && roleRef.current === activeRole && loadGeneration.current === generation;
    if (!current()) return;
    const monitoringRequest = beginMonitoring();
    resetOverviewSources("loading");
    // Clear the previous snapshot immediately, not after the queued finance read.
    financeGeneration.current++;
    setLiveFinance(null);
    setFinanceReadState(activeRole === "SYS_ADMIN" || activeRole === "SYS_ACCOUNTANT" ? "loading" : "forbidden");
    // Wave 1 (max 4 concurrent requests): critical Shell global search, Partner/Lot badges, and Overview KPIs.
    // Keeps >= 2 browser HTTP/1.1 connections free for instant Next.js route/chunk navigation.
    const [, , , custRes] = await Promise.all([
      readControlLots(token, activeRole),
      readOverviewSource("sessions", token, activeRole),
      readOverviewSource("partners", token, activeRole),
      smartParkFetch<LiveCustomerSummary[]>("/api/v1/super-admin/customers", { token }),
    ]);

    if (!current()) return;
    if (current() && custRes.ok && custRes.data) setLiveCustomers(custRes.data);

    // Wave 2 (capped at 3 concurrent requests): remaining operational centers without connection-pool starvation.
    await runWithConcurrencyLimit(
      [
        async () => {
          if (!current()) return;
          await readOverviewSource("postpaid", token, activeRole);
        },
        async () => {
          if (!current()) return;
          await readOverviewSource("kyc", token, activeRole);
        },
        async () => {
          if (!current()) return;
          await readOverviewSource("disputes", token, activeRole);
        },
        async () => {
          if (!current()) return;
          await readMonitoring(token, current, monitoringRequest);
        },
        async () => {
          if (!current()) return;
          const polRes = await smartParkFetch<LivePlatformPolicies>("/api/v1/super-admin/settings/policies", { token });
          if (current() && polRes.ok && polRes.data) setLivePolicies(polRes.data);
        },
        async () => {
          if (!current()) return;
          const maintRes = await smartParkFetch<LiveMaintenanceState>("/api/v1/super-admin/settings/maintenance", { token });
          if (current() && maintRes.ok && maintRes.data) setLiveMaintenance(maintRes.data);
        },
        async () => {
          if (!current()) return;
          const staffRes = await smartParkFetch<LiveControlStaff[]>("/api/v1/super-admin/staff", { token });
          if (current() && staffRes.ok && staffRes.data) setLiveControlStaff(staffRes.data);
        },
        async () => {
          if (!current()) return;
          const payCfgRes = await smartParkFetch<LivePaymentConfig>("/api/v1/super-admin/payments/config", { token });
          if (current() && payCfgRes.ok && payCfgRes.data) setLivePaymentConfig(payCfgRes.data);
        },
        async () => {
          if (!current()) return;
          const mktRes = await smartParkFetch<LiveMarketingOverview>("/api/v1/super-admin/marketing", { token });
          if (current() && mktRes.ok && mktRes.data) setLiveMarketing(mktRes.data);
        },
        async () => {
          if (!current()) return;
          const auditRes = await smartParkFetch<LiveAuditLog[]>("/api/v1/super-admin/audit-logs", { token });
          if (current() && auditRes.ok && auditRes.data) setAuditLogs(auditRes.data.map(mapAuditRow));
        },
        async () => {
          if (!current()) return;
          if (activeRole !== "SYS_ADMIN") {
            setLiveAuthSessions([]);
            return;
          }
          const authSessRes = await smartParkFetch<LiveAuthSessionItem[]>("/api/v1/super-admin/security/sessions", { token });
          if (current() && authSessRes.ok && authSessRes.data) setLiveAuthSessions(authSessRes.data);
        },
        async () => {
          if (!current()) return;
          await readFinance(token, activeRole);
        },
      ],
      3
    );
  }, [beginMonitoring, readMonitoring, readControlLots, resetOverviewSources, readOverviewSource, readFinance]);

  const saveToken = useCallback((token: string | null) => {
    if (tokenRef.current !== token) {
      invalidateFinance();
      invalidateMonitoring();
      resetOverviewSources();
      clearLotGovernance();
      clearControlLots();
      setGovernanceSessionRevision(revision => revision + 1);
    }
    tokenRef.current = token;
    if (!token) { loadGeneration.current++; clearProtected(); }
  }, [clearProtected, clearLotGovernance, clearControlLots, invalidateFinance, invalidateMonitoring, resetOverviewSources]);

  const refreshOrReauthenticate = useCallback(
    async (activeRole: PlatformRole): Promise<string | null> => {
      if (authTransition.current || onOtpLoginRoute()) return null;
      const epoch = sessionEpoch.current;
      // 1. Try silent refresh via HttpOnly cookie first
      const refreshRes = await smartParkFetch<AuthLoginResponse>("/api/v1/auth/refresh", {
        method: "POST",
        body: { deviceLabel: "SmartPark Control Web" },
      });
      if (authTransition.current || sessionEpoch.current !== epoch || roleRef.current !== activeRole) return null;
      if (refreshRes.ok && refreshRes.data?.accessToken) {
        const refreshedRole = refreshRes.data.roles?.[0]?.role;
        if (!refreshedRole || refreshedRole === activeRole) {
          setBackendConnected(true);
          const changedToken = tokenRef.current !== refreshRes.data.accessToken;
          saveToken(refreshRes.data.accessToken);
          if (changedToken) {
            void readControlLots(refreshRes.data.accessToken, activeRole);
            void refreshMonitoring();
            void readFinance(refreshRes.data.accessToken, activeRole);
            void runWithConcurrencyLimit(OVERVIEW_SOURCES.map(source => () => readOverviewSource(source, refreshRes.data!.accessToken, activeRole)), 2);
          }
          return refreshRes.data.accessToken;
        }
      }

      // Refresh failure never authenticates with bundled credentials. Require explicit login.
      setBackendConnected(false);
      saveToken(null);
      if (typeof window !== "undefined" && window.location.pathname !== "/login") {
        window.location.replace("/login");
      }
      return null;
    },
    [saveToken, onOtpLoginRoute, readControlLots, refreshMonitoring, readOverviewSource, readFinance]
  );

  const authedFetch = useCallback(
    async <T,>(
      path: string,
      options: {
        method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
        ifMatch?: string | null;
        body?: unknown;
      } = {}
    ): Promise<ApiResult<T>> => {
      const epoch = sessionEpoch.current;
      const current = () => !authTransition.current && sessionEpoch.current === epoch;
      const stale = (): ApiResult<T> => ({ ok: false, status: 401, errorMessage: "Phiên làm việc đã thay đổi." });
      if (!current()) return stale();
      let token = tokenRef.current;
      if (!token) {
        token = await refreshOrReauthenticate(role);
      }
      if (!current()) return stale();
      if (!token) {
        return { ok: false, offline: true, status: 503, errorMessage: "Backend chưa kết nối" };
      }
      let res = await smartParkFetch<T>(path, { ...options, token });
      if (!current()) return stale();
      if (!res.ok && res.status === 401) {
        const freshToken = await refreshOrReauthenticate(role);
        if (!current()) return stale();
        if (freshToken) {
          res = await smartParkFetch<T>(path, { ...options, token: freshToken });
        }
      }
      return current() ? res : stale();
    },
    [role, refreshOrReauthenticate]
  );

  useEffect(() => {
    let active = true;
    async function connectRole() {
      const epoch = sessionEpoch.current;
      if (authTransition.current) return;
      if (manualLoginRef.current && tokenRef.current) {
        manualLoginRef.current = false;
        await loadWithToken(tokenRef.current, role);
        return;
      }
      if (onOtpLoginRoute()) return;
      const refreshRes = await smartParkFetch<AuthLoginResponse>("/api/v1/auth/refresh", {
        method: "POST",
        body: { deviceLabel: "SmartPark Control Web" },
      });
      if (!active || authTransition.current || sessionEpoch.current !== epoch) return;
      if (refreshRes.ok && refreshRes.data?.accessToken) {
        const granted = refreshRes.data.roles?.[0]?.role;
        const nextRole: PlatformRole =
          granted === "SYS_ACCOUNTANT" || granted === "SYS_SUPPORT" ? granted : "SYS_ADMIN";
        setBackendConnected(true);
        saveToken(refreshRes.data.accessToken);
        if (nextRole !== role) {
          manualLoginRef.current = true;
          setRole(nextRole);
        }
        await loadWithToken(refreshRes.data.accessToken, nextRole);
      } else {
        setBackendConnected(false);
        saveToken(null);
        if (typeof window !== "undefined" && window.location.pathname !== "/login") {
          window.location.replace("/login");
        }
      }
    }
    void connectRole();
    const keepAlive = window.setInterval(() => {
      void refreshOrReauthenticate(role);
    }, 8 * 60 * 1000);
    return () => {
      active = false;
      window.clearInterval(keepAlive);
    };
  }, [role, loadWithToken, saveToken, refreshOrReauthenticate, setRole, onOtpLoginRoute]);

  const refreshControlData = useCallback(async () => {
    let token = tokenRef.current;
    if (!token) {
      token = await refreshOrReauthenticate(role);
    }
    if (!token) return;
    await loadWithToken(token, role);
  }, [role, loadWithToken, refreshOrReauthenticate]);

  const refreshControlSlice = useCallback(
    async (
      domain:
        | "lots"
        | "partners"
        | "postpaid"
        | "customers"
        | "kyc"
        | "staff"
        | "finance"
        | "payments"
        | "disputes"
        | "marketing"
        | "monitoring"
        | "security"
        | "maintenance"
        | "policies"
    ) => {
      let token = tokenRef.current;
      if (!token) {
        token = await refreshOrReauthenticate(role);
      }
      if (!token) return;
      const tasks: Promise<unknown>[] = [
        smartParkFetch<LiveAuditLog[]>("/api/v1/super-admin/audit-logs", { token }).then((r) => {
          if (r.ok && r.data) setAuditLogs(r.data.map(mapAuditRow));
        }),
      ];
      if (domain === "lots" || domain === "partners") {
        tasks.push(
          readControlLots(token, roleRef.current),
          readOverviewSource("partners", token, roleRef.current)
        );
      } else if (domain === "postpaid") {
        tasks.push(
          readOverviewSource("postpaid", token, roleRef.current)
        );
      } else if (domain === "customers") {
        tasks.push(
          smartParkFetch<LiveCustomerSummary[]>("/api/v1/super-admin/customers", { token }).then((r) => {
            if (r.ok && r.data) setLiveCustomers(r.data);
          })
        );
      } else if (domain === "kyc") {
        tasks.push(
          readOverviewSource("kyc", token, roleRef.current)
        );
      } else if (domain === "staff") {
        tasks.push(
          smartParkFetch<LiveControlStaff[]>("/api/v1/super-admin/staff", { token }).then((r) => {
            if (r.ok && r.data) setLiveControlStaff(r.data);
          })
        );
      } else if (domain === "finance") {
        tasks.push(readFinance(token, roleRef.current));
      } else if (domain === "payments") {
        tasks.push(
          smartParkFetch<LivePaymentConfig>("/api/v1/super-admin/payments/config", { token }).then((r) => {
            if (r.ok && r.data) setLivePaymentConfig(r.data);
          })
        );
      } else if (domain === "disputes") {
        tasks.push(
          readOverviewSource("disputes", token, roleRef.current)
        );
      } else if (domain === "marketing") {
        tasks.push(
          smartParkFetch<LiveMarketingOverview>("/api/v1/super-admin/marketing", { token }).then((r) => {
            if (r.ok && r.data) setLiveMarketing(r.data);
          })
        );
      } else if (domain === "monitoring") {
        tasks.push(refreshMonitoring());
      } else if (domain === "security") {
        tasks.push(
          smartParkFetch<LiveAuthSessionItem[]>("/api/v1/super-admin/security/sessions", { token }).then((r) => {
            if (r.ok && r.data) setLiveAuthSessions(r.data);
          })
        );
      } else if (domain === "maintenance") {
        tasks.push(
          smartParkFetch<LiveMaintenanceState>("/api/v1/super-admin/settings/maintenance", { token }).then((r) => {
            if (r.ok && r.data) setLiveMaintenance(r.data);
          })
        );
      } else if (domain === "policies") {
        tasks.push(
          smartParkFetch<LivePlatformPolicies>("/api/v1/super-admin/settings/policies", { token }).then((r) => {
            if (r.ok && r.data) setLivePolicies(r.data);
          })
        );
      }
      await Promise.all(tasks);
    },
    [role, refreshOrReauthenticate, refreshMonitoring, readControlLots, readOverviewSource, readFinance]
  );

  const loginWithCredentials = useCallback(
    async (payload: {
      identifier: string;
      password: string;
      totpCode: string;
    }): Promise<{ ok: boolean; role?: PlatformRole; message: string }> => {
      const epoch = ++sessionEpoch.current;
      authTransition.current = true;
      setBackendConnected(false);
      saveToken(null);
      const loginRes = await smartParkFetch<AuthLoginResponse>("/api/v1/auth/login", {
        method: "POST",
        body: {
          portal: "CONTROL",
          identifier: payload.identifier.trim(),
          password: payload.password,
          totpCode: payload.totpCode.replace(/\s+/g, ""),
          deviceLabel: "SmartPark Control Web",
        },
      });
      if (sessionEpoch.current !== epoch) return { ok: false, message: "Phiên làm việc đã thay đổi." };
      if (!loginRes.ok || !loginRes.data?.accessToken) {
        return {
          ok: false,
          message: loginRes.errorMessage ?? "Đăng nhập thất bại. Vui lòng kiểm tra email, mật khẩu và mã 2FA.",
        };
      }
      authTransition.current = false;
      const granted = loginRes.data.roles?.[0]?.role;
      const nextRole: PlatformRole =
        granted === "SYS_ACCOUNTANT" || granted === "SYS_SUPPORT" ? granted : "SYS_ADMIN";
      setBackendConnected(true);
      saveToken(loginRes.data.accessToken);
      if (nextRole !== role) {
        manualLoginRef.current = true;
        setRole(nextRole);
      }
      const completionEpoch = sessionEpoch.current;
      await loadWithToken(loginRes.data.accessToken, nextRole);
      if (sessionEpoch.current !== completionEpoch) return { ok: false, message: "Phiên làm việc đã thay đổi." };
      return { ok: true, role: nextRole, message: "Đăng nhập thành công." };
    },
    [role, saveToken, loadWithToken, setRole]
  );

  const loginWithEmailOtp = useCallback(async (payload: ControlOtpLogin, signal: AbortSignal) => {
    const stale = { ok: false as const, message: "Phiên làm việc đã thay đổi." };
    if (!emailOtpEnabled || signal.aborted) return stale;
    const epoch = ++sessionEpoch.current;
    authTransition.current = true;
    setBackendConnected(false);
    saveToken(null);
    const result = await completeControlEmailOtp(payload, signal);
    if (signal.aborted || sessionEpoch.current !== epoch) {
      if (sessionEpoch.current === epoch) authTransition.current = false;
      return stale;
    }
    authTransition.current = false;
    if (!result.ok) return result;
    setBackendConnected(true);
    saveToken(result.token);
    if (result.role !== role) {
      manualLoginRef.current = true;
      setRole(result.role);
    }
    // Adopting the session is allowed only after verified 200 and a Control role.
    // Data load uses the existing generation/epoch guards.
    void loadWithToken(result.token, result.role);
    return { ok: true as const, role: result.role, message: "Đăng nhập thành công." };
  }, [emailOtpEnabled, role, saveToken, loadWithToken, setRole]);

  function appendAuditLog(screenCode: string, action: string, target: string) {
    const now = new Date().toISOString().replace("T", " ").slice(0, 19);
    setAuditLogs((prev) => [
      {
        id: `AUD-${1043 + prev.length}`,
        timestamp: now,
        actorRole: role,
        screenCode,
        action,
        target,
      },
      ...prev,
    ]);
  }

  async function createPartnerLotLive(payload: {
    lotName: string;
    address: string;
    latitude?: number;
    longitude?: number;
    locationSource?: "GPS" | "COORDINATE" | "GOOGLE_MAPS";
    ownerFullName: string;
    ownerEmail: string;
    ownerPhone: string;
    lotType: string;
    operatingMode: string;
    environment: string;
    motorbikeCapacity: number;
    carCapacity: number;
    nationalIdNumber?: string;
    businessLicenseNo?: string;
    sitePermitRef?: string;
    bankName?: string;
    bankAccountNumber?: string;
    bankAccountHolder?: string;
    contractNumber?: string;
    securityDepositVnd?: number;
    liabilityPledgeSigned?: boolean;
    evidenceNotes?: string;
  }): Promise<ActionResult> {
    const res = await authedFetch("/api/v1/super-admin/partners", {
      method: "POST",
      body: payload,
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Tạo đối tác & bãi xe mới thất bại" };
    await refreshControlSlice("partners");
    return {
      ok: true,
      message: `Đã lưu hồ sơ bãi xe "${payload.lotName}" ở trạng thái CHỜ THẨM ĐỊNH KYC (chưa mở nhận xe cho tới khi duyệt đủ 5 tiêu chí).`,
    };
  }

  async function fetchPartnerKycLive(lotId: string): Promise<LivePartnerKycProfile | null> {
    const res = await authedFetch<LivePartnerKycProfile>(`/api/v1/super-admin/partners/${lotId}/kyc`);
    return res.ok && res.data ? res.data : null;
  }

  async function reviewPartnerKycLive(
    lotId: string,
    payload: {
      decision: "APPROVED" | "REJECTED";
      identityVerified: boolean;
      sitePermitVerified: boolean;
      fieldInspectionDone: boolean;
      bankOwnerMatched: boolean;
      liabilityContractSigned: boolean;
      reviewNotes: string;
    }
  ): Promise<ActionResult> {
    const res = await authedFetch<LivePartnerKycProfile>(`/api/v1/super-admin/partners/${lotId}/kyc/review`, {
      method: "POST",
      body: payload,
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Thẩm định hồ sơ KYC bãi xe thất bại" };
    await refreshControlSlice("partners");
    return {
      ok: true,
      message:
        payload.decision === "APPROVED"
          ? "Đã phê duyệt đủ 5/5 tiêu chí KYC pháp lý & kích hoạt bãi xe vào hệ sinh thái xanh SmartPark."
          : "Đã từ chối hồ sơ KYC và khóa vận hành bãi xe này (đã ghi nhật ký kiểm toán).",
    };
  }

  async function adjustLotCapacityLive(
    lotId: string,
    newTotalCapacity: number,
    reason: string
  ): Promise<ActionResult> {
    const res = await authedFetch(`/api/v1/super-admin/lots/${lotId}/capacity`, {
      method: "PATCH",
      body: { newTotalCapacity, reason },
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Điều chỉnh sức chứa thất bại" };
    await refreshControlSlice("lots");
    return { ok: true, message: `Đã điều chỉnh sức chứa tổng lên ${newTotalCapacity} chỗ trên hệ thống.` };
  }

  // Dedicated configuration operations never replay a mutation with a changed token or scope.
  const readLotGovernance = useCallback(async (lotId: string) => {
    clearLotGovernance();
    const token = tokenRef.current, epoch = sessionEpoch.current, activeRole = roleRef.current;
    if (!lotId || !token || authTransition.current || !["SYS_ADMIN", "SYS_SUPPORT"].includes(activeRole)) {
      setLotGovernance({ lotId, status: "forbidden", snapshot: null });
      return;
    }
    const request = { lotId, token, epoch, role: activeRole };
    governanceRequest.current = request;
    const current = () => governanceRequest.current === request && !authTransition.current &&
      tokenRef.current === token && sessionEpoch.current === epoch && roleRef.current === activeRole;
    setLotGovernance({ lotId, status: "loading", snapshot: null });
    const response = await smartParkFetch<unknown>(`/api/v1/super-admin/lots/${encodeURIComponent(lotId)}/capabilities`, { token });
    if (!current()) return;
    const snapshot = response.ok ? parseGovernance(response.data, lotId) : null;
    if (snapshot) governanceProof.current = { request, snapshot };
    setLotGovernance({ lotId, status: snapshot ? "ready" : response.status === 401 || response.status === 403 ? "forbidden" : "error", snapshot });
  }, [clearLotGovernance]);

  const updateLotCapabilitiesLive = useCallback(async (lotId: string, configVersion: number, payload: GovernanceUpdate): Promise<ActionResult> => {
    const proof = governanceProof.current, request = proof?.request;
    const current = () => Boolean(proof && request && governanceProof.current === proof && governanceRequest.current === request &&
      request.lotId === lotId && request.role === "SYS_ADMIN" && roleRef.current === request.role && tokenRef.current === request.token &&
      sessionEpoch.current === request.epoch && !authTransition.current && proof.snapshot.configVersion === configVersion);
    if (!proof || !request || !current() || !validGovernanceUpdate(payload)) return { ok: false, message: "Chưa xác nhận quyền hoặc phiên bản cấu hình của bãi đang chọn. Hãy tải lại." };
    const key = JSON.stringify([request.epoch, lotId, request.role]);
    if (governanceMutations.current.has(key)) return { ok: false, message: "Đang lưu cấu hình, không gửi lại yêu cầu." };
    governanceMutations.current.add(key);
    try {
      const response = await smartParkFetch<unknown>(`/api/v1/super-admin/lots/${encodeURIComponent(lotId)}/capabilities`, {
        method: "PATCH", token: request.token, ifMatch: `"${configVersion}"`, body: { ...payload, reason: payload.reason.trim() },
      });
      if (!current()) {
        const latestRequest = governanceRequest.current, latestProof = governanceProof.current;
        // A→B→A can return to a stale vN while an old A write is finishing. Re-read
        // only the currently matching verified session/lot; never use the old receipt.
        if (latestRequest?.lotId === lotId && latestRequest.token === request.token && latestRequest.epoch === request.epoch &&
            latestRequest.role === request.role && tokenRef.current === request.token && sessionEpoch.current === request.epoch &&
            roleRef.current === request.role && !authTransition.current && (!latestProof || latestProof.snapshot.configVersion <= configVersion)) {
          void readLotGovernance(lotId);
        }
        return { ok: false, message: "Phạm vi phiên hoặc bãi đã thay đổi. Hãy kiểm tra cấu hình hiện tại." };
      }
      const receipt = response.ok ? confirmedGovernanceReceipt(response.data, lotId, configVersion, payload) : null;
      if (!receipt) {
        governanceProof.current = null;
        setLotGovernance({ lotId, status: response.status === 401 || response.status === 403 ? "forbidden" : "error", snapshot: null });
        return { ok: false, message: response.status === 409 ? "Phiên bản cấu hình đã thay đổi. Hãy tải lại và kiểm tra trước khi lưu." : "Chưa xác nhận kết quả lưu cấu hình. Không tự gửi lại; hãy tải lại cấu hình." };
      }
      governanceProof.current = { request, snapshot: receipt };
      setLotGovernance({ lotId, status: "ready", snapshot: receipt });
      setLiveLots(rows => Array.isArray(rows) ? rows.map(lot => lot.id === lotId ? { ...lot, lotType: receipt.lotType,
        operatingMode: receipt.operatingMode, uiPreset: receipt.uiPreset, configVersion: receipt.configVersion,
        capabilities: governanceFlags(receipt) } : lot) : rows);
      return { ok: true, newVersion: receipt.configVersion, message: `Máy chủ xác nhận đã lưu cấu hình (phiên bản v${receipt.configVersion}).` };
    } finally { governanceMutations.current.delete(key); }
  }, [readLotGovernance]);

  async function updatePostpaidLive(
    userId: string,
    payload: { creditLimit?: number; creditStatus?: string; reason: string }
  ): Promise<ActionResult> {
    const res = await authedFetch<LivePostpaidAccount>(`/api/v1/super-admin/postpaid/${userId}`, {
      method: "PATCH",
      body: payload,
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Cập nhật ví trả sau thất bại" };
    await refreshControlSlice("postpaid");
    return { ok: true, message: "Đã cập nhật chính sách ví trả sau trên hệ thống và ghi audit log." };
  }

  async function sendPostpaidReminderLive(userId: string, message?: string): Promise<ActionResult> {
    const res = await authedFetch(`/api/v1/super-admin/postpaid/${userId}/remind`, {
      method: "POST",
      body: message ? { message } : {},
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Gửi thông báo nhắc nợ thất bại" };
    await refreshControlSlice("postpaid");
    return { ok: true, message: "Đã gửi thông báo nhắc nợ vào bảng notifications và ghi nhật ký kiểm toán." };
  }

  async function fetchPostpaidHistoryLive(userId: string): Promise<LivePostpaidHistoryItem[]> {
    const res = await authedFetch<LivePostpaidHistoryItem[]>(`/api/v1/super-admin/postpaid/${userId}/history`);
    return res.ok && res.data ? res.data : [];
  }

  async function updatePartnerStatusLive(
    lotId: string,
    status: "ACTIVE" | "SUSPENDED",
    reason?: string
  ): Promise<ActionResult> {
    const res = await authedFetch<LivePartnerSummary>(`/api/v1/super-admin/partners/${lotId}/status`, {
      method: "PATCH",
      body: { status, reason },
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Cập nhật trạng thái đối tác thất bại" };
    await refreshControlSlice("partners");
    return { ok: true, message: "Đã lưu trạng thái đối tác lên hệ thống và ghi nhật ký kiểm toán." };
  }

  async function updateCustomerStatusLive(
    userId: string,
    status: "ACTIVE" | "SUSPENDED",
    reason?: string
  ): Promise<ActionResult> {
    const res = await authedFetch(`/api/v1/super-admin/customers/${userId}/status`, {
      method: "PATCH",
      body: { status, reason },
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Cập nhật trạng thái người dùng thất bại" };
    await refreshControlSlice("customers");
    return {
      ok: true,
      message:
        status === "SUSPENDED"
          ? "Đã tạm khóa tài khoản người dùng & thu hồi toàn bộ phiên đăng nhập."
          : "Đã mở khóa tài khoản người dùng thành công.",
    };
  }

  async function reviewKycVehicleLive(
    vehicleId: string,
    decision: "APPROVED" | "REJECTED"
  ): Promise<ActionResult> {
    const res = await authedFetch<LiveKycVehicle>(`/api/v1/super-admin/kyc-vehicles/${vehicleId}`, {
      method: "PATCH",
      body: { decision },
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Cập nhật hồ sơ KYC xe thất bại" };
    await refreshControlSlice("kyc");
    return { ok: true, message: "Đã lưu quyết định duyệt phương tiện lên hệ thống." };
  }

  async function createControlStaffLive(payload: {
    fullName: string;
    email: string;
    phone: string;
    role: PlatformRole;
  }): Promise<ActionResult> {
    const res = await authedFetch<LiveControlStaff>("/api/v1/super-admin/staff", {
      method: "POST",
      body: payload,
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Thêm nhân sự nội bộ thất bại" };
    await refreshControlSlice("staff");
    return { ok: true, message: `Đã tạo tài khoản nhân sự nội bộ ${payload.fullName} (2FA bật sẵn).` };
  }

  async function updateControlStaffLive(
    roleGrantId: string,
    payload: { status?: "ACTIVE" | "SUSPENDED"; role?: PlatformRole }
  ): Promise<ActionResult> {
    const res = await authedFetch<LiveControlStaff>(`/api/v1/super-admin/staff/${roleGrantId}`, {
      method: "PATCH",
      body: payload,
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Cập nhật nhân sự nội bộ thất bại" };
    await refreshControlSlice("staff");
    return { ok: true, message: "Đã cập nhật quyền/trạng thái nhân sự nội bộ thành công." };
  }

  async function settlePartnerLotLive(
    lotId: string,
    transferRef: string,
    reason?: string,
    settlementId?: string | null
  ): Promise<ActionResult> {
    const cleanRef = transferRef.trim().toUpperCase();
    const res = await authedFetch<LiveSettlementItem>(`/api/v1/super-admin/finance/settlements/${lotId}/settle`, {
      method: "POST",
      body: {
        settlementId: settlementId ?? null,
        transferRef: cleanRef,
        idempotencyKey: `UI-${lotId.slice(0, 8)}-${cleanRef}`,
        reason,
      },
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Chốt đối soát thất bại" };
    await refreshControlSlice("finance");
    return {
      ok: true,
      message: `Đã xác nhận chi trả đối soát (chứng từ ${res.data?.transferRef ?? cleanRef}) lên hệ thống.`,
    };
  }

  async function updatePaymentConfigLive(payload: {
    gateways: LivePaymentGatewayConfig[];
    denominations: LiveTopupDenominationConfig[];
    expectedVersion?: number;
    reason: string;
  }): Promise<ActionResult> {
    const res = await authedFetch<LivePaymentConfig>("/api/v1/super-admin/payments/config", {
      method: "PUT",
      ifMatch: payload.expectedVersion !== undefined ? `"${payload.expectedVersion}"` : null,
      body: payload,
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Lưu cấu hình thanh toán thất bại" };
    await refreshControlSlice("payments");
    return {
      ok: true,
      newVersion: res.data?.version,
      message: `Đã lưu cấu hình cổng thanh toán & mệnh giá nạp nhanh (v${res.data?.version ?? ""}) lên hệ thống.`,
    };
  }

  async function createDisputeLive(payload: {
    smartId: string;
    lotId?: string | null;
    subject: string;
    message: string;
  }): Promise<ActionResult> {
    const res = await authedFetch<LiveDisputeTicket>("/api/v1/super-admin/disputes", {
      method: "POST",
      body: payload,
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Tạo phiếu khiếu nại thất bại" };
    await refreshControlSlice("disputes");
    return { ok: true, message: `Đã tạo phiếu tranh chấp #${res.data?.code ?? ""} và lưu lên hệ thống.` };
  }

  async function updateDisputeLive(
    ticketId: string,
    payload: { status: "OPEN" | "IN_PROGRESS" | "RESOLVED" | "CLOSED"; resolutionNote: string }
  ): Promise<ActionResult> {
    const res = await authedFetch<LiveDisputeTicket>(`/api/v1/super-admin/disputes/${ticketId}`, {
      method: "PATCH",
      body: payload,
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Cập nhật phiếu tranh chấp thất bại" };
    await refreshControlSlice("disputes");
    return { ok: true, message: "Đã cập nhật tiến độ xử lý tranh chấp & lưu lịch sử trao đổi." };
  }

  async function createCampaignLive(payload: {
    code: string;
    title: string;
    discountType: "FIXED_VND" | "PERCENT";
    discountValue: number;
    maxDiscount?: number;
    usageLimit?: number;
    validDays?: number;
  }): Promise<ActionResult> {
    const res = await authedFetch<LiveCampaignItem>("/api/v1/super-admin/marketing/campaigns", {
      method: "POST",
      body: payload,
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Tạo chiến dịch thất bại" };
    await refreshControlSlice("marketing");
    return { ok: true, message: `Đã phát hành mã ưu đãi "${payload.code.toUpperCase()}" lên hệ thống.` };
  }

  async function updateCampaignLive(
    promoId: string,
    payload: { active?: boolean; discountValue?: number }
  ): Promise<ActionResult> {
    const res = await authedFetch<LiveCampaignItem>(`/api/v1/super-admin/marketing/campaigns/${promoId}`, {
      method: "PATCH",
      body: payload,
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Cập nhật chiến dịch thất bại" };
    await refreshControlSlice("marketing");
    return { ok: true, message: "Đã cập nhật trạng thái/giá trị chiến dịch thành công." };
  }

  const performDeviceActionLive = useCallback(async (
    deviceId: string,
    action: "PING" | "RESTART" | "SET_DEGRADED" | "SET_MAINTENANCE" | "SET_OFFLINE",
    reason?: string
  ): Promise<ActionResult> => {
    const proof = monitoringProof.current;
    const sameScope = () => Boolean(proof && !authTransition.current && tokenRef.current === proof.token &&
      sessionEpoch.current === proof.epoch && roleRef.current === proof.role);
    const device = proof?.snapshot.devices.find(d => d.id === deviceId);
    const queue = action === "PING" || action === "RESTART";
    const expectedStatus = action === "SET_DEGRADED" ? "DEGRADED" : action === "SET_MAINTENANCE" ? "MAINTENANCE" : action === "SET_OFFLINE" ? "OFFLINE" : null;
    if (!proof || !sameScope() || monitoringGeneration.current !== proof.generation || !device ||
        (proof.role !== "SYS_ADMIN" && proof.role !== "SYS_SUPPORT") || (!queue && !expectedStatus)) {
      return { ok: false, message: "Chưa xác nhận thiết bị hoặc quyền trong phiên hiện tại. Hãy làm mới trạng thái." };
    }
    if (monitoringAction.current || (queue && device.pendingCommand === `${action}_REQUESTED`)) {
      return { ok: false, message: "Đã có yêu cầu đang chờ xác nhận. Không gửi lặp lại." };
    }
    monitoringAction.current = deviceId;
    setMonitoringActionPending(deviceId);
    try {
      // No automatic token refresh / retry for a device mutation. Re-read server
      // status after an uncertain result rather than replaying the command.
      const res = await smartParkFetch<unknown>(`/api/v1/super-admin/monitoring/devices/${encodeURIComponent(deviceId)}/action`, {
        method: "POST", token: proof.token, body: { action, reason },
      });
      const current = sameScope();
      const receipt = res.ok && validMonitoringDevice(res.data) && res.data.id === deviceId && res.data.lotId === device.lotId &&
        (queue ? res.data.pendingCommand === `${action}_REQUESTED` : res.data.status === expectedStatus);
      // Even an obsolete command may have changed the same shared device. A fresh
      // authorized read uses the current bearer only, cannot adopt the old result,
      // and keeps actions locked until the new snapshot arrives or fails closed.
      if (tokenRef.current && !authTransition.current) await refreshMonitoring();
      if (!current || !sameScope()) return { ok: false, message: "Phiên làm việc đã thay đổi. Không sử dụng biên nhận cũ." };
      if (!receipt) return { ok: false, message: "Chưa xác nhận kết quả thao tác thiết bị. Không tự gửi lại yêu cầu; hãy kiểm tra dữ liệu mới." };
      const refreshed = monitoringProof.current !== null;
      const status = refreshed ? "" : " Chưa tải được trạng thái mới.";
      return { ok: true, message: queue ? `Máy chủ ghi nhận yêu cầu ${action}; đang chờ heartbeat xác nhận thực tế.${status}` :
        `Máy chủ xác nhận cập nhật trạng thái thiết bị (${action}).${status}` };
    } finally {
      monitoringAction.current = null;
      setMonitoringActionPending(null);
    }
  }, [refreshMonitoring]);

  async function changeOwnPasswordLive(currentPassword: string, newPassword: string): Promise<ActionResult> {
    const epoch = sessionEpoch.current;
    const token = tokenRef.current;
    if (!token || authTransition.current) return { ok: false, message: "Vui lòng đăng nhập lại." };
    const res = await smartParkFetch<{ status: string }>("/api/v1/super-admin/account/change-password", {
      method: "POST", token, body: { currentPassword, newPassword },
    });
    if (sessionEpoch.current !== epoch || authTransition.current || tokenRef.current !== token) {
      return { ok: false, message: "Phiên đã thay đổi; hãy kiểm tra lại trước khi thử tiếp." };
    }
    if (!res.ok || res.data?.status !== "PASSWORD_UPDATED") {
      return { ok: false, message: "Không thể xác nhận đổi mật khẩu. Kiểm tra mật khẩu hiện tại hoặc phiên đăng nhập." };
    }
    return { ok: true, message: "Đã đổi mật khẩu và thu hồi các phiên khác." };
  }

  async function revokeAuthSessionLive(sessionId: string, reason?: string): Promise<ActionResult> {
    const res = await authedFetch(`/api/v1/super-admin/security/sessions/${sessionId}/revoke`, {
      method: "POST",
      body: reason ? { reason } : {},
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Thu hồi phiên đăng nhập thất bại" };
    await refreshControlSlice("security");
    return { ok: true, message: "Đã thu hồi phiên đăng nhập từ xa và ghi audit log." };
  }

  async function toggleMaintenanceLive(enabled: boolean, reason?: string): Promise<ActionResult> {
    const res = await authedFetch<LiveMaintenanceState>("/api/v1/super-admin/settings/maintenance", {
      method: "POST",
      body: { enabled, reason },
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Cập nhật chế độ bảo trì thất bại" };
    await refreshControlSlice("maintenance");
    return {
      ok: true,
      message: enabled
        ? "Đã bật chế độ bảo trì toàn hệ thống (lưu vào system_settings + audit_logs)."
        : "Đã tắt chế độ bảo trì toàn hệ thống (lưu vào system_settings + audit_logs).",
    };
  }

  async function updatePlatformPoliciesLive(payload: {
    commissionRatePercent: number;
    defaultHoldMinutes: number;
    defaultPostpaidLimitVnd: number;
    overdueLockDays: number;
    announcementActive: boolean;
    systemAnnouncement: string;
    expectedVersion?: number;
    reason: string;
  }): Promise<ActionResult> {
    const res = await authedFetch<LivePlatformPolicies>("/api/v1/super-admin/settings/policies", {
      method: "PUT",
      ifMatch: payload.expectedVersion !== undefined ? `"${payload.expectedVersion}"` : null,
      body: payload,
    });
    if (!res.ok) return { ok: false, message: res.errorMessage ?? "Lưu chính sách nền tảng thất bại" };
    await refreshControlSlice("policies");
    return {
      ok: true,
      newVersion: res.data?.version,
      message: `Đã lưu chính sách nền tảng (phiên bản v${res.data?.version ?? ""}) lên hệ thống và ghi audit log.`,
    };
  }

  const contextValue = useMemo<RoleContextValue>(
    () => ({
      role,
      setRole,
      backendConnected,
      liveLots,
      lotListStatus,
      lotListRevision,
      liveSessions,
      overviewReadStates: overviewStates,
      livePostpaid,
      liveCustomers,
      livePartners,
      liveKycVehicles,
      liveMaintenance,
      liveControlStaff,
      liveFinance,
      financeReadState,
      financeScopeRevision,
      refreshFinance,
      livePaymentConfig,
      liveDisputes,
      liveMarketing,
      liveMonitoring,
      monitoringState,
      monitoringScopeRevision,
      monitoringActionPending,
      refreshMonitoring,
      liveAuthSessions,
      livePolicies,
      auditLogs,
      appendAuditLog,
      refreshControlData,
      loginWithCredentials,
      loginWithEmailOtp,
      createPartnerLotLive,
      fetchPartnerKycLive,
      reviewPartnerKycLive,
      adjustLotCapacityLive,
      lotGovernance,
      governanceSessionRevision,
      readLotGovernance,
      clearLotGovernance,
      updateLotCapabilitiesLive,
      updatePostpaidLive,
      sendPostpaidReminderLive,
      fetchPostpaidHistoryLive,
      updatePartnerStatusLive,
      updateCustomerStatusLive,
      reviewKycVehicleLive,
      createControlStaffLive,
      updateControlStaffLive,
      settlePartnerLotLive,
      updatePaymentConfigLive,
      createDisputeLive,
      updateDisputeLive,
      createCampaignLive,
      updateCampaignLive,
      performDeviceActionLive,
      changeOwnPasswordLive,
      revokeAuthSessionLive,
      toggleMaintenanceLive,
      updatePlatformPoliciesLive,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      role,
      backendConnected,
      liveLots,
      lotListStatus,
      lotListRevision,
      liveSessions,
      overviewStates,
      livePostpaid,
      liveCustomers,
      livePartners,
      liveKycVehicles,
      liveMaintenance,
      liveControlStaff,
      liveFinance,
      financeReadState,
      financeScopeRevision,
      refreshFinance,
      livePaymentConfig,
      liveDisputes,
      liveMarketing,
      liveMonitoring,
      monitoringState,
      monitoringScopeRevision,
      monitoringActionPending,
      refreshMonitoring,
      liveAuthSessions,
      livePolicies,
      auditLogs,
      refreshControlData,
      loginWithCredentials,
      loginWithEmailOtp,
      performDeviceActionLive,
      lotGovernance,
      governanceSessionRevision,
      readLotGovernance,
      clearLotGovernance,
      updateLotCapabilitiesLive,
    ]
  );

  return <RoleContext.Provider value={contextValue}>{children}</RoleContext.Provider>;
}

export function useControlRole(): RoleContextValue {
  const ctx = useContext(RoleContext);
  if (!ctx) {
    throw new Error("useControlRole must be used within RoleProvider");
  }
  return ctx;
}
