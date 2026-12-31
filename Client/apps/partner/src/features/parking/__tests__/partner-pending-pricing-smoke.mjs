// Actual Partner production UI against loopback-only synthetic pricing DTO fixtures.
// No real payment, admission, camera or hardware calls.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const {chromium}=createRequire(import.meta.url)("playwright");
const origin=process.env.PARTNER_PRICING_TEST_URL??"http://127.0.0.1:3401";assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin));
const lot="11000000-0000-4000-8000-000000000001",op="22000000-0000-4000-8000-000000000001";
const id=i=>"33000000-0000-4000-8000-"+String(i).padStart(12,"0");
const names={pending:"SYNTH-PENDING",legacyZero:"SYNTH-LEGACY-ZERO",finalZero:"SYNTH-FINAL-ZERO",legacyPositive:"SYNTH-LEGACY-PAID",finalPositive:"SYNTH-FINAL-PRICE"};
const ids={pending:id(1),legacyZero:id(2),finalZero:id(3),legacyPositive:id(4),finalPositive:id(5)};
const make=(key,fee,pricingStatus,status="ACTIVE")=>({id:ids[key],lotId:lot,plate:names[key],vehicleType:"MOTORBIKE",customerName:"Synthetic",smartId:"TEST",entryAt:"2026-12-30T09:00:00Z",totalFee:fee,...(pricingStatus===undefined?{}:{pricingStatus}),status,ticketQrCode:"SYNTH-TICKET-"+key,theftLocked:false,requiresSmartPassQr:false,exitQrVerified:false,parkingNote:null});
const initial=()=>[make("pending",null,"PENDING_CALCULATION","AWAITING_PAYMENT"),make("legacyZero",0,undefined),make("finalZero",0,"FINALIZED"),make("legacyPositive",12000,"LEGACY"),make("finalPositive",15000,"FINALIZED")];
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"})});
let passed=0;const failures=[];
async function setup({path="/operations",width=1280,malformed=null,badReceipt=false}={}){
 const ctx=await browser.newContext({viewport:{width,height:900}});const p=await ctx.newPage();p.setDefaultTimeout(16000);
 const writes=[],unexpected=[],errors=[];let rows=initial(),reads=0;
 if(malformed)rows[0]=malformed(rows[0]);
 p.on("pageerror",e=>errors.push(e.message));
 await p.addInitScript(()=>Object.defineProperty(navigator.mediaDevices,"getUserMedia",{configurable:true,value:()=>{window.__unexpectedCamera=true;return Promise.reject(new DOMException("Synthetic denied","NotAllowedError"))}}));
 await ctx.route("**/*",async r=>{const req=r.request(),u=new URL(req.url()),path=u.pathname,m=req.method();if(u.hostname==="fonts.googleapis.com")return r.fulfill({contentType:"text/css",body:""});if(u.origin!==origin)return r.abort();if(!path.startsWith("/api/backend/")){if(path.startsWith("/api/")){unexpected.push(path);return r.abort()}return r.continue();}
 let json=[],status=200;
 if(path.includes("/auth/"))json={accessToken:"synthetic",userId:op,fullName:"Synthetic",roles:[{role:"GUARD",lotId:lot}]};
 else if(path.endsWith("/lots"))json=[{id:lot,name:"Synthetic pricing lot",address:"Synthetic",capacity:50,present:5,held:0,operatingMode:"AUTOMATED",lotType:"PUBLIC"}];
 else if(path.endsWith("/workspace"))json={lotId:lot,operatingMode:"AUTOMATED",configVersion:1,actorRoles:["GUARD"],enabledCapabilities:["MANUAL_ENTRY","QR_SCAN","PHOTO_CAPTURE","ALPR","AUTO_BARRIER"],allowedActions:["GATE_MANUAL_ENTRY","GATE_MANUAL_EXIT","GATE_QR_SCAN"]};
 else if(path.endsWith("/sessions")&&m==="GET"){reads++;json=rows;}
 else if(m==="POST"&&/\/(pay|exit)$/.test(path)){
  const target=rows.find(row=>path.includes("/"+row.id+"/"));assert(target,"unexpected session");writes.push({kind:path.endsWith("/pay")?"PAY":"EXIT",id:target.id,body:req.postDataJSON()});
  if(target.pricingStatus==="PENDING_CALCULATION"||target.totalFee===null){status=409;json={message:"Pricing not finalized"};}
  else if(badReceipt){json={...target,pricingStatus:"PENDING_CALCULATION",totalFee:null,status:"AWAITING_PAYMENT"};}
  else{target.status=path.endsWith("/pay")?"PAID":"COMPLETED";target.exitQrVerified=true;json=target;}
 }else if(m!=="GET"){unexpected.push(m+" "+path);return r.abort();}
 return r.fulfill({status,json});
 });
 await p.goto(origin+path);
 const row=key=>p.locator('[data-session-row]:visible').filter({hasText:names[key]});
 const pendingText=()=>p.getByText(/Phiên chưa tính phí. Chưa thể thu phí hoặc xác nhận xe ra/);
 const dialog=()=>p.getByRole("dialog",{name:/Xử lý ra cổng/});
 const enterGate=async()=>{await p.getByText(/Cấu hình đã xác nhận/).waitFor();await p.getByRole("button",{name:/Làn Ra/}).click();const e=p.locator('[data-gate-lane="EXIT"]');const select=e.getByLabel(/Phiên xe đang trong bãi/);await select.locator('option[value="'+ids.pending+'"]').waitFor({state:"attached"});return{e,select}};
 const finalize=amount=>{const pend=rows.find(x=>x.id===ids.pending);pend.pricingStatus="FINALIZED";pend.totalFee=amount;pend.status="ACTIVE"};
 return{ctx,p,row,dialog,pendingText,enterGate,finalize,writes,unexpected,errors,reads:()=>reads};
}
async function test(name,opts,fn){if(process.env.CASE_FILTER&&!name.includes(process.env.CASE_FILTER))return;let t;try{t=await setup(opts);await fn(t);assert.deepEqual(t.errors,[]);assert.deepEqual(t.unexpected,[]);assert.equal(await t.p.evaluate(()=>Boolean(window.__unexpectedCamera)),false);assert(await t.p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));console.log("PASS",name);passed++;}catch(e){failures.push(name);console.log("RED",name,String(e))}finally{await t?.ctx.close()}}
try{
 await test("mixed valid pricing list shows pending not zero, legacy and finalized genuine zero",{width:390},async t=>{
  const pending=t.row("pending");await pending.waitFor();assert(await pending.getByText("Chờ tính phí",{exact:true}).count()>=1);assert.equal(await pending.getByText("0 ₫",{exact:true}).count(),0);
  await t.row("legacyZero").getByText("0 ₫",{exact:true}).waitFor();await t.row("finalZero").getByText("0 ₫",{exact:true}).waitFor();await t.row("finalPositive").getByText("15.000 ₫",{exact:true}).waitFor();assert.equal(t.writes.length,0);
 });
 await test("Operations pending details blocks both settlement steps and reload can finalize to genuine zero",{},async t=>{
  const pending=t.row("pending");await pending.getByRole("button",{name:"Xem chi tiết",exact:true}).click();const d=t.dialog();await d.waitFor();await d.getByText(/Phiên chưa tính phí/).waitFor();
  const pay=d.getByRole("button",{name:/Bước 1/}),exit=d.getByRole("button",{name:/Bước 2/});assert.equal(await pay.isDisabled(),true);assert.equal(await exit.isDisabled(),true);
  assert.equal(await d.locator('input[type=file]').count(),0);assert.equal(await d.getByRole("checkbox").isDisabled(),true);await pay.evaluate(el=>el.click());await exit.evaluate(el=>el.click());assert.equal(t.writes.length,0);
  t.finalize(0);await d.getByRole("button",{name:"Tải lại phí"}).click();await d.getByText("Phí gửi xe: 0 ₫",{exact:true}).waitFor();assert.equal(await exit.isEnabled(),true);assert.equal(await pay.count(),0);assert.equal(t.writes.length,0);
  await d.getByLabel(/1. Biển số quét tại cổng ra/).fill(names.pending);await d.getByLabel(/2. Mã QR SmartPass/).fill("SYNTH-TICKET-pending");await exit.click();await t.p.getByText(/Bước 2 hoàn tất.*SYNTH-PENDING/).first().waitFor();assert.deepEqual(t.writes.map(w=>[w.kind,w.id]),[["EXIT",ids.pending]]);
 });
 await test("Gate pending disables pay, exit, camera, manual exception, and simulated barrier; finalize refresh reopens controls",{path:"/gate/simulator",width:1024},async t=>{
  const {e,select}=await t.enterGate();await select.selectOption(ids.pending);await e.getByText(/Phiên chưa tính phí/).waitFor();const pay=e.getByRole("button",{name:/Bước 1/}),exit=e.getByRole("button",{name:/Bước 2/});
  assert.equal(await pay.isDisabled(),true);assert.equal(await exit.isDisabled(),true);assert.equal(await e.getByRole("checkbox").isDisabled(),true);assert.equal(await e.locator('input[type=file]').count(),0);assert.equal(await e.getByRole("button",{name:"Nâng cần thử"}).isDisabled(),true);
  await pay.evaluate(el=>el.click());await exit.evaluate(el=>el.click());assert.equal(t.writes.length,0);
  t.finalize(8000);await e.getByRole("button",{name:"Tải lại phí"}).click();await e.getByLabel(/1. Biển số đối chiếu/).waitFor();await t.p.waitForFunction(()=>[...document.querySelectorAll('[data-gate-lane="EXIT"] button')].some(b=>b.textContent.includes("Bước 1")&&!b.disabled));assert.equal(await exit.isEnabled(),true);assert.equal(t.writes.length,0);assert.match(await select.locator('option[value="'+ids.pending+'"]').textContent(),/8.000 ₫/);
 });
 await test("known legacy and finalized zero do not become pending or trigger charge",{path:"/gate/simulator",width:390},async t=>{
  const {e,select}=await t.enterGate();await select.selectOption(ids.legacyZero);assert.match(await select.locator('option[value="'+ids.legacyZero+'"]').textContent(),/0 ₫/);assert.equal(await e.getByRole("button",{name:/Bước 2/}).isEnabled(),true);
  await select.selectOption(ids.finalZero);assert.match(await select.locator('option[value="'+ids.finalZero+'"]').textContent(),/0 ₫/);const exit=e.getByRole("button",{name:/Bước 2/});assert.equal(await exit.isEnabled(),true);await exit.click();await e.getByText(/Bước 2 hoàn tất.*SYNTH-FINAL-ZERO/).waitFor();assert.deepEqual(t.writes.map(w=>[w.kind,w.id]),[["EXIT",ids.finalZero]]);
 });
 await test("malformed pending mutation response never reports successful charge or opens exit barrier",{path:"/gate/simulator",badReceipt:true,width:1024},async t=>{
  const {e,select}=await t.enterGate();await select.selectOption(ids.finalPositive);await e.getByRole("button",{name:/Bước 1/}).click();await e.getByText(/Chưa xác nhận được kết quả thu phí/).first().waitFor();assert.equal(await e.getByText("MỞ CỔNG",{exact:true}).count(),0);assert.equal(await e.getByText(/Bước 1 hoàn tất/).count(),0);assert.deepEqual(t.writes.map(w=>w.kind),["PAY"]);
 });
 await test("Dashboard pending amount is not fake zero in full and Lite",{path:"/"},async t=>{
  const tableRow=t.p.getByRole("row").filter({hasText:names.pending});await tableRow.waitFor();assert(await tableRow.getByText("Chờ tính phí",{exact:true}).count()>=1);assert.equal(await tableRow.getByText("0 ₫",{exact:true}).count(),0);
  await t.p.getByRole("row").filter({hasText:names.legacyZero}).getByText("0 ₫",{exact:true}).waitFor();await t.p.getByRole("button",{name:"Desktop Lite"}).click();await t.p.getByText(names.pending,{exact:true}).waitFor();assert(await t.p.getByText("Chờ tính phí",{exact:true}).count()>=1);assert.equal(t.writes.length,0);
 });
 for(const [name,malformed] of [
  ["null without pricing status",r=>{const {pricingStatus,...rest}=r;return rest;}],
  ["pending with numeric zero",r=>({...r,totalFee:0})],
  ["finalized null",r=>({...r,pricingStatus:"FINALIZED"})],
  ["unknown status numeric",r=>({...r,pricingStatus:"UNKNOWN",totalFee:0})],
  ["pending marked paid",r=>({...r,status:"PAID"})],
 ])await test("malformed snapshot "+name+" fails closed",{malformed},async t=>{
  await t.p.getByText(/Không thể tải danh sách xe. Chưa xác nhận dữ liệu/).waitFor();assert.equal(await t.row("pending").count(),0);assert.equal(await t.row("legacyZero").count(),0);assert.equal(t.writes.length,0);
 });
}finally{await browser.close();}
console.log(JSON.stringify({passed,failed:failures.length,failures}));if(failures.length)process.exitCode=1;
