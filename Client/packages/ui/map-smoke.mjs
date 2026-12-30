// Run manually against the local synthetic dev portals without a Google key.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.name));
  const go = "http://localhost:3003";
  await page.goto(go + "/discover", { waitUntil: "domcontentloaded" });
  const lots = await (await page.request.get(go + "/api/backend/api/v1/public/lots")).json();
  const pins = page.locator(".parking-point");
  const cards = page.locator("article");
  const directions = page.locator('a[href*="destination="]');
  async function checkCount(count) {
    await page.waitForFunction((n) =>
      ["article", ".parking-point", 'a[href*="destination="]'].every(
        (selector) => document.querySelectorAll(selector).length === n
      ), count);
  }

  assert.equal(lots.length, 5);
  await checkCount(5);
  await page.locator(".leaflet-tile-loaded").first().waitFor();
  await page.locator(".leaflet-control-attribution").getByText("OpenStreetMap").waitFor();
  assert.equal(await page.locator('iframe[src*="maps"]').count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  for (const mode of ["card", "marker"]) {
    for (const lot of lots) {
      const url = "https://www.google.com/maps/dir/?api=1&destination=" +
        encodeURIComponent(lot.latitude + "," + lot.longitude);
      const card = cards.filter({ hasText: lot.name });
      if (mode === "card") {
        assert.equal(await card.locator('a[href*="destination="]').getAttribute("href"), url);
        await card.click({ position: { x: 15, y: 18 } });
      } else {
        await page.locator('.parking-point[title^="' + lot.name + '"]').click();
      }
      await page.locator('a[href="' + url + '"]').nth(1).waitFor();
      assert.equal(await directions.first().getAttribute("href"), url);
      assert.equal(await page.locator('a[href="/booking?lotId=' + lot.id + '"]').count(), 1);
      assert.equal(await pins.count(), 5);
    }
    console.log(mode, lots.length, "destinations OK");
  }
  const search = page.getByPlaceholder(/Tìm bãi xe theo tên/);
  await search.fill("Sunrise");
  await checkCount(1);
  assert.match(await pins.first().getAttribute("title"), /Sunrise/);
  await search.fill("");
  await checkCount(5);
  console.log("Go filter 5 → 1 → 5, real tiles and attribution OK");

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("http://localhost:3001/partners", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /Tiếp nhận hồ sơ Bãi xe mới/ }).click();
  const map = page.locator(".leaflet-container");
  await map.waitFor();
  assert.equal(await pins.count(), 0);
  await map.click({ position: { x: 180, y: 95 } });
  await pins.first().waitFor();
  await directions.first().waitFor();
  assert.deepEqual(errors, []);
  console.log("KYC picker OK, form not submitted");
} finally {
  await browser.close();
}
