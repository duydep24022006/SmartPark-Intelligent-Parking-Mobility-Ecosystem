/** UI-only state for one logical gate lane; never a source of backend authorization. */
export type GateLaneDirection = "ENTRY" | "EXIT";
export type GateLaneFeedback = { tone: "success" | "error" | "warning" | "info"; text: string };
export type GateBarrierState = "CLOSED" | "OPEN" | "LOCKED_ALERT";

export interface EntryLaneForm { plate: string; vehicleType: string }
export interface ExitLaneForm {
  plate: string;
  selectedSessionId: string;
  qrToken: string;
  manualOverride: boolean;
  overrideReason: string;
}
type GateLaneForms = { ENTRY: EntryLaneForm; EXIT: ExitLaneForm };
type GateLaneOperations = { ENTRY: "ENTRY"; EXIT: "PAY" | "EXIT" };
export type GateLaneForm<D extends GateLaneDirection> = GateLaneForms[D];
export type GateLaneOperation<D extends GateLaneDirection> = GateLaneOperations[D];
export type GateLaneFormPatch<D extends GateLaneDirection> = Partial<Omit<GateLaneForm<D>, "selectedSessionId">>;

export interface GateOperationTicket<D extends GateLaneDirection> {
  readonly lane: D;
  readonly key: symbol;
  readonly ownerEpoch: number;
  readonly sequence: number;
  readonly kind: GateLaneOperation<D>;
  readonly correlation: string;
  readonly form: Readonly<GateLaneForm<D>>;
}
export interface GateLaneState<D extends GateLaneDirection> {
  readonly lane: D;
  readonly instance: symbol;
  readonly ownerKey: string;
  readonly ownerEpoch: number;
  readonly sequence: number;
  readonly form: GateLaneForm<D>;
  readonly pending: GateOperationTicket<D> | null;
  /** Only a minimal duplicate-submission lock survives an owner change. */
  readonly retired: readonly { readonly key: symbol; readonly correlation: string }[];
  readonly feedback: GateLaneFeedback | null;
  readonly cameraRevision: number;
  readonly analysisRevision: number;
  readonly barrier: GateBarrierState;
  readonly barrierRevision: number;
}
export interface GateCameraTicket {
  readonly instance: symbol;
  readonly lane: GateLaneDirection;
  readonly ownerEpoch: number;
  readonly cameraRevision: number;
}
export interface GateAnalysisTicket extends GateCameraTicket { readonly analysisRevision: number }
export interface GateBarrierTicket {
  readonly instance: symbol;
  readonly lane: GateLaneDirection;
  readonly ownerEpoch: number;
  readonly barrierRevision: number;
}

export function createGateLaneState<D extends GateLaneDirection>(
  lane: D, ownerKey: string, form: GateLaneForm<D>,
): GateLaneState<D> {
  return { lane, instance: Symbol(lane), ownerKey, ownerEpoch: 0, sequence: 0, form: { ...form }, pending: null, retired: [],
    feedback: null, cameraRevision: 0, analysisRevision: 0, barrier: "CLOSED", barrierRevision: 0 };
}

/** A -> B -> A still expires A's old work; changing lanes is not an owner change. */
export function reconcileGateLaneOwner<D extends GateLaneDirection>(
  state: GateLaneState<D>, ownerKey: string, initial: GateLaneForm<D>,
): GateLaneState<D> {
  if (state.ownerKey === ownerKey) return state;
  return { ...state, ownerKey, ownerEpoch: state.ownerEpoch + 1, form: { ...initial },
    pending: null, retired: state.pending ? [...state.retired, { key: state.pending.key, correlation: state.pending.correlation }] : state.retired,
    feedback: null, cameraRevision: state.cameraRevision + 1,
    analysisRevision: state.analysisRevision + 1, barrier: "CLOSED", barrierRevision: state.barrierRevision + 1 };
}

export function patchGateLaneForm<D extends GateLaneDirection>(
  state: GateLaneState<D>, patch: GateLaneFormPatch<D>,
): GateLaneState<D> {
  if (state.pending || "selectedSessionId" in patch) return state;
  const form = { ...state.form, ...patch };
  return { ...state, form, analysisRevision: state.analysisRevision + Number(form.plate !== state.form.plate) };
}

/** Selection is deliberate. It invalidates old QR/OCR callbacks and the old barrier timer. */
export function selectGateLaneForm<D extends GateLaneDirection>(
  state: GateLaneState<D>, form: GateLaneForm<D>, barrier: GateBarrierState = "CLOSED",
): GateLaneState<D> {
  if (state.pending) return state;
  return { ...state, form: { ...form }, feedback: null, barrier,
    cameraRevision: state.cameraRevision + 1, analysisRevision: state.analysisRevision + 1,
    barrierRevision: state.barrierRevision + 1 };
}

/** A server-confirmed exit can remove its selected row before its promise settles.
 * Clear the form/camera, but keep the captured operation ticket until it settles.
 */
export function resetGateLaneForm<D extends GateLaneDirection>(
  state: GateLaneState<D>, initial: GateLaneForm<D>,
): GateLaneState<D> {
  return { ...state, form: { ...initial }, cameraRevision: state.cameraRevision + 1,
    analysisRevision: state.analysisRevision + 1, barrier: "CLOSED", barrierRevision: state.barrierRevision + 1 };
}

export function beginGateLaneOperation<D extends GateLaneDirection>(
  state: GateLaneState<D>, kind: GateLaneOperation<D>, correlation: string,
): { state: GateLaneState<D>; ticket: GateOperationTicket<D> | null } {
  if (state.pending || !correlation || isGateCorrelationPending(state, correlation) || (state.lane === "ENTRY" ? kind !== "ENTRY" : kind === "ENTRY") ||
    (state.lane === "EXIT" && (state.form as ExitLaneForm).selectedSessionId !== correlation)) return { state, ticket: null };
  const ticket: GateOperationTicket<D> = Object.freeze({ lane: state.lane, key: Symbol("gate-operation"), ownerEpoch: state.ownerEpoch,
    sequence: state.sequence + 1, kind, correlation, form: Object.freeze<GateLaneForm<D>>({ ...state.form }) });
  return { state: { ...state, sequence: ticket.sequence, pending: ticket, feedback: null,
    cameraRevision: state.cameraRevision + 1, analysisRevision: state.analysisRevision + 1 }, ticket };
}

export function isGateOperationCurrent<D extends GateLaneDirection>(state: GateLaneState<D>, ticket: GateOperationTicket<D>): boolean {
  return state.pending === ticket && state.lane === ticket.lane && state.ownerEpoch === ticket.ownerEpoch;
}

export function finishGateLaneOperation<D extends GateLaneDirection>(
  state: GateLaneState<D>, ticket: GateOperationTicket<D>, feedback: GateLaneFeedback | null,
): GateLaneState<D> {
  if (!isGateOperationCurrent(state, ticket)) {
    const retired = state.retired.filter(lock => lock.key !== ticket.key);
    return retired.length === state.retired.length ? state : { ...state, retired };
  }
  return { ...state, pending: null, feedback, cameraRevision: state.cameraRevision + 1,
    analysisRevision: state.analysisRevision + 1 };
}

export function isGateCorrelationPending(state: GateLaneState<GateLaneDirection>, correlation: string): boolean {
  return state.pending?.correlation === correlation || state.retired.some(lock => lock.correlation === correlation);
}

export function gateCameraTicket(state: GateLaneState<GateLaneDirection>): GateCameraTicket {
  return { instance: state.instance, lane: state.lane, ownerEpoch: state.ownerEpoch, cameraRevision: state.cameraRevision };
}
export function isGateCameraCurrent(state: GateLaneState<GateLaneDirection>, ticket: GateCameraTicket): boolean {
  return !state.pending && state.instance === ticket.instance && state.lane === ticket.lane && state.ownerEpoch === ticket.ownerEpoch &&
    state.cameraRevision === ticket.cameraRevision;
}
export function gateAnalysisTicket(state: GateLaneState<GateLaneDirection>): GateAnalysisTicket {
  return { ...gateCameraTicket(state), analysisRevision: state.analysisRevision };
}
export function isGateAnalysisCurrent(state: GateLaneState<GateLaneDirection>, ticket: GateAnalysisTicket): boolean {
  return isGateCameraCurrent(state, ticket) && state.analysisRevision === ticket.analysisRevision;
}
export function invalidateGateCamera<D extends GateLaneDirection>(state: GateLaneState<D>): GateLaneState<D> {
  return { ...state, cameraRevision: state.cameraRevision + 1, analysisRevision: state.analysisRevision + 1 };
}

export function updateGateBarrier<D extends GateLaneDirection>(
  state: GateLaneState<D>, barrier: GateBarrierState,
): { state: GateLaneState<D>; ticket: GateBarrierTicket } {
  const next = { ...state, barrier, barrierRevision: state.barrierRevision + 1 };
  return { state: next, ticket: { instance: next.instance, lane: next.lane, ownerEpoch: next.ownerEpoch, barrierRevision: next.barrierRevision } };
}
/** A timer for a previous vehicle cannot lower a newer barrier or another lane. */
export function closeGateBarrier<D extends GateLaneDirection>(
  state: GateLaneState<D>, ticket: GateBarrierTicket,
): GateLaneState<D> {
  if (state.instance !== ticket.instance || state.lane !== ticket.lane || state.ownerEpoch !== ticket.ownerEpoch || state.barrierRevision !== ticket.barrierRevision) return state;
  return updateGateBarrier(state, "CLOSED").state;
}

/** Mount only one physical scanner, keyed by this lease. Never one per lane. */
export interface GateCameraLease { readonly lane: GateLaneDirection | null; readonly revision: number }
export function switchGateCamera(lease: GateCameraLease, lane: GateCameraLease["lane"]): GateCameraLease {
  return lease.lane === lane ? lease : { lane, revision: lease.revision + 1 };
}
export function isGateCameraLeaseCurrent(current: GateCameraLease, captured: GateCameraLease): boolean {
  return captured.lane !== null && current === captured;
}
