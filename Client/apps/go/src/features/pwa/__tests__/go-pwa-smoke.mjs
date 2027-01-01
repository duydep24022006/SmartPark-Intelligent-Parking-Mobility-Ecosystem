// Synthetic local production PWA metadata and browser prompt checks; no live install or private data.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const require=createRequire(import.meta.url), {chromium}=require("playwright");
const appDir=resolve(dirname(fileURLToPath(import.meta.url)),"../../../..");
const nextBin=require.resolve("next/dist/bin/next");
const reserve=createServer();await new Promise(r=>reserve.listen(0,"127.0.0.1",r));
const port=reserve.address().port;await new Promise(r=>reserve.close(r));
const origin="http://127.0.0.1:"+port;
const env={...process.env,SMARTPARK_API_URL:"http://127.0.0.1:9",SMARTPARK_ALPR_URL:"http://127.0.0.1:9",SMARTPARK_STAGING_GATE_ENABLED:"false",SMARTPARK_GO_EMAIL_OTP_LOGIN_REQUIRED:"false",NEXT_TELEMETRY_DISABLED:"1"};
delete env.SMARTPARK_STAGING_ACCESS_TOKEN;
const child=spawn(process.execPath,[nextBin,"start","-H","127.0.0.1","-p",String(port)],{cwd:appDir,env,stdio:"ignore",windowsHide:true});
let browser;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const checks=[];
function pass(name,observed){checks.push(name);console.log("PASS",name,JSON.stringify(observed??{}));}
async function context(options={}) {
 const c=await browser.newContext(options);
 await c.route("**/*",r=>{const u=new URL(r.request().url());if(u.origin!==origin)return r.abort();if(u.pathname.startsWith("/api/"))return r.fulfill({status:401,json:{}});return r.continue();});
 return c;
}
try {
 let ready=false;for(let i=0;i<120;i++){try{if((await fetch(origin+"/login")).ok){ready=true;break;}}catch{}await wait(100);}assert(ready,"Next not ready");
 const response=await fetch(origin+"/manifest.webmanifest",{redirect:"manual"});
 assert.equal(response.status,200);assert.match(response.headers.get("content-type")??"",/application\/(?:manifest\+json|json)/);
 const m=await response.json();assert.equal(m.name,"SmartPark Go");assert.equal(m.short_name,"SmartPark");assert.equal(m.lang,"vi");assert.equal(m.id,"/");assert.equal(m.start_url,"/");assert.equal(m.scope,"/");assert.equal(m.display,"standalone");assert.equal(m.theme_color,"#142D50");assert.equal(m.background_color,"#F5F7FA");
 assert.equal(new URL(m.start_url,"https://go.example.invalid").protocol,"https:");assert.equal(new URL(m.scope,"https://go.example.invalid").origin,"https://go.example.invalid");assert(!m.start_url.includes("?"));pass("public valid manifest stable relative start/scope and HTTPS-compatible",m);
 assert.equal(m.icons.length,2);
 for(const [i,size] of [192,512].entries()){
   const icon=m.icons[i];assert.equal(icon.sizes,size+"x"+size);assert.equal(icon.type,"image/png");assert.equal(icon.purpose,"any");
   assert.equal(new URL(icon.src,origin).origin,origin);const r=await fetch(new URL(icon.src,origin),{redirect:"manual"});assert.equal(r.status,200);assert.match(r.headers.get("content-type")??"",/image\/png/);
   const body=Buffer.from(await r.arrayBuffer());assert.equal(body.subarray(0,8).toString("hex"),"89504e470d0a1a0a");assert.equal(body.readUInt32BE(16),size);assert.equal(body.readUInt32BE(20),size);pass("public real PNG icon "+size,{size,bytes:body.length});
 }
 browser=await chromium.launch(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH,headless:true}:{channel:"chrome",headless:true});
 const c=await context({viewport:{width:390,height:844}});const p=await c.newPage();const errors=[];
 p.on("pageerror",e=>errors.push(e.message));
 await p.addInitScript(()=>{window.__nativeInstallEvents=0;window.addEventListener("beforeinstallprompt",e=>{if(e.isTrusted)window.__nativeInstallEvents++;});});
 for(const route of ["/login","/register","/forgot-password"]){
   await p.goto(origin+route);
   assert.equal(await p.locator('link[rel="manifest"]').first().getAttribute("href"),"/manifest.webmanifest");
   const iconHrefs=await p.locator('link[rel="icon"]').evaluateAll(items=>items.map(item=>item.getAttribute("href")));
   assert(iconHrefs.includes("/icons/smartpark-192.png"));assert(iconHrefs.includes("/icons/smartpark-512.png"));
   assert.equal(await p.locator('meta[name="theme-color"]').getAttribute("content"),"#142D50");
   assert.equal(await p.locator('link[rel="apple-touch-icon"]').first().getAttribute("href"),"/icons/smartpark-192.png");
   assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth),false);
   pass("public route metadata "+route);
 }
 await p.goto(origin+"/login");
 let manifestObservation=null, installErrors=null;
 try{const session=await c.newCDPSession(p);const info=await session.send("Page.getAppManifest");manifestObservation={url:info.url,errors:info.errors};assert.equal(info.url,origin+"/manifest.webmanifest");assert.equal(info.errors?.filter(e=>e.critical).length??0,0);try{const r=await session.send("Page.getInstallabilityErrors");installErrors=r.installabilityErrors;}catch{}}
 catch(e){if(/method not found|not supported/i.test(String(e)))console.log("CDP capability not available",String(e));else throw e;}
 const realEvents=await p.evaluate(()=>window.__nativeInstallEvents);
 pass("browser manifest recognition (no physical install)",{manifestObservation,installErrors,realInstallEvents:realEvents});
 const worker=await p.evaluate(async()=>({secure:window.isSecureContext,registrations:"serviceWorker" in navigator?(await navigator.serviceWorker.getRegistrations()).length:null,caches:"caches" in window?(await caches.keys()).length:null}));
 assert.equal(worker.secure,true);assert(worker.registrations===0||worker.registrations===null);assert(worker.caches===0||worker.caches===null);pass("no service worker or Cache Storage created",worker);
 assert.deepEqual(errors,[]);await c.close();
 // A deliberately synthetic capability event verifies only the component's UI contract.
 // It is not evidence that this browser installed or would install the app physically.
 const simulated=await context({viewport:{width:360,height:844}});await simulated.addInitScript(()=>{window.addEventListener("beforeinstallprompt",e=>{if(e.isTrusted){e.preventDefault();e.stopImmediatePropagation();}},true);});
 const q=await simulated.newPage();const qErrors=[];q.on("pageerror",e=>qErrors.push(e.message));await q.goto(origin+"/login");await q.getByRole("button",{name:"Đăng nhập SmartPark Go"}).waitFor();
 assert.equal(await q.getByRole("button",{name:"Cài ứng dụng",exact:true}).count(),0);pass("unsupported/no event: no install button");
 async function emit(){await q.evaluate(()=>{window.__promptCalls=0;const e=new Event("beforeinstallprompt",{cancelable:true});Object.defineProperties(e,{prompt:{value:async()=>{window.__promptCalls++;}},userChoice:{value:Promise.resolve({outcome:"dismissed"})}});window.dispatchEvent(e);window.__promptPrevented=e.defaultPrevented;});}
 await emit();const install=q.getByRole("button",{name:"Cài ứng dụng",exact:true});await install.waitFor();assert.equal(await q.evaluate(()=>window.__promptPrevented),true);assert.equal(await q.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth),false);await install.click();await install.waitFor({state:"detached"});assert.equal(await q.evaluate(()=>window.__promptCalls),1);assert.equal(await q.getByText(/đã cài đặt thành công/i).count(),0);pass("synthetic supported event: invokes native prompt once, no false success");
 await emit();await install.waitFor();await q.getByRole("button",{name:"Để sau"}).click();await install.waitFor({state:"detached"});assert.equal(await q.evaluate(()=>window.__promptCalls),0);pass("synthetic dismiss: no prompt, hides action");
 await emit();await install.waitFor();await q.evaluate(()=>window.dispatchEvent(new Event("appinstalled")));await install.waitFor({state:"detached"});pass("synthetic appinstalled hides action");
 assert.deepEqual(qErrors,[]);await simulated.close();
}finally{if(browser)await browser.close();if(child.exitCode===null){const done=new Promise(r=>child.once("exit",r));child.kill();await done;}}
console.log(JSON.stringify({checks:checks.length,pass:checks.length,physicalInstall:false,offlineClaim:false}));
