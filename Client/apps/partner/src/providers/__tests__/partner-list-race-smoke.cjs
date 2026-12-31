/* eslint-disable @typescript-eslint/no-require-imports */
const {chromium}=require("@playwright/test");
const fs=require("fs"),path=require("path"),assert=require("node:assert/strict"),os=require("node:os");
/* eslint-enable @typescript-eslint/no-require-imports */
const base="http://127.0.0.1:3396",out=path.join(os.tmpdir(),"SP23-NC2-evidence");fs.mkdirSync(out,{recursive:true});

const lot="11d0a3c4-ccbc-4ea9-ac92-aec2b7e5cf51",stamp="2026-12-30T13:00:00Z";

const data={lots:[{id:lot,name:"Bãi mẫu A",address:"Địa chỉ thử nghiệm",latitude:21.0285,longitude:105.8542,capacity:120,present:32,held:4,available:84,operatingMode:"MANUAL",uiPreset:"STANDARD",configVersion:1,lotType:"PUBLIC"}],
sessions:[{id:"21d0a3c4-ccbc-4ea9-ac92-aec2b7e5cf51",lotId:lot,plate:"XX-00001",vehicleType:"CAR",customerName:"Khách mẫu A",smartId:"SYNTHETIC1",entryAt:stamp,paidAt:null,exitAt:null,totalFee:25000,status:"ACTIVE",parkingNote:null},{id:"31d0a3c4-ccbc-4ea9-ac92-aec2b7e5cf51",lotId:lot,plate:"XX-00002",vehicleType:"MOTORBIKE",customerName:"Khách mẫu B",smartId:"SYNTHETIC2",entryAt:stamp,paidAt:null,exitAt:null,totalFee:5000,status:"AWAITING_PAYMENT",parkingNote:null}],
capabilities:{lotId:lot,lotName:"Bãi mẫu A",lotStatus:"ACTIVE",lotType:"PUBLIC",environment:"OUTDOOR",operatingMode:"MANUAL",uiPreset:"STANDARD",configVersion:1,capabilities:["MANUAL_ENTRY","QR_SCAN","PHOTO_CAPTURE","RESIDENT_MANAGEMENT","MONTHLY_PASS","GUEST_PARKING","CASH_PAYMENT","WALLET_PAYMENT","RESERVATION","SHIFT_MANAGEMENT","MULTI_GATE","ALPR","AUTO_BARRIER"].map(capability=>({capability,enabled:capability==="MANUAL_ENTRY",version:1})),updatedAtUtc:stamp},
residents:[{billingItemId:"mock-bill",unitId:"mock-unit",roomCode:"MẪU-01",residentName:"Cư dân mẫu",plate:"XX-00003",vehicleType:"CAR",monthlyFee:200000,paid:false,status:"ACTIVE"}],
services:[{id:"mock-plan",name:"Gói tháng mẫu",vehicleType:"CAR",price:250000,validDays:30,active:true}],
staff:[{roleGrantId:"mock-grant",userId:"mock-user",smartId:"SYNTHETIC3",fullName:"Nhân viên mẫu",email:"synthetic@example.invalid",phone:"0000000000",role:"GUARD",status:"ACTIVE"}],
finance:{lotId:lot,parkingRevenueVnd:987654,residentRevenueVnd:120000,assistedTopupCashVnd:0,pendingSettlementVnd:0,paidSettlementVnd:0,settlements:[],recentAssistedTopups:[]},
devices:{lotId:lot,totalDevices:2,onlineDevices:1,warningDevices:1,openIncidents:1,hasLiveHardwareTelemetry:false,devices:[{id:"mock-device-1",name:"Camera mẫu",gateCode:"MẪU-01",connectionType:"LAN",status:"OFFLINE",latencyMs:null,telemetryMode:"MANUAL",pendingCommand:null,lastHeartbeatAt:null,lastSeenAt:null},{id:"mock-device-2",name:"Barrier mẫu",gateCode:"MẪU-01",connectionType:"LAN",status:"ACTIVE",latencyMs:30,telemetryMode:"MANUAL",pendingCommand:null,lastHeartbeatAt:stamp,lastSeenAt:stamp}]},
support:[{id:"mock-ticket",code:"MẪU-123",createdAt:stamp,requesterName:"Người dùng mẫu",subject:"Kiểm tra thiết bị",status:"OPEN",latestMessage:"Nội dung giả lập",messageCount:1,closedAt:null}]};
(async()=>{let browser;try {
for(let i=0;i<40;i++){try{if((await fetch(base+"/login")).ok)break;}catch{}await new Promise(r=>setTimeout(r,500));}
browser=await chromium.launch({headless:true});
const mode=process.argv[2]||"refresh";
const ctx=await browser.newContext({viewport:{width:390,height:844}});
if(mode==="refresh")await ctx.addInitScript(()=>{const set=window.setInterval;window.setInterval=function(fn,ms,...args){return set.call(this,fn,ms===480000?1000:ms,...args)}});
const page=await ctx.newPage();const lotB="21d0a3c4-ccbc-4ea9-ac92-aec2b7e5cf51";let refresh=0,lists=0,publics=0,details=0,finished=0,deviceReads=0,errors=[],writes=[];
const events=[];const emit=(...a)=>{events.push(a);console.log(...a)};
page.on("pageerror",e=>errors.push(e.message));
await page.route("**/*",async rt=>{
 const u=new URL(rt.request().url()),p=u.pathname;if(u.origin!==base)return rt.abort();if(!p.startsWith("/api/backend/"))return rt.continue();
 const json=(v,status=200)=>rt.fulfill({status,json:v});
 if(p.endsWith("/auth/refresh")){refresh++;emit("auth refresh",refresh);return json({accessToken:refresh===1?"synthetic-A":"synthetic-A-refreshed",userId:"synthetic",smartId:"SYNTHETIC",fullName:"Synthetic Owner",roles:[{role:"OWNER",lotId:lot},{role:"OWNER",lotId:lotB}]});}
 if(rt.request().method()!=="GET"){writes.push(p);return json({},403);}
 if(p.endsWith("/public/lots")){publics++;let n=publics;emit("public list start",n);if(mode==="refresh"||n===2)await new Promise(r=>setTimeout(r,2600));emit("public list done",n);finished++;return json([]);}
 if(p.endsWith("/partner/lots")){lists++;let n=lists;emit("partner list start",n);if(mode==="refresh"||n===2)await new Promise(r=>setTimeout(r,2600));emit("partner list done",n);finished++;return json([...data.lots,{...data.lots[0],id:lotB,name:"Synthetic Lot B"}]);}
 const key=p.split("/").at(-1);details++;emit("detail",key,p.includes(lotB)?"B":"A");
 if(key==="devices"){deviceReads++;if(mode==="switch"&&deviceReads===1)return json({},503);if(p.includes(lotB))return json({...data.devices,lotId:lotB,devices:[{...data.devices.devices[0],name:"Synthetic Device B"}]});}
 // A successful lot switch must return sessions belonging to the requested lot.
 if(key==="sessions"&&p.includes(lotB))return json(data.sessions.map(session=>({...session,lotId:lotB})));
 if(key==="capabilities"&&p.includes(lotB))return json({...data.capabilities,lotId:lotB,lotName:"Synthetic Lot B"});
 return json(data[key]??[]);
});
await page.goto(base+"/devices",{waitUntil:"domcontentloaded"});
if(mode==="switch"){
 await page.getByRole("button",{name:/Th\u1eed l\u1ea1i/}).waitFor({timeout:10000});
 await page.getByRole("button",{name:/Th\u1eed l\u1ea1i/}).click();
 for(let i=0;i<50&&lists<2;i++)await page.waitForTimeout(100);assert.equal(lists,2);
 await page.getByLabel(/Ch\u1ecdn b\u00e3i xe/).selectOption(lotB);
 for(let i=0;i<50&&deviceReads<2;i++)await page.waitForTimeout(100); assert.equal(deviceReads,2);
}
await page.waitForTimeout(4500);
// Preserve the polling observation window, then wait for the actual current snapshot.
await page.waitForFunction(text=>document.querySelector("header [role=status]")?.textContent===text,"Đã tải dữ liệu",{timeout:60000});
const body=await page.locator("body").innerText();
console.log("RESULT",JSON.stringify({mode,refresh,lists,publics,details,finished,errors,writes,loaded:body.includes("\u0110\u00e3 t\u1ea3i d\u1eef li\u1ec7u"),loading:body.includes("\u0110ang t\u1ea3i d\u1eef li\u1ec7u"),body:body.slice(0,1000)}));
await page.screenshot({path:path.join(out,"NC2-list-race-"+mode+".png")});
assert.equal(errors.length,0);assert.equal(writes.length,0);
assert.ok(body.includes("\u0110\u00e3 t\u1ea3i d\u1eef li\u1ec7u"),"current state must load");assert.ok(!body.includes("\u0110ang t\u1ea3i d\u1eef li\u1ec7u"),"must not remain loading");
assert.ok(finished>=4);if(mode==="refresh"){assert.ok(refresh>=2);assert.equal(lists,2);assert.ok(details>0);assert.ok(body.includes("Camera m\u1eabu"));}else{assert.equal(lists,2);assert.ok(details>0);assert.ok(body.includes("Synthetic Device B"));assert.equal(await page.getByLabel(/Ch\u1ecdn b\u00e3i xe/).inputValue(),lotB);}
console.log("PASS",mode,"current lists and details loaded");
await ctx.close();
}finally{if(browser)await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1});
