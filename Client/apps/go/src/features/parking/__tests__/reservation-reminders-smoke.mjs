// Actual local production browser, intercepted synthetic auth and read-only APIs only.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)("playwright");
const origin = "http://127.0.0.1:3499";
const idA = "22000000-0000-4000-8000-000000000001", idB = "22000000-0000-4000-8000-000000000002";
const serverNow = "2027-01-01T01:00:00Z";
const checked = dueCount => ({checkedAt:serverNow,dueCount,earliestHoldUntil:dueCount?"2027-01-01T01:05:00Z":null});
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"})});
let count=0;
const check=(value,desc)=>{assert.ok(value,desc);count++;console.log("PASS",desc);};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
try {
 for (const width of [320,390,1024]) {
  const ctx=await browser.newContext({viewport:{width,height:844},isMobile:width<500,hasTouch:width<500,timezoneId:"UTC"});
  try {
   const p=await ctx.newPage(); p.setDefaultTimeout(15000);
   // Wrong device time deliberately does not decide server due state.
   await p.clock.install({time:new Date("2040-01-01T00:00:00Z")});
   await p.addInitScript(()=>{window.__permissionCalls=0;if("Notification" in window)Object.defineProperty(Notification,"requestPermission",{value:()=>{window.__permissionCalls++;return Promise.resolve("denied")}})});
   let actor={userId:idA,smartId:"SYN-REMINDER-A",role:"DRIVER",token:"synthetic-fixture-A"};
   let mode="ready", release, calls=[], mutations=[], errors=[],refreshes=0;
   p.on("pageerror",e=>errors.push(e.message));
   await p.route("**/*",async route=>{
    const u=new URL(route.request().url()),path=u.pathname,m=route.request().method();
    if(u.origin!==origin){if(u.hostname==="fonts.googleapis.com")return route.fulfill({contentType:"text/css",body:""});return route.abort();}
    if(!path.startsWith("/api/"))return route.continue();
    if(path.endsWith("/auth/refresh")){refreshes++;return route.fulfill({json:{accessToken:actor.token,tokenType:"Bearer",expiresIn:600,userId:actor.userId,smartId:actor.smartId,fullName:"Synthetic",portal:"GO",roles:[{role:actor.role,lotId:null}]}});}
    if(m!=="GET"){mutations.push(m+" "+path);return route.abort();}
    if(path.endsWith("/me/dashboard"))return route.fulfill({json:{userId:actor.userId,smartId:actor.smartId,fullName:"Synthetic",email:"",phone:null,wallet:{walletId:null,mainBalance:0,bonusBalance:0,oneTapEnabled:false,creditEnabled:false,creditLimit:0,creditUsed:0,creditStatus:"INACTIVE"},vehicles:[],sessions:[],reservations:[],transactions:[]}});
    if(path.endsWith("/me/reservation-reminders")){
      calls.push(route.request().headers().authorization);
      if(mode==="hold"){await new Promise(r=>release=r);try{return await route.fulfill({json:checked(7)});}catch{return;}}
      if(mode==="error")return route.fulfill({status:503,json:{code:"DEPENDENCY_UNAVAILABLE"}});
      if(mode==="malformed")return route.fulfill({json:{checkedAt:serverNow,dueCount:2,earliestHoldUntil:"2027-01-01T01:20:00Z"}});
      if(mode==="unauthorized")return route.fulfill({status:401,json:{code:"AUTH_REQUIRED"}});
      return route.fulfill({json:checked(mode==="empty"?0:2)});
    }
    if(path.endsWith("/me/passes"))return route.fulfill({json:{myPasses:[],availablePlans:[]}});
    if(path.endsWith("/me/residential"))return route.fulfill({json:{units:[],bills:[]}});
    if(path.endsWith("/me/loyalty"))return route.fulfill({json:{tier:"BASIC",pointsBalance:0,lifetimePoints:0,activePromotions:[]}});
    return route.fulfill({json:[]});
   });
   await p.goto(origin+"/booking");
   const panel=p.getByRole("region",{name:"Kiểm tra hạn giữ suất với máy chủ"});
   const button=()=>panel.getByRole("button",{name:"Kiểm tra hạn giữ suất"});
   await button().waitFor();await p.waitForFunction(()=>!document.querySelector('section[aria-labelledby] button[disabled]')||Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Kiểm tra hạn giữ suất'&&!b.disabled));
   await p.waitForLoadState("networkidle");
   check(calls.length===0,width+" no initial reminder network");
   await button().click();
   await panel.getByText("2 suất còn tối đa 10 phút tại thời điểm kiểm tra.").waitFor();
   check(calls.length===1&&calls[0]==="Bearer "+actor.token,width+" exact authenticated explicit GET");
   check(await panel.getByText("Máy chủ kiểm tra lúc",{exact:false}).isVisible(),width+" server snapshot time and wrong client clock safe");
   mode="error";await button().click();await panel.getByText("Không thể kiểm tra hạn giữ suất.",{exact:false}).waitFor();
   check(!(await panel.getByText("2 suất còn tối đa",{exact:false}).count()),width+" 503 removes stale due state");
   mode="malformed";await panel.getByRole("button",{name:"Thử lại"}).click();await panel.getByText("Không thể kiểm tra hạn giữ suất.",{exact:false}).waitFor();
   check(!(await panel.getByText("Không có suất",{exact:false}).count()),width+" malformed not false empty");
   mode="empty";await panel.getByRole("button",{name:"Thử lại"}).click();await panel.getByText("Không có suất sắp hết hạn tại thời điểm kiểm tra.").waitFor();
   check(true,width+" genuine empty response");
   mode="hold";await button().click();await panel.getByRole("button",{name:"Đang kiểm tra…"}).waitFor();
   for(let i=0;i<100&&!release;i++)await pause(10);
   check(typeof release==="function"&&await panel.getByRole("button",{name:"Đang kiểm tra…"}).isDisabled(),width+" held request disabled");
   // Existing silent auth rotation transfers to a distinct principal (or same principal with new grant).
   actor=width===390?{...actor,role:"GUEST",token:"synthetic-fixture-role"}:{userId:idB,smartId:"SYN-REMINDER-B",role:"DRIVER",token:"synthetic-fixture-B"};
   const prevRefresh=refreshes;
   await p.clock.fastForward(8*60*1000+100);
   for(let i=0;i<100&&refreshes===prevRefresh;i++)await pause(20);
   check(refreshes>prevRefresh,width+" existing auth rotation ran");
   await p.waitForLoadState("networkidle",{timeout:2000}).catch(()=>{});
   release();await pause(150);
   await panel.getByText("Chưa kiểm tra hạn giữ suất.").waitFor();
   check(!(await panel.getByText("7 suất còn tối đa",{exact:false}).count()),width+" old owner/grant held response hidden");
   mode="ready";await button().click();await panel.getByText("2 suất còn tối đa 10 phút tại thời điểm kiểm tra.").waitFor();
   check(calls.at(-1)==="Bearer "+actor.token,width+" fresh scope explicit read");
   check(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),width+" booking responsive");
   const previous=calls.length;
   await p.goto(origin+"/profile?tab=REWARDS");await panel.waitFor();await p.waitForLoadState("networkidle");
   check(calls.length===previous,width+" reward screen no initial reminder network");
   await button().click();await panel.getByText("2 suất còn tối đa 10 phút tại thời điểm kiểm tra.").waitFor();
   check(await panel.getByRole("link",{name:"Xem đặt chỗ"}).getAttribute("href")==="/booking",width+" notification surface link to booking");
   check(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&window.__permissionCalls===0),width+" notification responsive no push permission");
   check(errors.length===0&&mutations.length===0,width+" no pageerrors or mutations");
  }finally{await ctx.close();}
 }
}finally{await browser.close();}
console.log("TOTAL",count);
