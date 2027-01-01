// Actual production Next UI, synthetic browser routing only. No real account, gate, payment or network.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";
const require=createRequire(import.meta.url),{chromium}=require("playwright"),nextBin=require.resolve("next/dist/bin/next");
const appDir=resolve(dirname(fileURLToPath(import.meta.url)),"../../../..");
const reserve=createServer(),port=await new Promise(ok=>reserve.listen(0,"127.0.0.1",()=>ok(reserve.address().port)));await new Promise(ok=>reserve.close(ok));
const origin=`http://127.0.0.1:${port}`;
const env={...process.env,SMARTPARK_API_URL:"http://127.0.0.1:9",SMARTPARK_STAGING_GATE_ENABLED:"false",NEXT_TELEMETRY_DISABLED:"1"};delete env.SMARTPARK_STAGING_ACCESS_TOKEN;
const child=spawn(process.execPath,[nextBin,"start","--hostname","127.0.0.1","--port",String(port)],{cwd:appDir,env,stdio:"ignore",windowsHide:true});
const lotA="11000000-0000-4000-8000-000000000001",lotB="11000000-0000-4000-8000-000000000002",actor="22000000-0000-4000-8000-000000000001";
const id=n=>"33000000-0000-4000-8000-"+String(n).padStart(12,"0");
const deferred=()=>{let resolve;const promise=new Promise(ok=>resolve=ok);return {promise,resolve};};
const waitSignal=(signal)=>Promise.race([signal.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error("held request missing")),12000))]);
const lotRows=(a=3,b=7)=>[
 {id:lotA,name:"Bãi A",address:"Synthetic",capacity:50,present:a,held:2,available:Math.max(0,48-a),operatingMode:"MANUAL",lotType:"PUBLIC",uiPreset:"STANDARD",configVersion:1},
 {id:lotB,name:"Bãi B",address:"Synthetic",capacity:60,present:b,held:3,available:Math.max(0,57-b),operatingMode:"MANUAL",lotType:"PUBLIC",uiPreset:"STANDARD",configVersion:1}
];
function handover(lot,prefix,n=1,role="GUARD"){
 return {lotId:lot,asOf:"2026-12-30T10:00:00Z",shiftManagementEnabled:true,photoCaptureEnabled:false,
  presence:{total:n,active:n,awaitingPayment:0,paidWaitingExit:0,exception:0,pendingPrice:n,knownTheftLocked:0,attentionTotal:n},
  attention:Array.from({length:n},(_,i)=>({sessionId:id(i+1),plate:`${prefix}-${i+1}`,entryAt:new Date(Date.UTC(2026,11,30,9,0,i)).toISOString(),
   status:"ACTIVE",pricingStatus:"PENDING_CALCULATION",recordedFeeVnd:null,knownTheftLocked:false})),
  attentionTruncated:false,ownShift:{state:"NO_OPEN_SHIFT",shiftId:null,openedAt:null,openingCashVnd:null,countedCashVnd:null,expectedCashVnd:null,differenceVnd:null,verifiedParkingCashVnd:null,assistedTopups:null,recordedParkingCashPaymentCount:null},
  lotRecordedOpenShiftCount:role==="GUARD"?null:1,entryEvidence:{retainedReady:0,reserved:0,unavailable:0,noAssociation:n},recordedManualMissingEntry:0,
  exceptions:{openSessionExceptions:0,openDeviceIncidents:0,completeQueue:false}};
}
let browser,passed=0;const failures=[];
async function test(name,fn){let ctx;try{ctx=await browser.newContext({viewport:{width:1024,height:850}});await fn(ctx);passed++;console.log("PASS",name);}catch(e){failures.push(name);console.log("FAIL",name,String(e));}finally{await ctx?.close();}}
async function setup(ctx,{width=1024,path="/",onLots,onHandover,authRoles}={}){
 const page=await ctx.newPage();await page.setViewportSize({width,height:850});page.setDefaultTimeout(18000);await page.clock.install();
 const calls=[],errors=[],unexpected=[],aborts=[];let lots=0,handovers=0;
 page.on("pageerror",err=>errors.push(err.message));page.on("requestfailed",req=>{if(req.url().includes("/partner/lots"))aborts.push(req.url());});
 await page.addInitScript(()=>{
  let visible="visible",online=true;
  Object.defineProperty(document,"visibilityState",{configurable:true,get:()=>visible});
  Object.defineProperty(navigator,"onLine",{configurable:true,get:()=>online});
  window.__visibility=value=>{visible=value;document.dispatchEvent(new Event("visibilitychange"));};
  window.__online=value=>{online=value;window.dispatchEvent(new Event(value?"online":"offline"));};
  Object.defineProperty(navigator.mediaDevices,"getUserMedia",{configurable:true,value:()=>{window.__unexpectedCamera=true;return Promise.reject(new Error("camera blocked"));}});
 });
 await ctx.route("**/*",async route=>{
  const req=route.request(),u=new URL(req.url()),p=u.pathname,m=req.method();
  if(u.origin!==origin)return route.abort();
  if(!p.startsWith("/api/backend/")){if(p.startsWith("/api/")){unexpected.push(m+" "+p);return route.abort();}return route.continue();}
  calls.push({p,m});
  if(p.includes("/auth/refresh"))return route.fulfill({json:{accessToken:"synthetic-only",userId:actor,smartId:"TEST",fullName:"Synthetic",roles:authRoles?authRoles():[{role:"GUARD",lotId:lotA},{role:"MANAGER",lotId:lotB}]}});
  if(m!=="GET"){unexpected.push(m+" "+p);return route.abort();}
  let json=[],status=200;
  if(p.endsWith("/partner/lots")){
   ++lots;const result=onLots?await onLots(lots):{json:lotRows()};json=result.json;status=result.status??200;
  }else if(p.endsWith("/public/lots"))json=[];
  else if(p.endsWith("/handover")){
   ++handovers;const lot=p.includes(lotB)?lotB:lotA,role=lot===lotB?"MANAGER":"GUARD";
   const result=onHandover?await onHandover(handovers,lot,role):{json:handover(lot,"HAND",1,role)};json=result.json;status=result.status??200;
  }else if(p.endsWith("/workspace"))json={lotId:p.split("/").at(-2),operatingMode:"MANUAL",configVersion:1,actorRoles:[p.includes(lotB)?"MANAGER":"GUARD"],enabledCapabilities:["MANUAL_ENTRY","QR_SCAN"],allowedActions:["GATE_MANUAL_ENTRY","GATE_MANUAL_EXIT","GATE_QR_SCAN"]};
  else if(p.endsWith("/capabilities"))json={lotId:p.split("/").at(-2),configVersion:1,capabilities:[]};
  else if(p.endsWith("/sessions"))json=[];
  else if(p.endsWith("/finance")||p.endsWith("/devices"))json={};
  try{await route.fulfill({status,json});}catch{/* cancelled fetch intentionally no stale adoption */}
 });
 await page.goto(origin+path,{waitUntil:"domcontentloaded"});
 const waitCount=async(fn,count)=>{for(let i=0;i<100;i++){if(fn()===count)return;await new Promise(ok=>setTimeout(ok,50));}assert.equal(fn(),count);};
 const check=async()=>{assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);assert.equal(await page.evaluate(()=>Boolean(window.__unexpectedCamera)),false);assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));};
 const capacity=()=>page.locator("[data-capacity-refresh]");
 const card=()=>page.locator("section[aria-label=\"Sức chứa bãi xe\"] article").nth(1);
 return {page,calls,aborts,lots:()=>lots,handovers:()=>handovers,waitCount,check,capacity,card};
}
try{
 for(let i=0;i<100;i++){try{if((await fetch(origin+"/login")).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"})});
 for(const width of [360,390,1024,1440])await test(`selected lot fresh capacity ${width}`,async ctx=>{
  const t=await setup(ctx,{width}),p=t.page;await t.capacity().getByText(/Lần tải thành công/).waitFor();
  await t.card().getByText("3 xe",{exact:true}).waitFor();
  assert.equal(await p.locator("select").first().locator("option").first().textContent(),"Bãi A");
  assert.equal(t.lots(),2);assert.equal(t.handovers(),0);await t.check();
 });
 await test("lot identity all roles, same-name lot ID and mobile scope",async ctx=>{
  const base=()=>lotRows().map((row,i)=>({...row,name:"Same name",lotType:i?"MINI_APARTMENT":"HOUSEHOLD",operatingMode:i?"SEMI_AUTOMATED":"MANUAL"}));
  let roleA="OWNER";const t=await setup(ctx,{width:390,onLots:()=>({json:base()}),authRoles:()=>[{role:roleA,lotId:lotA},{role:"MANAGER",lotId:lotB}]}),p=t.page;
  const info=p.locator("[data-lot-identity]"),values=()=>info.locator("dd").allTextContents();
  await info.getByText("Chủ bãi",{exact:true}).waitFor();assert.deepEqual(await values(),["Hộ gia đình","Thủ công","Chủ bãi"]);
  const select=p.locator("select").first();await select.selectOption(lotB);await info.getByText("Quản lý",{exact:true}).waitFor();assert.deepEqual(await values(),["Chung cư mini","Bán tự động","Quản lý"]);
  await select.selectOption(lotA);await info.getByText("Chủ bãi",{exact:true}).waitFor();
  roleA="GUARD";await p.clock.fastForward(481000);await info.getByText("Bảo vệ",{exact:true}).waitFor();assert.deepEqual(await values(),["Hộ gia đình","Thủ công","Bảo vệ"]);await t.check();
 });
 await test("lot identity malformed optional fields preserve numeric capacity; error/offline unknown",async ctx=>{
  let state="malformed";const t=await setup(ctx,{onLots:()=>({status:state==="error"?503:200,json:lotRows().map(row=>({...row,lotType:state==="malformed"?"UNKNOWN":"OFFICE",operatingMode:state==="malformed"?null:"AUTOMATED"}))})}),p=t.page;
  const info=p.locator("[data-lot-identity]"),values=()=>info.locator("dd").allTextContents();
  await info.getByText("Bảo vệ",{exact:true}).waitFor();assert.deepEqual(await values(),["Chưa xác nhận","Chưa xác nhận","Bảo vệ"]);await t.card().getByText("3 xe",{exact:true}).waitFor();
  state="valid";await p.getByRole("button",{name:"Tải lại sức chứa"}).click();await info.getByText("Tự động",{exact:true}).waitFor();assert.deepEqual(await values(),["Văn phòng","Tự động","Bảo vệ"]);
  state="error";await p.getByRole("button",{name:"Tải lại sức chứa"}).click();await t.capacity().getByText(/Không thể xác nhận/).waitFor();assert.deepEqual(await values(),Array(3).fill("Chưa xác nhận"));
  state="valid";await p.getByRole("button",{name:"Tải lại sức chứa"}).click();await info.getByText("Tự động",{exact:true}).waitFor();await p.evaluate(()=>window.__online(false));await t.capacity().getByText(/Mất kết nối/).waitFor();assert.deepEqual(await values(),Array(3).fill("Chưa xác nhận"));await t.check();
 });
 await test("30s after completion, one in-flight, no full provider reload",async ctx=>{
  const held=deferred(),started=deferred();const t=await setup(ctx,{onLots:async n=>{
   if(n===3){started.resolve();await held.promise;return{json:lotRows(9)};}return{json:lotRows(n>=4?11:3)};
  }});const p=t.page;await t.capacity().getByText(/Lần tải thành công/).waitFor();const bootstrapReads=()=>t.calls.filter(c=>!c.p.endsWith("/partner/lots")).length;await t.waitCount(bootstrapReads,9);const other=bootstrapReads();
  await p.clock.fastForward(29000);assert.equal(t.lots(),2);
  await p.clock.fastForward(1000);await waitSignal(started);await t.capacity().getByText(/Đang cập nhật/).waitFor();
  await p.clock.fastForward(10000);assert.equal(t.lots(),3);assert.equal(t.calls.filter(c=>!c.p.endsWith("/partner/lots")).length,other);
  held.resolve();await t.card().getByText("9 xe",{exact:true}).waitFor();await p.clock.fastForward(29000);assert.equal(t.lots(),3);
  await p.clock.fastForward(1000);await t.waitCount(t.lots,4);await t.card().getByText("11 xe",{exact:true}).waitFor();assert.equal(t.calls.filter(c=>!c.p.endsWith("/partner/lots")).length,other);await t.check();
 });
 await test("hung foreground read times out after 15s, clears old, retries only after 30s",async ctx=>{
  const held=deferred(),started=deferred();const t=await setup(ctx,{onLots:async n=>{
   if(n===3){started.resolve();await held.promise;return{json:lotRows(44)};}return{json:lotRows(n>=4?12:3)};
  }});const p=t.page;await t.card().getByText("3 xe",{exact:true}).waitFor();
  await p.getByRole("button",{name:"Tải lại sức chứa"}).click();await waitSignal(started);
  await p.clock.fastForward(14000);assert.equal(t.lots(),3);
  await p.clock.fastForward(1000);await t.capacity().getByText(/Không thể xác nhận/).waitFor();console.log("OBS unknown capacity card",JSON.stringify(await t.card().innerText()));assert.match((await t.card().locator("span").last().innerText()).trim(),/^[-—]$/);
  assert.equal(t.lots(),3);assert(t.aborts.length>=1,"hung request did not abort");
  await p.clock.fastForward(29000);assert.equal(t.lots(),3);
  await p.clock.fastForward(1000);await t.card().getByText("12 xe",{exact:true}).waitFor();held.resolve();
  await new Promise(ok=>setTimeout(ok,200));assert.equal(await t.card().getByText("44 xe",{exact:true}).count(),0);assert.equal(t.lots(),4);await t.check();
 });
 await test("hidden and offline pause, visibility and reconnect refresh immediately",async ctx=>{
  const t=await setup(ctx,{onLots:n=>({json:lotRows(n+1)})});const p=t.page;await t.card().getByText("3 xe",{exact:true}).waitFor();
  await p.evaluate(()=>window.__visibility("hidden"));await t.capacity().getByText(/Tạm dừng đọc/).waitFor();
  await p.clock.fastForward(90000);assert.equal(t.lots(),2);
  await p.evaluate(()=>window.__visibility("visible"));await t.card().getByText("4 xe",{exact:true}).waitFor();
  await p.evaluate(()=>window.__online(false));await t.capacity().getByText(/Mất kết nối/).waitFor();assert.equal(await t.card().getByText("4 xe",{exact:true}).count(),0);
  await p.clock.fastForward(90000);assert.equal(t.lots(),3);
  await p.evaluate(()=>window.__online(true));await t.card().getByText("5 xe",{exact:true}).waitFor();assert.equal(t.lots(),4);await t.check();
 });
 await test("held A abort/drop on A→B→A and latest capacity only",async ctx=>{
  const held=deferred(),started=deferred();const t=await setup(ctx,{onLots:async n=>{
   if(n===3){started.resolve();await held.promise;return{json:lotRows(44,44)};}return{json:lotRows(n>=5?13:3,n>=4?12:7)};
  }});const p=t.page;await t.card().getByText("3 xe",{exact:true}).waitFor();
  await p.getByRole("button",{name:"Tải lại sức chứa"}).click();await waitSignal(started);
  const select=p.locator("select").first();await select.selectOption(lotB);await t.card().getByText("12 xe",{exact:true}).waitFor();
  await select.selectOption(lotA);await t.card().getByText("13 xe",{exact:true}).waitFor();held.resolve();
  await new Promise(ok=>setTimeout(ok,300));assert.equal(await t.card().getByText("44 xe",{exact:true}).count(),0);
  assert.equal(t.lots(),5);assert(t.aborts.length>=1,"old request did not abort");await t.check();
 });
 await test("401/403/503 and malformed capacity hide unknown and explicit retry recovers",async ctx=>{
  let mode=200;const t=await setup(ctx,{onLots:n=>({status:typeof mode==="number"?mode:200,json:mode===200?lotRows(n+1):mode==="malformed"?lotRows().map(x=>({...x,available:null})):mode==="overcapacity"?lotRows(52):{code:"FAIL"}})}),p=t.page;
  await t.card().getByText("3 xe",{exact:true}).waitFor();
  for(const failure of [401,403,503,"malformed"]){
   mode=failure;await p.getByRole("button",{name:"Tải lại sức chứa"}).click();
   await t.capacity().getByText(failure===401||failure===403?/Không có quyền đọc/:/Không thể xác nhận/).waitFor();
   console.log("OBS unknown capacity card",JSON.stringify(await t.card().innerText()));assert.match((await t.card().locator("span").last().innerText()).trim(),/^[-—]$/);
  }
  mode=200;await p.getByRole("button",{name:"Tải lại sức chứa"}).click();await t.capacity().getByText(/Lần tải thành công/).waitFor();
  mode="overcapacity";await p.getByRole("button",{name:"Tải lại sức chứa"}).click();await t.card().getByText("52 xe",{exact:true}).waitFor();
  await p.locator("section[aria-label=\"Sức chứa bãi xe\"] article").nth(3).getByText("0 chỗ",{exact:true}).waitFor();await t.check();
 });
 await test("handover poll refreshes recorded presence only, paused and stale hidden",async ctx=>{
  const t=await setup(ctx,{path:"/operations/handover",onHandover:(n,lot,role)=>({json:handover(lot,"SHIFT-"+n,Math.min(n,3),role)})});
  const p=t.page;await p.getByText("SHIFT-1-1",{exact:true}).waitFor();const originalLots=t.lots();const initialReads=()=>t.calls.filter(c=>!c.p.endsWith("/handover")).length;await t.waitCount(initialReads,10);const other=initialReads();
  await p.clock.fastForward(29000);assert.equal(t.handovers(),1);await p.clock.fastForward(1000);await p.getByText("SHIFT-2-2",{exact:true}).waitFor();
  assert.equal(t.lots(),originalLots);assert.equal(t.calls.filter(c=>!c.p.endsWith("/handover")).length,other);
  await p.evaluate(()=>window.__visibility("hidden"));await p.getByText(/Mất kết nối hoặc đang tạm dừng/).waitFor();assert.equal(await p.locator("[data-handover-row]").count(),0);
  await p.clock.fastForward(90000);assert.equal(t.handovers(),2);await p.evaluate(()=>window.__visibility("visible"));await p.getByText("SHIFT-3-3",{exact:true}).waitFor();assert.equal(t.handovers(),3);await t.check();
 });
 await test("operations remains action-sensitive: no periodic capacity or handover GET",async ctx=>{
  const t=await setup(ctx,{path:"/operations"}),p=t.page;await t.waitCount(t.lots,1);await p.getByRole("link",{name:"Bàn giao ca"}).waitFor();
  await p.clock.fastForward(120000);assert.equal(t.lots(),1);assert.equal(t.handovers(),0);await t.check();
 });
}finally{await browser?.close();if(child.exitCode===null){const done=new Promise(r=>child.once("exit",r));child.kill();await Promise.race([done,new Promise(r=>setTimeout(r,3000))]);}}
console.log(JSON.stringify({passed,failed:failures.length,failures}));if(failures.length)process.exitCode=1;
