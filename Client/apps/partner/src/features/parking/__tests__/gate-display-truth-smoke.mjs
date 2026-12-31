// Synthetic G01→G02 event checks. All requests mocked locally, no real camera/gate/finance actions.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const {chromium}=createRequire(import.meta.url)("playwright");
const QRCode=createRequire(new URL("../../../../../../packages/ui/package.json",import.meta.url))("qrcode");
const origin=process.env.PARTNER_DISPLAY_TEST_URL??"http://127.0.0.1:3401";
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin));
const A="11000000-0000-4000-8000-000000000001",B="11000000-0000-4000-8000-000000000002",C="11000000-0000-4000-8000-000000000099",ACTOR="22000000-0000-4000-8000-000000000001",OTHER="22000000-0000-4000-8000-000000000002",ID="33000000-0000-4000-8000-000000000001";
const active={id:ID,lotId:A,plate:"SYNTH-FALLBACK",vehicleType:"MOTORBIKE",customerName:"Synthetic",smartId:"SYNTH",entryAt:"2026-12-30T09:00:00Z",totalFee:5000,status:"ACTIVE",ticketQrCode:"SYNTH-OLD-TICKET",requiresSmartPassQr:false,exitQrVerified:false,theftLocked:false,parkingNote:""};
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"})});
let passed=0;const failures=[];
async function setup(width,auto=false,opts={}){
 let g02,sender;
 let receiverActor=opts.crossAccount?OTHER:ACTOR, receiverLots=[A,B], receiverToken="synthetic";
 const ctx=await browser.newContext({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500});
 const unexpected=[],writes=[],errors=[];let sessions=[opts.scanQr?{...active,totalFee:opts.zeroDue?0:5000,pricingStatus:"FINALIZED"}:active];
 if(opts.noChannel){await ctx.addInitScript(()=>{Object.defineProperty(window,"BroadcastChannel",{configurable:true,value:undefined});localStorage.setItem("smartpark_gate_live_state",JSON.stringify({plate:"SYNTH-LEGACY-RAW",qrPayload:"SYNTH-LEGACY-QR"}));});}
 await ctx.addInitScript(()=>Object.defineProperty(navigator.mediaDevices,"getUserMedia",{configurable:true,value:()=>{window.__syntheticCamera=true;return Promise.reject(new DOMException("Synthetic denied","NotAllowedError"))}}));
 await ctx.route("**/*",async r=>{
  const req=r.request(),u=new URL(req.url()),p=u.pathname,m=req.method();
  if(u.hostname==="fonts.googleapis.com")return r.fulfill({contentType:"text/css",body:""});
  if(u.origin!==origin)return r.abort();if(!p.startsWith("/api/backend/"))return p.startsWith("/api/")?r.abort():r.continue();
  let json=[];
  if(p.includes("/auth/")){const receiver=req.frame().page()===g02;json={accessToken:receiver?receiverToken:"synthetic",userId:receiver?receiverActor:ACTOR,fullName:"Synthetic",roles:(receiver?receiverLots:[A,B]).map(lotId=>({role:"GUARD",lotId}))};}
  else if(p.endsWith("/lots"))json=[{id:A,name:"Synthetic lot A",address:"Synthetic",capacity:50,present:1,held:0,operatingMode:auto?"AUTOMATED":"MANUAL",lotType:"HOUSEHOLD"},{id:B,name:"Synthetic lot B",address:"Synthetic",capacity:20,present:1,held:0,operatingMode:"MANUAL",lotType:"PUBLIC"}];
  else if(p.endsWith("/workspace"))json={lotId:p.split("/").at(-2),operatingMode:auto?"AUTOMATED":"MANUAL",configVersion:1,actorRoles:["GUARD"],enabledCapabilities:[...(auto?["MANUAL_ENTRY","AUTO_BARRIER"]:["MANUAL_ENTRY"]),...(opts.scanQr?["QR_SCAN"]:[])],allowedActions:["GATE_MANUAL_ENTRY","GATE_MANUAL_EXIT",...(opts.scanQr?["GATE_QR_SCAN"]:[])]};
  else if(p.endsWith("/sessions")&&m==="GET")json=sessions.filter(row=>p.includes(row.lotId));
  else if(p.endsWith("/sessions/entry")&&m==="POST"){writes.push(req.postDataJSON());const s={...active,id:"33000000-0000-4000-8000-"+String(sessions.length+1).padStart(12,"0"),lotId:p.split("/").at(-3),plate:req.postDataJSON().plate,ticketQrCode:"SYNTH-NEW-QR"};sessions.push(s);json=s;}
  else if(m!=="GET"){unexpected.push(m+" "+p);return r.abort();}
  return r.fulfill({json});
 });
 g02=await ctx.newPage();g02.setDefaultTimeout(15000);g02.on("pageerror",e=>errors.push(e.message));await g02.clock.install();await g02.goto(origin+"/gate/display");await g02.getByRole("heading",{name:/Màn hình Hiển thị tại Cổng/}).waitFor();
 sender=await ctx.newPage();
 // Both mocked clocks are independent; align sender to known receiver wall-time
 // with small headroom so this expiry-only test never fabricates a future event.
 if(opts.senderClock)await sender.clock.install({time:(await g02.evaluate(()=>Date.now()))-200});
 sender.setDefaultTimeout(15000);sender.on("pageerror",e=>errors.push(e.message));await sender.goto(origin+"/gate/simulator");await sender.getByText(/Cấu hình đã xác nhận/).waitFor();
 async function enter(plate){await sender.getByLabel("Biển số xe vào *").fill(plate);await sender.getByRole("button",{name:/Ghi nhận Xe Vào Bãi/}).click();await sender.getByText("VÉ LƯỢT ĐIỆN TỬ VỪA PHÁT HÀNH",{exact:true}).waitFor();}
 async function scanExit(){
  await sender.getByRole("button",{name:/Làn Ra/}).click();
  const lane=sender.locator('[data-gate-lane="EXIT"]');
  const select=lane.getByLabel(/Phiên xe đang trong bãi/);await select.locator('option[value="'+ID+'"]').waitFor({state:"attached"});await select.selectOption(ID);
  const png=await QRCode.toBuffer("SYNTH-OLD-TICKET",{type:"png",width:256,margin:3});
  await lane.locator('input[type=file]').setInputFiles({name:"synthetic-ticket.png",mimeType:"image/png",buffer:png});
  await lane.getByText(/Đã đọc mã QR cho phiên đang chọn/).waitFor();return lane;
 }
 async function emit(overrides={},forgedScope){
  const time=await g02.evaluate(()=>Date.now());
  await sender.evaluate(({time,overrides,forgedScope})=>{
   const event={actorId:"22000000-0000-4000-8000-000000000001",actorRole:"GUARD",publisherId:crypto.randomUUID(),updatedAt:new Date(time).toISOString(),lotId:"11000000-0000-4000-8000-000000000001",lotName:"Synthetic lot A",lane:"SYNTH ENTRY",status:"ENTRY_WELCOME",plate:"SYNTH-EVENT",entryTime:"09:00",fee:0,sessionCode:"SYNTH",headline:"BARRIER ĐANG MỞ — MỜI XE DI CHUYỂN",instruction:"Thanh chắn đã mở — Mời quý khách di chuyển",qrPayload:"SYNTH-TEST-QR",barrierOpen:false,...overrides};
   if(overrides.barrierOpen===null)delete event.barrierOpen;
   const ch=new BroadcastChannel("smartpark-gate-live");
   // Mock publisher handshake. For negative cases, offer a valid A scope but
   // send a targeted payload with a different actor/lot/role to prove receiver rechecks.
   const scope={actorId:event.actorId,actorRole:event.actorRole,lotId:event.lotId,...forgedScope};
   ch.onmessage=({data})=>{if(data?.kind==="request"&&data.publisherId===event.publisherId){
     ch.postMessage({kind:"event",receiverId:data.receiverId,event});ch.close();}};
   ch.postMessage({kind:"offer",...scope,publisherId:event.publisherId});setTimeout(()=>ch.close(),2000);
  },{time,overrides,forgedScope});
 }
 async function noUnsafeClaim(){assert.equal(await g02.getByText(/BARRIER ĐANG MỞ|Thanh chắn đã mở|MỜI XE DI CHUYỂN/i).count(),0);}
 return {ctx,g02,sender,enter,scanExit,emit,noUnsafeClaim,unexpected,writes,errors,switchReceiver:(actor,lotIds)=>{receiverActor=actor;receiverLots=lotIds;receiverToken="synthetic-changed";}};
}
async function test(name,width,auto,fn,opts={}){if(process.env.CASE_FILTER&&!name.includes(process.env.CASE_FILTER))return;let t;try{t=await setup(width,auto,opts);await fn(t);await t.noUnsafeClaim();assert.deepEqual(t.unexpected,[]);assert.deepEqual(t.errors,[]);assert(await t.g02.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));assert.equal(await t.g02.evaluate(()=>Boolean(window.__syntheticCamera)),false);console.log("PASS",name);passed++;}catch(e){failures.push(name);console.log("RED",name,String(e))}finally{await t?.ctx.close()}}
try{
 await test("empty G02 with confirmed active vehicle never invents selected vehicle",360,false,async t=>{
  await t.g02.getByText("CHỜ SỰ KIỆN TỪ TRẠM CỔNG",{exact:true}).waitFor();assert.equal(await t.g02.getByText("SYNTH-FALLBACK",{exact:true}).count(),0);await t.g02.getByText("CHƯA XÁC NHẬN HIỆN TẠI",{exact:true}).waitFor();assert.equal(t.writes.length,0);
 });
 await test("manual actual G01 admission only reports recorded session and false signal",390,false,async t=>{
  await t.enter("SYNTH-MANUAL");await t.g02.getByText("SYNTH-MANUAL",{exact:true}).waitFor();await t.noUnsafeClaim();await t.g02.getByText("ĐÃ GHI NHẬN LƯỢT XE VÀO",{exact:true}).waitFor();
  await t.g02.getByText("KHÔNG CÓ TÍN HIỆU MỞ",{exact:true}).waitFor();assert.equal(await t.g02.getByText("SYNTH-MANUAL",{exact:true}).count(),1);assert.equal(t.writes.length,1);await t.g02.getByAltText(/MÃ QR VÉ LƯỢT/).waitFor();
 });
 await test("actual simulated open signal expires after four seconds; stale QR removed",360,true,async t=>{
  await t.enter("SYNTH-AUTOMATED");await t.g02.getByText("MÔ PHỎNG BÁO MỞ",{exact:true}).waitFor();await t.g02.getByText("ĐÃ GHI NHẬN LƯỢT XE VÀO",{exact:true}).waitFor();
  await t.g02.getByAltText(/MÃ QR VÉ LƯỢT/).waitFor();await t.g02.clock.fastForward(4500);await t.g02.getByText("CHƯA XÁC NHẬN HIỆN TẠI",{exact:true}).waitFor();assert.equal(await t.g02.getByText("MÔ PHỎNG BÁO MỞ",{exact:true}).count(),0);
  await t.g02.clock.fastForward(30000);await t.g02.getByText("SỰ KIỆN TRƯỚC — CHỜ CẬP NHẬT",{exact:true}).waitFor();assert.equal(await t.g02.getByAltText(/MÃ QR VÉ LƯỢT/).count(),0);assert.equal(await t.g02.getByText("SYNTH-AUTOMATED",{exact:true}).count(),0);assert.equal(t.writes.length,1);
 });
 await test("unknown barrier and mismatched tagged lot cannot borrow capacity",1024,false,async t=>{
  await t.emit({barrierOpen:null,lotId:B,lotName:"Synthetic lot B",lane:"SYNTH OTHER",plate:"SYNTH-UNKNOWN"});
  await t.g02.getByText("SYNTH-UNKNOWN",{exact:true}).waitFor();await t.g02.getByText("CHƯA XÁC NHẬN HIỆN TẠI",{exact:true}).waitFor();await t.g02.getByText("Chưa xác nhận sức chứa bãi hiển thị",{exact:true}).waitFor();assert.equal(await t.g02.getByText(/49\/50 chỗ trống/).count(),0);
  assert.equal(t.writes.length,0);
 });
 await test("out-of-order older event ignored; stale latest event is history only",1440,false,async t=>{
  const now=await t.g02.evaluate(()=>Date.now());await t.emit({updatedAt:new Date(now-100).toISOString(),plate:"SYNTH-LATEST",status:"PAID_OPEN_BARRIER",fee:5000,barrierOpen:false});
  await t.g02.getByText("SYNTH-LATEST",{exact:true}).waitFor();await t.g02.getByText("ĐÃ XÁC NHẬN THANH TOÁN",{exact:true}).waitFor();await t.emit({updatedAt:new Date(now-1000).toISOString(),plate:"SYNTH-OLDER",barrierOpen:true});
  await t.g02.waitForTimeout(200);assert.equal(await t.g02.getByText("SYNTH-LATEST",{exact:true}).count(),1);assert.equal(await t.g02.getByText("SYNTH-OLDER",{exact:true}).count(),0);
  await t.g02.clock.fastForward(31000);await t.g02.getByText("SỰ KIỆN TRƯỚC — CHỜ CẬP NHẬT",{exact:true}).waitFor();assert.equal(await t.g02.getByText("SYNTH-LATEST",{exact:true}).count(),0);assert.equal(t.writes.length,0);
 });
 await test("stale preexisting event and malformed/future data never claim open",390,false,async t=>{
  const now=await t.g02.evaluate(()=>Date.now());await t.emit({updatedAt:new Date(now-60000).toISOString(),barrierOpen:true,plate:"SYNTH-STALE"});
  await t.g02.getByText("CHỜ SỰ KIỆN TỪ TRẠM CỔNG",{exact:true}).waitFor();assert.equal(await t.g02.getByText("SYNTH-STALE",{exact:true}).count(),0);assert.equal(await t.g02.getByAltText("SYNTH-TEST-QR").count(),0);
  await t.emit({updatedAt:new Date(now+60000).toISOString(),barrierOpen:true,plate:"SYNTH-FUTURE"});await t.emit({status:"INVALID",plate:"SYNTH-MALFORMED"});
  await t.g02.waitForTimeout(200);assert.equal(await t.g02.getByText("SYNTH-FUTURE",{exact:true}).count(),0);assert.equal(await t.g02.getByText("SYNTH-MALFORMED",{exact:true}).count(),0);
 });
 await test("blocked event never claims barrier open despite conflicting boolean",390,false,async t=>{
  await t.emit({status:"ALERT_BLOCKED",barrierOpen:true,plate:"SYNTH-BLOCKED"});
  await t.g02.getByText("CẦN NHÂN VIÊN HỖ TRỢ",{exact:true}).waitFor();assert.equal(await t.g02.getByText("MÔ PHỎNG BÁO MỞ",{exact:true}).count(),0);await t.g02.getByText("CHƯA XÁC NHẬN HIỆN TẠI",{exact:true}).waitFor();assert.equal(t.writes.length,0);
 });
 await test("outside-grant C offer and targeted C payload never display plate or QR",390,false,async t=>{
  await t.emit({lotId:C,lotName:"Unauthorized synthetic lot C",plate:"SYNTH-UNAUTHORIZED",qrPayload:"SYNTH-C-QR"});
  await t.emit({lotId:C,lotName:"Unauthorized synthetic lot C",plate:"SYNTH-UNAUTHORIZED",qrPayload:"SYNTH-C-QR"},{actorId:ACTOR,actorRole:"GUARD",lotId:A});
  await t.g02.waitForTimeout(300);await t.g02.getByText("CHỜ SỰ KIỆN TỪ TRẠM CỔNG",{exact:true}).waitFor();
  assert.equal(await t.g02.getByText("SYNTH-UNAUTHORIZED",{exact:true}).count(),0);assert.equal(await t.g02.getByText("Unauthorized synthetic lot C",{exact:true}).count(),0);assert.equal(await t.g02.getByAltText("SYNTH-C-QR",{exact:true}).count(),0);assert.equal(t.writes.length,0);
 });
 await test("different actor on same granted lot cannot receive or display actual G01 event",1280,false,async t=>{
  await t.enter("SYNTH-OTHER-ACTOR");await t.g02.waitForTimeout(300);await t.g02.getByText("CHỜ SỰ KIỆN TỪ TRẠM CỔNG",{exact:true}).waitFor();
  await t.emit({actorId:ACTOR,plate:"SYNTH-FORGED-ACTOR",qrPayload:"SYNTH-ACTOR-QR"},{actorId:OTHER,actorRole:"GUARD",lotId:A});await t.g02.waitForTimeout(300);
  assert.equal(await t.g02.getByText(/SYNTH-OTHER-ACTOR|SYNTH-FORGED-ACTOR/).count(),0);assert.equal(await t.g02.getByAltText("SYNTH-ACTOR-QR",{exact:true}).count(),0);assert.equal(t.writes.length,1);
 },{crossAccount:true});
 await test("same actor wrong grant role and legacy untagged raw event ignored",390,false,async t=>{
  await t.emit({actorRole:"OWNER",plate:"SYNTH-WRONG-ROLE",qrPayload:"SYNTH-ROLE-QR"},{actorId:ACTOR,actorRole:"GUARD",lotId:A});
  await t.sender.evaluate(()=>{const ch=new BroadcastChannel("smartpark-gate-live");ch.postMessage({updatedAt:new Date().toISOString(),lotId:"11000000-0000-4000-8000-000000000001",status:"ENTRY_WELCOME",plate:"SYNTH-UNTAGGED",qrPayload:"SYNTH-RAW"});ch.close()});
  await t.g02.waitForTimeout(300);await t.g02.getByText("CHỜ SỰ KIỆN TỪ TRẠM CỔNG",{exact:true}).waitFor();assert.equal(await t.g02.getByText(/SYNTH-WRONG-ROLE|SYNTH-UNTAGGED/).count(),0);
 });
 await test("publisher scope change clears A and authorized B actual event remains tagged",1024,false,async t=>{
  await t.enter("SYNTH-A-SCOPE");await t.g02.getByText("SYNTH-A-SCOPE",{exact:true}).waitFor();
  await t.sender.getByLabel("Chọn bãi xe trực cổng").selectOption(B);await t.g02.getByText("CHỜ SỰ KIỆN TỪ TRẠM CỔNG",{exact:true}).waitFor();assert.equal(await t.g02.getByText("SYNTH-A-SCOPE",{exact:true}).count(),0);
  await t.sender.getByText(/Cấu hình đã xác nhận/).waitFor();await t.enter("SYNTH-B-SCOPE");await t.g02.getByText("SYNTH-B-SCOPE",{exact:true}).waitFor();await t.g02.getByText(/Synthetic lot B/).waitFor();assert.equal(t.writes.length,2);
 });
 await test("new same-actor G02 tab receives cached event only while publisher alive and fresh",1280,false,async t=>{
  await t.enter("SYNTH-HANDSHAKE");await t.g02.getByText("SYNTH-HANDSHAKE",{exact:true}).waitFor();const late=await t.ctx.newPage();late.setDefaultTimeout(15000);await late.goto(origin+"/gate/display");await late.getByText("SYNTH-HANDSHAKE",{exact:true}).waitFor();
  assert.equal(await late.evaluate(()=>localStorage.getItem("smartpark_gate_live_state")),null);
  await t.sender.getByRole("link",{name:"Quay lại Vận hành"}).click();await late.getByText("CHỜ SỰ KIỆN TỪ TRẠM CỔNG",{exact:true}).waitFor();assert.equal(await late.getByText("SYNTH-HANDSHAKE",{exact:true}).count(),0);await late.close();
 });

 await test("same-tab receiver grant loss clears still-fresh B event before expiry",1280,false,async t=>{
  await t.g02.clock.fastForward(470000);await t.emit({lotId:B,lotName:"Synthetic lot B",plate:"SYNTH-REVOKED-LIVE",qrPayload:"SYNTH-REVOKED-QR"});await t.g02.getByText("SYNTH-REVOKED-LIVE",{exact:true}).waitFor();
  t.switchReceiver(ACTOR,[A]);await t.g02.clock.fastForward(15000);await t.g02.getByText("CHỜ SỰ KIỆN TỪ TRẠM CỔNG",{exact:true}).waitFor();assert.equal(await t.g02.getByText("SYNTH-REVOKED-LIVE",{exact:true}).count(),0);assert.equal(t.writes.length,0);
 });
 await test("same-tab receiver actor switch clears still-fresh same-lot event",1280,false,async t=>{
  await t.g02.clock.fastForward(470000);await t.emit({plate:"SYNTH-PREVIOUS-ACTOR",qrPayload:"SYNTH-PREVIOUS-QR"});await t.g02.getByText("SYNTH-PREVIOUS-ACTOR",{exact:true}).waitFor();
  t.switchReceiver(OTHER,[A,B]);await t.g02.clock.fastForward(15000);await t.g02.getByText("CHỜ SỰ KIỆN TỪ TRẠM CỔNG",{exact:true}).waitFor();assert.equal(await t.g02.getByText("SYNTH-PREVIOUS-ACTOR",{exact:true}).count(),0);
  assert.equal(t.writes.length,0);
 });
 await test("publisher expiry prevents late tab retrieving raw event",1280,false,async t=>{
  await t.enter("SYNTH-EXPIRE-CACHE");await t.g02.getByText("SYNTH-EXPIRE-CACHE",{exact:true}).waitFor();
  await t.sender.clock.fastForward(31000);await t.g02.getByText("SỰ KIỆN TRƯỚC — CHỜ CẬP NHẬT",{exact:true}).waitFor();
  const late=await t.ctx.newPage();late.setDefaultTimeout(15000);await late.goto(origin+"/gate/display");await late.getByText("CHỜ SỰ KIỆN TỪ TRẠM CỔNG",{exact:true}).waitFor();await late.waitForTimeout(300);
  assert.equal(await late.getByText("SYNTH-EXPIRE-CACHE",{exact:true}).count(),0);assert.equal(await late.evaluate(()=>localStorage.getItem("smartpark_gate_live_state")),null);await late.close();
 },{senderClock:true});
 await test("unrecognized event keys cannot set receiver expiry or appear in display",390,false,async t=>{
   await t.emit({plate:"SYNTH-ALLOWLIST",expired:true,credential:"SYNTH-UNKNOWN-SECRET",raw:{photo:"SYNTH-UNKNOWN-PHOTO"},headline:"SYNTH-UNUSED-HEADLINE",instruction:"SYNTH-UNUSED-INSTRUCTION"});
   await t.g02.getByText("SYNTH-ALLOWLIST",{exact:true}).waitFor();await t.g02.getByText("ĐÃ GHI NHẬN LƯỢT XE VÀO",{exact:true}).waitFor();
   assert.equal(await t.g02.getByText(/SYNTH-UNKNOWN|SYNTH-UNUSED/).count(),0);
   await t.g02.clock.fastForward(31000);await t.g02.getByText("SỰ KIỆN TRƯỚC — CHỜ CẬP NHẬT",{exact:true}).waitFor();assert.equal(await t.g02.getByText("SYNTH-ALLOWLIST",{exact:true}).count(),0);
 });
 await test("null fee allowed for recorded entry only; null payment ignored, genuine zero displayed",390,false,async t=>{
  await t.emit({plate:"SYNTH-PENDING-ENTRY",status:"ENTRY_WELCOME",fee:null});await t.g02.getByText("SYNTH-PENDING-ENTRY",{exact:true}).waitFor();
  const feeCard=t.g02.getByText("Phí gửi xe",{exact:true}).locator("..");await feeCard.getByText("—",{exact:true}).waitFor();assert.equal(await feeCard.getByText("0 ₫",{exact:true}).count(),0);
  await t.g02.waitForTimeout(30);await t.emit({plate:"SYNTH-NULL-PAY",status:"AWAITING_PAYMENT",fee:null});await t.g02.waitForTimeout(200);assert.equal(await t.g02.getByText("SYNTH-NULL-PAY",{exact:true}).count(),0);
  await t.emit({plate:"SYNTH-GENUINE-ZERO",status:"AWAITING_PAYMENT",fee:0});await t.g02.getByText("SYNTH-GENUINE-ZERO",{exact:true}).waitFor();await t.g02.getByText("0 ₫",{exact:true}).waitFor();await t.g02.getByText("PHÍ 0 ₫ — KHÔNG PHÁT SINH KHOẢN THU",{exact:true}).waitFor();assert.equal(await t.g02.getByAltText(/Mã QR tại cổng|VIETQR THANH TOÁN|QR mô phỏng thanh toán/).count(),0);
 });
 await test("actual verified zero exit QR scan produces no payment QR and preserves direct exit",390,false,async t=>{
   const lane=await t.scanExit();await t.g02.getByText("SYNTH-FALLBACK",{exact:true}).waitFor();
   assert.equal(await t.g02.getByAltText(/VIETQR THANH TOÁN|Mã QR tại cổng|QR mô phỏng thanh toán/).count(),0);
   await t.g02.getByText("PHÍ 0 ₫ — KHÔNG PHÁT SINH KHOẢN THU",{exact:true}).waitFor();await t.g02.getByText("0 ₫",{exact:true}).waitFor();
   await lane.getByText(/Phí đã xác nhận: 0 ₫, không phát sinh khoản thu/).waitFor();assert.equal(await lane.getByRole("button",{name:/Bước 2/}).isEnabled(),true);assert.equal(t.writes.length,0);
   await t.g02.getByText("KHÔNG CÓ TÍN HIỆU MỞ",{exact:true}).waitFor();
 },{scanQr:true,zeroDue:true});
 await test("actual positive verified exit QR scan retains payment QR and no synthetic charge",390,false,async t=>{
   const lane=await t.scanExit();await t.g02.getByText("SYNTH-FALLBACK",{exact:true}).waitFor();await t.g02.getByText("CHỜ XÁC THỰC VÀ THANH TOÁN",{exact:true}).waitFor();await t.g02.getByAltText(/QR mô phỏng thanh toán/).waitFor();await t.g02.getByText("Mã mô phỏng, không dùng để chuyển tiền thật.",{exact:true}).waitFor();assert.equal(await t.g02.getByText(/VIETQR THANH TOÁN/).count(),0);assert.equal(await t.g02.getByAltText(/VIETQR THANH TOÁN/).count(),0);await t.g02.getByText("5.000 ₫",{exact:true}).first().waitFor();assert.equal(await lane.getByRole("button",{name:/Bước 1/}).isEnabled(),true);assert.equal(t.writes.length,0);
 },{scanQr:true});
 await test("positive synthetic payment QR cannot inherit misleading bank caption",390,false,async t=>{
   await t.emit({status:"AWAITING_PAYMENT",plate:"SYNTH-LEGACY-CAPTION",fee:5000,qrPayload:"SMARTPARK-PAY|SYNTH|5000",qrCaption:"VIETQR THANH TOÁN",barrierOpen:false});
   await t.g02.getByText("SYNTH-LEGACY-CAPTION",{exact:true}).waitFor();await t.g02.getByAltText(/QR mô phỏng thanh toán/).waitFor();await t.g02.getByText("Mã mô phỏng, không dùng để chuyển tiền thật.",{exact:true}).waitFor();assert.equal(await t.g02.getByText(/VIETQR THANH TOÁN/).count(),0);assert.equal(await t.g02.getByAltText(/VIETQR THANH TOÁN/).count(),0);assert.equal(t.writes.length,0);
 });
 await test("confirmed zero payment-status event cannot render injected payment QR or claim actual charge",390,false,async t=>{
   await t.emit({status:"PAID_OPEN_BARRIER",plate:"SYNTH-ZERO-VERIFIED",fee:0,qrPayload:"SYNTH-EXTRA-ZERO-QR",barrierOpen:false});await t.g02.getByText("SYNTH-ZERO-VERIFIED",{exact:true}).waitFor();
   await t.g02.getByText("ĐÃ XÁC NHẬN — KHÔNG PHÁT SINH KHOẢN THU",{exact:true}).waitFor();assert.equal(await t.g02.getByAltText(/Mã QR tại cổng|VIETQR THANH TOÁN|QR mô phỏng thanh toán/).count(),0);assert.equal(t.writes.length,0);
 });
 await test("no BroadcastChannel fallback and no raw persistent event",390,false,async t=>{
  await t.enter("SYNTH-NO-CHANNEL");await t.g02.waitForTimeout(300);await t.g02.getByText("CHỜ SỰ KIỆN TỪ TRẠM CỔNG",{exact:true}).waitFor();
  assert.equal(await t.g02.getByText(/SYNTH-NO-CHANNEL|SYNTH-LEGACY-RAW/).count(),0);
  assert.equal(await t.g02.evaluate(()=>localStorage.getItem("smartpark_gate_live_state")),null);assert.equal(await t.sender.evaluate(()=>localStorage.getItem("smartpark_gate_live_state")),null);assert.equal(t.writes.length,1);
 },{noChannel:true});

}finally{await browser.close();}
console.log(JSON.stringify({passed,failed:failures.length,failures}));if(failures.length)process.exitCode=1;
