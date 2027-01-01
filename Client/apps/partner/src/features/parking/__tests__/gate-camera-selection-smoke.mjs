// Synthetic-only regression: scanner eligibility before permission, no real operations.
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
const lot="11000000-0000-4000-8000-000000000001",actor="22000000-0000-4000-8000-000000000001",session="33000000-0000-4000-8000-000000000001",pendingSession="33000000-0000-4000-8000-000000000002";
let browser;const results=[];
try{
  let ready=false;for(let i=0;i<100;i++){try{if((await fetch(origin+"/login")).ok){ready=true;break}}catch{}await new Promise(r=>setTimeout(r,100))}assert(ready);
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH??"/tmp/chromium",args:["--no-sandbox","--disable-dev-shm-usage"]});
  for(const width of [390,1280]){
    const ctx=await browser.newContext({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500});
    const p=await ctx.newPage();p.setDefaultTimeout(15000);const writes=[],errors=[],external=[];
    p.on("pageerror",e=>errors.push(e.message));
    await p.addInitScript(()=>{
      window.__syntheticCameraCalls=0;
      Object.defineProperty(navigator.mediaDevices,"getUserMedia",{configurable:true,value:()=>{
        window.__syntheticCameraCalls++;
        return Promise.reject(new DOMException("Synthetic camera unavailable","NotFoundError"));
      }});
    });
    await p.route("**/*",async r=>{
      const q=r.request(),u=new URL(q.url()),v=u.pathname,m=q.method();
      if(u.origin!==origin){external.push(u.origin);return r.abort()}
      if(!v.startsWith("/api/"))return r.continue();
      let json=[],status=200;
      if(v.includes("/auth/"))json={accessToken:"synthetic-only",userId:actor,fullName:"Synthetic guard",roles:[{role:"GUARD",lotId:lot}]};
      else if(v.endsWith("/lots"))json=[{id:lot,name:"Synthetic lot",address:"Synthetic",capacity:50,present:1,held:0,operatingMode:"SEMI_AUTOMATED",lotType:"PUBLIC"}];
      else if(v.endsWith("/workspace"))json={lotId:lot,operatingMode:"SEMI_AUTOMATED",configVersion:1,actorRoles:["GUARD"],enabledCapabilities:["MANUAL_ENTRY","QR_SCAN","PHOTO_CAPTURE"],allowedActions:["GATE_MANUAL_ENTRY","GATE_MANUAL_EXIT","GATE_QR_SCAN"]};
      else if(v.endsWith("/sessions"))json=[{id:session,lotId:lot,plate:"SYNTH-OUT",vehicleType:"CAR",customerName:"Synthetic driver",smartId:"SP-SYNTH",entryAt:"2027-01-01T10:00:00Z",totalFee:1234,pricingStatus:"LEGACY",status:"ACTIVE",ticketQrCode:"SYNTHETIC-TICKET",theftLocked:false,requiresSmartPassQr:true,exitQrVerified:false,walkInPricing:false,parkingNote:null},{id:pendingSession,lotId:lot,plate:"SYNTH-PENDING",vehicleType:"CAR",customerName:"Synthetic driver",smartId:"SP-SYNTH",entryAt:"2027-01-01T10:00:00Z",totalFee:null,pricingStatus:"PENDING_CALCULATION",status:"ACTIVE",ticketQrCode:null,theftLocked:false,requiresSmartPassQr:true,exitQrVerified:false,walkInPricing:false,parkingNote:null}];
      else if(m!=="GET"){writes.push(m+" "+v);status=403;json={};}
      return r.fulfill({status,json});
    });
    try{
      await p.goto(origin+"/gate/simulator");
      await p.getByText(/Cấu hình đã xác nhận/).waitFor();
      const entry=p.locator('[data-gate-lane="ENTRY"]'),exit=p.locator('[data-gate-lane="EXIT"]');
      await entry.getByLabel("Biển số xe vào *").fill("SYNTHENTRY");
      await p.getByRole("button",{name:/Làn Ra/}).click();
      const select=exit.getByLabel(/Phiên xe đang trong bãi/);
      await select.locator('option[value="'+session+'"]').waitFor({state:"attached"});
      assert.equal(await select.inputValue(),"");
      const warning=exit.getByText(/Chọn đúng phiên xe trước khi quét QR/);
      await warning.waitFor();
      const camera=exit.getByRole("button",{name:/Mở Camera quét QR/});
      await exit.getByText(/Chọn phiên xe đã được xác nhận để bật camera làn ra/).waitFor();
      assert.equal(await camera.count(),0);
      assert.equal(await p.locator('input[type=file]').count(),0);
      assert.equal(await p.evaluate(()=>window.__syntheticCameraCalls),0);
      assert.equal(await exit.getByRole("button",{name:/Bước 1/}).isDisabled(),true);
      assert.equal(await exit.getByRole("button",{name:/Bước 2/}).isDisabled(),true);
      console.log("PASS",width,"no camera or file action before selected session");
      await select.selectOption(session);
      await camera.waitFor();
      await camera.click();
      await exit.getByText(/Không tìm thấy camera trên thiết bị này/).waitFor();
      const before=await p.evaluate(()=>window.__syntheticCameraCalls);
      assert.ok(before>0,"eligible session still supports synthetic camera failure fallback");
      const manual=exit.getByRole("checkbox",{name:/Ngoại lệ khẩn cấp/});
      const qr=exit.getByLabel(/Mã QR SmartPass/);
      assert.equal(await qr.isEnabled(),true);
      await manual.check();await exit.getByPlaceholder(/Nhập lý do ngoại lệ/).fill("Synthetic manual reason only");
      assert.equal(await qr.isDisabled(),true);
      await p.getByRole("button",{name:/Làn Vào/}).click();
      assert.equal(await entry.getByLabel("Biển số xe vào *").inputValue(),"SYNTHENTRY");
      await p.getByRole("button",{name:/Làn Ra/}).click();
      assert.equal(await select.inputValue(),session);
      assert.equal(await manual.isChecked(),true);
      assert.equal(await exit.getByPlaceholder(/Nhập lý do ngoại lệ/).inputValue(),"Synthetic manual reason only");
      assert.equal(await p.evaluate(()=>window.__syntheticCameraCalls),before);
      await select.selectOption(pendingSession);
      await exit.getByText(/Phiên đang chờ tính phí; tạm dừng quét mã/).waitFor();
      assert.equal(await camera.count(),0);assert.equal(await p.locator('input[type=file]').count(),0);
      assert.equal(await p.evaluate(()=>window.__syntheticCameraCalls),before);
      assert.equal(await exit.getByRole("button",{name:/Bước 1/}).isDisabled(),true);
      assert.equal(await exit.getByRole("button",{name:/Bước 2/}).isDisabled(),true);
      assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
      const overflow=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
      assert.ok(overflow<=1);
      results.push({width,mediaBeforeSelection:0,selectedFallbackCalls:before,pendingCamera:false,manualFallbackRetained:true,entryDraftRetained:true,writes:writes.length,errors:errors.length,overflow});
      console.log("PASS",width,"manual override and separate entry/exit drafts survive switching; no writes or real camera");
    }finally{await ctx.close()}
  }
}finally{await browser?.close();if(child.exitCode===null){const done=new Promise(r=>child.once("exit",r));child.kill();await done}}
console.log(JSON.stringify({passed:results.length,results}));assert.equal(results.length,2);
