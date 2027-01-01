// Production browser against synthetic loopback fixtures; no real auth, payment, camera or provider.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {dirname,resolve,join} from "node:path";
import {fileURLToPath} from "node:url";
import {mkdirSync} from "node:fs";
import {tmpdir} from "node:os";
const require=createRequire(import.meta.url),{chromium}=require("playwright"),nextBin=require.resolve("next/dist/bin/next");
const appDir=resolve(dirname(fileURLToPath(import.meta.url)),"../../../..");
const reserve=createServer(),port=await new Promise(ok=>reserve.listen(0,"127.0.0.1",()=>ok(reserve.address().port)));
await new Promise(ok=>reserve.close(ok));
const origin=`http://127.0.0.1:${port}`;
const env={...process.env,SMARTPARK_API_URL:"http://127.0.0.1:9",SMARTPARK_STAGING_GATE_ENABLED:"false",NEXT_TELEMETRY_DISABLED:"1"};
delete env.SMARTPARK_STAGING_ACCESS_TOKEN;
const child=spawn(process.execPath,[nextBin,"start","--hostname","127.0.0.1","--port",String(port)],{cwd:appDir,env,stdio:"ignore",windowsHide:true});
const lotA="11000000-0000-4000-8000-000000000001",lotB="11000000-0000-4000-8000-000000000002",actor="22000000-0000-4000-8000-000000000001";
const id=n=>"33000000-0000-4000-8000-"+String(n).padStart(12,"0");
const out=process.env.HANDOVER_EVIDENCE_DIR??join(tmpdir(),"SP-handover-ui-evidence");mkdirSync(out,{recursive:true});
function snapshot(lot,prefix,role="GUARD"){
 const attention=Array.from({length:20},(_,i)=>({sessionId:id(i+1),plate:`${prefix}-${i+1}`,entryAt:new Date(Date.UTC(2026,11,30,9,0,i)).toISOString(),
   status:i===0?"ACTIVE":i===1?"PAID":"AWAITING_PAYMENT",pricingStatus:i===0?"PENDING_CALCULATION":i===1?"FINALIZED":"LEGACY",
   recordedFeeVnd:i===0?null:i===1?0:10000,knownTheftLocked:i===3}));
 return {lotId:lot,asOf:"2026-12-30T10:00:00Z",shiftManagementEnabled:true,photoCaptureEnabled:false,
  presence:{total:25,active:1,awaitingPayment:20,paidWaitingExit:3,exception:1,pendingPrice:1,knownTheftLocked:1,attentionTotal:25},
  attention,attentionTruncated:true,ownShift:{state:"RECORDED_OPEN_SHIFT",shiftId:id(100),openedAt:"2026-12-30T08:00:00Z",
   openingCashVnd:null,countedCashVnd:null,expectedCashVnd:null,differenceVnd:null,verifiedParkingCashVnd:null,
   assistedTopups:{verifiedCount:1,verifiedAmountVnd:15000,coverage:"VERIFIED_RECORDS_ONLY"},recordedParkingCashPaymentCount:0},
  lotRecordedOpenShiftCount:role==="GUARD"?null:4,entryEvidence:{retainedReady:1,reserved:2,unavailable:3,noAssociation:19},
  recordedManualMissingEntry:2,exceptions:{openSessionExceptions:1,openDeviceIncidents:2,completeQueue:false}};
}
const deferred=()=>{let resolve;const promise=new Promise(ok=>resolve=ok);return {promise,resolve};};
let browser,passed=0;const failures=[];
async function test(name,fn){
 let ctx;
 try{ctx=await browser.newContext({viewport:{width:1024,height:850}});await fn(ctx);console.log("PASS",name);passed++;}
 catch(e){console.log("FAIL",name,String(e));failures.push(name);}finally{await ctx?.close();}
}
async function setup(ctx,{width=1024,role="GUARD",handler,path="/operations/handover"}={}){
 const page=await ctx.newPage();await page.setViewportSize({width,height:850});page.setDefaultTimeout(18000);
 const requests=[],unexpected=[],errors=[];let handoverReads=0;
 page.on("pageerror",err=>errors.push(err.message));
 await page.addInitScript(()=>Object.defineProperty(navigator.mediaDevices,"getUserMedia",{configurable:true,value:()=>{window.__unexpectedCamera=true;return Promise.reject(new Error("camera blocked"))}}));
 await ctx.route("**/*",async route=>{
  const req=route.request(),u=new URL(req.url()),p=u.pathname,m=req.method();
  if(u.origin!==origin)return route.abort();
  if(!p.startsWith("/api/backend/")){if(p.startsWith("/api/")){unexpected.push(m+" "+p);return route.abort();}return route.continue();}
  if(p.includes("/auth/"))return route.fulfill({json:{accessToken:"synthetic",userId:actor,smartId:"TEST",fullName:"Synthetic",roles:[{role,lotId:lotA},{role:role==="GUARD"?"MANAGER":"GUARD",lotId:lotB}]}});
  if(m!=="GET"){unexpected.push(m+" "+p);return route.abort();}
  let json=[],status=200;
  if(p.endsWith("/lots"))json=[{id:lotA,name:"Bãi A",address:"Synthetic",capacity:50,present:25,held:0,operatingMode:"MANUAL",lotType:"PUBLIC"},{id:lotB,name:"Bãi B",address:"Synthetic",capacity:50,present:25,held:0,operatingMode:"MANUAL",lotType:"PUBLIC"}];
  else if(p.endsWith("/workspace"))json={lotId:p.split("/").at(-2),operatingMode:"MANUAL",configVersion:1,actorRoles:[p.includes(lotB)?(role==="GUARD"?"MANAGER":"GUARD"):role],enabledCapabilities:["MANUAL_ENTRY","QR_SCAN"],allowedActions:["GATE_MANUAL_ENTRY","GATE_MANUAL_EXIT","GATE_QR_SCAN"]};
  else if(p.endsWith("/capabilities"))json={lotId:p.split("/").at(-2),configVersion:1,capabilities:[]};
  else if(p.endsWith("/sessions"))json=[{id:id(500),lotId:p.includes(lotB)?lotB:lotA,plate:"OPS-SYNTH",vehicleType:"CAR",customerName:"Synthetic",smartId:"TEST",entryAt:"2026-12-30T09:00:00Z",totalFee:10000,pricingStatus:"LEGACY",status:"ACTIVE",ticketQrCode:"SYNTH",theftLocked:false,requiresSmartPassQr:false,exitQrVerified:false,parkingNote:null}];
  else if(p.endsWith("/handover")){
   const scopedLot=p.includes(lotB)?lotB:lotA,currentRole=scopedLot===lotA?role:(role==="GUARD"?"MANAGER":"GUARD");
   handoverReads++;requests.push(scopedLot);
   const data=handler?await handler(scopedLot,handoverReads,currentRole):{json:snapshot(scopedLot,scopedLot===lotA?"SYNTH-A":"SYNTH-B",currentRole)};
   status=data.status??200;json=data.json;
  }else if(p.endsWith("/finance")||p.endsWith("/devices"))json={};
  try{return await route.fulfill({status,json});}catch{/* old page/route abandoned */}
 });
 await page.goto(origin+path,{waitUntil:"domcontentloaded"});
 const check=async()=>{assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);assert.equal(await page.evaluate(()=>Boolean(window.__unexpectedCamera)),false);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),"horizontal overflow");};
 return {page,requests,check};
}
try{
 for(let i=0;i<100;i++){try{if((await fetch(origin+"/login")).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"})});
 for(const width of [360,390,1024,1440])await test(`read-only layout ${width}`,async ctx=>{
  const t=await setup(ctx,{width,path:"/operations"}),p=t.page;
  await p.locator("[data-session-row]:visible").filter({hasText:"OPS-SYNTH"}).first().waitFor();assert.equal(t.requests.length,0);
  await p.getByRole("link",{name:"Bàn giao ca",exact:true}).click();
  await p.getByText("SYNTH-A-1",{exact:true}).waitFor();
  assert.equal(await p.locator("[data-handover-row]").count(),20);
  assert.equal(await p.getByText("Số ca mở được ghi nhận tại bãi:",{exact:false}).count(),0);
  await p.getByText("20 / 25 phiên cần chú ý",{exact:false}).waitFor();
  const pending=p.locator("[data-handover-row]").filter({hasText:"SYNTH-A-1"}).first();
  await pending.getByText("Chờ tính phí",{exact:true}).waitFor();assert.equal(await pending.getByText("0 đ",{exact:true}).count(),0);
  await p.locator("[data-handover-row]").filter({hasText:"SYNTH-A-2"}).first().getByText("0 đ",{exact:true}).waitFor();
  await p.getByText("Chưa xác nhận",{exact:true}).first().waitFor();
  await p.screenshot({path:join(out,`handover-${width}.png`),fullPage:true});
  if(width===390){
    const jump=p.getByRole("link",{name:/Ca của tôi/});await jump.focus();await jump.press("Enter");
    await p.waitForURL(/#handover-shift$/);
    await p.getByRole("heading",{name:"Ca của tôi",exact:true}).waitFor();
  }
  assert.equal(t.requests.length,1);await t.check();
 });
 await test("manager scoped aggregate and malformed data fail closed",async ctx=>{
  let malformed=false;const t=await setup(ctx,{role:"MANAGER",handler:(lot,n,role)=>{const data=snapshot(lot,"MANAGER",role);
   if(malformed)data.attention[0].recordedFeeVnd=0;return {json:data};}});const p=t.page;
  await p.getByText("MANAGER-1",{exact:true}).waitFor();
  await p.getByText("Số ca mở được ghi nhận tại bãi: 4",{exact:true}).waitFor();
  malformed=true;await p.getByRole("button",{name:"Tải lại bản ghi"}).click();await p.getByRole("alert").filter({hasText:"Không thể xác nhận dữ liệu bàn giao"}).waitFor();
  assert.equal(await p.locator("[data-handover-row]").count(),0);await t.check();
 });
 await test("503 and 403 discard previous snapshot, recovery only after fresh GET",async ctx=>{
  let status=200;const t=await setup(ctx,{handler:(lot,n,role)=>({status,json:status===200?snapshot(lot,`FRESH-${n}`,role):{code:"FAIL"}})});const p=t.page;
  await p.getByText("FRESH-1-1",{exact:true}).waitFor();
  status=503;await p.getByRole("button",{name:"Tải lại bản ghi"}).click();await p.getByRole("alert").filter({hasText:"Không thể xác nhận"}).waitFor();assert.equal(await p.locator("[data-handover-row]").count(),0);
  status=403;await p.getByRole("button",{name:"Tải lại bản ghi"}).click();await p.getByRole("alert").filter({hasText:"Không có quyền"}).waitFor();assert.equal(await p.locator("[data-handover-row]").count(),0);
  status=200;await p.getByRole("button",{name:"Tải lại bản ghi"}).click();await p.getByText("FRESH-4-1",{exact:true}).waitFor();await t.check();
 });
 await test("late A response cannot revive across A→B→A scope and role",async ctx=>{
  const delayed=deferred(),started=deferred();let aCount=0;const t=await setup(ctx,{handler:async(lot,n,role)=>{
   if(lot===lotA&&++aCount===1){started.resolve();await delayed.promise;return{json:snapshot(lot,"OLD",role)};}
   return{json:snapshot(lot,lot===lotA?"NEW":"B",role)};
  }});const p=t.page;await Promise.race([started.promise,new Promise((_,reject)=>setTimeout(()=>reject(new Error("A request did not start")),18000))]);
  const select=p.locator("select").first();await select.selectOption(lotB);await p.getByText("B-1",{exact:true}).waitFor();
  await p.getByText("Số ca mở được ghi nhận tại bãi: 4",{exact:true}).waitFor();
  await select.selectOption(lotA);await p.getByText("NEW-1",{exact:true}).waitFor();delayed.resolve();await p.waitForTimeout(400);
  assert.equal(await p.getByText("OLD-1",{exact:true}).count(),0);assert.equal(await p.getByText("B-1",{exact:true}).count(),0);
  assert.equal(await p.getByText("Số ca mở được ghi nhận tại bãi: 4",{exact:true}).count(),0);await t.check();
 });
 await test("offline handover hides prior snapshot and sends no GET",async ctx=>{
  const t=await setup(ctx);const p=t.page;await p.getByText("SYNTH-A-1",{exact:true}).waitFor();
  await p.getByRole("link",{name:"Vận hành",exact:true}).first().click();await p.getByRole("button",{name:/Giả lập mất mạng/}).click();
  const n=t.requests.length;await p.getByRole("link",{name:"Bàn giao ca",exact:true}).click();
  await p.getByRole("status").filter({hasText:"Chưa xác nhận quyền hoặc kết nối"}).waitFor();
  assert.equal(t.requests.length,n);assert.equal(await p.locator("[data-handover-row]").count(),0);await t.check();
 });
}finally{await browser?.close();if(child.exitCode===null){const done=new Promise(r=>child.once("exit",r));child.kill();await Promise.race([done,new Promise(r=>setTimeout(r,3000))]);}}
console.log(JSON.stringify({passed,failed:failures.length,failures}));if(failures.length)process.exitCode=1;
