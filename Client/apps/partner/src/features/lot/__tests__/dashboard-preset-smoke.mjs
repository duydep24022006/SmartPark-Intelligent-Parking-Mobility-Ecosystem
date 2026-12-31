// Synthetic browser checks against a production Next build. All backend calls intercepted.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const {chromium}=createRequire(import.meta.url)("playwright");
const origin=process.env.PARTNER_DASHBOARD_TEST_URL||"http://127.0.0.1:3497";
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin));
const A="11000000-0000-4000-8000-000000000001",B="11000000-0000-4000-8000-000000000002";
const actorA="22000000-0000-4000-8000-000000000001",actorB="22000000-0000-4000-8000-000000000002";
const flags=["MANUAL_ENTRY","QR_SCAN","PHOTO_CAPTURE","RESIDENT_MANAGEMENT","MONTHLY_PASS","GUEST_PARKING","CASH_PAYMENT","WALLET_PAYMENT","RESERVATION","SHIFT_MANAGEMENT","MULTI_GATE","ALPR","AUTO_BARRIER"];
const names={[A]:"Synthetic lot A",[B]:"Synthetic lot B"};
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"})});
const tests=[];
function deferred(){let release;const promise=new Promise(r=>release=r);return{promise,release};}
async function run(name,opts,fn){
 if(process.env.CASE_FILTER&&!name.includes(process.env.CASE_FILTER))return;
 const ctx=await browser.newContext({viewport:{width:opts.width||1024,height:844},isMobile:(opts.width||1024)<500,hasTouch:(opts.width||1024)<500});const p=await ctx.newPage();p.setDefaultTimeout(12000);if(opts.silent)await p.clock.install({time:new Date("2027-01-01T00:00:00Z")});
 const patches=[],unexpected=[],errors=[],hold=deferred();let actor=actorA,loggedOut=false,lotReads=0,authReads=0;const capReads=[];
 const rows={[A]:{preset:Object.hasOwn(opts,"preset")?opts.preset:"LITE",version:7},[B]:{preset:opts.noBGrant?"LITE":"STANDARD",version:3}};
 const lot=id=>({id,name:names[id],address:"Synthetic",latitude:21.03,longitude:105.82,capacity:10,present:0,held:0,available:10,operatingMode:"MANUAL",lotType:"HOUSEHOLD",uiPreset:rows[id].preset,configVersion:rows[id].version});
 const caps=id=>({lotId:id,lotName:names[id],lotStatus:"ACTIVE",lotType:"HOUSEHOLD",environment:"OUTDOOR",operatingMode:"MANUAL",uiPreset:rows[id].preset,configVersion:rows[id].version,capabilities:flags.map(capability=>({capability,enabled:capability==="MANUAL_ENTRY",version:1})),updatedAtUtc:"2026-12-30T00:00:00Z"});
 let role=opts.role||"GUARD"; const grants=()=>[{role,lotId:A},...(!opts.noBGrant?[{role,lotId:B}]:[])];
 p.on("pageerror",e=>errors.push(e.message));
 await ctx.route("**/*",async r=>{const q=r.request(),u=new URL(q.url()),path=u.pathname,m=q.method();if(u.hostname==="fonts.googleapis.com")return r.fulfill({contentType:"text/css",body:""});if(u.origin!==origin)return r.abort();if(!path.startsWith("/api/"))return r.continue();
  if(path.includes("/auth/")&&m==="POST"){
   if(path.endsWith("/logout")){loggedOut=true;return r.fulfill({json:{}});}
   if(path.endsWith("/login")){actor=actorB;loggedOut=false;}
   else if(loggedOut)return r.fulfill({status:401,json:{message:"Synthetic signed out"}});
   return r.fulfill({json:{accessToken:"synthetic-"+actor+"-"+(++authReads),userId:actor,fullName:"Synthetic operator",roles:grants()}});
  }
  if(path.endsWith("/partner/lots")||path.endsWith("/public/lots")){if(path.endsWith("/partner/lots"))lotReads++;return r.fulfill({json:[lot(A),lot(B)]});}
  if(path.endsWith("/capabilities")){const id=path.split("/").at(-2);if(m==="GET"){capReads.push({id,version:rows[id].version});return r.fulfill({json:caps(id)});}
   if(m==="PATCH"){const body=q.postDataJSON(),match=q.headers()["if-match"];patches.push({id,match});if(opts.holdA&&id===A)await hold.promise;
    if(opts.badReceipt)return r.fulfill({json:{...caps(B),uiPreset:body.uiPreset}});
    assert.equal(match,`"${rows[id].version}"`);rows[id].preset=body.uiPreset;rows[id].version++;return r.fulfill({json:caps(id)});
   }}
  if(path.endsWith("/workspace"))return r.fulfill({json:{lotId:path.split("/").at(-2),actorRoles:[role],enabledCapabilities:["MANUAL_ENTRY"],allowedActions:["GATE_MANUAL_ENTRY","GATE_MANUAL_EXIT"],operatingMode:"MANUAL",configVersion:7}});
  if(m!=="GET"){unexpected.push(m+" "+path);return r.abort();}
  return r.fulfill({json:[]});
 });
 const selector=p.getByRole("combobox",{name:"Chọn bãi xe đang quản lý"});
 const lite=p.getByRole("region",{name:"Không gian làm việc Desktop Lite"}),full=p.getByRole("region",{name:"Sức chứa bãi xe"});
 const liteButton=p.getByRole("button",{name:"Desktop Lite",exact:true}),fullButton=p.getByRole("button",{name:"Chế độ đầy đủ",exact:true});
 async function view(expected){await (expected==="lite"?lite:full).waitFor();assert.equal(await (expected==="lite"?full:lite).count(),0);if(!process.env.BASELINE_PROBE){assert.equal(await liteButton.getAttribute("aria-pressed"),String(expected==="lite"));assert.equal(await fullButton.getAttribute("aria-pressed"),String(expected==="full"));}assert(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));}
 async function selectLot(id){await selector.selectOption(id);await p.getByRole("heading",{name:`Điều hành bãi xe ${names[id]}`,exact:true}).waitFor();}
 async function goSettings(){await p.getByRole("link",{name:/Thiết lập bãi/}).first().click();await p.getByText(/Phiên bản cấu hình v/).waitFor();}
 async function dashboard(){await p.getByRole("link",{name:"1. Tổng quan"}).click();await p.waitForURL(origin+"/");}
 async function changePreset(preset){await p.getByRole("combobox",{name:"Chọn mức giao diện làm việc"}).selectOption(preset);await p.getByPlaceholder(/Ví dụ: Bật đặt chỗ trước/).fill("Synthetic change");await p.getByRole("button",{name:"Lưu cấu hình khả năng vận hành"}).click();}
 try{await p.goto(origin+"/");await selector.waitFor();await p.getByRole("heading",{name:`Điều hành bãi xe ${names[A]}`}).waitFor();await fn({p,selector,view,liteButton,fullButton,goSettings,dashboard,changePreset,patches,hold,rows,selectLot,capReads,actor:()=>actor,reads:()=>lotReads,authReads:()=>authReads,setActor:x=>{actor=x;},setRole:x=>{role=x;}});assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);tests.push([name,true]);console.log("PASS",name);}
 catch(e){tests.push([name,false]);console.log("RED",name,String(e));}
 finally{hold.release();await ctx.close();}
}
try{
 for(const [role,width] of [["GUARD",360],["MANAGER",390],["OWNER",1024]])await run("saved LITE "+role,{role,width},async t=>{await t.view("lite");assert.equal(t.patches.length,0);});
 for(const [label,preset] of [["STANDARD","STANDARD"],["ADVANCED","ADVANCED"],["missing",undefined],["malformed",{unexpected:true}],["unknown","FUTURE"]])await run("safe existing full "+label,{preset,width:390},async t=>{await t.view("full");assert.equal(t.patches.length,0);});
 await run("explicit override and A B A reset",{width:1024},async t=>{
  await t.view("lite");await t.fullButton.click();await t.view("full");await t.selectLot(B);await t.view("full");await t.liteButton.click();await t.view("lite");await t.selectLot(A);await t.view("lite");await t.selectLot(B);await t.view("full");assert.equal(t.patches.length,0);
 });
 await run("explicit override retained ordinary navigation and valid same scope receipt",{role:"OWNER"},async t=>{
  await t.view("lite");await t.fullButton.click();await t.view("full");await t.goSettings();await t.changePreset("LITE");await t.p.getByText(/Máy chủ xác nhận đã lưu/).waitFor();await t.dashboard();await t.view("full");assert.deepEqual(t.patches,[{id:A,match:'"7"'}]);
 });
 await run("same lot authoritative reload retains explicit override",{role:"OWNER"},async t=>{await t.view("lite");await t.fullButton.click();await t.view("full");await t.p.getByRole("link",{name:/Thiết bị và bảo mật/}).click();const retry=t.p.getByRole("button",{name:"Thử lại",exact:true});await retry.waitFor();const before=t.reads();await retry.click();for(let i=0;i<100&&t.reads()===before;i++)await new Promise(r=>setTimeout(r,50));assert(t.reads()>before);await retry.waitFor();await t.dashboard();await t.view("full");assert.equal(t.patches.length,0);});
 await run("valid same scope receipt updates default",{role:"OWNER"},async t=>{
  await t.view("lite");await t.goSettings();await t.changePreset("STANDARD");await t.p.getByText(/Máy chủ xác nhận đã lưu/).waitFor();await t.dashboard();await t.view("full");assert.deepEqual(t.patches,[{id:A,match:'"7"'}]);
 });
 await run("wrong lot receipt cannot change default",{role:"OWNER",badReceipt:true},async t=>{await t.view("lite");await t.goSettings();await t.changePreset("STANDARD");await t.p.getByText("Chưa xác nhận phiên bản cấu hình",{exact:true}).waitFor();await t.dashboard();await t.view("lite");assert.equal(t.patches.length,1);});
 await run("late receipt across lot switch then authoritative A read",{role:"OWNER",holdA:true},async t=>{await t.view("lite");await t.goSettings();await t.changePreset("STANDARD");for(let i=0;i<80&&t.patches.length===0;i++)await new Promise(r=>setTimeout(r,50));assert.equal(t.patches.length,1);await t.selector.selectOption(B);await t.p.getByText("Phiên bản cấu hình v3",{exact:true}).waitFor();t.hold.release();await t.dashboard();await t.view("full");await t.selectLot(A);for(let i=0;i<160&&!t.capReads.some(r=>r.id===A&&r.version===8);i++)await new Promise(r=>setTimeout(r,50));assert(t.capReads.some(r=>r.id===A&&r.version===8));await t.view("full");assert.equal(t.patches.length,1);});
 await run("unknown grant cannot activate preset",{noBGrant:true},async t=>{await t.view("lite");await t.selectLot(B);await t.view("full");assert.equal(t.patches.length,0);});
 await run("account change does not inherit override",{},async t=>{await t.view("lite");await t.fullButton.click();await t.view("full");await t.p.getByRole("button",{name:"Đăng xuất Partner"}).click();await t.p.waitForURL(origin+"/login");await t.p.getByLabel("Email / Số điện thoại").fill("synthetic@example.invalid");await t.p.getByLabel("Mật khẩu").fill("synthetic-password");await t.p.getByRole("button",{name:"Đăng nhập Partner",exact:true}).click();await t.p.waitForURL(origin+"/");await t.selector.waitFor();await t.view("lite");assert.equal(t.actor(),actorB);assert.equal(t.patches.length,0);});
 const refresh=async t=>{const before=t.authReads();const response=t.p.waitForResponse(r=>r.url().includes("/auth/refresh")&&r.status()===200);await t.p.clock.fastForward(8*60*1000+100);await response;for(let n=0;n<80&&t.authReads()===before;n++)await new Promise(r=>setTimeout(r,20));assert(t.authReads()>before,"expected real intercepted token refresh");await new Promise(r=>setTimeout(r,350));};
 for(const width of [360,1024]){
  await run("same actor token rotation keeps manual override "+width,{width,silent:true},async t=>{await t.view("lite");await t.fullButton.click();await t.view("full");await refresh(t);await t.view("full");assert.equal(t.patches.length,0);});
  await run("silent actor A→B→A scope must not restore old override "+width,{width,silent:true},async t=>{await t.view("lite");await t.fullButton.click();await t.view("full");t.setActor(actorB);await refresh(t);console.log("ACTOR B view",width,await t.liteButton.getAttribute("aria-pressed"),await t.fullButton.getAttribute("aria-pressed"));await t.view("lite");t.setActor(actorA);await refresh(t);console.log("RETURN ACTOR A view",width,await t.liteButton.getAttribute("aria-pressed"),await t.fullButton.getAttribute("aria-pressed"));assert.equal(await t.liteButton.getAttribute("aria-pressed"),"true","stale actor override restored");await t.view("lite");assert.equal(t.patches.length,0);});
  await run("silent grant role GUARD→OWNER→GUARD must not restore old override "+width,{width,silent:true},async t=>{await t.view("lite");await t.fullButton.click();await t.view("full");t.setRole("OWNER");await refresh(t);console.log("OWNER view",width,await t.liteButton.getAttribute("aria-pressed"),await t.fullButton.getAttribute("aria-pressed"));await t.view("lite");t.setRole("GUARD");await refresh(t);console.log("RETURN GUARD view",width,await t.liteButton.getAttribute("aria-pressed"),await t.fullButton.getAttribute("aria-pressed"));assert.equal(await t.liteButton.getAttribute("aria-pressed"),"true","stale role override restored");await t.view("lite");assert.equal(t.patches.length,0);});
 }
}finally{await browser.close();}
console.log(JSON.stringify({checks:tests.length,pass:tests.filter(x=>x[1]).length,red:tests.filter(x=>!x[1]).length}));if(tests.some(x=>!x[1]))process.exitCode=1;
