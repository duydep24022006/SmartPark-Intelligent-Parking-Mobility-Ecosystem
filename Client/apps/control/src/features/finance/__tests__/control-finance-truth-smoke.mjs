import assert from "node:assert/strict";
import {createRequire} from "node:module";
const {chromium}=createRequire(import.meta.url)("playwright");
const origin=process.env.CONTROL_FINANCE_URL || "http://127.0.0.1:3541",A="11000000-0000-4000-8000-000000000001",B="11000000-0000-4000-8000-000000000002";
const empty={commissionRatePercent:0,totalGrossVnd:0,totalRefundVnd:0,totalCommissionVnd:0,totalNetPayoutVnd:0,totalPaidOutVnd:0,totalUnsettledNetVnd:0,settlements:[],recentLedger:[]};
const filled=(label="A")=>({commissionRatePercent:7.5,totalGrossVnd:100000,totalRefundVnd:0,totalCommissionVnd:7500,totalNetPayoutVnd:92500,totalPaidOutVnd:0,totalUnsettledNetVnd:92500,settlements:[{settlementId:null,lotId:label==="A"?A:B,lotName:"Synthetic lot "+label,ownerName:"Synthetic owner",grossAmount:100000,refundAmount:0,commissionAmount:7500,netPayoutAmount:92500,unsettledGrossAmount:100000,unsettledRefundAmount:0,unsettledNetAmount:92500,status:"PENDING_SETTLEMENT",transferRef:null,paidAt:null}],recentLedger:[{id:label==="A"?A:B,createdAt:"2026-12-31T00:00:00Z",smartId:"SYNTH",customerName:"Synthetic ledger "+label,balanceType:"MAIN",type:"TOPUP",delta:100000,balanceAfter:100000}]});
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {channel:"chrome"})});
const sleep=ms=>new Promise(r=>setTimeout(r,ms)); const until=async f=>{for(let i=0;i<200;i++){if(await f())return;await sleep(40);}throw Error("timeout");}; const defer=()=>{let release;const promise=new Promise(r=>release=r);return{release,promise};};
const results=[];
async function run(name,width,fn,{mode=503,role="SYS_ADMIN",rotate=false}={}){
 const ctx=await browser.newContext({viewport:{width,height:844}});const p=await ctx.newPage();p.setDefaultTimeout(10000);
 if(rotate)await p.clock.install({time:new Date("2027-01-01T00:00:00Z")});
 const s={mode,role,actor:A,auth:0,reads:[],writes:[],errors:[],held:defer()};
 p.on("pageerror",e=>s.errors.push(e.message));
 await ctx.route("**/*",async r=>{const q=r.request(),url=new URL(q.url()),path=url.pathname;if(url.hostname==="fonts.googleapis.com")return r.fulfill({contentType:"text/css",body:""});if(url.origin!==origin)return r.abort();if(!path.startsWith("/api/"))return r.continue();
 if(path.endsWith("/auth/refresh")){s.auth++;return r.fulfill({json:{accessToken:"synthetic-"+s.auth,userId:s.actor,fullName:"Synthetic operator",roles:[{role:s.role}]}});}
 if(q.method()!=="GET"){s.writes.push(q.method()+" "+path);return r.abort();}
 if(path.endsWith("/finance/overview")){
  const current=s.mode;const bearer=q.headers().authorization;s.reads.push({current,bearer});if(current==="holdA"){await s.held.promise;try{return await r.fulfill({json:filled("A")})}catch{return;}}
  if(typeof current==="number")return r.fulfill({status:current,json:{code:"SYNTHETIC_ERROR"}});
  if(current==="empty")return r.fulfill({json:empty});
  if(current==="bad")return r.fulfill({json:{...empty,totalGrossVnd:null}});
  if(current==="badRows")return r.fulfill({json:{...empty,settlements:[null]}});
  return r.fulfill({json:filled(current)});
 }
 if(path.endsWith("/monitoring"))return r.fulfill({json:{totalDevices:0,onlineDevices:0,warningDevices:0,avgLatencySec:null,openIncidents:0,hasLiveHardwareTelemetry:false,devices:[]}});
 return r.fulfill({json:[]});});
 const card=p.getByText("Tổng dòng tiền qua nền tảng",{exact:true}).locator("..");
 const refresh=p.getByRole("button",{name:"Tải lại tài chính"});
 const exportButton=p.getByRole("button",{name:"Xuất bảng đối soát CSV"});
 try{await p.goto(origin+"/finance");await fn({p,s,card,refresh,exportButton});assert.deepEqual(s.errors,[]);assert.deepEqual(s.writes,[]);results.push([name,true]);console.log("PASS",name);}
 catch(e){results.push([name,false]);console.log("RED",name,String(e),JSON.stringify({reads:s.reads,errors:s.errors,writes:s.writes}));}finally{s.held.release();await ctx.close();}
}
try{
 for(const w of [360,1024])await run("cold503 "+w,w,async({p,s,card,exportButton})=>{await until(()=>s.reads.length===1);await p.waitForLoadState("networkidle");assert.match(await card.innerText(),/Chưa có dữ liệu/);assert.equal(await p.getByText("Hoa hồng nền tảng (5%)",{exact:true}).count(),0);assert(await exportButton.isDisabled());assert.equal(await p.getByRole("button",{name:"Xác nhận chi trả"}).count(),0);});
 if(!process.env.RED_ONLY){
 await run("true zero and empty",390,async({p,s,card,exportButton})=>{await until(()=>s.reads.length===1);await p.getByText("Hoa hồng nền tảng (0%)",{exact:true}).waitFor();assert.match(await card.innerText(),/0\s*[đ₫]/);assert(await exportButton.isDisabled());await p.getByText("Đã xác nhận chưa có bút toán ví gần đây.",{exact:true}).waitFor();},{mode:"empty"});
 await run("populated then refresh503 and recover",1024,async({p,s,card,refresh,exportButton})=>{await p.getByText("Synthetic lot A",{exact:true}).waitFor();assert(await exportButton.isEnabled());s.mode=503;await refresh.click();await p.getByText("Không thể xác nhận dữ liệu tài chính.",{exact:true}).waitFor();assert.match(await card.innerText(),/Chưa có dữ liệu/);assert.equal(await p.getByText("Synthetic lot A",{exact:true}).count(),0);assert(await exportButton.isDisabled());s.mode="B";await refresh.click();await p.getByText("Synthetic lot B",{exact:true}).waitFor();assert(await exportButton.isEnabled());},{mode:"A"});
 for(const mode of [403,"bad","badRows"])await run("denied/malformed "+mode,390,async({p,s,card,exportButton})=>{await until(()=>s.reads.length===1);await p.waitForLoadState("networkidle");assert.match(await card.innerText(),/Chưa có dữ liệu/);assert(await exportButton.isDisabled());assert.equal(await p.getByRole("button",{name:"Xác nhận chi trả"}).count(),0);},{mode});
 await run("old actor held response never attaches after rotation",390,async({p,s,card,exportButton})=>{await until(()=>s.reads.length===1);s.actor=B;s.mode="B";const n=s.auth;await p.clock.fastForward(8*60*1000+100);await until(()=>s.auth>n);await p.getByText("Synthetic lot B",{exact:true}).waitFor();s.held.release();await sleep(300);assert.equal(await p.getByText("Synthetic lot A",{exact:true}).count(),0);assert(await exportButton.isEnabled());},{mode:"holdA",rotate:true});
 await run("confirmed A then rotate B failed hides stale",390,async({p,s,card,exportButton})=>{await p.getByText("Synthetic lot A",{exact:true}).waitFor();s.actor=B;s.mode=503;const n=s.auth;await p.clock.fastForward(8*60*1000+100);await until(()=>s.auth>n&&s.reads.length>=2);await p.getByText("Không thể xác nhận dữ liệu tài chính.",{exact:true}).waitFor();assert.equal(await p.getByText("Synthetic lot A",{exact:true}).count(),0);assert.match(await card.innerText(),/Chưa có dữ liệu/);assert(await exportButton.isDisabled());},{mode:"A",rotate:true});
 await run("support role no finance data",390,async({p,s,card,exportButton})=>{await until(()=>s.auth>0);await p.waitForLoadState("networkidle");assert.equal(s.reads.length,0);assert.equal(await p.getByText("Synthetic lot A",{exact:true}).count(),0);assert(await exportButton.isDisabled());},{role:"SYS_SUPPORT",mode:"A"});
 }
}finally{await browser.close();}
console.log(JSON.stringify({groups:results.length,pass:results.filter(x=>x[1]).length,red:results.filter(x=>!x[1]).length}));if(results.some(x=>!x[1]))process.exitCode=1;
