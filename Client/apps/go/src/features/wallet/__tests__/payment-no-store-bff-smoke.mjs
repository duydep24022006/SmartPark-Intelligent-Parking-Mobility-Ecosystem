// Actual local production Next BFF, disposable upstream. Optional pinned TLS fixture verifies staging perimeter.
import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const app = process.env.PAYMENT_BFF_APP || resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const cert = process.env.PAYMENT_BFF_FIXTURE_PEM;
const pfx = process.env.PAYMENT_BFF_FIXTURE_PFX;
const passphrase = process.env.PAYMENT_BFF_FIXTURE_PASSPHRASE;
assert.ok(!pfx || (cert && passphrase), "TLS fixtures must be complete");
const key = randomBytes(32).toString("hex");
const spoof = randomBytes(32).toString("hex");
const records = [];
const ipnPath = "/api/v1/public/vnpay/ipn";
const returnPath = "/api/v1/public/vnpay/return";
const orderPath = "/api/v1/me/wallet/topups/orders";
const catalogPath = "/api/v1/me/wallet/topups/catalog";
const statusPath = orderPath + "/10000000-0000-4000-8000-000000000001";
const query = "vnp_TxnRef=synthetic%2Btest&vnp_Amount=1000000&vnp_TmnCode=TEST0001&vnp_SecureHash=" + "0".repeat(128);
const duplicateQuery = query + "&vnp_Amount=2000000";
const mismatches = [];
let signedHits = 0;
const wait = ms => new Promise(r => setTimeout(r, ms));
const listen = server => new Promise((ok, fail) => { server.once("error", fail); server.listen(0, "127.0.0.1", () => ok(server.address().port)); });
const close = server => new Promise(ok => { server.close(ok); server.closeAllConnections?.(); });
const upstreamHandler = async (req, res) => {
  let body = ""; for await (const chunk of req) body += chunk;
  records.push({ url: req.url, method: req.method, key: req.headers["x-smartpark-staging-key"], auth: req.headers.authorization, cookie: req.headers.cookie, idempotency: req.headers["idempotency-key"], body });
  const target = new URL(req.url, "http://127.0.0.1");
  let status = 200;
  let result = { ok: true };
  if (target.pathname === ipnPath) {
    if (target.searchParams.has("offline")) { status = 503; result = { code: "SYNTHETIC_UNAVAILABLE" }; }
    else if (target.searchParams.getAll("vnp_Amount").length !== 1) result = { RspCode: "97" };
    else result = { RspCode: ++signedHits === 1 ? "00" : "02" };
  }
  if (target.pathname === returnPath) result = { RspCode: "00" };
  const headers = { "Content-Type": "application/json" };
  // Explicitly cover upstream header absent or dangerously cacheable.
  if ([returnPath, orderPath, statusPath].includes(target.pathname)) headers["Cache-Control"] = "public, max-age=600";
  res.writeHead(status, headers); res.end(JSON.stringify(result));
};
const upstream = pfx ? https.createServer({ pfx: fs.readFileSync(pfx), passphrase }, upstreamHandler) : http.createServer(upstreamHandler);
let child;
try {
  const upstreamPort = await listen(upstream);
  const probe = http.createServer(); const nextPort = await listen(probe); await close(probe);
  const origin = `http://127.0.0.1:${nextPort}`;
  const env = { ...process.env, NEXT_TELEMETRY_DISABLED: "1", SMARTPARK_API_URL: `${pfx ? "https" : "http"}://127.0.0.1:${upstreamPort}`, SMARTPARK_STAGING_GATE_ENABLED: pfx ? "true" : "false", SMARTPARK_STAGING_ACCESS_TOKEN: key };
  delete env.NODE_TLS_REJECT_UNAUTHORIZED;
  if (pfx) env.NODE_EXTRA_CA_CERTS = cert;
  child = spawn(process.execPath, [resolve(app, "node_modules/next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", String(nextPort)], { cwd: app, env, windowsHide: true, stdio: "ignore" });
  let ready = false;
  for (let i = 0; i < 100; i++) { try { const r = await fetch(origin + "/topup", { signal: AbortSignal.timeout(1500) }); if (r.ok) { ready = true; break; } } catch {} await wait(200); }
  assert.ok(ready, "local Next ready");
  async function call(path, init = {}, expectedStatus = 200, noStore = true) {
    const hdr = { ...init.headers, "X-SmartPark-Staging-Key": spoof };
    const res = await fetch(origin + "/api/backend" + path, { ...init, headers: hdr });
    assert.equal(res.status, expectedStatus);
    const data = await res.json();
    const value = res.headers.get("cache-control");
    if (noStore && value !== "no-store") mismatches.push({ path: path.split("?")[0], value });
    if (!noStore) assert.notEqual(value, "no-store", "unrelated route policy unchanged");
    assert.equal(res.headers.get("x-smartpark-staging-key"), null);
    assert.ok(!JSON.stringify(data).includes(key));
    return data;
  }
  assert.equal((await call(ipnPath + "?" + query)).RspCode, "00");
  assert.equal((await call(ipnPath + "?" + query)).RspCode, "02");
  assert.equal((await call(ipnPath + "?" + duplicateQuery)).RspCode, "97");
  assert.equal(signedHits, 2, "repeated GET reached origin, not cache");
  assert.equal(records[0].url, ipnPath + "?" + query);
  assert.equal(records[1].url, ipnPath + "?" + query);
  // Next URL parsing may group duplicate names; both values must reach the signature validator.
  const duplicate = new URL(records[2].url, "http://127.0.0.1");
  assert.equal(duplicate.pathname, ipnPath);
  assert.deepEqual(duplicate.searchParams.getAll("vnp_Amount"), ["1000000", "2000000"]);
  assert.equal(duplicate.searchParams.get("vnp_TxnRef"), "synthetic+test");
  assert.equal(duplicate.searchParams.get("vnp_SecureHash"), "0".repeat(128));
  for (const row of records.slice(0, 3)) {
    assert.equal(row.method, "GET"); assert.equal(row.key, pfx ? key : undefined);
    assert.equal(row.auth, undefined); assert.equal(row.cookie, undefined);
  }
  await call(ipnPath + "?offline=1", {}, 503);
  await call(returnPath + "?" + query);
  const authHeaders = { Authorization: "Bearer synthetic-auth", Cookie: "sp_refresh_go=synthetic-refresh" };
  await call(catalogPath, { headers: authHeaders });
  const orderBody = JSON.stringify({ provider: "VNPAY", packageId: "synthetic" });
  await call(orderPath, { method: "POST", headers: { ...authHeaders, "Content-Type": "application/json", "Idempotency-Key": "synthetic-intent" }, body: orderBody });
  await call(statusPath, { headers: authHeaders });
  // Protect the entire exact one-segment status route, including converter aliases or rejected IDs.
  await call(orderPath + "/1-2-3-4-5", { headers: authHeaders });
  await call(orderPath + "/not-a-uuid", { headers: authHeaders });
  await call(statusPath + "/other", {}, 200, false);
  const sent = records.find(row => row.url === orderPath);
  assert.equal(sent.auth, "Bearer synthetic-auth"); assert.equal(sent.cookie, "sp_refresh_token=synthetic-refresh");
  assert.equal(sent.idempotency, "synthetic-intent"); assert.equal(sent.body, orderBody);
  await call("/api/v1/public/lots", {}, 200, false);
  await call("/api/v1/public/vnpay/other", {}, 200, false);
  console.log("Upstream calls", records.length, "payment no-store mismatches", JSON.stringify(mismatches));
  assert.deepEqual(mismatches, [], "every payment response is explicitly no-store");
  console.log(`PASS ${pfx ? "pinned TLS staging" : "loopback"}: repeated callback GET, duplicate query, all five payment routes + errors, unchanged unrelated policy, cookie/auth/idempotency relay, no key leak`);
} finally {
  if (child) { child.kill(); await new Promise(ok => { if (child.exitCode !== null) ok(); else child.once("exit", ok); }); }
  await close(upstream);
}
