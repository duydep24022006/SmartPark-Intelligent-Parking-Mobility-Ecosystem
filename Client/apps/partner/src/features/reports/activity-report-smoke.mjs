import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";
const require=createRequire(import.meta.url),{chromium}=require("playwright"),nextBin=require.resolve("next/dist/bin/next");
const app=resolve(dirname(fileURLToPath(import.meta.url)),"../../..");
const A="11000000-0000-4000-8000-000000000001",B="11000000-0000-4000-8000-000000000002",actor="22000000-0000-4000-8000-000000000001";
const types=["MOTORBIKE","CAR","BICYCLE","EBIKE","TRUCK"];
let mode="valid",calls=[],release=null,firstHeld=null;
function sample(lot,from,to,n){
 const days=[];for(let t=Date.parse(from);t<=Date.parse(to);t+=86400000)days.push({date:new Date(t).toISOString().slice(0,10),entries:days.length===0?n:0,exits:0});
 return {lotId:lot,from,to,asOf:"2027-01-01T06:00:00Z",days,vehicles:types.map((type,i)=>({type,entries:i===0?n:0,exits:0})),
  currentPresence:{active:2,awaitingPayment:0,paidWaitingExit:1,exception:0,pendingPrice:1},
  currentCapacity:{total:10,present:3,held:2,available:5,observedAt:"2027-01-01T06:00:00Z"},
  parkingPaymentRecords:[{channel:"WALLET",count:1,recordedAmountVnd:"9007199254740993"}],reconciledCashVnd:null,netRevenueVnd:null};
}
const upstream=createServer(async(req,res)=>{
 const u=new URL(req.url,"http://127.0.0.1"),lot=u.pathname.split("/")[5],from=u.searchParams.get("from"),to=u.searchParams.get("to");
 assert.equal(req.method,"GET");assert.equal(req.headers.authorization,"Bearer synthetic-only");assert.equal(req.headers.cookie,undefined);
 calls.push({lot,from,to});let n=lot===A?17:28;
 if(mode==="hold"&&lot===A&&!release){firstHeld?.();await new Promise(r=>release=r);n=99;}
 if(mode==="error"){res.writeHead(503,{"content-type":"application/json"});res.end('{"code":"UNAVAILABLE"}');return;}
 const result=sample(mode==="wrong"?B:lot,from,to,mode==="zero"?0:n);
 if(mode==="malformed")result.vehicles[0].entries=9;
 if(mode==="nullcapacity")result.currentCapacity=null;
 res.writeHead(200,{"content-type":"application/json","set-cookie":"sp_refresh_token=synthetic-invalid","cache-control":"public, max-age=100"});
 res.end(JSON.stringify(result));
});
const upstreamPort=await new Promise(r=>upstream.listen(0,"127.0.0.1",()=>r(upstream.address().port)));
const reserve=createServer(),port=await new Promise(r=>reserve.listen(0,"127.0.0.1",()=>r(reserve.address().port)));await new Promise(r=>reserve.close(r));
const origin="http://127.0.0.1:"+port,env={...process.env,SMARTPARK_API_URL:"http://127.0.0.1:"+upstreamPort,SMARTPARK_STAGING_GATE_ENABLED:"false",NEXT_TELEMETRY_DISABLED:"1"};delete env.SMARTPARK_STAGING_ACCESS_TOKEN;
const child=spawn(process.execPath,[nextBin,"start","--hostname","127.0.0.1","--port",String(port)],{cwd:app,env,stdio:"ignore"});
let browser,passed=0;
const check=async(name,fn)=>{await fn();passed++;console.log("PASS",name);};
const rows=[A,B].map((id,i)=>({id,name:"Synthetic lot "+i,address:"Demo",capacity:10,present:3,held:2,available:5,operatingMode:"MANUAL",lotType:"PUBLIC",uiPreset:"STANDARD",configVersion:1}));
async function page(width,roles){
 const ctx=await browser.newContext({viewport:{width,height:850}}),p=await ctx.newPage();p.setDefaultTimeout(12000);await p.clock.install();
 let errors=[];p.on("pageerror",e=>errors.push(e.message));
 await p.addInitScript(()=>{let on=true;Object.defineProperty(navigator,"onLine",{configurable:true,get:()=>on});window.syntheticOnline=v=>{on=v;window.dispatchEvent(new Event(v?"online":"offline"))};});
 await ctx.route("**/*",async route=>{
  const req=route.request(),u=new URL(req.url()),path=u.pathname;
  if(u.origin!==origin)return route.abort();
  if(!path.startsWith("/api/backend/"))return route.continue();
  if(path.endsWith("/reports/activity"))return route.continue();
  if(path.includes("/auth/refresh"))return route.fulfill({json:{accessToken:"synthetic-only",userId:actor,fullName:"Synthetic",roles:roles()}});
  assert.equal(req.method(),"GET");
  let json=[];
  if(path.endsWith("/partner/lots"))json=rows;
  else if(path.endsWith("/finance")||path.endsWith("/devices"))json={};
  return route.fulfill({json});
 });
 await p.goto(origin+"/reports");return {ctx,p,errors};
}
const reportPath="/api/backend/api/v1/partner/lots/"+A+"/reports/activity";
try{
 for(let i=0;i<80;i++){try{if((await fetch(origin+"/login")).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||"/tmp/chromium",args:["--no-sandbox","--disable-dev-shm-usage"]});
 const query="?from=2026-12-01&to=2026-12-31",headers={Authorization:"Bearer synthetic-only",Cookie:"sp_refresh_partner=synthetic-not-forwarded"};
 await check("actual BFF exact private no-store, no cookie and malformed query, method, scope response",async()=>{
  let r=await fetch(origin+reportPath+query,{headers});assert.equal(r.status,200);assert.equal(r.headers.get("cache-control"),"no-store");assert.equal(r.headers.get("set-cookie"),null);
  for(const [suffix,status] of [["",400],[query+"&from=2026-12-01",400],["?from=2026-12-01&to=2027-01-01",400]])assert.equal((await fetch(origin+reportPath+suffix,{headers})).status,status);
  assert.equal((await fetch(origin+reportPath+query)).status,401);assert.equal((await fetch(origin+reportPath+query,{headers,method:"POST"})).status,405);
  assert.equal((await fetch(origin+reportPath+query,{headers,method:"HEAD"})).status,405);
  assert.equal((await fetch(origin+reportPath+query,{headers:{...headers,"Sec-Fetch-Site":"cross-site"}})).status,403);
  mode="wrong";assert.equal((await fetch(origin+reportPath+query,{headers})).status,502);
  mode="malformed";assert.equal((await fetch(origin+reportPath+query,{headers})).status,502);mode="valid";
 });
 for(const width of [360,390,1024,1440])await check("actual UI manager report "+width,async()=>{
  const t=await page(width,()=>[{role:"MANAGER",lotId:A},{role:"OWNER",lotId:B}]);try{
   await t.p.getByLabel("Hoạt động trong kỳ").locator("dl").first().getByText("17",{exact:true}).waitFor();
   assert.equal(await t.p.getByText("9.007.199.254.740.993 đ",{exact:true}).count(),1);
   assert.equal(await t.p.locator("[data-donut]").count(),2);
   assert.equal(await t.p.getByRole("table",{name:"Lượt xe vào và ra ghi nhận theo từng ngày"}).locator("tbody tr").count(),7);
   assert(await t.p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   assert.deepEqual(t.errors,[]);
  }finally{await t.ctx.close();}
 });
 await check("held A→B→A never revives old report, offline and unknown capacity",async()=>{
  const t=await page(390,()=>[{role:"OWNER",lotId:A},{role:"MANAGER",lotId:B}]);const p=t.p;
  try{
   await p.getByLabel("Hoạt động trong kỳ").locator("dl").first().getByText("17",{exact:true}).waitFor();
   mode="hold";const started=new Promise(r=>firstHeld=r);await p.getByRole("button",{name:"Xem báo cáo"}).click();await started;
   const selector=p.locator("select").first();await selector.selectOption(B);
   await p.getByLabel("Hoạt động trong kỳ").locator("dl").first().getByText("28",{exact:true}).waitFor();
   mode="valid";await selector.selectOption(A);await p.getByLabel("Hoạt động trong kỳ").locator("dl").first().getByText("17",{exact:true}).waitFor();release();release=null;
   await p.waitForTimeout(300);assert.equal(await p.locator("[data-report-results]").getByText("99",{exact:true}).count(),0);
   mode="nullcapacity";await p.getByRole("button",{name:"Xem báo cáo"}).click();await p.getByLabel("Sức chứa hiện tại").getByText("Chưa xác nhận",{exact:true}).first().waitFor();
   await p.evaluate(()=>window.syntheticOnline(false));assert.equal(await p.locator("[data-report-results]").count(),0);
   assert.deepEqual(t.errors,[]);mode="valid";
  }finally{await t.ctx.close();}
 });
 await check("zero activity shows neutral donuts without fabricated proportions",async()=>{
  mode="zero";const t=await page(390,()=>[{role:"OWNER",lotId:A}]);try{
   await t.p.getByText("Không có lượt ghi nhận trong kỳ; chưa có tỷ trọng.",{exact:true}).first().waitFor();
   assert.equal(await t.p.getByText("Không có lượt ghi nhận trong kỳ; chưa có tỷ trọng.",{exact:true}).count(),2);
   assert.equal(await t.p.locator("[data-donut] svg circle").count(),2);
   assert.equal(await t.p.locator("[data-donut] svg [stroke-dasharray]").count(),0);
   assert.equal(await t.p.getByRole("table",{name:"Lượt xe vào và ra ghi nhận theo từng ngày"}).locator("tbody td").getByText("0",{exact:true}).count(),14);
  }finally{mode="valid";await t.ctx.close();}
 });
 await check("same-lot refreshed role loss clears report, no privileged fetch",async()=>{
  let role="OWNER";const t=await page(390,()=>[{role,lotId:A}]);try{
   await t.p.getByLabel("Hoạt động trong kỳ").locator("dl").first().getByText("17",{exact:true}).waitFor();
   role="GUARD";await t.p.clock.fastForward(481000);await t.p.getByRole("link",{name:"Xem bàn giao ca của tôi"}).waitFor();
   assert.equal(await t.p.locator("[data-report-results]").count(),0);
  }finally{await t.ctx.close();}
 });
 await check("guard private route no report request, directs own handover",async()=>{
  const old=calls.length,t=await page(390,()=>[{role:"GUARD",lotId:A}]);try{
   await t.p.getByRole("link",{name:"Xem bàn giao ca của tôi"}).waitFor();assert.equal(calls.length,old);
   assert.equal(await t.p.locator("[data-report-results]").count(),0);
  }finally{await t.ctx.close();}
 });
}finally{release?.();await browser?.close();child.kill();upstream.closeAllConnections();await new Promise(r=>upstream.close(r));}
console.log("TOTAL",passed);
