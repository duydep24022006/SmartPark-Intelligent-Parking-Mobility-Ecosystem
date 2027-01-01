// SRS FR-M2-05/06, U07. Run against a built local Go app; Playwright/Chromium required.
// node discovery-progressive.mjs [progressive|accent|all] [screenshot-dir]
// All HTTP fixtures (including auth and map tiles) are synthetic, no live provider requests.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const origin = "http://127.0.0.1:3493";
const mode = process.argv[2] ?? "all";
const screenshots = process.argv[3];
const PAGE_SIZE = 24;
const fixture = Array.from({ length: 100 }, (_, i) => {
  const carAvailable = i % 11, motorbikeAvailable = (i * 3) % 11;
  return {
    id: `synthetic-${i}`, name: `Bãi Tổng hợp ${String(i).padStart(4, "0")}`,
    address: `Khu Đường thử ${String(i).padStart(4, "0")}`, lotType: i % 2 ? "OFFICE" : "PUBLIC",
    latitude: i === 99 ? 21.145 : 20.97 + (i % 10) * .012, longitude: i === 99 ? 105.865 : 105.74 + Math.floor(i / 10) * .012,
    capacity: 20, carCapacity: 10, motorbikeCapacity: 10, carAvailable, motorbikeAvailable,
    available: carAvailable + motorbikeAvailable, present: 20 - carAvailable - motorbikeAvailable, held: 0,
    status: "ACTIVE", partnerName: "Synthetic operator", environment: "OUTDOOR", operatingMode: "MANUAL",
    uiPreset: "STANDARD", configVersion: 1, capabilities: {},
  };
});
const tile = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a98cAAAAASUVORK5CYII=", "base64");
const direction = (lot) => "https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(`${lot.latitude},${lot.longitude}`);

async function setup(browser, width, height) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: width <= 430, hasTouch: width <= 430 });
  let lots = fixture, status = 200;
  const page = await context.newPage(), errors = [], consoleErrors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.setDefaultTimeout(8000);
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === "tile.openstreetmap.org") return route.fulfill({ status: 200, contentType: "image/png", body: tile });
    if (url.hostname === "fonts.googleapis.com") return route.fulfill({ status: 200, contentType: "text/css", body: "" });
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname.endsWith("/public/lots")) return route.fulfill({ status, json: lots });
    if (url.pathname.endsWith("/auth/refresh")) return route.fulfill({ json: { accessToken:'synthetic-fixture-only',tokenType:'Bearer',expiresIn:600,userId:'22000000-0000-4000-8000-000000000001',smartId:'synthetic',fullName:'Synthetic',portal:'GO',roles:[{role:'DRIVER',lotId:null}] } });
    if (url.pathname.endsWith("/me/dashboard")) return route.fulfill({ json: {
      userId:'22000000-0000-4000-8000-000000000001', smartId: "synthetic", fullName: "Synthetic", email: "", phone: null,
      wallet: { walletId: null, mainBalance: 0, bonusBalance: 0, oneTapEnabled: false, creditEnabled: false, creditLimit: 0, creditUsed: 0, creditStatus: "INACTIVE" },
      vehicles: [], sessions: [], reservations: [], transactions: [],
    }});
    if (url.pathname.endsWith("/me/passes")) return route.fulfill({ json: { myPasses: [], availablePlans: [] } });
    if (url.pathname.endsWith("/me/residential")) return route.fulfill({ json: { units: [], bills: [] } });
    if (url.pathname.endsWith("/me/loyalty")) return route.fulfill({ json: { tier: "BASIC", pointsBalance: 0, lifetimePoints: 0, activePromotions: [] } });
    if (url.pathname.endsWith("/me/wallet/limits")) return route.fulfill({ json: { walletId: "synthetic", oneTapLimit: 0, dailyLimit: 0, lowBalanceThreshold: 0, oneTapEnabled: false } });
    return route.fulfill({ json: [] });
  });
  await page.addInitScript(([latitude, longitude]) => {
    let calls = 0;
    Object.defineProperty(navigator, "geolocation", { value: { getCurrentPosition(ok, fail) {
      if (++calls === 2) ok({ coords: { latitude, longitude } }); else fail({ code: 1 });
    }}});
  }, [fixture[42].latitude, fixture[42].longitude]);
  await page.goto(origin + "/discover", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => document.querySelectorAll(".parking-point").length === 100);
  return { context, page, errors, consoleErrors, response: (newStatus, newLots) => { status = newStatus; lots = newLots; } };
}

async function expectResults(page, cards, pins, orderedLots) {
  await page.waitForFunction(([cardCount, pinCount]) =>
    document.querySelectorAll("article").length === cardCount && document.querySelectorAll(".parking-point").length === pinCount, [cards, pins]);
  if (orderedLots) assert.deepEqual(await page.locator("article h2").allTextContents(), orderedLots.map(lot => lot.name));
}

async function progressive(browser, width, height) {
  const { context, page, errors, consoleErrors, response } = await setup(browser, width, height);
  try {
    const cards = page.locator("article"), showMore = page.getByRole("button", { name: /Xem thêm/ });
    const count = (shown, total) => page.getByText(new RegExp(`Hiển thị ${shown}\\s*/\\s*${total} bãi xe`));
    // A real production page with 100 API records must render only the initial list window, not truncate markers.
    assert.equal(await cards.count(), PAGE_SIZE, "initial list window");
    await expectResults(page, PAGE_SIZE, 100, fixture.slice(0, PAGE_SIZE));
    await count(PAGE_SIZE, 100).waitFor();
    const bounds = await showMore.boundingBox();
    assert.ok(bounds && bounds.width >= 44 && bounds.height >= 44, "accessible show more target");
    const last = fixture.at(-1);
    assert.equal(await cards.filter({ hasText: last.name }).count(), 0);
    const marker = page.locator(`.parking-point[title^="${last.name}"]`);
    // Shared Leaflet markers select on click; use a separated synthetic marker for a real pointer click.
    await marker.click();
    await expectResults(page, PAGE_SIZE + 1, 100, [...fixture.slice(0, PAGE_SIZE), last]);
    await count(PAGE_SIZE + 1, 100).waitFor();
    const lastCard = cards.filter({ hasText: last.name });
    assert.equal(await lastCard.getByRole("button", { name: last.name }).getAttribute("aria-pressed"), "true");
    assert.equal(await lastCard.getByRole("link", { name: "Chỉ đường" }).getAttribute("href"), direction(last));
    assert.equal(await lastCard.getByRole("link", { name: "Đặt chỗ giữ suất" }).getAttribute("href"), `/booking?lotId=${last.id}`);
    assert.equal(await page.locator('a[href*="destination="]').first().getAttribute("href"), direction(last));
    if (screenshots && width === 390) {
      fs.mkdirSync(screenshots, { recursive: true }); await lastCard.scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(screenshots, "discover-selected-beyond-window-390.png") });
    }
    await cards.first().locator('button[id^="discover-lot-"]').press("Space");
    await expectResults(page, PAGE_SIZE, 100, fixture.slice(0, PAGE_SIZE));
    assert.equal(await cards.first().locator('button[id^="discover-lot-"]').getAttribute("aria-pressed"), "true");
    await marker.click(); await expectResults(page, PAGE_SIZE + 1, 100, [...fixture.slice(0, PAGE_SIZE), last]);
    await showMore.focus(); await page.keyboard.press("Enter");
    await expectResults(page, PAGE_SIZE * 2 + 1, 100, [...fixture.slice(0, PAGE_SIZE * 2), last]);
    await page.waitForFunction(name => document.activeElement?.textContent === name, fixture[PAGE_SIZE].name);
    await count(PAGE_SIZE * 2 + 1, 100).waitFor();
    if (screenshots && width === 390) await page.screenshot({ path: path.join(screenshots, "discover-keyboard-reveal-390.png") });
    while (await showMore.count()) await showMore.click();
    await expectResults(page, 100, 100, fixture);
    await count(100, 100).waitFor();
    assert.equal(await cards.filter({ hasText: last.name }).count(), 1, "selected card not duplicated after reveal");
    const search = page.getByRole("searchbox"), vehicle = page.getByLabel("Chỗ trống theo xe"), sort = page.getByLabel("Sắp xếp bãi xe");
    await search.fill(last.name);
    await expectResults(page, 1, 1, [last]);
    await search.fill("");
    await expectResults(page, PAGE_SIZE, 100, fixture.slice(0, PAGE_SIZE));
    await sort.selectOption("spaces");
    const sorted = [...fixture].sort((a, b) => b.available - a.available);
    await expectResults(page, PAGE_SIZE, 100, sorted.slice(0, PAGE_SIZE));
    await vehicle.selectOption("car");
    const carSorted = fixture.filter(l => l.carAvailable > 0).sort((a, b) => b.carAvailable - a.carAvailable);
    await expectResults(page, PAGE_SIZE, carSorted.length, carSorted.slice(0, PAGE_SIZE));
    await page.getByRole("button", { name: "Văn phòng" }).click();
    const officeSorted = carSorted.filter(l => l.lotType === "OFFICE");
    await expectResults(page, Math.min(PAGE_SIZE, officeSorted.length), officeSorted.length, officeSorted.slice(0, PAGE_SIZE));
    await search.fill("Không bao giờ có tên này");
    await page.getByText("Không tìm thấy bãi xe phù hợp với bộ lọc hiện tại.").waitFor();
    await expectResults(page, 0, 0, []);
    assert.equal(await showMore.count(), 0);
    await page.getByRole("button", { name: "Xóa bộ lọc" }).click();
    await expectResults(page, PAGE_SIZE, 100, sorted.slice(0, PAGE_SIZE));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    if (width === 390) {
      const gps = page.getByRole("button", { name: "Gần tôi" });
      await gps.click(); await page.getByText(/Không lấy được vị trí/).waitFor();
      await expectResults(page, PAGE_SIZE, 100, sorted.slice(0, PAGE_SIZE));
      await gps.click(); await page.waitForFunction(name => document.querySelector("article h2")?.textContent === name, fixture[42].name);
      await expectResults(page, PAGE_SIZE, 100);
      assert.equal(await sort.inputValue(), "nearest");
      assert.equal(await cards.first().getByRole("link", { name: "Chỉ đường" }).getAttribute("href"), direction(fixture[42]));
      assert.match(await cards.first().innerText(), /đường thẳng/);
      assert.doesNotMatch(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])), /20\.994|105\.788/);
      await gps.click(); await page.getByText(/Không lấy được vị trí/).waitFor();
      await expectResults(page, PAGE_SIZE, 100, fixture.slice(0, PAGE_SIZE));
      assert.equal(await sort.inputValue(), "default");
    }
    if (screenshots && width === 390) {
      fs.mkdirSync(screenshots, { recursive: true }); await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({ path: path.join(screenshots, "discover-390.png") });
      await page.evaluate(() => scrollTo(0, document.querySelector("article").getBoundingClientRect().top + scrollY - 80));
      await page.screenshot({ path: path.join(screenshots, "discover-list-390.png") });
    }
    if (width === 390) {
      response(503, []); await page.reload(); await page.getByRole("button", { name: "Thử lại" }).waitFor();
      await expectResults(page, 0, 0, []); assert.equal(await showMore.count(), 0);
      response(200, []); await page.getByRole("button", { name: "Thử lại" }).click();
      await page.getByText("Hiện chưa có bãi xe nào đang hoạt động.").waitFor(); await expectResults(page, 0, 0, []);
      const noCoordinates = { ...fixture[0], latitude: undefined, longitude: undefined };
      response(200, [noCoordinates, ...fixture.slice(1, 10)]);
      await page.getByRole("button", { name: "Tải lại danh sách" }).click();
      await expectResults(page, 10, 9, [noCoordinates, ...fixture.slice(1, 10)]);
      assert.equal(await cards.first().getByRole("link", { name: "Chỉ đường" }).count(), 0);
      await cards.first().getByText("Chưa có tọa độ hợp lệ").waitFor();
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(consoleErrors.filter(text => !text.includes("503 (Service Unavailable)")), []);
    console.log(`PASS progressive ${width}x${height}: complete search/map, limit/reveal/selection/keyboard, filter/sort, no overflow${width===390?", GPS deny/grant/deny, 503/empty/retry/invalid coordinates":""}`);
  } finally { await context.close(); }
}

async function accent(browser) {
  const { context, page, errors, consoleErrors } = await setup(browser, 390, 844);
  try {
    const search = page.getByRole("searchbox"), target = fixture.at(-1);
    // Search and sort operate over all 100 records, including one outside the initial 24.
    for (const query of ["Bai Tong hop 0099", "DUONG THU 0099", "Bãi Tổng hợp 0099"]) {
      await search.fill(query);
      await page.waitForFunction(() => document.querySelectorAll("article").length === 1 || document.body.textContent.includes("Không tìm thấy bãi xe phù hợp"));
      assert.equal(await page.locator("article").count(), 1, `full-result search for ${query}`);
      await expectResults(page, 1, 1, [target]);
      assert.equal(await page.locator("article a[target]").getAttribute("href"), direction(target));
    }
    await search.fill("van phong"); await expectResults(page, PAGE_SIZE, 50, fixture.filter(lot => lot.lotType === "OFFICE").slice(0, PAGE_SIZE));
    assert.deepEqual(errors, []); assert.deepEqual(consoleErrors, []);
    console.log("PASS accent: Vietnamese name/address/type incl. Đ→d across complete dataset; selected directions exact");
  } finally { await context.close(); }
}

(async () => {
  const browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: "chrome" }), headless: true });
  try {
    if (mode === "progressive" || mode === "all") {
      for (const [w,h] of [[360,800],[390,844],[430,932],[1024,768],[1280,800],[1440,900],[1920,1080]]) await progressive(browser,w,h);
    }
    if (mode === "accent" || mode === "all") await accent(browser);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
