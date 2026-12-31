// Exact route contract with synthetic upstream payloads; never contacts a model or auth service.
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const { NextRequest } = require("next/server");
const file = fileURLToPath(new URL("../../../app/api/alpr/route.ts", import.meta.url));
const compiledModule = { exports: {} };
const previous = process.env.SMARTPARK_ALPR_URL;
const previousBackend = process.env.SMARTPARK_API_URL;
process.env.SMARTPARK_API_URL = "http://127.0.0.1:8";
process.env.SMARTPARK_ALPR_URL = "http://127.0.0.1:9";
try {
  new Function("require", "module", "exports", ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText)(name => name === "@/features/parking/types/gate-workspace" ? require("../types/gate-workspace.ts") : require(name), compiledModule, compiledModule.exports);
} finally {
  if (previous === undefined) delete process.env.SMARTPARK_ALPR_URL;
  else process.env.SMARTPARK_ALPR_URL = previous;
  if (previousBackend === undefined) delete process.env.SMARTPARK_API_URL;
  else process.env.SMARTPARK_API_URL = previousBackend;
}
const { POST } = compiledModule.exports;
const image = "data:image/png;base64,c3ludGhldGlj";
const annotatedImage = "data:image/jpeg;base64,c3ludGhldGlj";
const authorized = { authorization: "Bearer synthetic.fixture.token", "content-type": "application/json", "sec-fetch-site": "same-origin" };
const lotId = "11000000-0000-4000-8000-000000000001";
const workspace = { lotId, actorRoles: ["GUARD"], operatingMode: "AUTOMATED", configVersion: 1,
  enabledCapabilities: ["ALPR", "PHOTO_CAPTURE"], allowedActions: [] };
async function call(upstream, { status = 200, headers = authorized, body = { image, lotId, role: "GUARD" }, expectUpstream = true,
  expectBackend = expectUpstream, backendStatus = 200, backendBody = workspace, backendError = false } = {}) {
  const originalFetch = global.fetch;
  let calls = 0, backendCalls = 0;
  global.fetch = async (target, init) => {
    if (target === `http://127.0.0.1:8/api/v1/partner/lots/${lotId}/workspace`) {
      backendCalls++;
      assert.equal(init.method, "GET");
      assert.deepEqual(init.headers, { authorization: authorized.authorization });
      assert.equal(init.cache, "no-store");
      assert.equal(init.redirect, "error");
      assert.ok(init.signal instanceof AbortSignal);
      if (backendError) throw new Error("Synthetic authority failure");
      return { ok: backendStatus >= 200 && backendStatus < 300, status: backendStatus, json: async () => backendBody };
    }
    calls++;
    assert.equal(target, "http://127.0.0.1:9/api/v1/alpr/recognize");
    assert.equal(init.method, "POST");
    assert.deepEqual(JSON.parse(init.body), { image });
    assert.equal(init.cache, "no-store");
    assert.equal(init.redirect, "error");
    assert.deepEqual(init.headers, { "content-type": "application/json" });
    return { ok: status >= 200 && status < 300, status, json: async () => upstream };
  };
  try {
    const response = await POST(new NextRequest("http://localhost/api/alpr", {
      method: "POST", headers, body: JSON.stringify(body),
    }));
    assert.equal(calls, expectUpstream ? 1 : 0);
    assert.equal(backendCalls, expectBackend ? 1 : 0);
    assert.equal(response.headers.get("cache-control"), "no-store");
    return { status: response.status, body: await response.json() };
  } finally {
    global.fetch = originalFetch;
  }
}
function assertNoSuggestion(result) {
  assert.equal(result.status, 200);
  assert.equal(result.body.detected, false);
  assert.equal(result.body.plate, null);
  assert.equal(result.body.confidence, null);
}
test("valid low percent-confidence suggestion, raw/annotated evidence and compact syntax relay unchanged", async () => {
  for (const [plate, confidence] of [["00A1-123.45", 12], ["00B12345", .1], ["00AB-1234", 100]]) {
    const result = await call({ detected: true, plate, confidence, rawPlate: "synthetic-raw", elapsedMs: 8, annotatedImage });
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, { detected: true, plate, confidence, rawPlate: "synthetic-raw", elapsedMs: 8, annotatedImage });
  }
});
test("only literal true permits an OCR suggestion; retain source annotation for manual fallback", async () => {
  for (const detected of ["false", "true", 1, 0, false, null, undefined]) {
    const result = await call({ detected, plate: "00A1-123.45", confidence: 99, rawPlate: "synthetic-raw", annotatedImage });
    assertNoSuggestion(result);
    assert.equal(result.body.rawPlate, "synthetic-raw");
    assert.equal(result.body.annotatedImage, annotatedImage);
  }
});
test("missing, zero, wrong-type and out-of-range OCR percent scores never become suggestions", async () => {
  for (const confidence of [undefined, null, 0, -1, 101, NaN, Infinity, -Infinity, "99", true, {}, [99]]) {
    const result = await call({ detected: true, plate: "00A1-123.45", rawPlate: "00A112345", confidence, annotatedImage });
    assertNoSuggestion(result);
    assert.equal(result.body.rawPlate, "00A112345");
    assert.equal(result.body.annotatedImage, annotatedImage);
  }
});
test("malformed upstream plate is rejected without deleting or repairing characters", async () => {
  for (const plate of ["PARKING1234", "00A1@12345", "00A1_12345", "００A1-12345", "00a1-12345",
    " 00A1-12345", "00A1-12345\n", "OOA1-12345", "00A1--12345", "00A1-12345 EXTRA", "", null, ["00A1-12345"]]) {
    const result = await call({ detected: true, plate, confidence: 99, rawPlate: typeof plate === "string" ? plate : undefined, annotatedImage });
    assertNoSuggestion(result);
    assert.equal(result.body.annotatedImage, annotatedImage);
  }
});
test("non-object upstream success response, ordinary no-detection and failed upstream remain manual", async () => {
  for (const payload of [null, [], "OCR", { detected: false, plate: null, confidence: 0 }]) {
    assertNoSuggestion(await call(payload));
  }
  const failed = await call({ detected: true, plate: "00A1-12345", confidence: 99 }, { status: 503 });
  assert.equal(failed.status, 503);
  assert.equal(failed.body.detected, false);
  assert.ok(!failed.body.plate);
});
test("existing auth, cross-site and invalid image gates do not contact upstream", async () => {
  for (const [options, status] of [
    [{ headers: { "content-type": "application/json" } }, 401],
    [{ headers: { ...authorized, "sec-fetch-site": "cross-site" } }, 403],
    [{ body: { image: "not-an-image" } }, 422],
  ]) {
    const result = await call({}, { ...options, expectUpstream: false });
    assert.equal(result.status, status);
    assert.equal(result.body.detected, false);
  }
});

test("cookie shape, missing lot and arbitrary role never reach backend or OCR", async () => {
  for (const [options, status] of [
    [{ headers: { cookie: "sp_refresh_partner=synthetic-cookie-only", "content-type": "application/json" } }, 401],
    [{ body: { image } }, 400],
    [{ body: { image, lotId: "../other", role: "GUARD" } }, 400],
    [{ body: { image, lotId, role: "SYS_ADMIN" } }, 400],
  ]) assert.equal((await call({}, { ...options, expectUpstream: false })).status, status);
});
test("backend denial, timeout, redirect, malformed scope and disabled caps never reach OCR", async () => {
  for (const [options, status] of [
    [{ backendStatus: 401 }, 401], [{ backendStatus: 403 }, 403], [{ backendStatus: 404 }, 403], [{ backendStatus: 503 }, 503],
    [{ backendError: true }, 503], [{ backendStatus: 302 }, 503], [{ backendBody: null }, 503],
    [{ backendBody: { ...workspace, lotId: "11000000-0000-4000-8000-000000000002" } }, 503],
    [{ backendBody: { ...workspace, actorRoles: ["DRIVER"] } }, 503],
    [{ backendBody: { ...workspace, enabledCapabilities: ["PHOTO_CAPTURE"] } }, 403],
    [{ backendBody: { ...workspace, enabledCapabilities: ["ALPR"] } }, 403],
  ]) {
    const result = await call({}, { ...options, expectBackend: true, expectUpstream: false });
    assert.equal(result.status, status); assert.equal(result.body.detected, false);
  }
});
