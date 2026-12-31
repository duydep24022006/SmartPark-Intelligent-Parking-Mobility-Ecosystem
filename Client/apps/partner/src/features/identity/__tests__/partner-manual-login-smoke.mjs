// Run against a loopback Partner Next app in development or production, with OTP OFF.
// All auth and business requests are intercepted; no real credentials or external requests.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const origin = process.env.PARTNER_MANUAL_LOGIN_URL ?? "http://127.0.0.1:3593";
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const email = "manual-login-fixture@example.invalid";
const password = randomUUID();
const auth = {
  accessToken: "synthetic-manual-login-token", userId: "synthetic-operator",
  smartId: "SYNTH", fullName: "Nhân sự mẫu",
  roles: [{ role: "OWNER", lotId: "synthetic-lot" }],
};
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
});
const page = await browser.newPage();
page.setDefaultTimeout(20000);
const errors = [], unexpected = [];
let refreshRequests = 0, loginRequests = 0, signedIn = false, manualSubmit = false;
page.on("pageerror", error => errors.push(error.message));
try {
  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const path = url.pathname;
    if (path.endsWith("/auth/refresh") && request.method() === "POST") {
      refreshRequests++;
      return route.fulfill({ status: signedIn ? 200 : 401, json: signedIn ? auth : {} });
    }
    if (path.endsWith("/auth/login") && request.method() === "POST") {
      loginRequests++;
      // Do not print request payloads if an unintended automatic login occurs.
      const body = request.postDataJSON();
      if (!manualSubmit || body.identifier !== email || body.password !== password || body.portal !== "PARTNER") {
        unexpected.push("unexpected credential submission");
        return route.fulfill({ status: 401, json: {} });
      }
      signedIn = true;
      return route.fulfill({ json: auth });
    }
    if (request.method() !== "GET") {
      unexpected.push("unexpected mutation"); return route.abort();
    }
    if (path.endsWith("/partner/lots") || path.endsWith("/public/lots")) {
      return route.fulfill({ json: [{ id:"synthetic-lot",name:"Bãi thử đăng nhập",capacity:100,present:0,held:0,available:100,lotType:"PUBLIC",operatingMode:"MANUAL" }] });
    }
    if (path.endsWith("/devices")) return route.fulfill({ json: { devices: [] } });
    if (path.endsWith("/capabilities")) return route.fulfill({ json: { capabilities: [], configVersion: 1 } });
    if (path.endsWith("/finance")) return route.fulfill({ json: {} });
    if (/\/(sessions|residents|services|staff|support)$/.test(path)) return route.fulfill({ json: [] });
    unexpected.push("unexpected API path"); return route.abort();
  });

  await page.goto(origin + "/operations");
  await page.waitForURL("**/login");
  const loginButton = page.getByRole("button", { name: "Đăng nhập Partner", exact: true });
  await loginButton.waitFor();
  assert(refreshRequests > 0, "attempted refresh first");
  assert.equal(loginRequests, 0, "no implicit credential submission");
  assert.equal(await page.getByLabel("Mật khẩu", { exact: true }).inputValue(), "");
  console.log("PASS unauthenticated protected route requires explicit login and blank password");

  await page.getByLabel("Email / Số điện thoại", { exact: true }).fill(email);
  await page.getByLabel("Mật khẩu", { exact: true }).fill(password);
  manualSubmit = true;
  await loginButton.click();
  await page.waitForURL(origin + "/");
  assert.equal(loginRequests, 1, "one explicit login");
  console.log("PASS manually entered credentials authenticate successfully");

  const previousRefreshCount = refreshRequests;
  await page.goto(origin + "/operations");
  await page.getByText("Chưa có phiên xe tại bãi.", { exact: true }).waitFor();
  assert(refreshRequests > previousRefreshCount);
  assert.equal(loginRequests, 1, "existing refresh session avoids additional login");
  console.log("PASS valid refresh restores existing synthetic session without credentials");
  assert.deepEqual(unexpected, []);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
