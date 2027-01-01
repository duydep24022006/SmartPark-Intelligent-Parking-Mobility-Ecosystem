// Synthetic production Go report. All API calls intercepted; no real user or financial records.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const {chromium}=createRequire(import.meta.url)("playwright");
const origin="http://127.0.0.1:3511";
const ids=["22000000-0000-4000-8000-000000000001","22000000-0000-4000-8000-000000000002"];
const checkedAt="2026-12-28T18:30:00Z";
const starts={"7D":"2026-12-22T17:00:00Z","30D":"2026-11-29T17:00:00Z","90D":"2026-09-30T17:00:00Z"};
const wallet={mainInVnd:"9223372036854775927",mainOutVnd:"90",bonusInVnd:"10",bonusOutVnd:"9223372036854775848",creditIncreaseVnd:"50",creditDecreaseVnd:"30"};
const report=(period,n=26,w=wallet)=>({period,from:starts[period],checkedAt,recordedEntries:n,completedExits:n+1,
 reservations:{pending:0,confirmed:1,checkedIn:2,cancelled:3,expired:4,noShow:5},wallet:w});
let tests=0;
const check=(v,m)=>{assert.ok(v,m);tests++;console.log("PASS",m)};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"})});
try{
 for(const width of [320,390,1024]){
  const ctx=await browser.newContext({viewport:{width,height:844},isMobile:width<500,hasTouch:width<500,timezoneId:"UTC"}),p=await ctx.newPage();
  try{
   p.setDefaultTimeout(15000);await p.clock.install({time:new Date("2040-01-01T00:00:00Z")});
   let actor={id:ids[0],smartId:"SYN-STATS-A",role:"DRIVER",token:"synthetic-fixture-A"};
   let mode="ready",release,refreshes=0;
   const calls=[],unexpected=[],errors=[];
   p.on("pageerror",e=>errors.push(e.message));
   await p.route("**/*",async r=>{
    const q=r.request(),u=new URL(q.url()),path=u.pathname;
    if(u.origin!==origin){if(u.hostname==="fonts.googleapis.com")return r.fulfill({contentType:"text/css",body:""});return r.abort();}
    if(!path.startsWith("/api/"))return r.continue();
    if(path.endsWith("/auth/refresh")){refreshes++;return r.fulfill({json:{accessToken:actor.token,tokenType:"Bearer",expiresIn:600,userId:actor.id,smartId:actor.smartId,fullName:"Synthetic",portal:"GO",roles:[{role:actor.role,lotId:null}]}});}
    if(q.method()!=="GET"){unexpected.push(path);return r.abort();}
    if(path.endsWith("/me/dashboard"))return r.fulfill({json:{userId:actor.id,smartId:actor.smartId,fullName:"Synthetic",email:"",phone:null,wallet:{walletId:null,mainBalance:0,bonusBalance:0,oneTapEnabled:false,creditEnabled:false,creditLimit:0,creditUsed:0,creditStatus:"INACTIVE"},vehicles:[],sessions:[],reservations:[],transactions:[]}});
    if(path.endsWith("/me/statistics")){
      const period=u.searchParams.get("period");calls.push({period,bearer:q.headers().authorization});
      if(mode==="hold"){await new Promise(resolve=>release=resolve);try{return await r.fulfill({json:report(period,777)});}catch{return;}}
      if(mode==="error")return r.fulfill({status:503,json:{code:"DEPENDENCY_UNAVAILABLE"}});
      if(mode==="malformed")return r.fulfill({json:{...report(period),wallet:{...wallet,mainInVnd:9007199254740992}}});
      if(mode==="wrong-period")return r.fulfill({json:report("7D")});
      if(mode==="empty")return r.fulfill({json:{...report(period,0,null),completedExits:0,reservations:{pending:0,confirmed:0,checkedIn:0,cancelled:0,expired:0,noShow:0}}});
      return r.fulfill({json:report(period)});
    }
    if(path.endsWith("/me/passes"))return r.fulfill({json:{myPasses:[],availablePlans:[]}});
    if(path.endsWith("/me/residential"))return r.fulfill({json:{units:[],bills:[]}});
    if(path.endsWith("/me/loyalty"))return r.fulfill({json:{tier:"BASIC",pointsBalance:0,lifetimePoints:0,activePromotions:[]}});
    return r.fulfill({json:[]});
   });
   await p.goto(origin+"/profile");
   const link=p.getByRole("link",{name:"Thống kê của tôi"});await link.waitFor();
   check(await link.getAttribute("href")==="/statistics"&&calls.length===0,width+" profile link and no bootstrap report");
   await link.click();await p.waitForURL(origin+"/statistics");await p.waitForLoadState("networkidle");
   const button=()=>p.getByRole("button",{name:"Xem thống kê"}), selector=p.getByLabel("Khoảng thời gian");
   await button().waitFor();
   check(calls.length===0&&await p.getByText("Chưa tải thống kê.").isVisible(),width+" explicit report request only");
   await button().click();await p.getByRole("heading",{name:"Hoạt động gửi xe"}).waitFor();
   check(calls.length===1&&calls[0].period==="30D"&&calls[0].bearer==="Bearer "+actor.token,width+" exact period and owner bearer");
   await p.getByText("9.223.372.036.854.775.927 đ",{exact:true}).waitFor();
   check(await p.getByText("9.223.372.036.854.775.848 đ",{exact:true}).isVisible(),width+" bigint VND exact");
   check(await p.getByText("Không cộng các nhóm này",{exact:false}).isVisible()&&await p.getByText("giờ Việt Nam",{exact:false}).count()>0,width+" truthful separated movement and server time");
   mode="hold";await button().click();await p.getByRole("button",{name:"Đang tải thống kê…"}).waitFor();
   for(let i=0;i<100&&!release;i++)await delay(10);
   check(typeof release==="function",width+" pending 30D request");
   await selector.selectOption("7D");mode="empty";await button().click();
   await p.getByText("Máy chủ chưa ghi nhận ví",{exact:false}).waitFor();release();await delay(150);
   check(calls.at(-1).period==="7D"&&!(await p.getByText("777",{exact:true}).count()),width+" stale period ignored and true no-wallet displayed");
   await selector.selectOption("90D");mode="error";await button().click();await p.getByText("Không thể tải thống kê.",{exact:false}).waitFor();
   check(await p.getByRole("heading",{name:"Hoạt động gửi xe"}).count()===0,width+" 503 hides old values");
   mode="malformed";await p.getByRole("button",{name:"Thử lại"}).click();await p.getByText("Không thể tải thống kê.",{exact:false}).waitFor();
   check(await p.getByRole("heading",{name:"Biến động tài khoản ví"}).count()===0,width+" malformed amount fails closed");
   mode="wrong-period";await p.getByRole("button",{name:"Thử lại"}).click();await p.getByText("Không thể tải thống kê.",{exact:false}).waitFor();
   check(calls.at(-1).period==="90D"&&await p.getByRole("heading",{name:"Hoạt động gửi xe"}).count()===0,width+" echoed wrong period rejected");
   mode="ready";await p.getByRole("button",{name:"Thử lại"}).click();await p.getByRole("heading",{name:"Hoạt động gửi xe"}).waitFor();
   mode="hold";release=undefined;await button().click();await p.getByRole("button",{name:"Đang tải thống kê…"}).waitFor();
   for(let i=0;i<100&&!release;i++)await delay(10);
   actor=width===390?{...actor,role:"GUEST",token:"synthetic-fixture-role"}:{id:ids[1],smartId:"SYN-STATS-B",role:"DRIVER",token:"synthetic-fixture-B"};
   const before=refreshes;await p.clock.fastForward(8*60*1000+100);for(let i=0;i<100&&refreshes===before;i++)await delay(20);
   check(refreshes>before&&typeof release==="function",width+" auth scope rotation during report");
   await p.waitForLoadState("networkidle",{timeout:1500}).catch(()=>{});release();await delay(150);
   await p.getByText("Chưa tải thống kê.").waitFor();
   check(!(await p.getByText("777",{exact:true}).count())&&await p.getByRole("heading",{name:"Hoạt động gửi xe"}).count()===0,width+" stale owner/role not displayed");
   mode="ready";await button().click();await p.getByRole("heading",{name:"Hoạt động gửi xe"}).waitFor();
   check(calls.at(-1).bearer==="Bearer "+actor.token,width+" new owner explicit read");
   check(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)&&errors.length===0&&unexpected.length===0,width+" responsive no errors or mutations");
  }finally{await ctx.close();}
 }
}finally{await browser.close();}
console.log("TOTAL",tests);
