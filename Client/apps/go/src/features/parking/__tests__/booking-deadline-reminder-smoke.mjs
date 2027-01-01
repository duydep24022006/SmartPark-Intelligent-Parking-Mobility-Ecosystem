// V4.3 in-app reminder; real built Go, entirely synthetic intercepted requests. No push, auth, booking or payment action.
import fs from "node:fs";
import { chromium } from "playwright";
const origin="http://127.0.0.1:3596", now=Date.parse("2027-01-01T01:00:00Z"), iso=seconds=>new Date(now+seconds*1000).toISOString();
const r=(id,seconds,status="CONFIRMED",arrival=iso(-30))=>({id,lotId:"lot-"+id,lotName:"Bãi mẫu "+id,plate:"SYN-"+id,vehicleType:"CAR",arrivalAt:arrival,holdUntil:typeof seconds==="number"?iso(seconds):seconds,status});
const lots=["NEAR","LATE","FAR","PENDING","REVERSED"].map(id=>({id:"lot-"+id,name:"Bãi mẫu "+id,address:"Địa chỉ mẫu",latitude:21,longitude:105,capacity:20,present:2,held:1,available:17,carCapacity:10,carAvailable:8,motorbikeCapacity:10,motorbikeAvailable:9,status:"ACTIVE",lotType:"PUBLIC",environment:"OUTDOOR",operatingMode:"MANUAL",partnerName:"Synthetic",uiPreset:"STANDARD",configVersion:1,capabilities:{}}));
let passed=0,failed=0,groups=0;
const outcomes=[];
function check(label,value,observed){if(value)passed++;else failed++;outcomes.push({label,pass:!!value,observed});console.log(value?"PASS":"RED",label,JSON.stringify(observed));}
const reminder=p=>p.getByRole("status").filter({hasText:/Nhắc hạn giữ suất/});
const body=p=>p.locator("body").innerText();
async function setup(browser,width,rows,status=200){
 const ctx=await browser.newContext({viewport:{width,height:width<=430?844:900},isMobile:width<=430,hasTouch:width<=430,timezoneId:"UTC"}),p=await ctx.newPage();
 p.setDefaultTimeout(15000);await p.clock.install({time:new Date(now)});
 const state={rows,status},calls=[],unexpected=[],pageErrors=[],external=[];
 p.on("pageerror",e=>pageErrors.push(e.message));
 await p.addInitScript(()=>{window.__reminderPermissionCalls=0;if("Notification" in window)Object.defineProperty(Notification,"requestPermission",{value:()=>{window.__reminderPermissionCalls++;return Promise.resolve("denied")}})});
 await p.route("**/*",route=>{const q=route.request(),u=new URL(q.url()),path=u.pathname,m=q.method();
  if(u.origin!==origin){external.push(u.origin);if(u.hostname==="fonts.googleapis.com")return route.fulfill({contentType:"text/css",body:""});return route.abort();}
  if(!path.startsWith("/api/"))return route.continue();
  if(m==="POST"&&path.endsWith("/auth/refresh")){calls.push("mock-bootstrap");return route.fulfill({json:{accessToken:'synthetic-only',tokenType:'Bearer',expiresIn:600,userId:'22000000-0000-4000-8000-000000000001',smartId:'SYN-DEADLINE',fullName:'Synthetic',portal:'GO',roles:[{role:'DRIVER',lotId:null}]}});}
  if(m!=="GET"){unexpected.push(m+" "+path);return route.abort();}
  let json=[],code=200;
  if(path.endsWith("/me/dashboard")){code=state.status;json=code===200?{userId:'22000000-0000-4000-8000-000000000001',smartId:"SYN-DEADLINE",fullName:"Người thử",email:"",phone:null,wallet:{walletId:null,mainBalance:0,bonusBalance:0,oneTapEnabled:false,creditEnabled:false,creditLimit:0,creditUsed:0,creditStatus:"INACTIVE"},vehicles:[{id:"car-1",plate:"SYN-CAR",vehicleType:"CAR",verified:true,theftLocked:false}],sessions:[],reservations:state.rows,transactions:[]}:{message:"Synthetic unavailable"};}
  else if(path.endsWith("/public/lots"))json=lots;
  else if(path.endsWith("/me/tickets")||path.endsWith("/me/notifications"))json=[];
  else if(path.endsWith("/me/passes"))json={myPasses:[],availablePlans:[]};
  else if(path.endsWith("/me/residential"))json={units:[],bills:[]};
  else if(path.endsWith("/me/loyalty"))json={tier:"BASIC",pointsBalance:0,lifetimePoints:0,activePromotions:[]};
  else if(path.endsWith("/me/wallet/limits"))json={walletId:"synthetic",oneTapLimit:0,dailyLimit:0,lowBalanceThreshold:0,oneTapEnabled:false};
  else{unexpected.push(path);return route.abort();}
  calls.push(path.split("/").at(-1)+":"+code);return route.fulfill({status:code,json});});
 const response=p.waitForResponse(q=>q.url().includes("/me/dashboard"));
 await p.goto(origin+"/booking",{waitUntil:"domcontentloaded"});await response;await p.waitForLoadState("networkidle");
 const dash=()=>calls.filter(c=>c.startsWith("dashboard:")).length;
 return {ctx,p,state,calls,unexpected,pageErrors,external,dash,async tick(ms){await p.clock.fastForward(ms);await new Promise(r=>setTimeout(r,200));},async refresh(){const d=p.waitForResponse(q=>q.url().includes("/me/dashboard"));await p.getByRole("button",{name:"Cập nhật đặt chỗ",exact:true}).click();await d;await p.waitForLoadState("networkidle");}};
}
async function group(browser,w,label,rows,status,fn){let f;groups++;try{f=await setup(browser,w,rows,status);await fn(f);const d=await f.p.evaluate(()=>({doc:document.documentElement.scrollWidth-document.documentElement.clientWidth,body:document.body.scrollWidth-document.body.clientWidth,main:document.querySelector("main")?.scrollWidth-document.querySelector("main")?.clientWidth||0}));check(label+" responsive no overflow",Object.values(d).every(x=>x<=1),d);check(label+" only intercepted reads and no page errors",f.unexpected.length===0&&f.pageErrors.length===0,{unexpected:f.unexpected,errors:f.pageErrors,calls:f.calls.length,external:f.external.length});check(label+" no Notification permission requests",await f.p.evaluate(()=>window.__reminderPermissionCalls)===0,0);}catch(e){check(label+" completed",false,e.message.slice(0,500));}finally{await f?.ctx.close();}}
async function snap(p){const n=reminder(p);return await n.count()===1?await n.innerText():"";}
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"})});
try{
for(const w of [360,390,430,1024,1440])await group(browser,w,"threshold "+w,[r("NEAR",610),r("FAR",3600),r("PENDING",20,"PENDING"),r("REVERSED",-5,"CONFIRMED",iso(10)),r("UNKNOWN","bad-time"),r("TERMINAL",15,"CHECKED_IN")],200,async f=>{
 const p=f.p;await p.getByText("SYN-NEAR",{exact:false}).first().waitFor();
 check(w+" no reminder until 10-minute threshold",await reminder(p).count()===0,await snap(p));
 const initial=f.dash();check(w+" reversed/invalid hold does not trigger refresh",initial===1,initial);
 await f.tick(11000);const u=await snap(p);check(w+" exactly one imminent in-app reminder",await reminder(p).count()===1&&u.includes("Sắp đến hạn giữ suất"),u);
 check(w+" nearest exact confirmed Bãi mẫu NEAR and full snapshot label",u.includes("Bãi mẫu NEAR")&&u.includes("SYN-NEAR")&&u.includes("01:10")&&u.includes("dữ liệu đã tải")&&!/PENDING|REVERSED|UNKNOWN|TERMINAL|FAR/.test(u),u);
 const position=(await reminder(p).count()===1)&&await reminder(p).evaluate(el=>{const form=document.querySelector("form");return Boolean(form&&(el.compareDocumentPosition(form)&Node.DOCUMENT_POSITION_FOLLOWING));}).catch(()=>false);
 check(w+" summary is above existing form",position,position);
 check(w+" accessible one atomic polite status",(await reminder(p).count()===1)&&await reminder(p).getAttribute("aria-atomic")==="true",await reminder(p).count());
 await f.tick(3000);check(w+" static announcement content does not chatter per second",u!==""&&await snap(p)===u,await snap(p));
 check(w+" no pre-deadline dashboard poll",f.dash()===initial,f.dash());
 if(w===390&&process.env.DEADLINE_SCREENSHOTS){fs.mkdirSync(process.env.DEADLINE_SCREENSHOTS,{recursive:true});await p.screenshot({path:process.env.DEADLINE_SCREENSHOTS+"/soon-390.png"});}
 f.state.status=503;await f.tick(600000); const overdue=await snap(p);
 check(w+" elapsed confirmed deadline asks recheck not falsely released",overdue.includes("Đã đến hạn")&&overdue.includes("chưa xác nhận")&&!overdue.includes("Suất đã được trả lại"),overdue);
 check(w+" exactly one existing automatic dashboard refresh at due",f.dash()===initial+1,f.dash());
 await f.tick(20000);check(w+" no repeated failed automatic refresh",f.dash()===initial+1,f.dash());
 if(w===390&&process.env.DEADLINE_SCREENSHOTS)await p.screenshot({path:process.env.DEADLINE_SCREENSHOTS+"/elapsed-390.png"});
 f.state.status=200;f.state.rows=[r("NEAR",610,"EXPIRED")];await f.refresh();check(w+" terminal server status removes reminder",await reminder(p).count()===0,await snap(p));
});
await group(browser,390,"multiple deadlines",[r("LATE",-10),r("NEAR",60),r("OTHER",120),r("PENDING",30,"PENDING")],200,async f=>{
 const u=await snap(f.p);check("multiple one status region",await reminder(f.p).count()===1,u);
 check("overdue and imminent distinct aggregated counts",u.includes("Đã đến hạn theo dữ liệu đã tải: 1 phiên.")&&u.includes("Sắp đến hạn giữ suất: 2 phiên."),u);
 check("nearest valid confirmed imminent by exact lot",u.includes("Bãi mẫu NEAR")&&!u.includes("SYN-PENDING"),u);
});
await group(browser,390,"same ID changed server deadline",[r("NEAR",15)],200,async f=>{
 const initial=f.dash();await f.tick(18000);check("first deadline exactly one automatic refresh",f.dash()===initial+1,f.dash());
 f.state.rows=[r("NEAR",45)];await f.refresh();const afterManual=f.dash();const u=await snap(f.p);
 check("updated server deadline becomes imminent and same ID",u.includes("Sắp đến hạn giữ suất: 1 phiên.")&&u.includes("SYN-NEAR")&&!u.includes("Đã đến hạn"),u);
 await f.tick(30000);check("new confirmed deadline on same ID refreshes exactly once",f.dash()===afterManual+1,f.dash());
 await f.tick(15000);check("no duplicate refresh at updated deadline",f.dash()===afterManual+1,f.dash());
});
for(const code of [200,503])await group(browser,390,"empty or unavailable "+code,[],code,async f=>{
 check("no reminder for initial empty vs unavailable "+code,await reminder(f.p).count()===0,await snap(f.p));
 check("base status honest "+code,(await body(f.p)).includes(code===200?"Chưa thấy đặt chỗ trong dữ liệu đã tải":"Chưa xác nhận thông tin đặt chỗ"),code);
});
}finally{await browser.close();const result={groups,checks:passed+failed,passed,failed,outcomes};console.log(JSON.stringify({groups,checks:passed+failed,passed,failed}));if(process.env.DEADLINE_RESULTS)fs.writeFileSync(process.env.DEADLINE_RESULTS,JSON.stringify(result,null,2));if(failed)process.exitCode=1;}
