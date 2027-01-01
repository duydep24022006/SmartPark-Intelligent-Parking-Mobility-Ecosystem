// Production Dashboard via synthetic loopback data. No real admissions, media, payments or storage.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const {chromium}=createRequire(import.meta.url)("playwright");
const origin=process.env.PARTNER_DISPLAY_TEST_URL??"http://127.0.0.1:3401";assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin));
const A="11000000-0000-4000-8000-000000000001",ID="33000000-0000-4000-8000-000000000001";
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"})});
let passed=0;const failures=[];
async function setup(width=1280){
 const ctx=await browser.newContext({viewport:{width,height:900}});const p=await ctx.newPage();p.setDefaultTimeout(15000);
 const unexpected=[],writes=[],errors=[];p.on("pageerror",e=>errors.push(e.message));
 const row={id:ID,lotId:A,plate:"SYNTH-SERVER",vehicleType:"MOTORBIKE",customerName:"Synthetic",smartId:"SYNTH",entryAt:"2026-12-30T09:00:00Z",totalFee:5000,status:"ACTIVE",ticketQrCode:"SYNTH-QR",requiresSmartPassQr:false,exitQrVerified:false,theftLocked:false,parkingNote:""};
 await p.route("**/*",async r=>{const req=r.request(),u=new URL(req.url()),path=u.pathname,m=req.method();
 if(u.hostname==="fonts.googleapis.com")return r.fulfill({contentType:"text/css",body:""});
 if(u.origin!==origin)return r.abort();if(!path.startsWith("/api/backend/"))return path.startsWith("/api/")?r.abort():r.continue();
 let json=[];
 if(path.includes("/auth/"))json={accessToken:"synthetic",userId:"22000000-0000-4000-8000-000000000001",fullName:"Synthetic",roles:[{role:"GUARD",lotId:A}]};
 else if(path.endsWith("/lots"))json=[{id:A,name:"Synthetic dashboard lot",address:"Synthetic",capacity:50,present:1,held:2,operatingMode:"MANUAL",lotType:"HOUSEHOLD"}];
 else if(path.endsWith("/workspace"))json={lotId:A,operatingMode:"MANUAL",configVersion:1,actorRoles:["GUARD"],enabledCapabilities:["MANUAL_ENTRY"],allowedActions:["GATE_MANUAL_ENTRY","GATE_MANUAL_EXIT"]};
 else if(path.endsWith("/sessions")&&m==="GET")json=[row];
 else if(m!=="GET"){writes.push({m,path});unexpected.push(m+" "+path);return r.abort();}
 return r.fulfill({json});});
 await p.goto(origin+"/gate/simulator");await p.getByText(/Cấu hình đã xác nhận/).waitFor();
 async function local(){await p.getByRole("button",{name:"Chế độ ngoại tuyến",exact:true}).click();await p.getByLabel("Biển số xe vào *").fill("SYNTH-LOCAL-ONLY");await p.getByRole("button",{name:"Lưu tạm xe vào (chưa xác nhận)"}).click();await p.locator('[data-gate-lane="ENTRY"]').getByText(/CHƯA được máy chủ xác nhận/).waitFor();assert.equal(writes.length,0);}
 async function dashboard(){await p.getByRole("link",{name:"Quay lại Vận hành"}).click();await p.getByRole("navigation",{name:"Điều hướng SmartPark Partner"}).getByRole("link",{name:/Tổng quan/}).click();await p.getByRole("heading",{name:/Điều hành bãi xe Synthetic dashboard lot/}).waitFor();}
 return{ctx,p,local,dashboard,writes,unexpected,errors};
}
function card(p,heading){return p.locator("article").filter({has:p.getByText(heading,{exact:true})});}
async function test(name,fn){if(process.env.CASE_FILTER&&!name.includes(process.env.CASE_FILTER))return;let t;try{t=await setup();await fn(t);assert.deepEqual(t.writes,[]);assert.deepEqual(t.unexpected,[]);assert.deepEqual(t.errors,[]);assert(await t.p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));console.log("PASS",name);passed++;}catch(e){console.log("RED",name,String(e));failures.push(name)}finally{await t?.ctx.close()}}
try{
 await test("normal confirmed Dashboard uses actual server occupancy, capacity and rows",async t=>{
  await t.dashboard();await card(t.p,"Xe đang đỗ thực tế").getByText("1 xe",{exact:true}).waitFor();await card(t.p,"Còn trống khả dụng").getByText("47 chỗ",{exact:true}).waitFor();await card(t.p,"Tổng sức chứa").getByText("50 chỗ",{exact:true}).waitFor();await card(t.p,"Đã đặt trước").getByText("2 chỗ",{exact:true}).waitFor();await t.p.getByText("SYNTH-SERVER",{exact:true}).waitFor();
  await t.p.getByRole("button",{name:"Desktop Lite"}).click();await card(t.p,"Xe đang gửi").getByText("1 xe",{exact:true}).waitFor();await card(t.p,"Chỗ trống khả dụng").getByText("47 / 50",{exact:true}).waitFor();
 });
 await test("offline temp entry does not appear as confirmed Dashboard occupancy or active row",async t=>{
  await t.local();await t.dashboard();await t.p.getByText(/Có lượt ghi tạm trong phiên; số xe đang đỗ/).waitFor();await card(t.p,"Xe đang đỗ (chưa xác nhận)").getByText("—",{exact:true}).waitFor();await card(t.p,"Còn trống khả dụng").getByText("—",{exact:true}).waitFor();
  assert.equal(await t.p.getByText("Xe đang đỗ thực tế",{exact:true}).count(),0);assert.equal(await t.p.getByText("SYNTH-LOCAL-ONLY",{exact:true}).count(),0);assert.equal(await t.p.getByText("SYNTH-SERVER",{exact:true}).count(),0);
  await t.p.getByRole("button",{name:"Desktop Lite"}).click();await card(t.p,"Xe đang gửi").getByText("—",{exact:true}).waitFor();await card(t.p,"Chỗ trống khả dụng").getByText("—",{exact:true}).waitFor();assert.equal(await t.p.getByText("SYNTH-LOCAL-ONLY",{exact:true}).count(),0);
 });
 await test("reconnect retains verified server rows only and never presents temp count as actual",async t=>{
  await t.local();await t.p.getByRole("button",{name:"Kết nối lại mạng",exact:true}).click();await t.p.getByText(/Cấu hình đã xác nhận/).waitFor();await t.dashboard();
  assert.equal(await t.p.getByText("Xe đang đỗ thực tế",{exact:true}).count(),0,"local pending data must not be called actual occupancy");
  await card(t.p,"Xe đang đỗ (chưa xác nhận)").getByText("—",{exact:true}).waitFor();await card(t.p,"Còn trống khả dụng").getByText("—",{exact:true}).waitFor();await card(t.p,"Tổng sức chứa").getByText("50 chỗ",{exact:true}).waitFor();await card(t.p,"Đã đặt trước").getByText("2 chỗ",{exact:true}).waitFor();await t.p.getByText("SYNTH-SERVER",{exact:true}).waitFor();
  assert.equal(await t.p.getByText("SYNTH-LOCAL-ONLY",{exact:true}).count(),0);assert.equal(await t.p.getByText("2 xe",{exact:true}).count(),0);
  await t.p.getByRole("button",{name:"Desktop Lite"}).click();await card(t.p,"Xe đang gửi").getByText("—",{exact:true}).waitFor();await t.p.getByText("SYNTH-SERVER",{exact:true}).waitFor();assert.equal(await t.p.getByText("SYNTH-LOCAL-ONLY",{exact:true}).count(),0);
  await t.p.setViewportSize({width:390,height:844});assert(await t.p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
 });
}finally{await browser.close();}
console.log(JSON.stringify({passed,failed:failures.length,failures}));if(failures.length)process.exitCode=1;
