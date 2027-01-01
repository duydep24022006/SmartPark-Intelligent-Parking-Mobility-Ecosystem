import assert from "node:assert/strict";
import test from "node:test";
import { readSessionFee } from "./session-pricing.ts";

test("legacy and finalized safe integer fees preserve intentional zero", () => {
  for (const pricing of [undefined, "LEGACY", "FINALIZED"]) {
    assert.deepEqual(readSessionFee(0, pricing), {kind: "known", amount: 0});
    assert.deepEqual(readSessionFee(12345, pricing), {kind: "known", amount: 12345});
  }
});

test("pending overrides numeric values; malformed or unknown fee never becomes payable zero", () => {
  for (const raw of [null, 0, 12345, "0"]) assert.equal(readSessionFee(raw, "PENDING_CALCULATION").kind, "pending");
  for (const raw of [null, undefined, "0", -1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER+1]) {
    assert.deepEqual(readSessionFee(raw, "FINALIZED"), {kind: "unconfirmed", amount: null, label: "Chưa xác nhận phí"});
  }
  for (const status of [null, "UNKNOWN", false]) assert.equal(readSessionFee(0, status).kind, "unconfirmed");
});

test("only the latest successful dashboard permits a confirmed payable fee", () => {
  for (const readiness of ["idle", "loading", "error"]) {
    for (const status of [undefined, "LEGACY", "FINALIZED", "PENDING_CALCULATION"]) {
      assert.equal(readSessionFee(0, status, readiness).kind, "unconfirmed");
      assert.equal(readSessionFee(12345, status, readiness).amount, null);
    }
  }
  assert.deepEqual(readSessionFee(0, "FINALIZED", "ready"), {kind: "known", amount: 0});
});
