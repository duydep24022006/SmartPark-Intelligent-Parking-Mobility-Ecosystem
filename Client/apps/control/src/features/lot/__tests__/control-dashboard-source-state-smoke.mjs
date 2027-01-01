// Actual production browser, all backend routes intercepted. No real administrative action or data.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createRequire} from "node:module";
const {chromium}=createRequire(import.meta.url)("playwright");
const origin=process.env.CONTROL_DASHBOARD_SOURCE_URL||"http://127.0.0.1:3487";
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin));
const A="11000000-0000-4000-8000-000000000001",B="11000000-0000-4000-8000-000000000002",U="22000000-0000-4000-8000-000000000001",V="22000000-0000-4000-8000-000000000002";
const flags=["MANUAL_ENTRY","QR_SCAN","PHOTO_CAPTURE","RESIDENT_MANAGEMENT","MONTHLY_PASS","GUEST_PARKING","CASH_PAYMENT","WALLET_PAYMENT","RESERVATION","SHIFT_MANAGEMENT","MULTI_GATE","ALPR","AUTO_BARRIER"];
const lot=(id,name,status,capacity,present)=>({id,name,address:"Synthetic",latitude:21.03,longitude:105.82,partnerName:"Synthetic owner",lotType:"HOUSEHOLD",environment:"OUTDOOR",operatingMode:"MANUAL",uiPreset:"STANDARD",status,configVersion:1,capacity,present,held:0,available:capacity-present,motorbikeCapacity:capacity,motorbikeAvailable:capacity-present,carCapacity:0,carAvailable:0,capabilities:Object.fromEntries(flags.map(f=>[f,f==="MANUAL_ENTRY"]))});
const lotRows=[lot(A,"Synthetic active A","ACTIVE",10,4),lot(B,"Synthetic pending B","PENDING",20,3)];
const session=(id,status)=>({id,lotId:A,lotName:lotRows[0].name,plate:"SYNTH-"+id.slice(-1),vehicleType:"MOTORBIKE",customerName:"Synthetic",smartId:"SYNTH",entryAt:"2026-12-30T00:00:00Z",paidAt:null,exitAt:null,totalFee:status==="ACTIVE"?null:1000,pricingStatus:status==="ACTIVE"?"PENDING_CALCULATION":"FINALIZED",status,parkingNote:null});
const partner=(id,status)=>({lotId:id,name:"Synthetic lot",ownerName:"Synthetic owner",lotType:"HOUSEHOLD",operatingMode:"MANUAL",status,lotsCount:1,monthlyRevenue:0});
const kyc=(id,status)=>({vehicleId:id,smartId:"SYNTH",ownerName:"Synthetic owner",plate:"SYNTH-PLATE",vehicleType:"MOTORBIKE",verified:status==="APPROVED",status});
const postpaid={userId:V,walletId:"66000000-0000-4000-8000-000000000001",smartId:"SYNTH",customerName:"Synthetic customer",email:null,mainBalance:0,creditEnabled:true,creditLimit:100000,creditUsed:120000,overdueDays:2,creditStatus:"OVERDUE"};
const dispute={id:"77000000-0000-4000-8000-000000000001",code:"SYNTH-TICKET",createdAt:"2026-12-30T00:00:00Z",userId:V,customerName:"Synthetic customer",smartId:"SYNTH",lotId:null,lotName:"Toàn nền tảng",subject:"Synthetic subject",status:"OPEN",escalated:false,latestMessage:null,messageCount:0,closedAt:null};
const data={lots:lotRows,sessions:[session("33000000-0000-4000-8000-000000000001","ACTIVE"),session("33000000-0000-4000-8000-000000000002","COMPLETED")],partners:[partner(B,"PENDING_APPROVAL"),partner(A,"CLOSED")],"kyc-vehicles":[kyc("55000000-0000-4000-8000-000000000001","PENDING"),kyc("55000000-0000-4000-8000-000000000002","APPROVED")],postpaid:[postpaid],disputes:[dispute]};
const keys=["sessions","partners","kyc-vehicles","postpaid","disputes"];
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"})});const results=[];const sleep=ms=>new Promise(r=>setTimeout(r,ms));function deferred(){let release;const promise=new Promise(r=>release=r);return{promise,release};}async function until(fn){for(let i=0;i<160;i++){if(await fn())return;await sleep(50);}throw Error("Synthetic condition timed out");}
async function run(name,opts,fn){if(process.env.CASE_FILTER&&!name.includes(process.env.CASE_FILTER))return;const ctx=await browser.newContext({viewport:{width:opts.width||1024,height:844}});const p=await ctx.newPage();p.setDefaultTimeout(15000);if(opts.rotate)await p.clock.install({time:new Date("2027-01-01T00:00:00Z")});
 const state={actor:U,role:opts.role||"SYS_ADMIN",auths:0,modes:{...opts.modes},reads:[],writes:[],errors:[],hold:deferred(),holdKeys:new Set(opts.holdKeys||[]),holdFirst:opts.holdFirst};
 p.on("pageerror",e=>state.errors.push(e.message));
 await ctx.route("**/*",async r=>{const q=r.request(),u=new URL(q.url()),path=u.pathname,m=q.method();if(u.hostname==="fonts.googleapis.com")return r.fulfill({contentType:"text/css",body:""});if(u.origin!==origin)return r.abort();if(!path.startsWith("/api/"))return r.continue();
  if(path.endsWith("/auth/refresh")){state.auths++;return r.fulfill({json:{accessToken:"synthetic-"+state.auths,userId:state.actor,fullName:"Synthetic operator",roles:[{role:state.role}]}});}
  if(m!=="GET"){state.writes.push(m+" "+path);return r.abort();}
  const key=path.split("/").at(-1),token=q.headers().authorization;state.reads.push({key,token});
  if(key==="monitoring"&&typeof state.modes[key]==="number")return r.fulfill({status:state.modes[key],json:{message:"Synthetic unavailable"}});
  if(key==="monitoring")return r.fulfill({json:{totalDevices:0,onlineDevices:0,warningDevices:0,avgLatencySec:null,openIncidents:0,hasLiveHardwareTelemetry:false,devices:[]}});
  if(Object.hasOwn(data,key)){
    const mode=state.modes[key],rows=data[key];if(state.holdKeys.has(key)||(state.holdFirst===key&&state.reads.filter(x=>x.key===key).length===1))await state.hold.promise;
    if(typeof mode==="number")return r.fulfill({status:mode,json:{message:"Synthetic unavailable"}});
    if(mode==="null")return r.fulfill({json:[null]});if(mode==="object")return r.fulfill({json:{rows}});if(mode==="duplicate")return r.fulfill({json:[rows[0],rows[0]]});if(mode==="badStatus")return r.fulfill({json:[{...rows[0],[key==="postpaid"?"creditStatus":"status"]:"UNKNOWN"}]});
    if(mode==="formula")return r.fulfill({json:[{...rows[0],name:'=1+1,"demo"'},...rows.slice(1)]});if(mode==="empty")return r.fulfill({json:[]});return r.fulfill({json:rows});
  }
  return r.fulfill({json:[]});});
 const card=label=>p.getByText(label,{exact:true}).locator(".."),refresh=p.getByRole("button",{name:"Tải lại dữ liệu",exact:true}),banner=p.getByText("Chưa xác nhận đầy đủ số liệu điều hành.",{exact:true});
 const sessionCard=()=>card("Phiên chưa kết thúc"),pendingCard=()=>card("Hồ sơ chờ xử lý"),lotCard=()=>card("Bãi xe đang hoạt động");
 async function bell(){await p.getByRole("button",{name:"Thông báo hệ thống"}).click();return p.getByRole("region",{name:"Danh sách cảnh báo vận hành"});}
 async function populated(){await until(async()=> (await sessionCard().innerText()).includes("\n1\n")&&(await pendingCard().innerText()).includes("\n2\n"));await until(()=>state.reads.some(r=>r.key==="monitoring"));}
 async function rotate(){const before=state.auths;const response=p.waitForResponse(r=>r.url().includes("/auth/refresh"));await p.clock.fastForward(8*60*1000+100);await response;await until(()=>state.auths>before);}
 try{await p.goto(origin+"/");await fn({p,state,card,sessionCard,pendingCard,lotCard,refresh,banner,bell,populated,rotate});assert.deepEqual(state.writes,[]);assert.deepEqual(state.errors,[]);assert(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));results.push([name,true]);console.log("PASS",name);}
 catch(e){results.push([name,false]);console.log("RED",name,String(e),JSON.stringify({reads:state.reads.map(r=>r.key),errors:state.errors,writes:state.writes}));}
 finally{state.hold.release();await ctx.close();}}
try{
 for(const width of [360,390,1024])await run("populated verified counts and four confirmed alert groups "+width,{width},async t=>{await t.populated();assert.match(await t.lotCard().innerText(),/1 \/ 2/);assert.match(await t.sessionCard().innerText(),/\n1\n/);assert.match(await t.pendingCard().innerText(),/\n2\n/);const alert=await t.bell();await alert.getByText(/1 tài khoản Ví trả sau/).waitFor();await alert.getByText(/1 phiếu tranh chấp/).waitFor();assert.equal(await alert.getByRole("link").count(),4);assert.equal(await alert.getByText(/Chưa xác nhận đầy đủ nguồn cảnh báo/).count(),0);});
 for(const width of [360,1024])await run("confirmed empty is actual zero, not failed or pending "+width,{width,modes:Object.fromEntries(["lots",...keys].map(k=>[k,"empty"]))},async t=>{await t.p.getByText("Danh sách bãi xe đã xác nhận và đang trống.",{exact:true}).waitFor();await until(async()=> (await t.pendingCard().innerText()).includes("\n0\n"));assert.match(await t.lotCard().innerText(),/0 \/ 0/);assert.match(await t.sessionCard().innerText(),/\n0\n/);assert.equal(await t.banner.count(),0);const alert=await t.bell();await alert.getByText("Không có nhóm cảnh báo trong các nguồn đang theo dõi đã xác nhận.",{exact:true}).waitFor();assert.equal(await alert.getByText(/Chưa xác nhận đầy đủ nguồn cảnh báo/).count(),0);});
 await run("pending initial read stays unknown, partial counts are not total",{holdKeys:["sessions"],width:390},async t=>{await until(()=>t.state.reads.some(r=>r.key==="sessions"));await t.banner.waitFor();assert.match(await t.sessionCard().innerText(),/Chưa có dữ liệu/);assert.match(await t.pendingCard().innerText(),/Chưa có dữ liệu/);const alert=await t.bell();await alert.getByText(/Chưa xác nhận đầy đủ nguồn cảnh báo/).waitFor();assert.equal(await alert.getByText(/1 hồ sơ KYC phương tiện/).count(),0);t.state.hold.release();await t.populated();});
 for(const mode of [401,403,503,"null","object","duplicate","badStatus"])await run("invalid source snapshot "+mode+" no fabricated count or stale group",{modes:Object.fromEntries(keys.map(k=>[k,mode])),width:390},async t=>{await until(()=>t.state.reads.some(r=>r.key==="disputes"));await t.banner.waitFor();assert.match(await t.sessionCard().innerText(),/Chưa có dữ liệu/);assert.match(await t.pendingCard().innerText(),/Chưa có dữ liệu/);const alert=await t.bell();await alert.getByText(/Chưa xác nhận đầy đủ nguồn cảnh báo/).waitFor();assert.equal(await alert.getByRole("link").count(),0);assert.match(await alert.innerText(),mode===401||mode===403?/Chưa xác nhận quyền xem/:/Không thể xác nhận dữ liệu/);});
 await run("populated then 503 all source refresh hides old KPI/Bell and retry restores",{},async t=>{await t.populated();const before=await t.bell();await before.getByText(/1 hồ sơ đối tác mới/).waitFor();await before.getByRole("button",{name:"Đóng"}).click();for(const k of keys)t.state.modes[k]=503;await t.refresh.click();await t.banner.waitFor();await until(()=>t.refresh.isEnabled());assert.match(await t.sessionCard().innerText(),/Chưa có dữ liệu/);assert.match(await t.pendingCard().innerText(),/Chưa có dữ liệu/);const alert=await t.bell();await alert.getByText(/Chưa xác nhận đầy đủ nguồn cảnh báo/).waitFor();assert.equal(await alert.getByRole("link").count(),0);assert.match(await alert.innerText(),/Không thể xác nhận dữ liệu/);for(const k of keys)delete t.state.modes[k];await alert.getByRole("button",{name:"Đóng"}).click();await t.refresh.click();await t.populated();const recovered=await t.bell();await recovered.getByText(/1 hồ sơ KYC phương tiện/).waitFor();assert.equal(await recovered.getByRole("link").count(),4);});
 await run("mixed confirmed and denied counts are never added as complete total",{modes:{partners:"empty","kyc-vehicles":403,postpaid:503}},async t=>{await until(()=>t.state.reads.some(r=>r.key==="disputes"));await t.banner.waitFor();assert.match(await t.pendingCard().innerText(),/Chưa có dữ liệu/);assert.match(await t.pendingCard().innerText(),/Đối tác: 0 • Phương tiện: Chưa xác nhận quyền xem/);const alert=await t.bell();await alert.getByText(/1 phiếu tranh chấp/).waitFor();assert.equal(await alert.getByRole("link",{name:/KYC phương tiện|Ví trả sau/}).count(),0);});
 await run("token renewal clears old counts and alerts before new actor data",{rotate:true},async t=>{await t.populated();t.state.actor=V;for(const k of keys){t.state.modes[k]="empty";t.state.holdKeys.add(k);}await t.rotate();await t.banner.waitFor();assert.match(await t.sessionCard().innerText(),/Chưa có dữ liệu/);assert.match(await t.pendingCard().innerText(),/Chưa có dữ liệu/);const alert=await t.bell();assert.equal(await alert.getByRole("link").count(),0);t.state.hold.release();await until(async()=> (await t.pendingCard().innerText()).includes("\n0\n"));assert.match(await t.sessionCard().innerText(),/\n0\n/);await alert.getByText("Không có nhóm cảnh báo trong các nguồn đang theo dõi đã xác nhận.",{exact:true}).waitFor();});
 await run("held old actor session read cannot attach after new token",{rotate:true,holdFirst:"sessions"},async t=>{await until(()=>t.state.reads.some(r=>r.key==="sessions"));t.state.actor=V;for(const k of keys)t.state.modes[k]="empty";await t.rotate();await until(async()=> (await t.pendingCard().innerText()).includes("\n0\n"));assert.match(await t.sessionCard().innerText(),/\n0\n/);t.state.hold.release();await sleep(350);assert.match(await t.sessionCard().innerText(),/\n0\n/);assert.match(await t.pendingCard().innerText(),/\n0\n/);});
 await run("support no finance route while existing authorized Bell reads remain",{role:"SYS_SUPPORT",width:390},async t=>{await t.populated();assert.equal(await t.p.locator("main").getByRole("link",{name:"Xem đối soát tài chính"}).count(),0);const alert=await t.bell();await alert.getByText(/1 tài khoản Ví trả sau/).waitFor();assert.equal(await alert.getByText(/Chưa xác nhận đầy đủ nguồn cảnh báo/).count(),0);});

 await run("operational report actual CSV and limited scope 360",{width:360},async t=>{
   await t.populated();
   const region=t.p.getByRole("region",{name:"Báo cáo vận hành hiện tại"}),button=region.getByRole("button",{name:"Xuất báo cáo CSV"});
   await until(async()=>(await region.innerText()).includes("5/5"));
   const file=t.p.waitForEvent("download");await button.click();const download=await file;
   assert.match(download.suggestedFilename(),/^smartpark-bao-cao-van-hanh-\d{4}-\d{2}-\d{2}\.csv$/);
   const csv=await readFile(await download.path(),"utf8");
   assert.match(csv,/"Bãi xe","Bãi đang hoạt động","1"/);
   assert.match(csv,/"Bãi xe","Tổng sức chứa","30"/);
   assert.match(csv,/"Phiên gửi xe","Phiên chưa kết thúc","1".*tối đa 100/);
   assert.match(csv,/"Giám sát kỹ thuật","Tổng thiết bị","0"/);
   assert.match(csv,/"Chi tiết bãi","Synthetic active A","Đang đỗ","4"/);
   assert(!csv.includes("SYNTH-PLATE"));assert(!csv.includes("Synthetic owner"));assert(!csv.includes("Synthetic customer"));
 });
 await run("operational report partial scope support and formula escaping 1024",{width:1024,role:"SYS_SUPPORT",modes:{lots:"formula",sessions:503,"kyc-vehicles":403}},async t=>{
   const region=t.p.getByRole("region",{name:"Báo cáo vận hành hiện tại"}),button=region.getByRole("button",{name:"Xuất báo cáo CSV"});
   await until(async()=>(await region.innerText()).includes("3/5"));
   await region.getByText("Chưa xác nhận quyền xem",{exact:true}).waitFor();
   const file=t.p.waitForEvent("download");await button.click();const csv=await readFile(await (await file).path(),"utf8");
   assert.match(csv,/"Phiên gửi xe","Phiên chưa kết thúc","","Không thể xác nhận dữ liệu"/);
   assert.match(csv,/"KYC phương tiện","Hồ sơ chờ xử lý","","Chưa xác nhận quyền xem"/);
   assert(csv.includes('"\'=1+1,""demo"""'));
   assert(!csv.includes("SYNTH-PLATE"));assert(!csv.includes("Synthetic owner"));
 });
 await run("operational report all sources unavailable disables download",{width:390,modes:{lots:503,sessions:503,partners:403,"kyc-vehicles":503,monitoring:503}},async t=>{
   const region=t.p.getByRole("region",{name:"Báo cáo vận hành hiện tại"}),button=region.getByRole("button",{name:"Xuất báo cáo CSV"});
   await t.banner.waitFor();await until(async()=>(await region.innerText()).includes("0/5"));
   assert(await button.isDisabled());assert.match(await region.innerText(),/Chưa có dữ liệu được phép xuất/);
 });
 await run("operational report actor rotation cannot export prior lot rows",{width:390,rotate:true},async t=>{
   await t.populated();t.state.actor=V;
   for(const k of ["lots",...keys]){t.state.modes[k]="empty";t.state.holdKeys.add(k);}await t.rotate();await t.banner.waitFor();
   const region=t.p.getByRole("region",{name:"Báo cáo vận hành hiện tại"}),button=region.getByRole("button",{name:"Xuất báo cáo CSV"});
   await until(async()=>(await region.innerText()).includes("1/5"));
   const first=t.p.waitForEvent("download");await button.click();const partial=await readFile(await (await first).path(),"utf8");
   assert(!partial.includes("Synthetic active A"));assert.match(partial,/"Bãi xe","Bãi đã tải",""/);
   t.state.hold.release();await until(async()=>(await region.innerText()).includes("5/5"));
   const second=t.p.waitForEvent("download");await button.click();const empty=await readFile(await (await second).path(),"utf8");
   assert.match(empty,/"Bãi xe","Bãi đã tải","0"/);assert(!empty.includes("Synthetic active A"));
 });

}finally{await browser.close();}
console.log(JSON.stringify({checks:results.length,pass:results.filter(x=>x[1]).length,red:results.filter(x=>!x[1]).length}));if(results.some(x=>!x[1]))process.exitCode=1;
