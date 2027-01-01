// Browser tests of configured capabilities only. All authentication, business and equipment calls are synthetic.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const origin=process.env.GATE_CAPABILITY_TEST_ORIGIN||"http://127.0.0.1:3401";assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin));
const A="11000000-0000-4000-8000-000000000001", B="11000000-0000-4000-8000-000000000002", sid="33000000-0000-4000-8000-000000000001";
const MANUAL=["MANUAL_ENTRY"], SEMI=["MANUAL_ENTRY","QR_SCAN","PHOTO_CAPTURE"], AUTO=[...SEMI,"ALPR","AUTO_BARRIER"];
const marker =Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAMAAAADACAYAAABS3GwHAAAAAklEQVR4AewaftIAAATXSURBVO3BQXIDRxIEwYgy/P/LubwK2weMEQNCqnQ3P6haaqhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKha7MHNVL5ZEk5UTpJwonJFEl6l8g5JOFH5Zkm4y1C12FC12FC12FC12FC12IM/koRPU3lVEk5U3kHlVUk4UTlJwm8l4dNUPm2oWmyoWmyoWmyoWuzBF1F5hyT8lspJEk5UTpLwWyonSfg0lXdIwjcYqhYbqhYbqhYbqhYbqhZ7UEdJOFE5ScKJykkSnqmcJOEKlZMk1D8NVYsNVYsNVYsNVYsNVYs9qEuScKJyhcqrVOoeQ9ViQ9ViQ9ViQ9ViQ9ViD75IEr6FykkSTpJwonKShFepXJGEuyThv2SoWmyoWmyoWmyoWmyoWuzBH1H5L1E5ScKJyrMkXJGEE5WTJLxKZYOharGharGharGhajHzg/o4lVcl4QqVkyTUPw1Viw1Viw1Viw1Viw1Viz24mcpJEp6pnCThHVRelYR3UHlVEk5UPk3lJAlXqJwk4ZnKSRLuMlQtNlQtNlQtNlQtNlQtZn7wB1R+KwknKidJeKZykoQTlSuScKJylyTcReUkCVeoPEvCpw1Viw1Viw1Viw1Viw1Vi5kffDmVK5JwovIsCXdSeVUS3kHlLkk4UbkiCc9UTpJwl6FqsaFqsaFqsaFqsaFqMfODP6DyLAlXqFyRhGcqfyEJz1ROknCicpKEK1Q+LQnfYKhabKhabKhabKhabKha7MG/gMoVSThReZaEE5WTJJyonCTht1SuULkiCb+lcoXKsyR82lC12FC12FC12FC12IN/gSRcoXKShN9SOUnCpyXhHVSeJeFE5SQJv6VykoS7DFWLDVWLDVWLDVWLDVWLmR/cSOUuSThReVUSTlROknCFykkS7qJykoQTlbsk4ZsNVYsNVYsNVYsNVYsNVYs9uFkSXqVykoR3SMIzlXdQOUnCq1ROknCicpKEK5LwWyonKidJ+AZD1WJD1WJD1WJD1WJD1WLmBzdS+S9JwhUqd0nCicq3SMKJyquScJeharGharGharGharGhajHzg/o/Ku+QhBOVT0vCb6mcJOFE5VVJ+LSharGharGharGharGharEHN1P5Zkn4dkk4UXkHlWdJuFMSvsFQtdhQtdhQtdhQtdiDP5KET1N5VRKuUDlRuUsSTlSuSMJvqZwk4ZsNVYsNVYsNVYsNVYsNVYs9+CIq75CEu6icJOEKlVepnCThCpW7JOFE5SQJz1ROknCXoWqxoWqxoWqxoWqxoWqxB/UWKidJOEnCM5U7JeFE5VkSTlTukoRPG6oWG6oWG6oWG6oWG6oWe1BHKidJOFE5Ufm0JJyonCThmcqdVF6VhLsMVYsNVYsNVYsNVYsNVYs9+CJJ+BZJuFMSnqmcJOFE5YoknKg8S8KdkvBM5dOGqsWGqsWGqsWGqsUe/BGVb6ZyRRJOVF6VhBOVK5JwovIqlZMknKhcofINhqrFhqrFhqrFhqrFhqrFzA+qlhqqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFvsf3Rmoig6eEsIAAAAASUVORK5CYII=","base64");
const deferred=()=>{let release;const promise=new Promise(r=>release=r);return {release,promise}};
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"})});
let checks=0;
const pass=(label)=>{checks++;console.log("PASS",label)};
async function setup(width, mode, caps, {role="GUARD", status=200, wrong=false, wrongRole=false, noAction=false, delay=false, configVersion=2}={}) {
 const ctx=await browser.newContext({viewport:{width,height:844},isMobile:width<500,hasTouch:width<500});
 const p=await ctx.newPage();p.setDefaultTimeout(15000);
 const errors=[], unexpected=[], writes=[], requests=[], completed=[];let overrideStatus=status,wrongLot=wrong,roleMismatch=wrongRole,hold=delay?deferred():null;
 p.on("pageerror",e=>errors.push(e.message));
 await p.addInitScript(()=>{window.__syntheticMedia=0;Object.defineProperty(navigator.mediaDevices,"getUserMedia",{configurable:true,value:()=>{window.__syntheticMedia++;return Promise.reject(new DOMException("Synthetic denied","NotAllowedError"))}})});
 const row={id:sid,lotId:A,plate:"DEMO-OLD",vehicleType:"MOTORBIKE",customerName:"Synthetic",smartId:"SYNTH",entryAt:"2026-12-30T09:00:00Z",totalFee:10000,status:"ACTIVE",ticketQrCode:"TEST-QR",theftLocked:false,requiresSmartPassQr:false,exitQrVerified:false,parkingNote:""};
 await p.route("**/*",async route=>{
  const req=route.request(),u=new URL(req.url()),path=u.pathname,m=req.method();
  if(u.origin!==origin)return route.abort();
  if(!path.startsWith("/api/backend/")){if(path.startsWith("/api/")){unexpected.push(path);return route.abort()}return route.continue();}
  let json=[],response=200;
  if(path.includes("/auth/"))json={accessToken:"synthetic",userId:"22000000-0000-4000-8000-000000000001",fullName:"Synthetic",roles:[{role,lotId:A},{role,lotId:B}]};
  else if(path.endsWith("/lots"))json=[A,B].map((id,i)=>({id,name:i?"Bãi B":"Bãi A",address:"Synthetic",capacity:50,present:1,held:0,operatingMode:mode,lotType:i?"RESIDENTIAL":"HOUSEHOLD"}));
  else if(path.endsWith("/workspace")){
   const lot=path.split("/").at(-2);requests.push(lot);
   if(lot===A&&hold){const h=hold;hold=null;await h.promise;}
   const enabled=lot===A?caps:MANUAL;response=lot===A?overrideStatus:200;
   json={lotId:wrongLot&&lot===A?B:lot,operatingMode:lot===A?mode:"MANUAL",configVersion,actorRoles:[roleMismatch&&lot===A?"OWNER":role],enabledCapabilities:enabled,
     allowedActions:[...(!noAction||lot===B ? ["GATE_MANUAL_ENTRY","GATE_MANUAL_EXIT"] : []),...(enabled.includes("QR_SCAN")?["GATE_QR_SCAN"]:[])]};
  }else if(path.endsWith("/capabilities"))json={lotId:path.split("/").at(-2),configVersion:2,capabilities:[]};
  else if(path.endsWith("/sessions")&&m==="GET")json=path.includes(A)?[row]:[];
  else if(path.endsWith("/sessions/entry")&&m==="POST"){writes.push({path,body:req.postDataJSON()});json={...row,id:"33000000-0000-4000-8000-000000000002",plate:req.postDataJSON().plate,ticketQrCode:"SYNTH-ENTRY"};}
  else if(path.endsWith("/pay")&&m==="POST"){writes.push({path,body:req.postDataJSON()});json={...row,status:"PAID",exitQrVerified:true};}
  else if(m!=="GET"){unexpected.push(m+" "+path);return route.abort();}
  await route.fulfill({status:response,json});
  if(path.endsWith("/workspace"))completed.push(path.split("/").at(-2));
 });
 const originalHold=hold;
 await p.goto(origin+"/gate/simulator");await p.getByText("Bãi A",{exact:false}).first().waitFor();
 const entry=p.locator('[data-gate-lane="ENTRY"]'), exit=p.locator('[data-gate-lane="EXIT"]');
 const enter=entry.getByRole("button",{name:/Ghi nhận Xe Vào Bãi/});
 const confirmed=()=>p.getByText(/Cấu hình đã xác nhận/).waitFor();
 const unknown=()=>p.getByText(/Chưa xác nhận cấu hình và quyền vận hành/).waitFor();
 const selectExit=async()=>{await p.getByRole("button",{name:/Làn Ra/}).click();const select=exit.getByLabel(/Phiên xe đang trong bãi/);await select.locator('option[value="'+sid+'"]').waitFor({state:"attached"});await select.selectOption(sid)};
 return {ctx,p,entry,exit,enter,confirmed,unknown,selectExit,writes,requests,completed,errors,unexpected,release:()=>originalHold?.release(),fix:()=>{overrideStatus=200;wrongLot=false;roleMismatch=false;}};
}
async function run(label,width,mode,caps,opts,fn){
 const t=await setup(width,mode,caps,opts);
 try{await fn(t);assert.deepEqual(t.errors,[]);assert.deepEqual(t.unexpected,[]);assert(await t.p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));pass(label);}
 finally{t.release();await t.ctx.close();}
}
try{
 await run("Fresh V001 version 0 MANUAL confirms entry without camera",390,"MANUAL",["MANUAL_ENTRY","CASH_PAYMENT","MULTI_GATE"],{configVersion:0},async t=>{
  await t.confirmed();assert.equal(await t.enter.isEnabled(),true);assert.equal(await t.p.locator('input[type=file]').count(),0);
  assert.equal(await t.p.evaluate(()=>window.__syntheticMedia),0);assert.equal(t.writes.length,0);
 });
 await run("Fresh version 0 explicit QR and photo enables only configured camera controls",390,"SEMI_AUTOMATED",SEMI,{configVersion:0},async t=>{
  await t.confirmed();await t.entry.getByRole("button",{name:/Mở Camera quét QR/}).waitFor();
  await t.entry.getByRole("button",{name:"Chụp ảnh xe",exact:true}).click();
  await t.entry.getByRole("button",{name:"Mở Camera chụp ảnh xe",exact:true}).waitFor();
  assert.equal(await t.enter.isEnabled(),true);assert.equal(await t.p.evaluate(()=>window.__syntheticMedia),0);assert.equal(t.writes.length,0);
 });
 await run("MANUAL household GUARD 360 no equipment, explicit manual entry/QR exit",360,"MANUAL",MANUAL,{},async t=>{
  await t.confirmed();assert.equal(await t.p.locator('input[type=file]').count(),0);assert.equal(await t.p.getByRole("switch").count(),0);
  assert.equal(await t.enter.isEnabled(),true);await t.entry.getByLabel("Biển số xe vào *").fill("DEMO-MANUAL");await t.enter.click();await t.entry.getByText("VÉ LƯỢT ĐIỆN TỬ VỪA PHÁT HÀNH",{exact:true}).waitFor();assert.equal(t.writes.length,1);
  await t.selectExit();assert.equal(await t.exit.getByLabel(/Mã QR SmartPass/).isEnabled(),true);assert.equal(await t.exit.getByRole("button",{name:/Bước 1/}).isEnabled(),true);
  assert.equal(await t.p.evaluate(()=>window.__syntheticMedia),0);
 });
 await run("SEMI 390 separate QR/photo, permission denied and manual remains available",390,"SEMI_AUTOMATED",SEMI,{},async t=>{
  await t.confirmed();const e=t.entry;await e.getByRole("button",{name:"Mở Camera quét QR",exact:true}).click();await t.p.waitForFunction(()=>window.__syntheticMedia>0);assert.equal(await t.enter.isEnabled(),true);
  await e.getByRole("button",{name:"Chụp ảnh xe",exact:true}).click();await e.getByRole("button",{name:"Mở Camera chụp ảnh xe",exact:true}).waitFor();
  const image=Buffer.from(await t.p.evaluate(()=>{const c=document.createElement("canvas");c.width=320;c.height=180;const x=c.getContext("2d");x.fillStyle="#456";x.fillRect(0,0,320,180);return c.toDataURL("image/png").split(",")[1]}),"base64");
  await e.getByLabel("Biển số xe vào *").fill("DEMO-PHOTO");
  await e.locator('input[type=file]').setInputFiles({name:"synthetic.png",mimeType:"image/png",buffer:image});await e.getByAltText("Ảnh bằng chứng chưa lưu",{exact:true}).waitFor();
  await e.getByRole("button",{name:"Quét mã QR",exact:true}).click();await e.getByRole("button",{name:"Mở Camera quét QR",exact:true}).waitFor();assert.equal(await e.getByAltText("Ảnh bằng chứng chưa lưu",{exact:true}).count(),1);
  const beforeSrc=await e.getByAltText("Ảnh bằng chứng chưa lưu",{exact:true}).getAttribute("src");
  await e.locator('input[type=file]').setInputFiles({name:"synthetic-qr.png",mimeType:"image/png",buffer:marker});
  await e.getByText("Đã đọc mã QR.",{exact:false}).waitFor();
  assert.equal(await e.getByAltText("Ảnh bằng chứng chưa lưu",{exact:true}).getAttribute("src"),beforeSrc,"QR-only frame never becomes or discards vehicle evidence");
  assert.equal(await t.p.getByRole("switch").count(),0);assert.equal(t.writes.length,0);
 });
 await run("AUTO 1440 capability enables combined controls and simulated-only barrier",1440,"AUTOMATED",AUTO,{role:"OWNER"},async t=>{
  await t.confirmed();await t.entry.getByRole("button",{name:"Mở Camera quét QR / Đọc biển số"}).waitFor();assert.equal(await t.p.getByRole("switch").count(),2);
  assert.equal(await t.p.getByText("Thanh chắn mô phỏng",{exact:true}).count(),2);assert.equal(t.writes.length,0);
 });
 await run("AUTO mode alone does not invent capabilities; existing exit remains available",1024,"AUTOMATED",[],{role:"MANAGER",noAction:true},async t=>{
  await t.confirmed();assert.equal(await t.enter.isDisabled(),true);assert.equal(await t.p.locator('input[type=file]').count(),0);assert.equal(await t.p.getByRole("switch").count(),0);
  await t.selectExit();assert.equal(await t.exit.getByRole("button",{name:/Bước 1/}).isEnabled(),true);
 });
 for(const [label,opts] of [["403",{status:403}],["503",{status:503}],["wrong lot",{wrong:true}],["wrong role",{wrongRole:true}]])await run(label+" blocked new entry, existing exit preserved and retry",390,"AUTOMATED",AUTO,opts,async t=>{
  await t.unknown();for(let i=0;i<100&&!t.completed.includes(A);i++)await new Promise(r=>setTimeout(r,100));assert(t.completed.includes(A));assert.equal(await t.enter.isDisabled(),true);assert.equal(await t.p.locator('input[type=file]').count(),0);await t.selectExit();assert.equal(await t.exit.getByRole("button",{name:/Bước 1/}).isEnabled(),true);
  t.fix();await t.p.getByRole("button",{name:"Tải lại cấu hình"}).click();await t.confirmed();await t.p.getByRole("button",{name:/Làn Vào/}).click();assert.equal(await t.enter.isEnabled(),true);
 });
 await run("Manual entry configured but role action absent: no new entry; existing exit retained",390,"MANUAL",MANUAL,{noAction:true},async t=>{
  await t.confirmed();assert.equal(await t.enter.isDisabled(),true);await t.selectExit();assert.equal(await t.exit.getByRole("button",{name:/Bước 1/}).isEnabled(),true);
 });
 await run("Late response from lot A cannot enable equipment for manual lot B",390,"AUTOMATED",AUTO,{delay:true},async t=>{
  await t.p.waitForFunction(()=>document.querySelector('select[aria-label="Chọn bãi xe trực cổng"]'));
  for(let i=0;i<50&&!t.requests.includes(A);i++)await new Promise(r=>setTimeout(r,100));assert(t.requests.includes(A));await t.unknown();
  await t.p.getByLabel("Chọn bãi xe trực cổng").selectOption(B);await t.confirmed();t.release();
  await t.p.waitForTimeout(300);assert.equal(await t.p.locator('input[type=file]').count(),0);assert.equal(await t.p.getByRole("switch").count(),0);assert.equal(await t.enter.isEnabled(),true);
 });
}finally{await browser.close();}
console.log("TOTAL",checks);
