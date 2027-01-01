// U09/U10: local synthetic production browser test of the immutable session receipt reference.
// No payment, QR, gate, or other real API actions; all external origins blocked.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
const origin = "http://127.0.0.1:3599";
const baseline = process.argv.includes("--baseline");
const screenshotDir = process.env.RECEIPT_SCREENSHOTS;
const A="aaaaaaaa-0000-4000-8000-000000000001", B="bbbbbbbb-0000-4000-8000-000000000002", C="cccccccc-0000-4000-8000-000000000003";
const paidA={id:A,lotId:"lot-A",lotName:"Bãi thử A",plate:"SYN-RECEIPT-A",vehicleType:"CAR",entryAt:"2026-12-31T01:00:00Z",paidAt:"2026-12-31T02:00:00Z",exitAt:null,totalFee:12345,status:"PAID",parkingNote:null};
const completedA={...paidA,status:"COMPLETED",exitAt:"2026-12-31T02:15:00Z"};
const paidB={...paidA,id:B,lotId:"lot-B",lotName:"Bãi thử B",plate:"SYN-RECEIPT-B",totalFee:67890};
const fn=ref=>"/receipt?sessionId="+encodeURIComponent(ref);
let passed=0,failed=0;
async function check(name,fn){
 try {await fn();passed++;console.log("PASS",name);} catch(e){failed++;console.log("RED",name,e.message);}
}
async function open(browser,w,h){
 const context=await browser.newContext({viewport:{width:w,height:h},isMobile:w<=430,hasTouch:w<=430,timezoneId:"UTC"});
 const page=await context.newPage(), pageErrors=[],writes=[],unknown=[],calls=[];
 page.setDefaultTimeout(8000);
 page.on("pageerror",e=>pageErrors.push(e.message));
 const state={sessions:[paidA],dashboardStatus:200,userId:"synthetic-user-A"};
 await page.route("**/*",route=>{
  const req=route.request(),u=new URL(req.url()),p=u.pathname,method=req.method();
  if(u.hostname==="fonts.googleapis.com")return route.fulfill({contentType:"text/css",body:""});
  if(u.origin!==origin)return route.abort();
  if(!p.startsWith("/api/"))return route.continue();
  calls.push(method+" "+p);
  if(p.endsWith("/auth/refresh")&&method==="POST")return route.fulfill({json:{accessToken:'synthetic-only',tokenType:'Bearer',expiresIn:600,userId:state.userId==='synthetic-user-A'?'22000000-0000-4000-8000-000000000001':'22000000-0000-4000-8000-000000000002',smartId:state.userId,fullName:'Synthetic account',portal:'GO',roles:[{role:'DRIVER',lotId:null}]}});
  if(method!=="GET"){writes.push(method+" "+p);return route.fulfill({status:409,json:{}});}
  if(p.endsWith("/public/lots")||p.endsWith("/me/notifications")||p.endsWith("/me/tickets"))return route.fulfill({json:[]});
  if(p.endsWith("/me/dashboard"))return route.fulfill({status:state.dashboardStatus,json:state.dashboardStatus===200 ? {
   userId:state.userId==='synthetic-user-A'?'22000000-0000-4000-8000-000000000001':'22000000-0000-4000-8000-000000000002',smartId:state.userId,fullName:"Synthetic account",email:"",phone:null,
   wallet:{walletId:state.userId==='synthetic-user-A'?'33000000-0000-4000-8000-000000000001':'33000000-0000-4000-8000-000000000002',mainBalance:90000,bonusBalance:1000,oneTapEnabled:false,creditEnabled:false,creditLimit:0,creditUsed:0,creditStatus:"INACTIVE"},
   vehicles:[{id:"car-a",plate:paidA.plate,vehicleType:"CAR",verified:true,theftLocked:false}],
   sessions:state.sessions,reservations:[],transactions:[],
  } : {message:"Synthetic dashboard unavailable"}});
  if(p.endsWith("/me/passes"))return route.fulfill({json:{myPasses:[],availablePlans:[]}});
  if(p.endsWith("/me/residential"))return route.fulfill({json:{units:[],bills:[]}});
  if(p.endsWith("/me/loyalty"))return route.fulfill({json:{tier:"BASIC",pointsBalance:0,lifetimePoints:0,activePromotions:[]}});
  if(p.endsWith("/me/wallet/limits"))return route.fulfill({json:{walletId:state.userId==='synthetic-user-A'?'33000000-0000-4000-8000-000000000001':'33000000-0000-4000-8000-000000000002',oneTapLimit:0,dailyLimit:0,lowBalanceThreshold:0,oneTapEnabled:false}});
  unknown.push(p);return route.fulfill({status:404,json:{}});
 });
 async function goto(relative){
   const res=page.waitForResponse(r=>r.url().includes("/me/dashboard"));
   await page.goto(origin+relative,{waitUntil:"domcontentloaded"});
   await res;
   await page.waitForLoadState("networkidle");
 }
 async function refresh(name){
   const res=page.waitForResponse(r=>r.url().includes("/me/dashboard"));
   await page.getByRole("button",{name,exact:true}).click();
   await res;
   await page.waitForLoadState("networkidle");
   // A response/networkidle may precede the React refresh commit on slow workers.
   await page.waitForFunction(label=>[...document.querySelectorAll("button")].some(b=>b.innerText.trim()===label&&!b.disabled),name,{timeout:8000});
 }
 async function body(){return page.locator("body").innerText();}
 async function noActions(){
  assert.equal(await page.getByRole("button",{name:/thanh toán/i}).count(),0);
  assert.equal(await page.getByRole("link",{name:/mở smartpass/i}).count(),0);
  assert.equal(await page.getByRole("radio").count(),0);
 }
 async function noErrors(){
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),true);
  assert.deepEqual(pageErrors,[]);assert.deepEqual(writes,[]);assert.deepEqual(unknown,[]);
 }
 return {context,page,state,goto,refresh,body,noActions,noErrors,calls};
}
async function identityRace(f,w,h){
 const {page,state,goto,refresh,body,noActions,noErrors}=f;
 await goto("/");
 const link=page.getByRole("link",{name:"Xem biên nhận",exact:true});
 await link.waitFor();
 const href=await link.getAttribute("href");
 assert.match(await body(),/SYN-RECEIPT-A/);
 // User captures the receipt link for A; same account now has A completed and B paid.
 state.sessions=[paidB,completedA];await refresh("Làm mới");
 await page.getByText("Bãi thử B",{exact:true}).waitFor();
 await goto(href);
 if(baseline){
  assert.equal(href,"/payment");
  const text=await body();
  assert.match(text,/SYN-RECEIPT-B/);
  assert.doesNotMatch(text,/SYN-RECEIPT-A/);
  console.log("BASELINE RED confirmed: A paid link was /payment; after same-account refresh A completed/B paid, captured link rendered B and not A.");
  await noErrors();return;
 }
 await check(w+"x"+h+" original A link pins full UUID; after B becomes active shows only A",async()=>{
  assert.equal(href,fn(A));
  const text=await body();
  assert.match(text,/SYN-RECEIPT-A/);assert.doesNotMatch(text,/SYN-RECEIPT-B/);
  assert.match(text,new RegExp(A));assert.match(text,/Đã hoàn tất phiên/);
  assert.match(text,/12[.\s]345/);assert.doesNotMatch(text,/67[.\s]890/);
  assert.match(text,/31\/12 02:15/);await noActions();await noErrors();
 });
}
async function verify(browser,w,h){
 const f=await open(browser,w,h),p=w+"x"+h;
 const {page,state,goto,refresh,body,noActions,noErrors}=f;
 try{
  await identityRace(f,w,h);
  if(baseline)return;
  state.sessions=[paidA];await goto("/");
  const paidLink=page.getByRole("link",{name:"Xem biên nhận",exact:true});
  const box=await paidLink.boundingBox();
  await paidLink.click();await page.waitForURL(origin+fn(A));
  await check(p+" PAID is read-only, awaiting exit, recorded fee not payment total",async()=>{
   const text=await body();
   assert.ok(box&&box.height>=44&&box.width>=44);
   assert.match(text,/SYN-RECEIPT-A/);assert.match(text,/Bãi thử A/);assert.match(text,new RegExp(A));
   assert.match(text,/Đã thanh toán • Chờ ra cổng/);assert.doesNotMatch(text,/Đã hoàn tất phiên/);
   assert.match(text,/31\/12 01:00/);assert.match(text,/31\/12 02:00/);assert.match(text,/Phí phiên ghi nhận/);
   assert.match(text,/không phải xác nhận số tiền thực thu/i);assert.match(text,/tối đa 20 phiên/i);assert.match(text,/không phải hóa đơn/i);
   await noActions();await noErrors();
  });
  state.sessions=[paidB,completedA];await refresh("Cập nhật thông tin");
  await check(p+" refresh in place keeps A, now completed; never displays B",async()=>{
   assert.equal(page.url(),origin+fn(A));const text=await body();
   assert.match(text,/Đã hoàn tất phiên/);assert.match(text,/SYN-RECEIPT-A/);assert.doesNotMatch(text,/SYN-RECEIPT-B/);
   await noActions();await noErrors();
  });
  state.dashboardStatus=503;await refresh("Cập nhật thông tin");
  await check(p+" failed refresh shows explicitly last-loaded exact A, no live claim",async()=>{
   const text=await body();assert.match(text,/Dữ liệu đã tải gần nhất/);
   assert.match(text,/chưa xác nhận cập nhật trực tiếp/i);assert.match(text,/SYN-RECEIPT-A/);assert.doesNotMatch(text,/SYN-RECEIPT-B/);
   await noActions();await noErrors();
  });
  state.dashboardStatus=200;state.sessions=[paidB];await refresh("Cập nhật thông tin");
  await check(p+" A removed from current list, unavailable rather than substitute B",async()=>{
   const text=await body();assert.match(text,/Không tìm thấy mã phiên trong dữ liệu đã tải/);
   assert.doesNotMatch(text,/SYN-RECEIPT-A|SYN-RECEIPT-B|67[.\s]890|12[.\s]345/);await noActions();await noErrors();
  });
  state.sessions=[paidB];await goto(fn(C));
  await check(p+" unknown ref no substitution",async()=>{
   const text=await body();assert.match(text,/Không tìm thấy mã phiên trong dữ liệu đã tải/);assert.doesNotMatch(text,/SYN-RECEIPT-B/);await noActions();
  });
  for(const route of ["/receipt",fn("aaaa"),fn(A)+"&sessionId="+B]){
   await goto(route);
   await check(p+" invalid or ambiguous reference "+route,async()=>{
    const text=await body();assert.match(text,/Mã phiên không hợp lệ hoặc còn thiếu/);assert.doesNotMatch(text,/SYN-RECEIPT-B/);await noActions();await noErrors();
   });
  }
  state.sessions=[];await goto(fn(A));
  await check(p+" empty list explicit unavailable",async()=>{assert.match(await body(),/Không tìm thấy mã phiên trong dữ liệu đã tải/);await noActions();});
  state.dashboardStatus=503;await goto(fn(A));
  await check(p+" failed initial dashboard explicit unconfirmed, no fake empty or amount",async()=>{
   const text=await body();assert.match(text,/Chưa xác nhận dữ liệu phiên gửi/);assert.doesNotMatch(text,/Không tìm thấy mã phiên|Phí phiên ghi nhận|SYN-RECEIPT/);await noActions();await noErrors();
  });
  state.dashboardStatus=200;state.sessions=[{...paidA,status:"AWAITING_PAYMENT",paidAt:null},paidB];await goto(fn(A));
  await check(p+" unpaid exact A no receipt, no fee/payment action",async()=>{
   const text=await body();assert.match(text,/Chưa xác nhận biên nhận cho trạng thái phiên này/);
   assert.doesNotMatch(text,/12[.\s]345|67[.\s]890|SYN-RECEIPT-B/);await noActions();await noErrors();
  });
  state.sessions=[{...paidA,status:"UNRECOGNIZED"},paidB];await goto(fn(A));
  await check(p+" unknown exact status no receipt, no alternative",async()=>{assert.match(await body(),/Chưa xác nhận biên nhận cho trạng thái phiên này/);assert.doesNotMatch(await body(),/SYN-RECEIPT-B/);await noActions();});
  state.sessions=[paidA,{...paidA,plate:"CONFLICTING-A"}];await goto(fn(A));
  await check(p+" duplicate matching ID rejected",async()=>{assert.match(await body(),/Không xác định được một phiên duy nhất/);assert.doesNotMatch(await body(),/SYN-RECEIPT-A|CONFLICTING-A/);await noActions();});
  state.sessions=[{...completedA,paidAt:null,totalFee:-1}];await goto(fn(A));
  await check(p+" incomplete record no fabricated payment timestamp/fee",async()=>{
   const text=await body();assert.match(text,/Đã hoàn tất phiên/);assert.match(text,/Chưa xác nhận/);assert.doesNotMatch(text,/0 ₫|-1 ₫|Đã thanh toán • Chờ ra cổng/);await noActions();await noErrors();
  });
  // Explicitly changed account snapshot cannot project A from the previous account.
  state.userId="synthetic-user-B";state.sessions=[paidB];await goto(fn(A));
  await check(p+" other account dashboard does not recover old reference",async()=>{assert.match(await body(),/Không tìm thấy mã phiên trong dữ liệu đã tải/);assert.doesNotMatch(await body(),/SYN-RECEIPT-A|SYN-RECEIPT-B/);await noActions();});
  state.sessions=[{...paidB,status:"AWAITING_PAYMENT",paidAt:null}];await goto("/");
  await check(p+" original unpaid payment route preserved",async()=>{
   const pay=page.getByRole("link",{name:"Thanh toán",exact:true});
   assert.equal(await pay.getAttribute("href"),"/payment");
   await pay.click();await page.waitForURL(origin+"/payment");
   assert.match(await body(),/SYN-RECEIPT-B/);assert.ok(await page.getByRole("button",{name:/Thanh toán .* bằng Ví SmartPark/}).count());await noErrors();
  });
  if(screenshotDir&&w===390){
   state.sessions=[paidA];await goto(fn(A));fs.mkdirSync(screenshotDir,{recursive:true});await page.screenshot({path:path.join(screenshotDir,"receipt-390.png"),fullPage:true});
  }
  await noErrors();
 }finally{await f.context.close();}
}
const browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"}),headless:true});
try{
 for(const [w,h] of baseline?[[390,844]]:[[360,800],[390,844],[430,932],[1024,768],[1440,900]])await verify(browser,w,h);
}finally{await browser.close();}
if(!baseline){console.log(JSON.stringify({checks:passed+failed,passed,failed}));if(failed)process.exitCode=1;}
