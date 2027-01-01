import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {spawn} from "node:child_process";
import {createServer} from "node:net";
import {fileURLToPath} from "node:url";
import path from "node:path";
const {chromium}=createRequire(import.meta.url)("playwright");
const root=path.dirname(fileURLToPath(import.meta.url)),A="11000000-0000-4000-8000-000000000001",B="11000000-0000-4000-8000-000000000002",U="22000000-0000-4000-8000-000000000001",G="33000000-0000-4000-8000-000000000001",C="33000000-0000-4000-8000-000000000002",S="33000000-0000-4000-8000-000000000003",QR="SP-WALK-IN-ENTRY-"+"A".repeat(43);
const now=()=>new Date().toISOString(),future=(ms=60000)=>new Date(Date.now()+ms).toISOString(),sleep=ms=>new Promise(r=>setTimeout(r,ms)),children=[];
async function start(app){const port=await new Promise((resolve,reject)=>{const server=createServer();server.on("error",reject);server.listen(0,"127.0.0.1",()=>{const selected=server.address().port;server.close(()=>resolve(selected));});});const cwd=path.join(root,"apps",app),origin="http://127.0.0.1:"+port;children.push(spawn(process.execPath,[path.join(cwd,"node_modules","next","dist","bin","next"),"start","--hostname","127.0.0.1","--port",String(port)],{cwd,stdio:"ignore",windowsHide:true,env:{...process.env,NEXT_TELEMETRY_DISABLED:"1"}}));for(let i=0;i<100;i++){try{await fetch(origin);return origin}catch{}await sleep(200)}throw Error("start failed")}
async function fixture(browser,origin,width,app,photo){
 const ctx=await browser.newContext({viewport:{width,height:900},isMobile:width<=430,hasTouch:width<=430}),p=await ctx.newPage();p.setDefaultTimeout(12000);
 const writes=[],errors=[],unexpected=[];let stages=0,confirms=0,checks=0,short=false;p.on("pageerror",e=>errors.push(e.message));
 await p.addInitScript(()=>{if(navigator.mediaDevices)Object.defineProperty(navigator.mediaDevices,"getUserMedia",{configurable:true,value:()=>{window.__unexpectedCamera=true;return Promise.reject(new Error("synthetic"))}})});
 await p.route("**/*",async r=>{const q=r.request(),u=new URL(q.url()),v=u.pathname,m=q.method();if(u.origin!==origin)return r.abort();if(!v.startsWith("/api/"))return r.continue();let json=[],status=200;
 if(v.endsWith("/auth/refresh"))json={accessToken:"synthetic-only",tokenType:"Bearer",expiresIn:600,userId:U,smartId:"SP-SYNTHETIC",fullName:"Synthetic",portal:app==="go"?"GO":"PARTNER",roles:app==="go"?[{role:"DRIVER",lotId:null}]:[{role:"GUARD",lotId:A},{role:"GUARD",lotId:B}]};
 else if(v.endsWith("/lots"))json=[A,B].map((id,i)=>({id,name:"Synthetic "+i,address:"Synthetic",status:"ACTIVE",capacity:50,present:0,held:0,available:50,operatingMode:"MANUAL",lotType:"PUBLIC"}));
 else if(v.endsWith("/me/dashboard"))json={userId:U,smartId:"SP-SYNTHETIC",fullName:"Synthetic",email:"",phone:null,wallet:{walletId:S,mainBalance:0,bonusBalance:0,oneTapEnabled:false,creditEnabled:false,creditLimit:0,creditUsed:0,creditStatus:"ACTIVE"},vehicles:[],sessions:[],reservations:[],transactions:[]};
 else if(v.endsWith("/me/passes"))json={myPasses:[],availablePlans:[]};
 else if(v.endsWith("/me/residential"))json={units:[],bills:[]};
 else if(v.endsWith("/me/loyalty"))json={tier:"STANDARD",pointsBalance:0,lifetimePoints:0,activePromotions:[]};
 else if(v.endsWith("/me/wallet/limits"))json={walletId:S,oneTapLimit:0,dailyLimit:0,lowBalanceThreshold:0,oneTapEnabled:false};
 else if(v.endsWith("/workspace"))json={lotId:v.split("/").at(-2),operatingMode:"MANUAL",configVersion:1,actorRoles:["GUARD"],enabledCapabilities:["MANUAL_ENTRY","QR_SCAN"],allowedActions:["GATE_MANUAL_ENTRY","GATE_MANUAL_EXIT"]};
 else if(v.endsWith("/walk-in-entry/gates"))json={lotId:v.split("/").at(-3),entryConfigured:true,photoMode:photo?"PHOTO_REQUIRED":"NO_CAMERA",ocrConfigured:false,gates:[{gateId:G,code:"ENTRY-1",direction:"ENTRY"}]};
 else if(v.endsWith("/walk-in-entry-qr/verify")){writes.push({kind:"verify",body:q.postDataJSON()});json={lotId:v.split("/").at(-3),expiresAt:future()}}
 else if(v.endsWith("/walk-in-entry-qr")&&m==="POST"){writes.push({kind:"issue",path:v});const anchor=Date.now();json={lotId:v.split("/").at(-2),qrToken:QR,issuedAt:new Date(anchor).toISOString(),expiresAt:new Date(anchor+(short?2200:60000)).toISOString()}}
 else if(v.includes("/walk-in-entry-evidence")){if(m==="POST"){stages++;writes.push({kind:"stage",key:q.headers()["idempotency-key"],plate:q.headers()["x-actual-plate"],bytes:q.postDataBuffer()});if(stages===1)status=503;}else{checks++;if(checks===2)status=503;}json={claimId:C,capturedAt:now(),expiresAt:future(600000),state:stages>1?"READY_FOR_CONFIRMATION":"AWAITING_STORAGE"}}
 else if(v.endsWith("/walk-in-entry/confirm")){confirms++;const b=q.postDataJSON();writes.push({kind:"confirm",key:q.headers()["idempotency-key"],body:b});status=photo?([503,401,403,404,422][confirms-1]??200):(width===390&&confirms===1?422:201);json={sessionId:S,lotId:v.split("/").at(-3),gateId:G,plate:b.actualPlate,vehicleType:b.actualVehicleType,tariffId:S,tariffVersion:1,entryAt:now(),evidenceState:b.evidenceState,pricingStatus:"PENDING_CALCULATION",totalFee:null,paymentAuthorized:false,exitAuthorized:false,idempotentReplay:status===200,...(photo?{evidenceClaimId:C}:{})}}
 else if(m!=="GET"){unexpected.push(m+" "+v);status=403;json={}}
 return r.fulfill({status,json});});
 const clean=async()=>{assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.equal(await p.evaluate(q=>[localStorage,sessionStorage].some(s=>Object.keys(s).some(k=>(s.getItem(k)||"").includes(q))),QR),false);assert.equal(await p.evaluate(()=>Boolean(window.__unexpectedCamera)),false)};
 return{ctx,p,writes,clean,short:()=>short=true}
}
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH,args:["--no-sandbox","--disable-dev-shm-usage"]}:{channel:"chrome"})});let pass=0,fail=0;
async function check(name,fn){try{await fn();pass++;console.log("PASS",name)}catch(e){fail++;console.log("RED",name,String(e))}}
try{const go=process.env.PARTNER_ONLY?null:await start("go"),partner=await start("partner");
for(const width of [360,390,1024]){
 if(go)await check("Go "+width,async()=>{const f=await fixture(browser,go,width,"go",false);try{const p=f.p;await p.goto(go+"/smartpass/entry");const l=p.getByLabel("Bãi xe vào"),btn=p.getByRole("button",{name:"Cấp mã vào bãi"});await l.locator('option[value="'+A+'"]').waitFor({state:"attached"});await l.selectOption(A);await btn.click();await p.getByAltText("Mã QR vào bãi dùng một lần").waitFor();assert.equal(f.writes.length,1);await l.selectOption(B);await p.getByText("Chưa có mã còn hiệu lực").waitFor();assert.equal(await p.getByAltText("Mã QR vào bãi dùng một lần").count(),0);f.short();await btn.click();await p.getByAltText("Mã QR vào bãi dùng một lần").waitFor();await p.getByText("Chưa có mã còn hiệu lực").waitFor();assert.equal(f.writes.length,2);await f.clean()}finally{await f.ctx.close()}});
 await check("Partner "+width,async()=>{const photo=width===1024,f=await fixture(browser,partner,width,"partner",photo);try{const p=f.p;await p.goto(partner+"/gate/walk-in-entry");const gate=p.getByLabel("Cổng vào");await gate.locator('option[value="'+G+'"]').waitFor({state:"attached"});await gate.selectOption(G);await p.getByLabel("Mã QR vào bãi",{exact:true}).fill(QR);await p.getByRole("button",{name:"Kiểm tra mã QR"}).click();await p.getByText(/Danh tính Go đã được xác minh/).waitFor();await p.getByLabel("Biển số thực tế").fill("MANUAL123");await p.getByLabel("Loại xe thực tế").selectOption("CAR");const submit=p.getByRole("button",{name:"Xác nhận xe vào bãi",exact:true});assert.equal(await submit.isDisabled(),true);
 if(photo){await p.getByRole("button",{name:"Chụp ảnh",exact:true}).click();const jpeg=await p.evaluate(()=>{const c=document.createElement("canvas");c.width=240;c.height=160;const x=c.getContext("2d");x.fillStyle="#fff";x.fillRect(0,0,240,160);x.fillStyle="#222";x.fillText("SYNTHETIC ONLY",40,80);return c.toDataURL("image/jpeg").split(",")[1]});await p.locator('input[type=file]').first().setInputFiles({name:"synthetic.jpg",mimeType:"image/jpeg",buffer:Buffer.from(jpeg,"base64")});await p.getByAltText("Ảnh xe đang chờ xác minh").waitFor();const save=p.getByRole("button",{name:/Xác nhận ảnh cho MANUAL123/});await save.click();await p.getByText(/Đang chờ lưu\/xác minh ảnh/).waitFor();await p.getByRole("button",{name:"Kiểm tra trạng thái lưu ảnh"}).click();assert.equal(await submit.isDisabled(),true);await save.click();await p.getByText("Máy chủ đã xác minh ảnh đúng yêu cầu.").waitFor();const [a,b]=f.writes.filter(w=>w.kind==="stage");assert.equal(a.key,b.key);assert.equal(a.plate,"MANUAL123");assert.deepEqual(a.bytes,b.bytes);
    // A failed status recheck must invalidate previously READY evidence and the physical attestation.
    const physical=p.getByRole("checkbox",{name:/Tôi đã kiểm tra xe thực tế/});
    await physical.check();assert.equal(await submit.isEnabled(),true);
    const recheck=p.getByRole("button",{name:"Kiểm tra trạng thái lưu ảnh"});
    await Promise.all([p.waitForResponse(r=>r.url().includes("/walk-in-entry-evidence/")&&r.status()===503),recheck.click()]);
    await p.getByRole("alert").filter({hasText:/Chưa nhận được xác nhận/}).waitFor();
    assert.equal(await physical.isChecked(),false);await physical.check();
    assert.equal(await submit.isDisabled(),true,"failed READY recheck cannot confirm");
    await save.click();await p.getByText("Máy chủ đã xác minh ảnh đúng yêu cầu.").waitFor();
    assert.equal(await physical.isChecked(),false);
    const c=f.writes.filter(w=>w.kind==="stage")[2];assert.equal(c.key,a.key);assert.deepEqual(c.bytes,a.bytes);
  }else await p.getByLabel("Lý do xử lý thủ công").fill("Synthetic no-camera verification");
 await p.getByRole("checkbox",{name:/Tôi đã kiểm tra xe thực tế/}).check();await submit.click();
  if(photo){
    const retry=p.getByRole("button",{name:"Kiểm tra lại cùng yêu cầu"});
    await retry.waitFor();assert.equal(await p.getByLabel("Biển số thực tế").isDisabled(),true);
    const clear=p.getByRole("button",{name:/Yêu cầu bị từ chối, kiểm tra và quét lại/});
    for(const denied of [401,403,404,422]){
      await Promise.all([p.waitForResponse(r=>r.url().endsWith("/walk-in-entry/confirm")&&r.status()===denied),retry.click()]);
      await p.waitForFunction(()=>Array.from(document.querySelectorAll("button")).some(b=>b.textContent?.includes("Kiểm tra lại cùng yêu cầu")&&!b.disabled));
      assert.equal(await clear.count(),0,"prior unknown cannot be cleared by retry "+denied);
      assert.equal(await p.getByLabel("Biển số thực tế").isDisabled(),true);
    }
    await retry.click();await p.getByText(/Phí đang chờ tính. Chưa thu tiền/).waitFor();
    const all=f.writes.filter(w=>w.kind==="confirm");assert.equal(all.length,6);
    for(const a of all){assert.equal(a.key,all[0].key);assert.deepEqual(a.body,all[0].body)}
    assert.equal(all[0].key,f.writes.find(w=>w.kind==="stage").key)
  }else if(width===390){
    // A genuine first definitive rejection remains clearable; it is not an ambiguous retry.
    const clear=p.getByRole("button",{name:/Yêu cầu bị từ chối, kiểm tra và quét lại/});
    await clear.waitFor();await clear.click();
    await p.getByLabel("Mã QR vào bãi",{exact:true}).fill(QR);
    await p.getByRole("button",{name:"Kiểm tra mã QR"}).click();
    await p.getByText(/Danh tính Go đã được xác minh/).waitFor();
    await p.getByRole("checkbox",{name:/Tôi đã kiểm tra xe thực tế/}).check();await submit.click();
    await p.getByText(/Phí đang chờ tính. Chưa thu tiền/).waitFor();
    const [a,b]=f.writes.filter(w=>w.kind==="confirm");assert.notEqual(a.key,b.key);
  }await p.getByText(/Phí đang chờ tính. Chưa thu tiền/).waitFor();const c=f.writes.find(w=>w.kind==="confirm");assert.equal(c.body.actualPlate,"MANUAL123");assert.equal(c.body.actualVehicleType,"CAR");assert.equal(c.body.entryQr,QR);assert.equal(c.body.evidenceState,photo?"VERIFIED_CAPTURE":"MISSING_MANUAL");assert.equal(c.body.physicalConfirmed,true);await f.clean()}finally{await f.ctx.close()}});
}
}finally{await browser.close();for(const c of children)c.kill()}console.log("TOTAL",pass+"/"+(pass+fail));if(fail)process.exitCode=1;
