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
function completeOverlap(lot,prefix,role){
 const data=snapshot(lot,prefix,role);
 data.presence={total:5,active:2,awaitingPayment:1,paidWaitingExit:1,exception:1,pendingPrice:2,knownTheftLocked:2,attentionTotal:4};
 data.attention=data.attention.slice(0,4);
 const statuses=["ACTIVE","AWAITING_PAYMENT","PAID","EXCEPTION"];
 data.attention.forEach((row,i)=>{row.status=statuses[i];row.pricingStatus=i<2?"PENDING_CALCULATION":i===2?"FINALIZED":"LEGACY";row.recordedFeeVnd=i<2?null:i===2?0:10000;row.knownTheftLocked=i===0||i===3;});
 data.attentionTruncated=false;data.entryEvidence={retainedReady:1,reserved:1,unavailable:1,noAssociation:2};data.recordedManualMissingEntry=1;
 return data;
}
const deferred=()=>{let resolve;const promise=new Promise(ok=>resolve=ok);return {promise,resolve};};
let browser,passed=0;const failures=[];
async function test(name,fn){
 let ctx;
 try{ctx=await browser.newContext({viewport:{width:1024,height:850}});await fn(ctx);console.log("PASS",name);passed++;}
 catch(e){console.log("FAIL",name,String(e));failures.push(name);}finally{await ctx?.close();}
}
async function setup(ctx,{width=1024,role="GUARD",handler,path="/operations/handover",authState={actor,role,serial:0},clock=false}={}){
 const page=await ctx.newPage();await page.setViewportSize({width,height:850});page.setDefaultTimeout(18000);
 const requests=[],unexpected=[],errors=[];let handoverReads=0;if(clock)await page.clock.install();
 page.on("pageerror",err=>errors.push(err.message));
 await page.addInitScript(()=>Object.defineProperty(navigator.mediaDevices,"getUserMedia",{configurable:true,value:()=>{window.__unexpectedCamera=true;return Promise.reject(new Error("camera blocked"))}}));
 await ctx.route("**/*",async route=>{
  const req=route.request(),u=new URL(req.url()),p=u.pathname,m=req.method();
  if(u.origin!==origin)return route.abort();
  if(!p.startsWith("/api/backend/")){if(p.startsWith("/api/")){unexpected.push(m+" "+p);return route.abort();}return route.continue();}
  if(p.includes("/auth/")){authState.serial++;return route.fulfill({json:{accessToken:"synthetic-"+authState.serial,userId:authState.actor,smartId:"TEST",fullName:"Synthetic",roles:[{role:authState.role,lotId:lotA},{role:authState.role==="GUARD"?"MANAGER":"GUARD",lotId:lotB}]}});}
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
 for(const shape of ["wrong-lot","duplicate","cash-nonnull","attention-underreported","rows-contradict-aggregate","union-overreported","status-count-mismatch","omitted-pending-contradiction","omitted-active-no-reason","complete-subset-mismatch"]){
  await test("malformed snapshot fails closed: "+shape,async ctx=>{
   const t=await setup(ctx,{handler:(lot,n,role)=>{
    const data=snapshot(lot,"MALFORMED",role);
    if(shape==="wrong-lot")data.lotId=lotB;
    if(shape==="duplicate")data.attention[1].sessionId=data.attention[0].sessionId;
    if(shape==="cash-nonnull")data.ownShift.openingCashVnd=50000;
    if(shape==="attention-underreported"){data.attention=[];data.presence.attentionTotal=0;data.attentionTruncated=false;}
    if(shape==="rows-contradict-aggregate"){data.presence.knownTheftLocked=0;}
    if(shape==="union-overreported"){
      data.presence={total:25,active:25,awaitingPayment:0,paidWaitingExit:0,exception:0,pendingPrice:1,knownTheftLocked:1,attentionTotal:3};
      data.attention=data.attention.slice(0,3);data.attentionTruncated=false;
      data.attention.forEach((row,i)=>{row.status="ACTIVE";row.pricingStatus=i===1?"LEGACY":"PENDING_CALCULATION";row.recordedFeeVnd=i===1?10000:null;row.knownTheftLocked=i===1;});
    }
    if(shape==="status-count-mismatch"){data.presence.awaitingPayment=1;data.presence.paidWaitingExit=22;}
    if(shape==="omitted-pending-contradiction"){data.presence.pendingPrice=22;}
    if(shape==="omitted-active-no-reason"){
      data.presence={total:25,active:5,awaitingPayment:20,paidWaitingExit:0,exception:0,pendingPrice:5,knownTheftLocked:0,attentionTotal:25};
      data.attention.forEach((row,i)=>{row.status="AWAITING_PAYMENT";row.pricingStatus=i<5?"PENDING_CALCULATION":"LEGACY";row.recordedFeeVnd=i<5?null:10000;row.knownTheftLocked=false;});
    }
    if(shape==="complete-subset-mismatch"){
      const complete=completeOverlap(lot,"MALFORMED",role);complete.presence.pendingPrice=3;return {json:complete};
    }
    return {json:data};
   }});const p=t.page;
   await Promise.race([p.getByText(/Không thể xác nhận dữ liệu bàn giao/).waitFor(),p.locator("[data-handover-row]").first().waitFor(),p.getByText("Không có phiên cần chú ý được ghi nhận.",{exact:true}).waitFor()]);
   const error=await p.getByText(/Không thể xác nhận dữ liệu bàn giao/).count();
   const rows=await p.locator("[data-handover-row]").count(),empty=await p.getByText("Không có phiên cần chú ý được ghi nhận.",{exact:true}).count();
   console.log("OBS",shape,JSON.stringify({error,rows,empty}));
   assert.equal(error,1);assert.equal(rows,0);assert.equal(empty,0);await t.check();
  });
 }
 await test("complete attention union preserves legitimate overlapping pending and theft flags",async ctx=>{
   const t=await setup(ctx,{handler:(lot,n,role)=>({json:completeOverlap(lot,"OVERLAP",role)})});const p=t.page;
   await p.getByText("OVERLAP-1",{exact:true}).waitFor();assert.equal(await p.locator("[data-handover-row]").count(),4);
   assert.equal(await p.getByText("4 / 4 phiên cần chú ý",{exact:false}).count(),1);await t.check();
 });
 await test("unknown topup provenance is not actual cash",async ctx=>{
   const t=await setup(ctx,{handler:(lot,n,role)=>{const d=snapshot(lot,"UNKNOWN",role);d.ownShift.assistedTopups={verifiedCount:1,verifiedAmountVnd:null,coverage:"UNKNOWN_PROVENANCE"};return {json:d}}});
   const p=t.page;await p.getByText("UNKNOWN-1",{exact:true}).waitFor();const section=p.getByRole("heading",{name:"Nạp hộ trước đây có bản ghi xác minh"}).locator("..");
   await section.getByText("Chưa xác nhận",{exact:true}).waitFor();assert.equal(await section.getByText("0 đ",{exact:true}).count(),0);assert.match(await section.innerText(),/chưa xác nhận số tiền/);await t.check();
 });
 await test("genuinely empty present sessions, no open shift doesn't invent cash",async ctx=>{
   const t=await setup(ctx,{handler:(lot,n,role)=>{const d=snapshot(lot,"EMPTY",role);
    d.presence={total:0,active:0,awaitingPayment:0,paidWaitingExit:0,exception:0,pendingPrice:0,knownTheftLocked:0,attentionTotal:0};
    d.attention=[];d.attentionTruncated=false;d.entryEvidence={retainedReady:0,reserved:0,unavailable:0,noAssociation:0};d.recordedManualMissingEntry=0;
    d.ownShift={state:"NO_OPEN_SHIFT",shiftId:null,openedAt:null,openingCashVnd:null,countedCashVnd:null,expectedCashVnd:null,differenceVnd:null,verifiedParkingCashVnd:null,assistedTopups:null,recordedParkingCashPaymentCount:null};
    return {json:d}}});const p=t.page;await p.getByText("Không có phiên cần chú ý được ghi nhận.",{exact:true}).waitFor();
   await p.getByText("Chưa có ca mở được ghi nhận",{exact:true}).waitFor();assert.match(await p.getByText("Xe còn trong bãi",{exact:true}).locator("..").innerText(),/\n0$/);
   const shift=p.getByRole("heading",{name:"Ca của tôi",exact:true}).locator("..");assert.equal(await shift.getByText("0 đ",{exact:true}).count(),0);assert.ok((await shift.getByText("Chưa xác nhận",{exact:true}).count())>=4);await t.check();
 });
 await test("silent actor token rotation invalidates old handover scope",async ctx=>{
   const authState={actor,role:"GUARD",serial:0},held=deferred(),started=deferred();let aReads=0;
   const t=await setup(ctx,{clock:true,authState,handler:async(lot,n,role)=>{
    if(authState.actor===actor&&++aReads===2){started.resolve();await held.promise;return {json:snapshot(lot,"OLD-A",role)};}
    return {json:snapshot(lot,authState.actor===actor?"A":"NEW-B",authState.role)};
   }});const p=t.page;await p.getByText("A-1",{exact:true}).waitFor();
   await p.getByRole("button",{name:"Tải lại bản ghi"}).click();await Promise.race([started.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error("held request missing")),10000))]);
   authState.actor="22000000-0000-4000-8000-000000000002";authState.role="MANAGER";await p.clock.fastForward(8*60*1000+100);
   await p.getByText("NEW-B-1",{exact:true}).waitFor();held.resolve();await p.waitForTimeout(300);
   assert.equal(await p.getByText("OLD-A-1",{exact:true}).count(),0);assert.equal(await p.getByText("A-1",{exact:true}).count(),0);await t.check();
 });
}finally{await browser?.close();if(child.exitCode===null){const done=new Promise(r=>child.once("exit",r));child.kill();await Promise.race([done,new Promise(r=>setTimeout(r,3000))]);}}
console.log(JSON.stringify({passed,failed:failures.length,failures}));if(failures.length)process.exitCode=1;
