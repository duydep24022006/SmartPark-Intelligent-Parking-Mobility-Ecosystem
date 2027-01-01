// Synthetic local browser QA: U18 / FR-M2-06. Run against built Go (port 3598).
// No platform/provider traffic or booking/payment/gate writes; only mock reads
// and the existing synthetic auth-refresh request. CHROMIUM_PATH optional.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";

const origin = "http://127.0.0.1:3598";
const baseline = process.argv.includes("--baseline");
const screenshotDir = process.env.BOOKING_SCREENSHOTS;
const now = Date.now();
const fromNow = (minutes) => new Date(now + minutes * 60_000).toISOString();
const fmt = (iso) => {
  const d = new Date(iso);
  const pad = (x) => String(x).padStart(2, "0");
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth()+1)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};
const lot = (id, extra = {}) => ({
  id, name: "Bãi thử " + id, address: "Địa chỉ thử " + id,
  latitude: 21.1, longitude: 105.8, partnerName: "Synthetic",
  capacity: 20, present: 2, held: 1, available: 17, carCapacity: 10, carAvailable: 8,
  motorbikeCapacity: 10, motorbikeAvailable: 9, status: "ACTIVE", lotType: "PUBLIC", environment: "OUTDOOR",
  operatingMode: "MANUAL", uiPreset: "STANDARD", configVersion: 1, capabilities: {}, ...extra,
});
const lots = [lot("A", {latitude: 21.111, longitude: 105.811}),lot("B"),lot("C", {latitude: null, longitude: null}),lot("D", {latitude: 91, longitude: 105})];
const reservation = (plate, status, lotId, arrivalAt, holdUntil) => ({id: plate, lotId, lotName: "Bãi thử " + lotId, plate, vehicleType: "CAR", arrivalAt, holdUntil, status});
const records = [
  reservation("SYN-CURRENT", "CONFIRMED", "B", fromNow(10), fromNow(81)),
  reservation("SYN-CANCEL", "CANCELLED", "A", fromNow(5), fromNow(40)),
  reservation("SYN-EXPIRED", "EXPIRED", "A", fromNow(-120), fromNow(-60)),
  reservation("SYN-DUE", "CONFIRMED", "A", fromNow(-120), fromNow(-60)),
  reservation("SYN-MALFORMED", "CONFIRMED", "A", "bad-time", "bad-deadline"),
  reservation("SYN-NO-COORD", "CONFIRMED", "C", fromNow(5), fromNow(45)),
  reservation("SYN-NO-LOT", "CONFIRMED", "missing", fromNow(5), fromNow(45)),
  reservation("SYN-INVALID-COORD", "CONFIRMED", "D", fromNow(5), fromNow(45)),
  reservation("SYN-PENDING", "PENDING", "A", fromNow(5), fromNow(45)),
  reservation("SYN-CHECKED-IN", "CHECKED_IN", "A", fromNow(-10), fromNow(20)),
  reservation("SYN-NOSHOW", "NO_SHOW", "A", fromNow(-40), fromNow(-10)),
  reservation("SYN-UNKNOWN", "UNRECOGNIZED", "A", fromNow(5), fromNow(45)),
];
const gaps = [];
let pass = 0;
async function check(label, fn) {
  try { await fn(); pass++; console.log("PASS", label); }
  catch (e) { gaps.push(label); console.log("RED", label, e.message); }
}
async function open(browser, width, height, { dashboardStatus=200, lotsStatus=200, reservations=records } = {}) {
  const context = await browser.newContext({ viewport:{width,height}, isMobile:width<=430, hasTouch:width<=430, timezoneId:"UTC" });
  const page = await context.newPage(), pageErrors = [], writes = [], unknown = [];
  page.setDefaultTimeout(6000);
  page.on("pageerror", e => pageErrors.push(e.message));
  const state = {lotsStatus, dashboardStatus, reservations};
  await page.route("**/*", route => {
    const request = route.request(), u = new URL(request.url());
    if (u.hostname === "fonts.googleapis.com") return route.fulfill({ contentType:"text/css",body:"" });
    if (u.origin !== origin) return route.abort();
    if (!u.pathname.startsWith("/api/")) return route.continue();
    const p = u.pathname, method = request.method();
    if (p.endsWith("/auth/refresh") && method === "POST") return route.fulfill({json:{accessToken:'synthetic-only',tokenType:'Bearer',expiresIn:600,userId:'22000000-0000-4000-8000-000000000001',smartId:'synthetic',fullName:'Synthetic',portal:'GO',roles:[{role:'DRIVER',lotId:null}]}});
    if (method !== "GET") { writes.push(method+" "+p); return route.fulfill({status:409,json:{}}); }
    if (p.endsWith("/public/lots")) return route.fulfill({status:state.lotsStatus,json:state.lotsStatus===200 ? lots : {message:"Synthetic unavailable"}});
    if (p.endsWith("/me/dashboard")) return route.fulfill({status:state.dashboardStatus,json:state.dashboardStatus===200 ? {
      userId:'22000000-0000-4000-8000-000000000001', smartId:"synthetic", fullName:"Synthetic", email:"", phone:null,
      wallet:{walletId:null, mainBalance:0, bonusBalance:0, oneTapEnabled:false, creditEnabled:false, creditLimit:0, creditUsed:0, creditStatus:"INACTIVE"},
      vehicles:[{id:"synthetic-car", plate:"SYN-CURRENT", vehicleType:"CAR", verified:true, theftLocked:false}],
      sessions:[], reservations:state.reservations, transactions:[],
    } : {message:"Synthetic unavailable"}});
    if (p.endsWith("/me/notifications") || p.endsWith("/me/tickets")) return route.fulfill({json:[]});
    if (p.endsWith("/me/passes")) return route.fulfill({json:{myPasses:[],availablePlans:[]}});
    if (p.endsWith("/me/residential")) return route.fulfill({json:{units:[],bills:[]}});
    if (p.endsWith("/me/loyalty")) return route.fulfill({json:{tier:"BASIC",pointsBalance:0,lifetimePoints:0,activePromotions:[]}});
    if (p.endsWith("/me/wallet/limits")) return route.fulfill({json:{walletId:"synthetic",oneTapLimit:0,dailyLimit:0,lowBalanceThreshold:0,oneTapEnabled:false}});
    unknown.push(p); return route.fulfill({status:404,json:{}});
  });
  const response = page.waitForResponse(r=>r.url().includes("/me/dashboard"));
  await page.goto(origin+"/booking?lotId=A",{waitUntil:"domcontentloaded"});
  await response;
  if (dashboardStatus===200 && reservations.length) await page.getByText(reservations[0].plate,{exact:false}).last().waitFor();
  await page.waitForLoadState("networkidle");
  return {context,page,state,pageErrors,writes,unknown};
}

function card(page,plate) { return page.locator("section > div > div").filter({hasText:plate}).filter({hasText:"Hạn giữ suất"}).first(); }
const directionHref = "https://www.google.com/maps/dir/?api=1&destination="+encodeURIComponent("21.1,105.8");
async function verifyCurrent(browser,w,h){
  const {context,page,state,pageErrors,writes,unknown}=await open(browser,w,h);
  const prefix = `${w}x${h}`;
  try {
    const current=card(page,"SYN-CURRENT"), directions=current.getByRole("link",{name:"Chỉ đường đến bãi"});
    await check(prefix+" server timestamps and vehicle",async()=>{
      const content=await current.innerText();
      assert.ok(content.includes("SYN-CURRENT")&&content.includes("Bãi thử B")&&content.includes(fmt(records[0].arrivalAt))&&content.includes(fmt(records[0].holdUntil)));
    });
    await check(prefix+" no hardcoded grace, last-loaded disclaimer",async()=>{
      const body=await page.locator("body").innerText();
      assert.ok(!body.includes("Suất hết hạn 30 phút sau giờ hẹn"));
      assert.match(body,/Dữ liệu đặt chỗ đã tải gần nhất/);
    });
    await check(prefix+" one-tap exact reserved destination, not selected lot",async()=>{
      assert.equal(await directions.count(),1);
      assert.equal(await directions.getAttribute("href"),directionHref);
      assert.equal(await directions.getAttribute("target"),"_blank");
      assert.match(await directions.getAttribute("rel"),/noopener/);
      const box=await directions.boundingBox(); assert.ok(box&&box.height>=44&&box.width>=44);
      await directions.focus(); assert.equal(await directions.evaluate(a=>a===document.activeElement),true);
      assert.match(await current.innerText(),/Địa chỉ thử B/);
    });
    await check(prefix+" status-gated directions, unknown locations",async()=>{
      for(const plate of ["SYN-CANCEL","SYN-EXPIRED","SYN-DUE","SYN-MALFORMED","SYN-NO-COORD","SYN-NO-LOT","SYN-INVALID-COORD","SYN-PENDING","SYN-CHECKED-IN","SYN-NOSHOW","SYN-UNKNOWN"]) assert.equal(await card(page,plate).getByRole("link",{name:"Chỉ đường đến bãi"}).count(),0,plate);
      for(const plate of ["SYN-NO-COORD","SYN-NO-LOT","SYN-INVALID-COORD"]) assert.match(await card(page,plate).innerText(),/Chưa có tọa độ hợp lệ/);
    });
    await check(prefix+" deadline elapsed/unknown/cancelled state",async()=>{
      assert.match(await card(page,"SYN-DUE").innerText(),/Cần cập nhật/);
      assert.match(await card(page,"SYN-MALFORMED").innerText(),/Chưa xác nhận/);
      assert.doesNotMatch(await card(page,"SYN-MALFORMED").innerText(),/bad-time|bad-deadline|NaN/);
      assert.match(await card(page,"SYN-CANCEL").innerText(),/Đã hủy/);
      assert.match(await card(page,"SYN-EXPIRED").innerText(),/Hết hạn/);
      assert.match(await card(page,"SYN-UNKNOWN").innerText(),/Chưa rõ trạng thái/);
    });
    await check(prefix+" no overflow or unhandled errors/write",async()=>{
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),true);
      assert.deepEqual(pageErrors,[]); assert.deepEqual(writes,[]); assert.deepEqual(unknown,[]);
    });
    state.lotsStatus=503; await page.getByRole("button",{name:"Cập nhật chỗ"}).click();
    await page.waitForFunction(()=>document.body.innerText.includes("Không tải được bãi xe."));
    await check(prefix+" failed public lot read hides directions",async()=>{
      assert.equal(await directions.count(),0); assert.match(await current.innerText(),/Chưa xác nhận được vị trí bãi/);
    });
    state.lotsStatus=200; await page.getByRole("button",{name:"Cập nhật chỗ"}).click();
    if (!baseline) await directions.waitFor();
    await check(prefix+" retry restores exact directions",async()=>{ assert.equal(await directions.count(),1); assert.equal(await directions.getAttribute("href"),directionHref); assert.deepEqual(pageErrors,[]);assert.deepEqual(writes,[]);assert.deepEqual(unknown,[]); });
    if (screenshotDir&&w===390) {
      fs.mkdirSync(screenshotDir,{recursive:true}); await current.scrollIntoViewIfNeeded();
      await page.screenshot({path:path.join(screenshotDir,"booking-current-390.png")});
    }
  } finally { await context.close(); }
}
const browser=await chromium.launch({...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"}),headless:true});
try {
  for(const [w,h] of [[360,800],[390,844],[430,932],[1024,768],[1440,900]]) await verifyCurrent(browser,w,h);
  for(const st of [200,503]){
    const {context,page,pageErrors,writes,unknown}=await open(browser,390,844,{dashboardStatus:st,reservations:[]});
    try {
      await check("dashboard "+st+" without reservations is not false empty",async()=>{
        const text=await page.locator("body").innerText();
        assert.doesNotMatch(text,/Bạn chưa có đặt chỗ nào/);
        assert.match(text,st===503?/Chưa xác nhận thông tin đặt chỗ/:/Chưa thấy đặt chỗ trong dữ liệu đã tải/);
        if (st===503) assert.doesNotMatch(text,/Dữ liệu đặt chỗ đã tải gần nhất/);
        else assert.match(text,/Dữ liệu đặt chỗ đã tải gần nhất/);
        assert.deepEqual(pageErrors,[]);assert.deepEqual(writes,[]);assert.deepEqual(unknown,[]);
      });
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
console.log(JSON.stringify({baseline,checks:pass+gaps.length,passed:pass,failed:gaps.length,gaps}));
if(!baseline&&gaps.length) process.exitCode=1;
if(baseline&&!gaps.length) process.exitCode=1;
