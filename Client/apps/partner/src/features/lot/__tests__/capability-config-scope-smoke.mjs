// Synthetic production UI configuration scope regression. No real auth or configuration writes.
import {createRequire} from "node:module";import fs from "node:fs";import assert from "node:assert/strict";
const {chromium}=createRequire(import.meta.url)("playwright");
const origin=process.env.CAPABILITY_TEST_ORIGIN||"http://127.0.0.1:3407";assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin));
const A="11000000-0000-4000-8000-000000000001",B="11000000-0000-4000-8000-000000000002",uid="22000000-0000-4000-8000-000000000001";
const names={[A]:"Bãi hộ gia đình tổng hợp A",[B]:"Bãi chung cư mini tổng hợp B"};
const lot=id=>({id,name:names[id],address:"Synthetic",latitude:21.03,longitude:105.82,capacity:id===A?10:30,present:0,held:0,available:id===A?10:30,operatingMode:"MANUAL",lotType:id===A?"HOUSEHOLD":"MINI_APARTMENT",uiPreset:"LITE",configVersion:id===A?7:3});
const caps=(id,version=id===A?7:3)=>({lotId:id,lotName:names[id],lotStatus:"ACTIVE",lotType:lot(id).lotType,environment:"OUTDOOR",operatingMode:"MANUAL",uiPreset:"LITE",configVersion:version,capabilities:["MANUAL_ENTRY","QR_SCAN","PHOTO_CAPTURE","RESIDENT_MANAGEMENT","MONTHLY_PASS","GUEST_PARKING","CASH_PAYMENT","WALLET_PAYMENT","RESERVATION","SHIFT_MANAGEMENT","MULTI_GATE","ALPR","AUTO_BARRIER"].map(capability=>({capability,enabled:["MANUAL_ENTRY","CASH_PAYMENT"].includes(capability),version:1})),updatedAtUtc:"2026-12-30T00:00:00Z"});
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),deferred=()=>{let release;const promise=new Promise(r=>release=r);return{promise,release};};
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"})});const records=[];
async function until(fn){for(let i=0;i<160;i++){if(await fn())return;await sleep(50);}throw Error("synthetic condition timed out");}
function rec(name,pass,observed){records.push({name,pass:!!pass,observed});console.log(pass?"PASS":"RED",name,JSON.stringify(observed));}
async function run(name,opts,fn){
 const ctx=await browser.newContext({viewport:{width:opts.width||390,height:844},isMobile:!opts.width||opts.width<500,hasTouch:!opts.width||opts.width<500});const p=await ctx.newPage();p.setDefaultTimeout(12000);
 const state={reads:[],patches:[],unexpected:[],errors:[],auths:0,patchHold:deferred(),lotHold:deferred(),error:opts.error,malformed:opts.malformed,mode:opts.mutation,server:{[A]:caps(A,opts.versionA??7),[B]:caps(B)}};
 p.on("pageerror",e=>state.errors.push(e.message));
 await ctx.route("**/*",async r=>{const q=r.request(),u=new URL(q.url()),path=u.pathname,m=q.method();if(u.hostname==="fonts.googleapis.com")return r.fulfill({contentType:"text/css",body:""});if(u.hostname==="tile.openstreetmap.org")return r.fulfill({contentType:"image/png",body:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a98cAAAAASUVORK5CYII=","base64")});if(u.origin!==origin)return r.abort();if(!path.startsWith("/api/"))return r.continue();
 if(path.includes("/auth/")&&m==="POST"){state.auths++;const role=opts.role||"OWNER";return r.fulfill({json:{accessToken:"synthetic-only",userId:uid,fullName:"Synthetic operator",roles:[{role,lotId:A},{role,lotId:B}]}});}
 if(path.endsWith("/capabilities")) {const id=path.split("/").at(-2);if(m==="GET"){state.reads.push(id);
   if(opts.holdB&&id===B)await state.lotHold.promise;
   if(state.error&&id===A)return r.fulfill({status:state.error,json:{message:"Synthetic unavailable"}});
   if(state.malformed&&id===A)return r.fulfill({json:state.malformed==="wrongLot"?caps(B):state.malformed==="duplicate"?{...caps(A),capabilities:[...caps(A).capabilities.slice(1),caps(A).capabilities[1]]}:{}});
   return r.fulfill({json:state.server[id]});
 }if(m==="PATCH"){const body=q.postDataJSON(),match=q.headers()["if-match"];state.patches.push({lot:id,match,body});if(opts.holdA&&id===A)await state.patchHold.promise;
   if(state.mode==="wrongReceipt")return r.fulfill({json:caps(B,20)});if(state.mode==="malformedReceipt")return r.fulfill({json:{}});if(typeof state.mode==="number")return r.fulfill({status:state.mode,json:{message:"Synthetic rejected"}});
   if(match!==`"${state.server[id].configVersion}"`)return r.fulfill({status:409,json:{message:"Synthetic wrong version"}});
   const receipt={...state.server[id],configVersion:state.server[id].configVersion+1,operatingMode:body.operatingMode,uiPreset:body.uiPreset,capabilities:state.server[id].capabilities.map(c=>({...c,enabled:body.capabilities[c.capability]}))};state.server[id]=receipt;return r.fulfill({json:receipt});
 }}
 if(m!=="GET"){state.unexpected.push(m+" "+path);return r.abort();}
 if(path.endsWith("/partner/lots")||path.endsWith("/public/lots"))return r.fulfill({json:[lot(A),lot(B)]});
 if(path.endsWith("/workspace"))return r.fulfill({json:{lotId:path.split("/").at(-2),actorRoles:[opts.role||"OWNER"],enabledCapabilities:["MANUAL_ENTRY","CASH_PAYMENT"],allowedActions:["GATE_MANUAL_ENTRY","GATE_MANUAL_EXIT"],operatingMode:"MANUAL",configVersion:7}});
 if(path.endsWith("/finance")||path.endsWith("/devices"))return r.fulfill({json:{}});
 return r.fulfill({json:[]});
 });
 try{await p.goto(origin+"/settings");await p.getByRole("heading",{name:names[A],exact:true}).waitFor();
 const save=p.getByRole("button",{name:"Lưu cấu hình khả năng vận hành"}),reason=p.getByPlaceholder(/Ví dụ: Bật đặt chỗ trước/),reload=p.getByRole("button",{name:"Tải lại cấu hình",exact:true});
 await fn({p,state,save,reason,reload});rec(name+" zero unexpected mutations/pageerrors",!state.unexpected.length&&!state.errors.length,{unexpected:state.unexpected,errors:state.errors});
 }catch(e){records.push({name:name+" harness",pass:false,observed:String(e)});console.log("HARNESS",name,String(e),JSON.stringify({errors:state.errors,reads:state.reads,patches:state.patches}));}
 finally{state.patchHold.release();state.lotHold.release();await ctx.close();}
}
const noVersion=p=>p.getByText(/Phiên bản cấu hình v/).count();
const version=(p,v)=>p.getByText(`Phiên bản cấu hình v${v}`,{exact:true});
try{
await run("fresh version zero config enables explicit edit and exact If-Match zero",{versionA:0},async({p,state,save,reason})=>{
 await version(p,0).waitFor();assert.equal(await p.locator("[data-lot-role]").getByText("Chủ bãi",{exact:true}).count(),1);assert.equal(await save.isEnabled(),true);await reason.fill("Synthetic camera enable");
 await p.getByRole("checkbox",{name:"Chụp ảnh bằng chứng vào/ra"}).check();await save.click();await version(p,1).waitFor();
 rec("initial If-Match zero and explicit version one receipt",state.patches.length===1&&state.patches[0].match==='"0"'&&await p.getByRole("checkbox",{name:"Chụp ảnh bằng chứng vào/ra"}).isChecked(),true);
});
for(const [label,opts] of [["503",{error:503}],["403",{error:403}],["malformed",{malformed:true}],["wrong lot",{malformed:"wrongLot"}],["duplicate capability",{malformed:"duplicate"}]])await run("invalid GET "+label,opts,async({p,state,save,reload})=>{
 await until(()=>state.reads.length>0);await p.getByText("Chưa xác nhận phiên bản cấu hình",{exact:true}).waitFor();await until(()=>reload.isEnabled());await sleep(250);
 rec("failed read "+label+" no invented version/mode/history or save",await noVersion(p)===0&&await save.count()===0&&await p.getByText(/Chưa có lần lưu nào/).count()===1&&state.patches.length===0,true);
 state.error=undefined;state.malformed=undefined;await reload.click();await version(p,7).waitFor();rec("explicit real retry restores correct scope",await save.isEnabled()&&state.reads.filter(id=>id===A).length===2&&state.patches.length===0,true);
});
await run("duplicate pending and valid receipt",{holdA:true},async({p,state,save,reason})=>{
 await version(p,7).waitFor();await reason.fill("Synthetic reason");await p.getByRole("checkbox",{name:"Chụp ảnh bằng chứng vào/ra"}).check();await save.click();await until(()=>state.patches.length===1);
 const pending=p.getByRole("button",{name:"Đang lưu cấu hình…"});await pending.waitFor();await pending.evaluate(el=>el.click());await sleep(300);rec("no duplicate pending PATCH",await pending.isDisabled()&&state.patches.length===1,state.patches.map(({lot,match})=>({lot,match})));
 state.patchHold.release();await version(p,8).waitFor();await p.getByText(names[A]+" • Phiên bản v8",{exact:true}).waitFor();rec("exact valid receipt confirms version and scoped history",await p.getByRole("checkbox",{name:"Chụp ảnh bằng chứng vào/ra"}).isChecked()&&state.patches[0].match==='"7"'&&state.patches.length===1,true);
});
await run("late A receipt before B read",{holdA:true,holdB:true},async({p,state,save,reason})=>{
 await version(p,7).waitFor();await reason.fill("Synthetic A change");await save.click();await until(()=>state.patches.length===1);
 await p.getByRole("combobox",{name:"Chọn bãi xe đang quản lý"}).selectOption(B);await p.getByRole("heading",{name:names[B],exact:true}).waitFor();await p.getByText("Chưa xác nhận phiên bản cấu hình",{exact:true}).waitFor();
 state.patchHold.release();await sleep(700);rec("late A receipt cannot authorize B before its own read",await save.count()===0&&await noVersion(p)===0&&state.patches.length===1&&await p.getByText(names[A]+" • Phiên bản v8",{exact:true}).count()===0,true);
 state.lotHold.release();await version(p,3).waitFor();await reason.fill("Synthetic B change");await save.click();await version(p,4).waitFor();
 rec("B receives its own correct If-Match after verified read",state.patches.length===2&&state.patches[0].lot===A&&state.patches[0].match==='"7"'&&state.patches[1].lot===B&&state.patches[1].match==='"3"',state.patches.map(({lot,match})=>({lot,match})));
});
await run("late A PATCH after return A→B→A",{holdA:true},async({p,state,save,reason})=>{
 await version(p,7).waitFor();await reason.fill("Old A scope draft");await save.click();await until(()=>state.patches.length===1);
 const selector=p.getByRole("combobox",{name:"Chọn bãi xe đang quản lý"});await selector.selectOption(B);await version(p,3).waitFor();
 await selector.selectOption(A);await version(p,7).waitFor();await reason.fill("New local A draft before old receipt");
 const readsBefore=state.reads.filter(id=>id===A).length;state.patchHold.release();
 await version(p,8).waitFor();rec("late old A receipt triggers fresh matching A read, not stale proof or old history",state.reads.filter(id=>id===A).length>readsBefore&&await p.getByText(names[A]+" • Phiên bản v8",{exact:true}).count()===0&&await reason.inputValue()===""&&state.patches.length===1,true);
 await reason.fill("Deliberate new A edit");await save.click();await version(p,9).waitFor();
 rec("next A mutation uses fresh version8, no automatic replay",state.patches.length===2&&state.patches[1].lot===A&&state.patches[1].match==='"8"',state.patches.map(({lot,match})=>({lot,match})));
});
for(const mode of ["wrongReceipt","malformedReceipt",401,403,409,503])await run("invalid PATCH "+mode,{mutation:mode},async({p,state,save,reason,reload})=>{
 await version(p,7).waitFor();await reason.fill("Synthetic bad receipt");await save.click();await p.getByText("Chưa xác nhận phiên bản cấu hình",{exact:true}).waitFor();
 rec("unconfirmed mutation "+mode+" no fake success/history/version/replay",await p.getByText(/Máy chủ xác nhận đã lưu/).count()===0&&await p.getByText(/Chưa có lần lưu nào/).count()===1&&await save.isDisabled()&&state.patches.length===1&&state.auths===1,true);
 rec("unconfirmed mutation keeps local disabled draft",await reason.inputValue()==="Synthetic bad receipt"&&await reason.isDisabled(),true);
 state.mode=undefined;await reload.click();await version(p,7).waitFor();rec("explicit GET retry retains same-version draft and enables deliberate save",await reason.inputValue()==="Synthetic bad receipt"&&await save.isEnabled()&&state.patches.length===1,true);
});
await run("manager read-only",{role:"MANAGER",width:1024},async({p,state,save})=>{await version(p,7).waitFor();assert.equal(await p.locator("[data-lot-role]").getByText("Quản lý",{exact:true}).count(),1);rec("manager sees confirmed config and cannot save",await save.isDisabled()&&state.patches.length===0,true);});
await run("guard no capabilities",{role:"GUARD"},async({p,state,save})=>{await p.getByText(/Bạn chưa có quyền xem cấu hình bãi xe/).waitFor();rec("guard has no capability fetch or mutation",await save.count()===0&&state.reads.length===0&&state.patches.length===0,true);});
}finally{await browser.close();if(process.env.REPORT_FILE)fs.writeFileSync(process.env.REPORT_FILE,JSON.stringify(records,null,2)+"\n");console.log(JSON.stringify({checks:records.length,pass:records.filter(r=>r.pass).length,red:records.filter(r=>!r.pass).length}));if(records.some(r=>!r.pass))process.exitCode=1;}
