// Synthetic production browser checks; no real data, credentials, location or external API.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)("playwright");
const origin = "http://127.0.0.1:3493";
const tile = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a98cAAAAASUVORK5CYII=", "base64");
const ids = ["22000000-0000-4000-8000-000000000001","22000000-0000-4000-8000-000000000002","22000000-0000-4000-8000-000000000003"];
const lots = ids.map((id,i)=>({id,name:"Synthetic lot "+i,address:"Synthetic address",lotType:i===2?"RESIDENTIAL":"PUBLIC",latitude:21.02+i*.01,longitude:105.83+i*.01,capacity:20,carCapacity:10,motorbikeCapacity:10,carAvailable:5,motorbikeAvailable:5,available:10,present:10,held:0,status:"ACTIVE",partnerName:"Synthetic",environment:"OUTDOOR",operatingMode:"MANUAL",uiPreset:"STANDARD",configVersion:1,capabilities:{}}));
const browser = await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"})});
let pass=0;
const check=(value,label)=>{assert.ok(value,label);pass++;console.log("PASS",label);};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
try {
 for (const width of [320,390,1024]) {
  const ctx=await browser.newContext({viewport:{width,height:844},isMobile:width<500,hasTouch:width<500});
  try {
   const p=await ctx.newPage(); p.setDefaultTimeout(15000);
   const calls=[],errors=[],mutations=[];
   p.on("pageerror",err=>errors.push(err.message));
   let mode="hold",release;
   await p.route("**/*",async route=>{
    const u=new URL(route.request().url());
    if(u.hostname==="tile.openstreetmap.org") return route.fulfill({contentType:"image/png",body:tile});
    if(u.hostname==="fonts.googleapis.com") return route.fulfill({contentType:"text/css",body:""});
    if(u.origin!==origin) return route.abort();
    if(!u.pathname.startsWith("/api/")) return route.continue();
    if(u.pathname.endsWith("/auth/refresh")) return route.fulfill({json:{accessToken:"synthetic-fixture-only",tokenType:"Bearer",expiresIn:600,userId:ids[0],smartId:"synthetic",fullName:"Synthetic",portal:"GO",roles:[{role:"DRIVER",lotId:null}]}});
    if(route.request().method()!=="GET"){mutations.push(u.pathname);return route.abort();}
    if(u.pathname.endsWith("/public/lots")) return route.fulfill({json:lots});
    if(u.pathname.endsWith("/arrival-history")) {
      calls.push(u);
      if(mode==="hold") { await new Promise(r=>release=r); try{return await route.fulfill({json:{status:"RECORDED",countBand:"AT_LEAST_50"}});}catch{return;} }
      if(mode==="error") return route.fulfill({status:503,json:{code:"DEPENDENCY_UNAVAILABLE"}});
      if(mode==="malformed") return route.fulfill({json:{status:"RECORDED",countBand:"11"}});
      if(mode==="sparse") return route.fulfill({json:{status:"INSUFFICIENT_DATA",countBand:null}});
      return route.fulfill({json:{status:"RECORDED",countBand:"FROM_10_TO_24"}});
    }
    if(u.pathname.endsWith("/me/dashboard")) return route.fulfill({json:{userId:ids[0],smartId:"synthetic",fullName:"Synthetic",email:"",phone:null,wallet:{walletId:null,mainBalance:0,bonusBalance:0,oneTapEnabled:false,creditEnabled:false,creditLimit:0,creditUsed:0,creditStatus:"INACTIVE"},vehicles:[],sessions:[],reservations:[],transactions:[]}});
    return route.fulfill({json:[]});
   });
   await p.goto(origin+"/discover");
   const select=i=>p.locator('[id="discover-lot-'+ids[i]+'"]').click();
   await p.locator('[id="discover-lot-'+ids[0]+'"]').waitFor();
   check(calls.length===0,width+" initial discovery no history request");
   await select(0);
   const panel=p.getByRole("region",{name:"Lịch sử xe đến theo khung giờ"});
   await panel.waitFor();
   check(calls.length===0,width+" selection no implicit history request");
   await panel.getByRole("button",{name:"Xem lịch sử"}).click();
   await p.waitForFunction(()=>document.body.innerText.includes("Đang tải lịch sử"));
   for(let i=0;i<100&&!release;i++) await pause(10);
   check(calls.length===1&&typeof release==="function",width+" explicit one held request");
   await select(1);
   mode="sparse";
   await panel.getByRole("button",{name:"Xem lịch sử"}).click();
   await panel.getByText("Chưa đủ dữ liệu lịch sử").waitFor();
   release(); await pause(150);
   check(await panel.getByText("Chưa đủ dữ liệu lịch sử").isVisible() && !(await panel.getByText("Từ 50 lượt xe",{exact:false}).count()),width+" stale selection ignored");
   mode="error";
   await panel.getByRole("button",{name:"Xem lịch sử"}).click();
   await panel.getByText("Không tải được lịch sử.",{exact:false}).waitFor();
   check(await panel.getByRole("button",{name:"Thử lại"}).isVisible(),width+" 503 clear error and retry");
   mode="malformed";
   await panel.getByRole("button",{name:"Thử lại"}).click();
   await panel.getByText("Không tải được lịch sử.",{exact:false}).waitFor();
   check(!(await panel.getByText("11 lượt xe",{exact:false}).count()),width+" malformed not shown");
   await panel.getByLabel("Loại xe").selectOption("MOTORBIKE");
   await panel.getByLabel("Khung giờ").selectOption("23");
   check(!(await panel.getByText("Không tải được lịch sử.",{exact:false}).count()),width+" input change clears stale result");
   mode="recorded";
   await panel.getByRole("button",{name:"Xem lịch sử"}).click();
   await panel.getByText("10–24 lượt xe được ghi nhận",{exact:false}).waitFor();
   check(calls.at(-1).pathname.includes(ids[1])&&calls.at(-1).searchParams.get("vehicleType")==="MOTORBIKE"&&calls.at(-1).searchParams.get("hour")==="23",width+" correct selected lot vehicle and hour");
   check(await panel.getByText("không dự báo chỗ trống",{exact:false}).isVisible(),width+" truthful disclaimer");
   check(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),width+" no horizontal overflow");
   await select(2);
   check(await panel.count()===0,width+" private lot no history");
   check(errors.length===0&&mutations.length===0,width+" no page errors or mutation requests");
  } finally {await ctx.close();}
 }
} finally {await browser.close();}
console.log("TOTAL",pass);
