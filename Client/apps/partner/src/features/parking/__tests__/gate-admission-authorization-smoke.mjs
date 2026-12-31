// Synthetic browser admission tests against production UI. No real auth, camera, gate, payment or storage writes.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const {chromium}=createRequire(import.meta.url)("playwright");
const origin=process.env.PARTNER_ADMISSION_SMOKE_URL??"http://127.0.0.1:3401";
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin),"loopback only");
const A="11000000-0000-4000-8000-000000000001",B="11000000-0000-4000-8000-000000000002";
const op="22000000-0000-4000-8000-000000000001",sid="33000000-0000-4000-8000-000000000001";
function deferred(){let release;const promise=new Promise(r=>release=r);return{release,promise}}
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"})});
const failures=[];let pass=0;
async function waitUntil(fn){for(let i=0;i<100&&!fn();i++)await new Promise(r=>setTimeout(r,50));assert(fn(),"synthetic request condition not reached")}
async function setup({status=200,allowed=true,hold=false,holdAll=false,path="/gate/simulator",entryStatus=200,holdEntry=false}={}){
 const context=await browser.newContext({viewport:{width:1280,height:900}});
 const page=await context.newPage();page.setDefaultTimeout(12000);
 const workspaces=[],completed=[],writes=[],unexpected=[],errors=[],holds=[];let nextStatus=status,nextAllowed=allowed,nextHold=hold?deferred():null;
 if(nextHold)holds.push(nextHold);
 const allHold=holdAll?deferred():null;if(allHold)holds.push(allHold);
 const entryHold=holdEntry?deferred():null;if(entryHold)holds.push(entryHold);
 page.on("pageerror",e=>errors.push(e.message));
 await page.addInitScript(()=>Object.defineProperty(navigator.mediaDevices,"getUserMedia",{configurable:true,value:()=>{window.__unexpectedCamera=true;return Promise.reject(new DOMException("Synthetic denied","NotAllowedError"))}}));
 const row={id:sid,lotId:A,plate:"DEMO-EXIST",vehicleType:"MOTORBIKE",customerName:"Synthetic",smartId:"SYNTH",entryAt:"2026-12-30T09:00:00Z",totalFee:10000,status:"ACTIVE",ticketQrCode:"SYNTH-EXIST",requiresSmartPassQr:false,exitQrVerified:false,theftLocked:false,parkingNote:""};
 await page.route("**/*",async r=>{
  const req=r.request(),u=new URL(req.url()),p=u.pathname,m=req.method();
  if(u.origin!==origin)return r.abort();
  if(!p.startsWith("/api/backend/")){if(p.startsWith("/api/")){unexpected.push(p);return r.abort()}return r.continue();}
  let json=[],code=200;
  if(p.includes("/auth/"))json={accessToken:"synthetic",userId:op,fullName:"Synthetic guard",roles:[{role:"GUARD",lotId:A},{role:"GUARD",lotId:B}]};
  else if(p.endsWith("/lots"))json=[A,B].map((id,i)=>({id,name:i?"Synthetic lot B":"Synthetic lot A",address:"Synthetic",capacity:50,present:1,held:0,operatingMode:"MANUAL",lotType:"HOUSEHOLD"}));
  else if(p.endsWith("/workspace")){
   const lot=p.split("/").at(-2),h=allHold??nextHold;nextHold=null;
   const allowedNow=lot===A?nextAllowed:true;code=lot===A?nextStatus:200;workspaces.push({lot,code});
   if(h)await h.promise;
   json={lotId:lot,operatingMode:"MANUAL",configVersion:1,actorRoles:["GUARD"],enabledCapabilities:["MANUAL_ENTRY"],allowedActions:allowedNow?["GATE_MANUAL_ENTRY","GATE_MANUAL_EXIT"]:[]};
  }else if(p.endsWith("/sessions")&&m==="GET")json=p.includes(A)?[row]:[];
  else if(p.endsWith("/sessions/entry")&&m==="POST"){writes.push({lot:p.split("/").at(-3),body:req.postDataJSON()});if(entryHold)await entryHold.promise;code=entryStatus;json=code===200?{...row,id:"33000000-0000-4000-8000-000000000002",plate:req.postDataJSON().plate,ticketQrCode:"SYNTH-ENTRY"}:{message:"SYNTH_DENIED"};}
  else if(m!=="GET"){unexpected.push(m+" "+p);return r.abort();}
  try{await r.fulfill({status:code,json});if(p.endsWith("/workspace"))completed.push({lot:p.split("/").at(-2),code});}catch{}
 });
 await page.goto(origin+path);if(path.includes("/gate/"))await page.getByText("Synthetic lot A",{exact:false}).first().waitFor();else {await page.getByLabel("Chọn bãi xe đang quản lý").locator('option[value="'+A+'"]').waitFor({state:"attached"});await page.getByRole("button",{name:"XE VÀO",exact:true}).waitFor();}
 const lane=page.locator('[data-gate-lane="ENTRY"]');
 const enter=()=>lane.getByRole("button",{name:/Ghi nhận Xe Vào Bãi|Lưu tạm xe vào/});
 const offline=()=>page.getByRole("button",{name:"Chế độ ngoại tuyến",exact:true}).click();
 const confirmed=()=>page.getByText(/Cấu hình đã xác nhận/).waitFor();
 const unknown=()=>page.getByText(/Chưa xác nhận cấu hình và quyền vận hành/).waitFor();
 async function expectBlocked(){await lane.getByLabel("Biển số xe vào *").fill("DEMO-BLOCKED");assert.equal(await enter().isDisabled(),true);await enter().evaluate(el=>el.click());assert.equal(await page.getByText(/Lượt đã ghi tạm trong phiên: [1-9]/).count(),0);assert.equal(writes.length,0);}
 async function openShell(){await page.getByRole("button",{name:"XE VÀO",exact:true}).click();const dialog=page.getByRole("dialog",{name:"Ghi nhận xe vào nhanh"});await dialog.waitFor();return dialog;}
 return{context,page,lane,enter,offline,confirmed,unknown,expectBlocked,openShell,workspaces,completed,writes,errors,unexpected,entryHold,
   release:()=>holds.forEach(h=>h.release()),next:(s,a,held)=>{nextStatus=s;nextAllowed=a;nextHold=held?deferred():null;if(nextHold)holds.push(nextHold);return nextHold;}};
}
async function test(name,opts,fn){
 if(process.env.CASE_FILTER&&!name.includes(process.env.CASE_FILTER))return;
 let t;try{t=await setup(opts);await fn(t);assert.deepEqual(t.errors,[]);assert.deepEqual(t.unexpected,[]);assert.equal(await t.page.evaluate(()=>Boolean(window.__unexpectedCamera)),false);console.log("PASS",name);pass++;}
 catch(e){failures.push(name);console.log("RED",name,String(e));}
 finally{if(t){t.release();await t.context.close()}}
}
try{
 await test("UNKNOWN pending workspace cannot be converted into offline permission",{hold:true},async t=>{
  await waitUntil(()=>t.workspaces.length===1);await t.unknown();await t.offline();await t.expectBlocked();t.release();await waitUntil(()=>t.completed.length===1);await t.expectBlocked();
 });
 await test("403 workspace cannot queue after offline toggle",{status:403},async t=>{
  await waitUntil(()=>t.completed.length>0);await t.unknown();await t.offline();await t.expectBlocked();
 });
 await test("confirmed action denied cannot queue offline",{allowed:false},async t=>{
  await t.confirmed();assert.equal(await t.enter().isDisabled(),true);await t.offline();await t.expectBlocked();
 });
 await test("allowed A then offline switch B and back A cannot reuse old proof",{},async t=>{
  await t.confirmed();assert.equal(await t.enter().isEnabled(),true);await t.offline();
  const selector=t.page.getByLabel("Chọn bãi xe trực cổng");await selector.selectOption(B);await t.expectBlocked();await selector.selectOption(A);await t.expectBlocked();
 });
 await test("confirmed same lot proof allows exactly local unconfirmed queue, no ticket",{},async t=>{
  await t.confirmed();await t.offline();assert.equal(await t.enter().isEnabled(),true);
  await t.lane.getByLabel("Biển số xe vào *").fill("DEMO-PENDING");await t.enter().click();await t.lane.getByText(/CHƯA được máy chủ xác nhận/).waitFor();
  assert.equal(await t.page.getByText("Lượt đã ghi tạm trong phiên: 1",{exact:true}).count(),1);assert.equal(t.writes.length,0);
  assert.equal(await t.lane.getByText("VÉ LƯỢT ĐIỆN TỬ VỪA PHÁT HÀNH",{exact:true}).count(),0);
 });
 await test("local record does not sync on reconnect or persist on reload",{},async t=>{
  await t.confirmed();await t.offline();await t.lane.getByLabel("Biển số xe vào *").fill("DEMO-LOCAL-VOLATILE");await t.enter().click();
  await t.lane.getByText(/CHƯA được máy chủ xác nhận/).waitFor();
  await t.page.getByText("Lượt đã ghi tạm trong phiên: 1",{exact:true}).waitFor();
  await t.page.getByText(/Ghi tạm trong phiên, chưa đồng bộ tự động; tải lại có thể mất/).waitFor();
  assert.equal(await t.page.getByText(/Chờ đồng bộ:/).count(),0);assert.equal(t.writes.length,0);
  assert.equal(await t.page.evaluate(()=>[localStorage,sessionStorage].some(store=>Object.keys(store).some(k=>(store.getItem(k)??"").includes("DEMO-LOCAL-VOLATILE")))),false);
  await t.page.getByRole("button",{name:"Kết nối lại mạng",exact:true}).click();await t.confirmed();
  await t.page.getByText("Lượt đã ghi tạm trong phiên: 1",{exact:true}).waitFor();await t.page.getByText(/Ghi tạm trong phiên, chưa đồng bộ tự động; tải lại có thể mất/).waitFor();
  assert.equal(await t.page.getByText(/Dữ liệu sức chứa chưa được máy chủ xác nhận hiện tại/).count(),1);
  assert.equal(t.writes.length,0);
  await t.page.setViewportSize({width:390,height:844});assert(await t.page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
  await t.page.reload();await t.confirmed();assert.equal(await t.page.getByText(/Lượt đã ghi tạm trong phiên:/).count(),0);
  assert.equal(await t.lane.getByLabel("Biển số xe vào *").inputValue(),"");assert.equal(t.writes.length,0);
 });
 await test("late same-scope 403 revokes prior proof even after offline toggle",{},async t=>{
  await t.confirmed();const h=t.next(403,false,true);await t.page.getByRole("button",{name:"Tải lại cấu hình"}).click();await waitUntil(()=>t.workspaces.length>=2);await t.offline();h.release();await waitUntil(()=>t.completed.some(x=>x.code===403));await t.page.getByText(/Không có quyền ghi nhận xe vào đã xác nhận/).waitFor();await t.expectBlocked();
 });
 await test("explicit server admission 403 invalidates offline proof",{entryStatus:403},async t=>{
  await t.confirmed();await t.lane.getByLabel("Biển số xe vào *").fill("DEMO-403");await t.enter().click();await t.lane.getByText("SYNTH_DENIED",{exact:true}).waitFor();await t.offline();await t.lane.getByLabel("Biển số xe vào *").fill("DEMO-NEXT");assert.equal(await t.enter().isDisabled(),true);assert.equal(t.writes.length,1);assert.equal(await t.page.getByText(/Lượt đã ghi tạm trong phiên: [1-9]/).count(),0);
 });
 await test("Shell unknown pending disables submit",{path:"/operations",holdAll:true},async t=>{
  const d=await t.openShell();await waitUntil(()=>t.workspaces.length>=1);assert.equal(t.completed.length,0);const b=d.getByRole("button",{name:"Xác nhận xe vào"});assert.equal(await b.isDisabled(),true);assert.equal(await d.getByLabel("Biển số xe").inputValue(),"");await d.getByLabel("Biển số xe").fill("DEMO-SHELL");await b.evaluate(el=>el.click());assert.equal(t.completed.length,0);assert.equal(t.writes.length,0);
 });
 await test("Shell explicit denial disables submit",{path:"/operations",allowed:false},async t=>{
  const d=await t.openShell();await waitUntil(()=>t.completed.length>0);await d.getByText(/Bãi chưa cấp quyền ghi nhận xe vào thủ công/).waitFor();assert.equal(await d.getByRole("button",{name:"Xác nhận xe vào"}).isDisabled(),true);assert.equal(t.writes.length,0);
 });
 await test("Shell confirmed online submits once and waits for server not optimistic",{path:"/operations",holdEntry:true},async t=>{
  const d=await t.openShell(),b=d.getByRole("button",{name:/Xác nhận xe vào|Đang ghi nhận/});await t.page.waitForFunction(()=>[...document.querySelectorAll('[role=dialog] button')].some(x=>x.textContent==="Xác nhận xe vào"&&!x.disabled));
  await d.getByLabel("Biển số xe").fill("DEMO-SHELL");await b.click();await waitUntil(()=>t.writes.length===1);assert.equal(await b.isDisabled(),true);assert.equal(await d.getByText(/Đã ghi nhận xe/).count(),0);t.entryHold.release();await d.getByText(/Đã ghi nhận xe DEMO-SHELL vào bãi thành công/).waitFor();assert.equal(t.writes.length,1);
 });
 await test("Shell offline proof from A permits only A; B cannot inherit",{},async t=>{
  await t.confirmed();await t.offline();await t.page.getByRole("link",{name:"Quay lại Vận hành"}).click();let d=await t.openShell();
  const b=d.getByRole("button",{name:"Lưu tạm (chưa xác nhận)"});assert.equal(await b.isEnabled(),true);await d.getByLabel("Biển số xe").fill("DEMO-SHELL-OFFLINE");await b.click();await d.getByText(/CHƯA được máy chủ xác nhận/).waitFor();await t.page.getByText(/Ghi tạm trong phiên: 1. Chưa đồng bộ tự động; tải lại có thể mất/).waitFor();assert.equal(t.writes.length,0);
  await d.getByRole("button",{name:"Đóng hộp thoại"}).click();await t.page.getByLabel("Chọn bãi xe đang quản lý").selectOption(B);d=await t.openShell();assert.equal(await d.getByRole("button",{name:"Lưu tạm (chưa xác nhận)"}).isDisabled(),true);assert.equal(t.writes.length,0);
  await d.getByRole("button",{name:"Đóng hộp thoại"}).click();await t.page.getByRole("button",{name:"Tắt chế độ Ngoại tuyến"}).click();
  await t.page.getByText(/Ghi tạm trong phiên: 1. Chưa đồng bộ tự động; tải lại có thể mất/).waitFor();assert.equal(t.writes.length,0);
  await t.page.setViewportSize({width:390,height:844});assert(await t.page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
 });
}finally{await browser.close();}
console.log(JSON.stringify({passed:pass,failed:failures.length,failures}));if(failures.length)process.exitCode=1;
