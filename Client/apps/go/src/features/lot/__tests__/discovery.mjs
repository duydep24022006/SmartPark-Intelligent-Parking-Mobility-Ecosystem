// Run with Playwright installed alongside this script and Go on loopback port 3394.
import { chromium } from "playwright";
import assert from "node:assert/strict";
const origin = "http://127.0.0.1:3394";
const lots = [[0,8],[4,0],[2,7],[0,0],[1,2]].map(([carAvailable,motorbikeAvailable], i) => ({
  id: "lot-"+i, name: "Bãi "+i, address: "Khu "+i, lotType: i===1 ? "OFFICE" : "PUBLIC",
  latitude: 10 + i * .02, longitude: 106 + (i%2)*.04, capacity: 20,
  carCapacity: 10, motorbikeCapacity: 10, carAvailable, motorbikeAvailable,
  available: carAvailable + motorbikeAvailable, present: 20-carAvailable-motorbikeAvailable, held: 0,
}));

async function check(browser, width, height) {
  const page = await browser.newPage({ viewport: {width,height}, isMobile: true, hasTouch: true });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.name));
  let status = 200, data = lots;
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.endsWith("/public/lots")) return route.fulfill({status,json:data});
    if (url.pathname.startsWith("/api/")) return route.fulfill({status:401,json:{}});
    return route.continue();
  });
  await page.addInitScript(() => {
    window.requests = 0;
    Object.defineProperty(navigator,"geolocation",{value:{getCurrentPosition(ok,fail) {
      if (++window.requests === 2) ok({coords:{latitude:10.080123,longitude:106.000123}});
      else fail({code:1});
    }}});
  });
  await page.goto(origin+"/discover",{waitUntil:"domcontentloaded",timeout:60000});
  const cards = page.locator("article"), pins = page.locator(".parking-point");
  const directions = page.locator('a[href*="destination="]');
  async function results(ids) {
    await page.waitForFunction(n => document.querySelectorAll(".parking-point").length === n,ids.length);
    assert.deepEqual(await cards.locator("h2").allTextContents(),ids.map(i=>lots[i].name));
    assert.equal(await pins.count(),ids.length);
    for (const i of ids) assert.equal(await page.locator('.parking-point[title^="Bãi '+i+'"]').count(),1);
  }
  await results([0,1,2,3,4]);
  assert.equal(await page.evaluate(()=>window.requests),0);
  for (const lot of lots) {
    const card = cards.filter({hasText:lot.name});
    const href = "https://www.google.com/maps/dir/?api=1&destination="+encodeURIComponent(lot.latitude+","+lot.longitude);
    assert.equal(await card.locator("a[target]").getAttribute("href"),href);
    assert.equal(await card.locator('a[href="/booking?lotId='+lot.id+'"]').count(),1);
    await page.locator('.parking-point[title^="'+lot.name+'"]').click();
    await page.locator('a[href="'+href+'"]').nth(1).waitFor();
    assert.equal(await directions.first().getAttribute("href"),href);
    assert.equal(await card.locator("button[aria-pressed=true]").count(),1);
  }
  for (const lot of lots) {
    const card = cards.filter({hasText:lot.name});
    await card.getByRole("button").press("Space");
    const pin = page.locator('.parking-point[title^="'+lot.name+'"]');
    await page.waitForFunction(name => [...document.querySelectorAll(".parking-point")]
      .some(marker => marker.title.startsWith(name) && Number(marker.style.zIndex) >= 1000), lot.name);
    assert.equal(await pin.count(),1);
    assert.equal(await directions.first().getAttribute("href"),await card.locator("a[target]").getAttribute("href"));
  }
  const vehicle = page.getByLabel("Chỗ trống theo xe");
  const sort = page.getByLabel("Sắp xếp bãi xe");
  await vehicle.selectOption("car");
  await results([1,2,4]);
  await cards.first().getByRole("button").press("Enter");
  assert.equal(await directions.first().getAttribute("href"),await cards.first().locator("a[target]").getAttribute("href"));
  await vehicle.selectOption("motorbike");
  await results([0,2,4]);
  await vehicle.selectOption("all");
  await results([0,1,2,3,4]);
  assert.equal(await directions.count(),5);
  await sort.selectOption("spaces");
  await results([2,0,1,4,3]);
  await vehicle.selectOption("car");
  await results([1,2,4]);
  await page.getByRole("button",{name:"Công cộng"}).click();
  await results([2,4]);
  await page.getByRole("searchbox").fill("Khu 1");
  await page.getByText("Xóa bộ lọc").click();
  await results([2,0,1,4,3]);
  const gps = page.getByText("Gần tôi",{exact:true});
  await gps.click();
  await page.getByText(/Không lấy được vị trí/).waitFor();
  await results([2,0,1,4,3]);
  await gps.click();
  await results([4,2,3,1,0]);
  assert.match(await cards.first().innerText(),/đường thẳng/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
  assert.doesNotMatch(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage])),/10\.080123|106\.000123/);
  await page.evaluate(()=>scrollTo(0,0));
  await page.screenshot({path:process.argv[2]+"/"+width+".png",fullPage:true});
  await sort.selectOption("spaces");
  await results([2,0,1,4,3]);
  await sort.selectOption("nearest");
  await gps.click();
  await results([0,1,2,3,4]);
  assert.equal(await cards.getByText(/đường thẳng/).count(),0);
  status=503;
  await page.reload();
  await page.getByText("Thử lại",{exact:true}).waitFor();
  status=200;
  data=[];
  await page.getByText("Thử lại",{exact:true}).click();
  await page.getByText("Tải lại danh sách").waitFor();
  data=lots;
  await page.getByText("Tải lại danh sách").click();
  await results([0,1,2,3,4]);
  assert.deepEqual(errors,[]);
  console.log(width,height,"PASS 5 markers/cards/routes, filters, sorts, GPS deny/grant/deny, retry");
  await page.close();
}

(async () => {
  const browser = await chromium.launch({channel:"chrome"});
  try {
    for (const size of [[360,800],[390,844],[430,932]]) await check(browser,...size);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
