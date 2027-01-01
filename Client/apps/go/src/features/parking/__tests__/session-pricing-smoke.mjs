// Production Chromium synthetic session pricing states; no real QR, parking or payment provider actions.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const origin = process.env.GO_PRICING_ORIGIN || "http://127.0.0.1:3595";
const A="10000000-0000-4000-8000-000000000001",B="10000000-0000-4000-8000-000000000002";
const now="2026-12-31T01:00:00Z";
const session=(fee,pricingStatus,status="AWAITING_PAYMENT",id=A)=>({id,lotId:"synthetic-lot",lotName:id===A?"Synthetic Pricing Lot":"Synthetic Receipt Lot",plate:"SYN-PRICING",vehicleType:"CAR",entryAt:now,paidAt:status==="PAID"?now:null,exitAt:null,totalFee:fee,...(pricingStatus===undefined?{}:{pricingStatus}),status,parkingNote:null});
const pending=session(null,"PENDING_CALCULATION"),legacyZero=session(0,undefined),finalZero=session(0,"FINALIZED"),finalFee=session(12345,"FINALIZED");
const results=[];const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function check(name,test){try{await test();results.push({name,pass:true});console.log("PASS",name);}catch(e){results.push({name,pass:false,message:e.message});console.log("RED",name,e.message);}}
async function fixture(browser,width,rows){
  const context=await browser.newContext({viewport:{width,height:844},isMobile:width<=430,hasTouch:width<=430});const page=await context.newPage();page.setDefaultTimeout(5000);
  const state={rows,posts:[],dashboardReads:0,dashboardStatus:200,dashboardDelay:0,errors:[],unexpected:[]};page.on("pageerror",e=>state.errors.push(e.message));
  const dashboard=()=>({userId:'22000000-0000-4000-8000-000000000001',smartId:"SP-SYNTHETIC-PRICING",fullName:"Synthetic Pricing",email:"",phone:null,wallet:{walletId:'33000000-0000-4000-8000-000000000001',mainBalance:90000,bonusBalance:1000,oneTapEnabled:false,creditEnabled:true,creditLimit:50000,creditUsed:0,creditStatus:"ACTIVE"},vehicles:[],sessions:state.rows,reservations:[],transactions:[]});
  await page.route("**/*",async route=>{const req=route.request(),u=new URL(req.url()),p=u.pathname;if(u.hostname==="fonts.googleapis.com")return route.fulfill({contentType:"text/css",body:""});if(u.origin!==origin)return route.abort();if(!p.startsWith("/api/"))return route.continue();
    if(p.endsWith("/auth/refresh"))return route.fulfill({json:{accessToken:'synthetic-only',tokenType:'Bearer',expiresIn:600,userId:'22000000-0000-4000-8000-000000000001',smartId:'SP-SYNTHETIC-PRICING',fullName:'Synthetic',portal:'GO',roles:[{role:'DRIVER',lotId:null}]}});
    if(p.endsWith("/me/smartpass-qr"))return route.fulfill({json:{qrToken:"synthetic-qr-only",smartId:"SP-SYNTHETIC-PRICING",issuedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+60000).toISOString(),ttlSeconds:60}});
    if(/\/me\/sessions\/[^/]+\/pay$/.test(p)){state.posts.push({method:req.method(),path:p,query:u.search});const row=state.rows.find(r=>p.endsWith(r.id+"/pay"));if(!row||row.pricingStatus==="PENDING_CALCULATION"||row.totalFee===null)return route.fulfill({status:409,json:{message:"Synthetic blocked"}});state.rows=state.rows.map(r=>r.id===row.id?{...r,status:"PAID",paidAt:now}:r);return route.fulfill({json:dashboard()});}
    if(req.method()!=="GET"){state.unexpected.push(req.method()+" "+p);return route.fulfill({status:409,json:{}});}
    if(p.endsWith("/me/dashboard")){state.dashboardReads++;const status=state.dashboardStatus,delay=state.dashboardDelay,data=dashboard();if(delay)await wait(delay);return route.fulfill(status===200?{json:data}:{status,json:{message:"Synthetic unavailable"}});}if(p.endsWith("/public/lots")||p.endsWith("/me/notifications")||p.endsWith("/me/tickets"))return route.fulfill({json:[]});
    if(p.endsWith("/me/passes"))return route.fulfill({json:{myPasses:[],availablePlans:[]}});if(p.endsWith("/me/residential"))return route.fulfill({json:{units:[],bills:[]}});if(p.endsWith("/me/loyalty"))return route.fulfill({json:{tier:"STANDARD",pointsBalance:0,lifetimePoints:0,activePromotions:[]}});if(p.endsWith("/me/wallet/limits"))return route.fulfill({json:{walletId:'33000000-0000-4000-8000-000000000001',oneTapLimit:0,dailyLimit:0,lowBalanceThreshold:0,oneTapEnabled:false}});return route.fulfill({status:404,json:{}});
  });
  async function goto(path){const res=page.waitForResponse(r=>r.url().includes("/me/dashboard"));await page.goto(origin+path,{waitUntil:"domcontentloaded"});await res;await page.waitForLoadState("networkidle");}
  const body=()=>page.locator("body").innerText();
  const noPay=async()=>{const candidate=page.getByRole("button",{name:/Thanh toán .*bằng Ví/});if(await candidate.count()&&await candidate.first().isEnabled()){await candidate.first().click();await wait(150);}assert.equal(state.posts.length,0,"pending must never submit pay request");assert.equal(await candidate.count(),0,"pending must not present payable action");assert.equal(await page.getByRole("radio",{name:/Ví/}).count(),0);};
  const clean=async()=>{assert.deepEqual(state.errors,[]);assert.deepEqual(state.unexpected,[]);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));};
  return{context,page,state,goto,body,noPay,clean};
}
const browser=await chromium.launch({channel:"chrome",headless:true});try{
 for(const width of [360,1024]){
  let f=await fixture(browser,width,[pending,session(null,"PENDING_CALCULATION","PAID",B)]);
  try{
   await check(`${width} pending Home honest fee and no payment link`,async()=>{await f.goto("/");assert.match(await f.body(),/Chưa tính phí/);assert.equal(await f.page.locator('a[href="/payment"]').count(),0);await f.clean();});
   await check(`${width} pending SmartPass active/history honest fee and no payment link`,async()=>{await f.goto("/smartpass");assert.match(await f.body(),/Chưa tính phí/);assert.match(await f.page.locator("#journey-history").innerText(),/Chưa tính phí/);assert.equal(await f.page.locator('a[href="/payment"]').count(),0);await f.clean();});
   await check(`${width} pending direct Payment no false zero or payable action`,async()=>{await f.goto("/payment");assert.match(await f.body(),/Chưa tính phí/);await f.noPay();await f.clean();});
   await check(`${width} contradictory pending paid Receipt no false receipt`,async()=>{await f.goto("/receipt?sessionId="+B);assert.match(await f.body(),/Chưa tính phí|chờ tính phí/);assert.equal(await f.page.locator('section[aria-label="Thông tin phiên gửi xe"]').count(),0);await f.clean();});
  }finally{await f.context.close();}
  for(const [label,row] of [["pending numeric zero",session(0,"PENDING_CALCULATION")],["malformed finalized null",session(null,"FINALIZED")],["unknown pricing state",session(0,"UNKNOWN")]]){
   f=await fixture(browser,width,[row]);try{await check(`${width} ${label} fails closed`,async()=>{await f.goto("/payment");assert.match(await f.body(),/Chưa tính phí|Chưa xác nhận phí/);await f.noPay();await f.clean();});}finally{await f.context.close();}
  }
  for(const [label,row] of [["legacy zero",legacyZero],["finalized zero",finalZero]]){
   f=await fixture(browser,width,[row]);try{await check(`${width} ${label} remains numeric and explicitly payable`,async()=>{await f.goto("/");assert.equal(await f.page.locator('a[href="/payment"]').count(),1);assert.ok(await f.page.getByText(/^0\s*₫$/).count()>0);await f.goto("/payment");const pay=f.page.getByRole("button",{name:/Thanh toán 0\s*₫ bằng Ví SmartPark/});assert.ok(await pay.isEnabled());await pay.click();await f.page.getByRole("link",{name:/Mở SmartPass để qua cổng ra/}).waitFor();assert.equal(f.state.posts.length,1);await f.goto("/receipt?sessionId="+A);assert.ok(await f.page.getByText(/^0\s*₫$/).count()>0);await f.clean();});}finally{await f.context.close();}
  }
  f=await fixture(browser,width,[pending]);try{await check(`${width} refresh pending to finalized quote unlocks only authoritative numeric fee`,async()=>{await f.goto("/");assert.equal(await f.page.locator('a[href="/payment"]').count(),0);f.state.rows=[finalFee];await Promise.all([f.page.waitForResponse(r=>r.url().includes("/me/dashboard")),f.page.getByRole("button",{name:"Làm mới",exact:true}).click()]);await f.page.locator('a[href="/payment"]').waitFor();assert.match(await f.body(),/12[.\s]345/);await f.page.locator('a[href="/payment"]').click();await f.page.waitForURL(origin+"/payment");assert.ok(await f.page.getByRole("button",{name:/Thanh toán 12[.\s]345\s*₫ bằng Ví SmartPark/}).isEnabled());assert.equal(f.state.posts.length,0);await f.clean();});}finally{await f.context.close();}
  f=await fixture(browser,width,[finalFee]);try{
   await check(`${width} slow dashboard then 503 blocks all payment until authoritative recovery`,async()=>{
    await f.goto("/");await f.page.locator('a[href="/payment"]').waitFor();
    f.state.rows=[pending];f.state.dashboardStatus=503;f.state.dashboardDelay=800;
    const failed=f.page.waitForResponse(r=>r.url().includes("/me/dashboard")&&r.status()===503);
    await f.page.getByRole("button",{name:"L\u00e0m m\u1edbi",exact:true}).click();
    await f.page.getByText("\u0110ang c\u1eadp nh\u1eadt ph\u00ed",{exact:true}).first().waitFor();
    assert.equal(await f.page.locator('a[href="/payment"]').count(),0);
    await failed;await f.page.getByText("Ch\u01b0a x\u00e1c nh\u1eadn ph\u00ed",{exact:true}).first().waitFor();
    assert.equal(await f.page.locator('a[href="/payment"]').count(),0);
    await f.page.locator('a[href="/smartpass"]').first().click();await f.page.waitForURL(origin+"/smartpass");
    assert.equal(await f.page.locator('a[href="/payment"]').count(),0);assert.equal(f.state.posts.length,0);
    f.state.dashboardStatus=200;f.state.dashboardDelay=0;f.state.rows=[finalZero];
    await f.page.locator('a[href="/"]').first().click();await f.page.waitForURL(origin+"/");
    await f.page.getByRole("button",{name:"L\u00e0m m\u1edbi",exact:true}).click();await f.page.locator('a[href="/payment"]').waitFor();
    await f.page.locator('a[href="/payment"]').click();await f.page.waitForURL(origin+"/payment");
    assert.ok(await f.page.getByRole("button",{name:/Thanh to\u00e1n 0\s*\u20ab b\u1eb1ng V\u00ed SmartPark/}).isEnabled());
    assert.equal(f.state.posts.length,0);await f.clean();
   });
  }finally{await f.context.close();}

 }
}finally{await browser.close();}
console.log(`TOTAL ${results.filter(x=>x.pass).length}/${results.length}`);if(results.some(x=>!x.pass))process.exitCode=1;