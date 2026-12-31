import assert from "node:assert/strict";
import test from "node:test";
import {
  beginGateLaneOperation, closeGateBarrier, createGateLaneState, finishGateLaneOperation,
  gateAnalysisTicket, gateCameraTicket, isGateAnalysisCurrent, isGateCameraCurrent, isGateCameraLeaseCurrent,
  isGateCorrelationPending, isGateOperationCurrent, patchGateLaneForm, reconcileGateLaneOwner, resetGateLaneForm,
  selectGateLaneForm, switchGateCamera, updateGateBarrier,
} from "../types/gate-lane-state.ts";

const entryForm = { plate: "SYN-ENTRY", vehicleType: "Xe máy" };
const exitForm = { plate: "SYN-EXIT", selectedSessionId: "session-exit", qrToken: "synthetic-marker", manualOverride: false, overrideReason: "" };
const emptyExit = { plate: "", selectedSessionId: "", qrToken: "", manualOverride: false, overrideReason: "" };
const success = text => ({ tone: "success", text });
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

test("entry and exit operations can overlap, settle out of order and own immutable payloads independently", async () => {
  let entry = createGateLaneState("ENTRY", "lot-A/operator", entryForm);
  let exit = createGateLaneState("EXIT", "lot-A/operator", exitForm);
  const e = beginGateLaneOperation(entry, "ENTRY", entryForm.plate);
  const x = beginGateLaneOperation(exit, "PAY", exitForm.selectedSessionId);
  entry = e.state; exit = x.state;
  assert(e.ticket && x.ticket);
  assert.equal(beginGateLaneOperation(entry, "ENTRY", "duplicate").ticket, null);
  assert.equal(beginGateLaneOperation(exit, "EXIT", exitForm.selectedSessionId).ticket, null);
  assert.equal(patchGateLaneForm(entry, { plate: "wrong" }), entry);
  assert.equal(patchGateLaneForm(exit, { qrToken: "wrong" }), exit);
  assert.equal(e.ticket.form.plate, "SYN-ENTRY");
  assert.equal(x.ticket.form.qrToken, "synthetic-marker");
  assert.equal(Object.isFrozen(e.ticket.form), true);
  assert.equal(finishGateLaneOperation(entry, x.ticket, success("wrong lane")), entry);
  const entryResponse = deferred(), exitResponse = deferred();
  const entryRun = entryResponse.promise.then(text => { entry = finishGateLaneOperation(entry, e.ticket, success(text)); });
  const exitRun = exitResponse.promise.then(text => { exit = finishGateLaneOperation(exit, x.ticket, success(text)); });
  exitResponse.resolve("exit paid"); await exitRun;
  assert.equal(exit.pending, null); assert.equal(exit.feedback.text, "exit paid");
  assert.equal(entry.pending, e.ticket); assert.equal(entry.feedback, null);
  entryResponse.resolve("entry confirmed"); await entryRun;
  assert.equal(entry.pending, null); assert.equal(entry.feedback.text, "entry confirmed");
  assert.equal(exit.feedback.text, "exit paid");
  assert.equal(entry.form.plate, "SYN-ENTRY"); assert.equal(exit.form.selectedSessionId, "session-exit");
});

test("manual plate revision kills stale OCR, not the current QR capture lease; selection must be explicit", () => {
  let exit = createGateLaneState("EXIT", "owner", exitForm);
  const camera = gateCameraTicket(exit), oldAnalysis = gateAnalysisTicket(exit);
  exit = patchGateLaneForm(exit, { plate: "SYN-MANUAL" });
  assert.equal(isGateAnalysisCurrent(exit, oldAnalysis), false);
  assert.equal(isGateCameraCurrent(exit, camera), true);
  assert.equal(exit.form.qrToken, "synthetic-marker");
  assert.equal(patchGateLaneForm(exit, { selectedSessionId: "foreign" }), exit);
  assert.equal(beginGateLaneOperation(exit, "PAY", "foreign").ticket, null);
  const nextAnalysis = gateAnalysisTicket(exit);
  assert.equal(isGateAnalysisCurrent(exit, nextAnalysis), true);
  exit = selectGateLaneForm(exit, { ...emptyExit, plate: "B", selectedSessionId: "session-B" });
  assert.equal(exit.form.qrToken, "");
  assert.equal(isGateCameraCurrent(exit, camera), false);
  assert.equal(isGateAnalysisCurrent(exit, nextAnalysis), false);
});

test("changing owner/lot A -> B -> A expires old pending result and cannot clear a new operation", () => {
  let exit = createGateLaneState("EXIT", "A", exitForm);
  const old = beginGateLaneOperation(exit, "EXIT", exitForm.selectedSessionId);
  exit = reconcileGateLaneOwner(old.state, "B", emptyExit);
  assert.equal(exit.form.selectedSessionId, ""); assert.equal(exit.pending, null);
  exit = reconcileGateLaneOwner(exit, "A", emptyExit);
  exit = selectGateLaneForm(exit, exitForm);
  assert.equal(isGateCorrelationPending(exit, exitForm.selectedSessionId), true);
  assert.equal(beginGateLaneOperation(exit, "EXIT", exitForm.selectedSessionId).ticket, null, "no duplicate old correlation");
  assert.deepEqual(Object.keys(exit.retired[0]).sort(), ["correlation", "key"]);
  const formB = { ...exitForm, plate: "B", selectedSessionId: "session-B", qrToken: "marker-B" };
  exit = selectGateLaneForm(exit, formB);
  const next = beginGateLaneOperation(exit, "EXIT", formB.selectedSessionId);
  exit = next.state;
  assert.equal(isGateOperationCurrent(exit, old.ticket), false);
  exit = finishGateLaneOperation(exit, old.ticket, success("late A"));
  assert.equal(exit.retired.length, 0); assert.equal(exit.feedback, null);
  assert.equal(exit.pending, next.ticket);
  exit = finishGateLaneOperation(exit, next.ticket, success("new B"));
  assert.equal(exit.feedback.text, "new B");
  exit = selectGateLaneForm(exit, exitForm);
  assert(beginGateLaneOperation(exit, "EXIT", exitForm.selectedSessionId).ticket, "only settled old lock may clear");
});

test("confirmed server removal clears only visible selected form, preserving correlated commit ticket", () => {
  let exit = createGateLaneState("EXIT", "owner", exitForm);
  const op = beginGateLaneOperation(exit, "EXIT", exitForm.selectedSessionId);
  exit = resetGateLaneForm(op.state, emptyExit);
  assert.equal(exit.form.selectedSessionId, ""); assert.equal(exit.pending, op.ticket);
  assert.equal(op.ticket.form.plate, "SYN-EXIT");
  assert.equal(op.ticket.form.qrToken, "synthetic-marker");
  exit = finishGateLaneOperation(exit, op.ticket, success("confirmed exit"));
  assert.equal(exit.pending, null); assert.equal(exit.feedback.text, "confirmed exit");
});

test("one camera lease: switching entry -> exit -> entry never revives old callbacks or changes lane form", () => {
  const entry = createGateLaneState("ENTRY", "owner", entryForm);
  const exit = createGateLaneState("EXIT", "owner", exitForm);
  let lease = switchGateCamera({ lane: null, revision: 0 }, "ENTRY");
  const old = lease;
  lease = switchGateCamera(lease, "EXIT"); const x = lease;
  assert.equal(isGateCameraLeaseCurrent(lease, old), false);
  assert.equal(isGateCameraLeaseCurrent(lease, x), true);
  lease = switchGateCamera(lease, "ENTRY");
  assert.equal(isGateCameraLeaseCurrent(lease, old), false);
  assert.equal(isGateCameraLeaseCurrent(lease, x), false);
  assert.equal(isGateCameraLeaseCurrent(lease, lease), true);
  lease = switchGateCamera(lease, null);
  assert.equal(isGateCameraLeaseCurrent(lease, lease), false);
  assert.deepEqual(entry.form, entryForm); assert.deepEqual(exit.form, exitForm);
});

test("barrier timers belong to their own lane and vehicle generation, not the currently viewed camera", () => {
  let entry = createGateLaneState("ENTRY", "owner", entryForm);
  let exit = createGateLaneState("EXIT", "owner", exitForm);
  const first = updateGateBarrier(entry, "OPEN"); entry = first.state;
  const x = updateGateBarrier(exit, "OPEN"); exit = x.state;
  assert.equal(closeGateBarrier(exit, first.ticket), exit);
  const second = updateGateBarrier(entry, "OPEN"); entry = second.state;
  assert.equal(closeGateBarrier(entry, first.ticket), entry);
  entry = closeGateBarrier(entry, second.ticket);
  assert.equal(entry.barrier, "CLOSED"); assert.equal(exit.barrier, "OPEN");
  exit = reconcileGateLaneOwner(exit, "different owner", emptyExit);
  assert.equal(closeGateBarrier(exit, x.ticket), exit);
  assert.equal(exit.barrier, "CLOSED");
});
