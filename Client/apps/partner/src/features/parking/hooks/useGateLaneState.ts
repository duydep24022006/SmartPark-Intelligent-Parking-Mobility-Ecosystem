"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  beginGateLaneOperation, closeGateBarrier, createGateLaneState, finishGateLaneOperation,
  gateAnalysisTicket, gateCameraTicket, invalidateGateCamera, isGateAnalysisCurrent, isGateCameraCurrent, isGateCameraLeaseCurrent,
  isGateCorrelationPending, isGateOperationCurrent, patchGateLaneForm, reconcileGateLaneOwner, resetGateLaneForm,
  selectGateLaneForm, switchGateCamera, updateGateBarrier,
  type GateAnalysisTicket, type GateBarrierState, type GateBarrierTicket, type GateCameraLease, type GateCameraTicket,
  type GateLaneDirection, type GateLaneFeedback, type GateLaneForm, type GateLaneFormPatch, type GateLaneOperation,
  type GateLaneState, type GateOperationTicket,
} from "../types/gate-lane-state";

/** One hook instance per lane, and one camera-owner hook per physical station. */
export function useGateLaneState<D extends GateLaneDirection>(
  lane: D, ownerKey: string, initialForm: GateLaneForm<D>,
) {
  const initial = useRef(initialForm);
  initial.current = initialForm;
  const [state, setState] = useState(() => createGateLaneState(lane, ownerKey, initialForm));
  const live = useRef(state);
  const mounted = useRef(true);
  // Hide prior owner data in the same render and invalidate old asynchronous tickets immediately.
  let visible = state;
  if (live.current.ownerKey !== ownerKey) {
    visible = reconcileGateLaneOwner(live.current, ownerKey, initial.current);
    live.current = visible;
    setState(visible);
  }
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const replace = useCallback((next: GateLaneState<D>) => {
    if (!mounted.current || next === live.current) return false;
    live.current = next; setState(next); return true;
  }, []);
  const patchForm = useCallback((patch: GateLaneFormPatch<D>) => replace(patchGateLaneForm(live.current, patch)), [replace]);
  const selectForm = useCallback((form: GateLaneForm<D>, barrier?: GateBarrierState) =>
    replace(selectGateLaneForm(live.current, form, barrier)), [replace]);
  const resetForm = useCallback(() => replace(resetGateLaneForm(live.current, initial.current)), [replace]);
  const setFeedback = useCallback((feedback: GateLaneFeedback | null) => replace({ ...live.current, feedback }), [replace]);
  const invalidateCamera = useCallback(() => replace(invalidateGateCamera(live.current)), [replace]);
  const isBusy = useCallback(() => live.current.pending !== null, []);
  const beginOperation = useCallback((kind: GateLaneOperation<D>, correlation: string) => {
    if (!mounted.current) return null;
    const next = beginGateLaneOperation(live.current, kind, correlation);
    if (!next.ticket || !replace(next.state)) return null;
    return next.ticket;
  }, [replace]);
  const isCurrentOperation = useCallback((ticket: GateOperationTicket<D>) =>
    mounted.current && isGateOperationCurrent(live.current, ticket), []);
  const finishOperation = useCallback((ticket: GateOperationTicket<D>, feedback: GateLaneFeedback | null) => {
    const current = mounted.current && isGateOperationCurrent(live.current, ticket);
    replace(finishGateLaneOperation(live.current, ticket, feedback));
    return current;
  }, [replace]);
  const isCorrelationPending = useCallback((correlation: string) => isGateCorrelationPending(live.current, correlation), []);
  const canUseCamera = useCallback((ticket: GateCameraTicket) =>
    mounted.current && isGateCameraCurrent(live.current, ticket), []);
  const canUseAnalysis = useCallback((ticket: GateAnalysisTicket) =>
    mounted.current && isGateAnalysisCurrent(live.current, ticket), []);
  const setBarrier = useCallback((barrier: GateBarrierState) => {
    const next = updateGateBarrier(live.current, barrier);
    return replace(next.state) ? next.ticket : null;
  }, [replace]);
  const closeBarrier = useCallback((ticket: GateBarrierTicket) => replace(closeGateBarrier(live.current, ticket)), [replace]);

  return { state: visible, cameraTicket: gateCameraTicket(visible), analysisTicket: gateAnalysisTicket(visible), patchForm, selectForm, resetForm, setFeedback,
    invalidateCamera, isBusy, beginOperation, isCurrentOperation, finishOperation, isCorrelationPending, canUseCamera, canUseAnalysis, setBarrier, closeBarrier };
}

/** Stamp callbacks with the captured lease; switching A -> B -> A does not revive A's old callbacks. */
export function useGateCameraOwner(initialLane: GateLaneDirection | null = null) {
  const [lease, setLease] = useState<GateCameraLease>({ lane: initialLane, revision: 0 });
  const live = useRef(lease);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const claim = useCallback((lane: GateLaneDirection | null) => {
    const next = switchGateCamera(live.current, lane);
    if (mounted.current && next !== live.current) { live.current = next; setLease(next); }
    return next;
  }, []);
  const isCurrent = useCallback((captured: GateCameraLease) => mounted.current && isGateCameraLeaseCurrent(live.current, captured), []);
  return { lease, claim, isCurrent };
}
