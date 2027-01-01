// Production Chromium synthetic-only voucher reference contract; no real QR/device/payment.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {spawn} from "node:child_process";
import {createServer} from "node:net";
import path from "node:path";
import {fileURLToPath} from "node:url";
const cwd=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../../../..");
const {chromium}=createRequire(path.join(cwd,"package.json"))("playwright");
const port=await new Promise((resolve,reject)=>{const s=createServer();s.on("error",reject);s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>resolve(p))})});
const origin="http://127.0.0.1:"+port;
const child=spawn(process.execPath,[path.join(cwd,"node_modules/next/dist/bin/next"),"start","--hostname","127.0.0.1","--port",String(port)],{cwd,env:{...process.env,SMARTPARK_API_URL:"http://127.0.0.1:9",SMARTPARK_STAGING_GATE_ENABLED:"false",NEXT_TELEMETRY_DISABLED:"1"},stdio:"ignore"});
const A="22000000-0000-4000-8000-000000000001",B="22000000-0000-4000-8000-000000000002",S="33000000-0000-4000-8000-000000000001",OLD="11000000-0000-4000-8000-000000000001";
const oldSnapshot={userSmartId:"SP-SYNTH-A",sessionPaid:true,savedAt:new Date().toISOString(),activeSession:{id:OLD,shortCode:"11000000",lotName:"Synthetic old lot",plate:"SYNTHOLD",vehicleType:"CAR",entryTime:"10:00 01/01",fee:1234,pricingStatus:"LEGACY",status:"PAID"}};
const paidRow={id:S,lotId:"11000000-0000-4000-8000-000000000002",lotName:"Synthetic current lot",plate:"SYNTHCURRENT",vehicleType:"CAR",entryAt:"2027-01-01T10:00:00Z",paidAt:"2027-01-01T10:02:00Z",exitAt:null,totalFee:1234,pricingStatus:"LEGACY",status:"PAID",parkingNote:null};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let browser;const results=[];
async function fixture(width,{cache=null,owner=A,smartId="SP-SYNTH-A",rows=[],dashboardStatus=200,hold=false,authStatus=200}={}){
 const ctx=await browser.newContext({viewport:{width,height:900},isMobile:width<=430,hasTouch:width<=430});
 const p=await ctx.newPage();p.setDefaultTimeout(14000);
 const errors=[],unexpected=[];let status=dashboardStatus,readCount=0,release;
 p.on("pageerror",e=>errors.push(e.message));
 await p.addInitScript(({value})=>{
  if(!sessionStorage.getItem("synthetic-seeded")){
   sessionStorage.setItem("synthetic-seeded","1");
   if(value!==null)localStorage.setItem("smartpark_go_offline_snapshot",value);
  }
 },{value:cache===null?null:JSON.stringify(cache)});
 await p.route("**/*",async r=>{
  const req=r.request(),u=new URL(req.url()),q=u.pathname,m=req.method();
  if(u.origin!==origin)return r.abort();
  if(!q.startsWith("/api/"))return r.continue();
  let json=[],code=200;
  if(q.endsWith("/auth/refresh")){code=authStatus;json=code===200?{accessToken:"synthetic-only",tokenType:"Bearer",expiresIn:600,userId:owner,smartId,fullName:"Synthetic",portal:"GO",roles:[{role:"DRIVER",lotId:null}]}:{code:"DEPENDENCY_UNAVAILABLE"};}
  else if(q.endsWith("/me/dashboard")){readCount++;if(hold&&readCount===1)await new Promise(ok=>release=ok);code=status;json=code===200?{userId:owner,smartId,fullName:"Synthetic",email:"",phone:null,wallet:{walletId:"44000000-0000-4000-8000-000000000001",mainBalance:0,bonusBalance:0,oneTapEnabled:false,creditEnabled:false,creditLimit:0,creditUsed:0,creditStatus:"ACTIVE"},vehicles:[],sessions:rows,reservations:[],transactions:[]}:{code:"DEPENDENCY_UNAVAILABLE"};}
  else if(q.endsWith("/me/passes"))json={myPasses:[],availablePlans:[]};
  else if(q.endsWith("/me/residential"))json={units:[],bills:[]};
  else if(q.endsWith("/me/loyalty"))json={tier:"MEMBER",pointsBalance:0,lifetimePoints:0,activePromotions:[]};
  else if(q.endsWith("/me/wallet/limits"))json={walletId:"44000000-0000-4000-8000-000000000001",oneTapLimit:0,dailyLimit:0,lowBalanceThreshold:0,oneTapEnabled:false};
  else if(m!=="GET"){unexpected.push(m+" "+q);code=403;json={};}
  try{await r.fulfill({status:code,json})}catch{}
 });
 const clean=async()=>{assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))};
 return{ctx,p,clean,release:async()=>{for(let i=0;i<100&&!release;i++)await sleep(20);assert(release);release()},status:v=>status=v,reads:()=>readCount};
}
try{
 let ready=false;for(let i=0;i<100;i++){try{if((await fetch(origin+"/login")).ok){ready=true;break}}catch{}await sleep(100)}assert(ready);
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH??"/tmp/chromium",args:["--no-sandbox","--disable-dev-shm-usage"]});

 for(const [label,owner,smartId,width] of [["same-account fresh no session",A,"SP-SYNTH-A",390],["different-account stale cache",B,"SP-SYNTH-B",1024]]){
  const f=await fixture(width,{cache:oldSnapshot,owner,smartId,hold:true});
  try{const p=f.p;await p.goto(origin+"/offline-voucher");
   await p.getByTestId("offline-badge").waitFor();
   assert.equal(await p.getByText(/SYNTHOLD/).count(),0,"no prior plate while current account/dashboard unknown");
   assert.equal(await p.getByAltText(/Mã QR tham chiếu/).count(),0);
   await f.release();
   await p.getByText(`Tài khoản ${smartId} hiện chưa có phiên gửi xe đang hoạt động.`,{exact:true}).waitFor();
   assert.equal(await p.getByText(/SYNTHOLD/).count(),0,"fresh no-session must win");
   assert.equal(await p.getByRole("button",{name:"Sao chép"}).count(),0);
   assert.equal(await p.getByAltText(/Mã QR tham chiếu/).count(),0);
   assert.equal(await p.evaluate(()=>localStorage.getItem("smartpark_go_offline_snapshot")),null);
   results.push({label,staleAfterFresh:false});console.log("PASS",label,"no initial leak or stale QR");
   if(process.env.SCREENSHOT_DIR&&label.startsWith("same-account"))await p.screenshot({path:path.join(process.env.SCREENSHOT_DIR,"fresh-no-session.png"),fullPage:true});
   await f.clean();
  }finally{await f.ctx.close()}
 }
 {
  const f=await fixture(390,{cache:{userSmartId:"SP-SYNTH-A",activeSession:{},sessionPaid:true,savedAt:new Date().toISOString()},hold:true});
  try{const p=f.p;await p.goto(origin+"/offline-voucher");await p.getByTestId("offline-badge").waitFor();
   assert.equal(await p.getByText("OFF-undefined",{exact:true}).count(),0);assert.equal(await p.getByAltText(/Mã QR tham chiếu/).count(),0);
   await f.release();await p.getByText(/hiện chưa có phiên gửi xe đang hoạt động/).waitFor();
   assert.equal(await p.getByText("OFF-undefined",{exact:true}).count(),0);await f.clean();
   results.push({label:"invalid storage",rendered:false});console.log("PASS invalid object cache never renders a reference");
  }finally{await f.ctx.close()}
 }
 {
  const f=await fixture(390,{rows:[paidRow]});
  try{const p=f.p;await p.goto(origin+"/");await p.waitForFunction(()=>Boolean(localStorage.getItem("smartpark_go_offline_snapshot")));
   f.status(503);await Promise.all([p.waitForResponse(r=>r.url().endsWith("/me/dashboard")&&r.status()===503),p.getByRole("button",{name:"Làm mới",exact:true}).click()]);
   await p.locator('a[href="/offline-voucher"]').first().click();await p.waitForURL(origin+"/offline-voucher");await p.getByText("SYNTHCURRENT • #33000000",{exact:true}).waitFor();
   await p.getByAltText("Mã QR tham chiếu OFF-33000000").waitFor();
   assert.equal(await p.getByTestId("offline-badge").innerText(),"Dữ liệu cũ • Chỉ tham chiếu");
   assert.equal(await p.getByText(/Sẵn sàng ra cổng|Đã thanh toán/).count(),0);
   await p.getByText(/không phải SmartPass, xác nhận thanh toán hoặc quyền ra cổng/).waitFor();
   await p.getByText(/Chưa xác nhận trạng thái hiện tại/).waitFor();
   if(process.env.SCREENSHOT_DIR)await p.screenshot({path:path.join(process.env.SCREENSHOT_DIR,"stale-same-account-reference.png"),fullPage:true});
   // A synthetic malformed/mismatched cache must never replace the known active reference.
   await p.evaluate(()=>{localStorage.setItem("smartpark_go_offline_snapshot",JSON.stringify({userSmartId:"SP-OTHER",activeSession:{},sessionPaid:true,savedAt:new Date().toISOString()}));window.dispatchEvent(new StorageEvent("storage",{key:"smartpark_go_offline_snapshot"}));});
   await p.getByText(/Thông tin từ lần tải gần nhất trong phiên này/).waitFor();
   assert.equal(await p.getByText(/OFF-undefined|SP-OTHER/).count(),0);
   assert.equal(await p.getByAltText("Mã QR tham chiếu OFF-33000000").count(),1);
   await f.ctx.setOffline(true);assert.equal(await p.getByAltText("Mã QR tham chiếu OFF-33000000").count(),1);
   await f.ctx.setOffline(false);
   results.push({label:"same-tab stale dashboard",referenceAvailable:true,paymentClaim:false});console.log("PASS same-tab dashboard503/offline retains lookup only; invalid cache ignored");
   await f.clean();
  }finally{await f.ctx.close()}
 }
 {
  for (const denied of [401,403]) {
    const f=await fixture(390,{rows:[paidRow]});
    try {
      const p=f.p;
      await p.goto(origin+"/");
      await p.waitForFunction(()=>Boolean(localStorage.getItem("smartpark_go_offline_snapshot")));
      const refresh=async status=>{
        f.status(status);
        await Promise.all([p.waitForResponse(r=>r.url().endsWith("/me/dashboard")&&r.status()===status),p.getByRole("button",{name:"Làm mới",exact:true}).click()]);
      };
      const openVoucher=async()=>{
        await p.locator('a[href="/offline-voucher"]').first().click();
        await p.waitForURL(origin+"/offline-voucher");
      };
      const hidden=async()=>{
        await p.getByText("Chưa có tham chiếu phiên",{exact:true}).waitFor();
        assert.equal(await p.getByText(/SYNTHCURRENT|OFF-33000000/).count(),0);
        assert.equal(await p.getByAltText(/Mã QR tham chiếu/).count(),0);
        assert.equal(await p.getByRole("button",{name:"Sao chép"}).count(),0);
      };
      await refresh(denied);await openVoucher();await hidden();
      // History denial must not be forgotten by a later transient outage.
      await p.goBack();await p.waitForURL(origin+"/");
      await refresh(503);await openVoucher();await hidden();
      // Only a new authorised dashboard read restores the lookup.
      await p.goBack();await p.waitForURL(origin+"/");
      await refresh(200);await openVoucher();
      await p.getByAltText("Mã QR tham chiếu OFF-33000000").waitFor();
      assert.equal(await p.getByTestId("offline-badge").innerText(),"Thông tin phiên đã tải • Chỉ tham chiếu");
      await f.clean();
      results.push({label:"dashboard denial "+denied,hidden:true,stickyThrough503:true,recoveredAfter200:true});
      console.log("PASS denial "+denied+" hides reference, stays denied through 503, fresh 200 restores");
    } finally { await f.ctx.close(); }
  }
 }
 {
  const f=await fixture(1024,{rows:[paidRow]});
  try{const p=f.p;await p.goto(origin+"/offline-voucher");await p.getByAltText("Mã QR tham chiếu OFF-33000000").waitFor();
   assert.equal(await p.getByTestId("offline-badge").innerText(),"Thông tin phiên đã tải • Chỉ tham chiếu");
   assert.equal(await p.getByText(/Sẵn sàng ra cổng|Đã thanh toán/).count(),0);
   await p.getByText(/Nhân viên phải đối chiếu và xác nhận trên hệ thống/).waitFor();await f.clean();
   results.push({label:"fresh current session",referenceAvailable:true,paymentClaim:false});console.log("PASS fresh current paid session is lookup only");
  }finally{await f.ctx.close()}
 }
 {
  const f=await fixture(390,{cache:oldSnapshot,authStatus:503});
  try{const p=f.p;await p.goto(origin+"/offline-voucher");await p.waitForURL(origin+"/login");const removed=await p.evaluate(()=>localStorage.getItem("smartpark_go_offline_snapshot")===null);
   results.push({label:"cold offline preexisting provider behavior",redirectedToLogin:true,cacheRemoved:removed});console.log("PASS preexisting cold offline provider behavior unchanged; cache removed="+removed);assert.equal(removed,true);
  }finally{await f.ctx.close()}
 }
}finally{await browser?.close();if(child.exitCode===null){const done=new Promise(r=>child.once("exit",r));child.kill();await done}}
console.log(JSON.stringify(results));assert.equal(results.length,8);
