// Production Partner Operations, synthetic intercepted requests only.
// The two held payment responses prove UI correlation, not actual financial transactions.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const origin = "http://127.0.0.1:3401";
const lot = "11000000-0000-4000-8000-000000000001", operator = "22000000-0000-4000-8000-000000000001";
const a = "33000000-0000-4000-8000-000000000001", b = "33000000-0000-4000-8000-000000000002";
const make = (id, plate) => ({ id, lotId: lot, plate, vehicleType: "MOTORBIKE", customerName: "Khách tổng hợp",
  smartId: "SYNTH", entryAt: "2026-12-30T09:00:00Z", totalFee: 10000, status: "ACTIVE",
  ticketQrCode: "", theftLocked: false, requiresSmartPassQr: true, exitQrVerified: false, parkingNote: "" });
const rows = [make(a, "DEMO-A01"), make(b, "DEMO-B02")];
const deferred = () => { let release; const promise = new Promise(r => { release = r; }); return { promise, release }; };
const held = new Map([[a, deferred()], [b, deferred()]]);
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
page.setDefaultTimeout(15000);
const writes = [], errors = [], unexpected = [];
let offline = false, refreshes = 0;
page.on("pageerror", e => errors.push(e.message));
try {
  await page.clock.install();
  await page.route("**/*", async route => {
    const q = route.request(), u = new URL(q.url()), p = u.pathname, m = q.method();
    if (u.hostname === "fonts.googleapis.com") return route.fulfill({ contentType: "text/css", body: "" });
    if (u.origin !== origin) return route.abort();
    if (!p.startsWith("/api/")) return route.continue();
    if (p.endsWith("/auth/refresh") && m === "POST") {
      refreshes++;
      return route.fulfill({ status: offline ? 401 : 200, json: offline ? {} :
        { accessToken: "synthetic-" + refreshes, userId: operator, fullName: "Synthetic guard", roles: [{ role: "GUARD", lotId: lot }] } });
    }
    if (m === "POST" && p.endsWith("/pay")) {
      const id = rows.find(row => p.includes("/" + row.id + "/"))?.id;
      if (!id || !held.has(id)) { unexpected.push(m + " " + p); return route.abort(); }
      writes.push({ id, body: q.postDataJSON() });
      await held.get(id).promise;
      const row = rows.find(x => x.id === id);
      row.status = "PAID"; row.exitQrVerified = true;
      try { return await route.fulfill({ json: row }); } catch { return; }
    }
    if (m !== "GET") { unexpected.push(m + " " + p); return route.abort(); }
    let json = [];
    if (p.endsWith("/lots")) json = [{ id: lot, name: "Bãi mẫu", capacity: 100, present: 2, held: 0, available: 98, lotType: "PUBLIC", operatingMode: "MANUAL" }];
    else if (p.endsWith("/sessions")) json = rows;
    else if (p.endsWith("/capabilities")) json = { capabilities: [], configVersion: 1 };
    else if (p.endsWith("/devices")) json = { devices: [] };
    else if (p.endsWith("/finance")) json = {};
    else if (!/\/(residents|services|staff|support)$/.test(p)) { unexpected.push(m + " " + p); return route.abort(); }
    return route.fulfill({ json });
  });
  const dialog = page.getByRole("dialog");
  const row = plate => page.locator("[data-session-row]:visible").filter({ hasText: plate }).first();
  const pay = () => dialog.getByRole("button", { name: /Bước 1/ });
  const plate = () => dialog.getByLabel("1. Biển số quét tại cổng ra *");
  const qr = () => dialog.getByLabel(/2\. Mã QR SmartPass/);
  async function open(expected) {
    await row(expected).getByRole("button", { name: "Xử lý ra cổng" }).click();
    await dialog.getByRole("heading", { name: new RegExp("Xử lý ra cổng.*" + expected) }).waitFor();
  }
  await page.goto(origin + "/operations");
  await open("DEMO-A01");
  await qr().fill("SYNTHETIC-A");
  const sentA = page.waitForRequest(req => req.url().includes(a) && req.url().endsWith("/pay"));
  await pay().click(); await sentA;
  assert.equal(await plate().isDisabled(), true);
  assert.equal(await dialog.getByRole("button", { name: "Đóng chi tiết" }).isDisabled(), true);
  assert.equal(writes.length, 1);
  console.log("PASS A starts once and keeps its immutable selected plate/QR payload");

  offline = true;
  const lost = page.waitForResponse(res => res.url().endsWith("/auth/refresh") && res.status() === 401);
  await page.clock.fastForward(481000); await lost;
  await dialog.waitFor({ state: "hidden" });
  offline = false;
  const restored = page.waitForResponse(res => res.url().endsWith("/auth/refresh") && res.status() === 200);
  await page.clock.fastForward(481000); await restored;
  await row("DEMO-A01").getByRole("button", { name: "Xử lý ra cổng" }).waitFor();
  await open("DEMO-A01");
  await dialog.getByText("Phiên này vẫn đang chờ kết quả thao tác trước. Chưa gửi lại yêu cầu.").waitFor();
  assert.equal(await pay().isDisabled(), true);
  assert.equal(await dialog.getByRole("button", { name: /Bước 2/ }).isDisabled(), true);
  assert.equal(await dialog.getByRole("button", { name: "Đóng chi tiết" }).isDisabled(), false);
  await dialog.getByRole("button", { name: "Đóng chi tiết" }).click();
  console.log("PASS reconnect does not allow duplicate A correlation while old request is unresolved");
  await open("DEMO-B02");
  await qr().fill("SYNTHETIC-B");
  const sentB = page.waitForRequest(req => req.url().includes(b) && req.url().endsWith("/pay"));
  await pay().click(); await sentB;
  assert.equal(await plate().isDisabled(), true);
  assert.deepEqual(writes, [
    { id: a, body: { exitPlate: "DEMO-A01", qrToken: "SYNTHETIC-A" } },
    { id: b, body: { exitPlate: "DEMO-B02", qrToken: "SYNTHETIC-B" } },
  ]);
  console.log("PASS reconnect restores fresh B scope while stale A request remains held");

  const responseA = page.waitForResponse(res => res.url().includes(a) && res.url().endsWith("/pay"));
  held.get(a).release(); await responseA;
  await page.waitForTimeout(300);
  await dialog.getByRole("heading", { name: /Xử lý ra cổng.*DEMO-B02/ }).waitFor();
  assert.equal(await dialog.getByRole("button", { name: "Đóng chi tiết" }).isDisabled(), true);
  assert.equal(await plate().inputValue(), "DEMO-B02");
  assert.equal(await qr().inputValue(), "SYNTHETIC-B");
  assert.equal((await dialog.innerText()).includes("thu phí cho xe DEMO-A01"), false);
  console.log("PASS late A completion cannot clear B busy, mutate B form or show A feedback");

  const responseB = page.waitForResponse(res => res.url().includes(b) && res.url().endsWith("/pay"));
  held.get(b).release(); await responseB;
  await dialog.getByText(/Bước 1 hoàn tất.*DEMO-B02/).waitFor();
  assert.equal(await dialog.getByRole("button", { name: "Đóng chi tiết" }).isDisabled(), false);
  assert.deepEqual(unexpected, []); assert.deepEqual(errors, []); assert.equal(writes.length, 2);
  console.log("PASS current B completes with only B feedback; exactly two synthetic pay writes and no gate/evidence writes");
} finally {
  for (const x of held.values()) x.release();
  await browser.close();
}
