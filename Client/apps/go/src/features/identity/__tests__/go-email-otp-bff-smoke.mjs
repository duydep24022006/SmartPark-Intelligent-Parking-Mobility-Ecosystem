// Actual production Go BFF -> disposable loopback HTTP fixture. No real auth/OTP/email.
// Build @smartpark/go first, then NODE_PATH pointing at Playwright, node this file.
import assert from "node:assert/strict";
import { createServer, request as httpRequest } from "node:http";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
const require=createRequire(import.meta.url),{chromium}=require("playwright");
const appDir=resolve(dirname(fileURLToPath(import.meta.url)),"../../../..");
const nextBin=require.resolve("next/dist/bin/next");
const base="/api/backend/api/v1/auth/go/email-otp", me="/api/backend/api/v1/me/email-otp";
const records=[];
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function listen(server){await new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",ok)});return server.address().port;}
function close(server){return new Promise(resolve=>{server.close(resolve);server.closeAllConnections?.();});}
const upstream=createServer(async(req,res)=>{
  let body="";for await(const chunk of req)body+=chunk;
  records.push({path:req.url,method:req.method,origin:req.headers.origin,site:req.headers["sec-fetch-site"],authorization:req.headers.authorization,cookie:req.headers.cookie,forwarded:req.headers["x-forwarded-for"],body});
  res.setHeader("Content-Type","application/json");
  if(req.url.includes("?error-no-cache")){res.statusCode=503;return res.end("{}");}
  if(req.url.includes("/email-otp/"))res.setHeader("Cache-Control","private, no-store, max-age=0");
  if(req.url.endsWith("/auth/refresh")){res.statusCode=401;return res.end("{}");}
  if(req.url.endsWith("/public/lots"))return res.end("[]");
  if(req.url.endsWith("/login"))res.setHeader("Set-Cookie","sp_refresh_token=synthetic-refresh; Path=/api/v1/auth; HttpOnly; SameSite=Lax");
  if(req.url.endsWith("/request"))res.statusCode=202;
  if(req.url.endsWith("/registration-policy"))return res.end(JSON.stringify({policyId:"00000000-0000-4000-8000-000000000001",version:1,title:"Synthetic",text:"Synthetic fixture only"}));
  return res.end(JSON.stringify({status:"MOCK_ACCEPTED",accessToken:"synthetic-access"}));
});
const hostile=createServer((req,res)=>{res.setHeader("Content-Type","text/html");res.end("<!doctype html><title>Synthetic hostile page</title><p>Local hostile fixture only</p>");});
const upstreamPort=await listen(upstream), hostilePort=await listen(hostile);
const reserve=createServer();const port=await listen(reserve);await close(reserve);
const origin=`http://127.0.0.1:${port}`,alias=`http://localhost:${port}`,httpsAlias="https://go.example.invalid";
const approved=[origin,alias,httpsAlias].join(",");
let child,browser;
async function start(allowlist){
  const env={...process.env,SMARTPARK_API_URL:`http://127.0.0.1:${upstreamPort}`,SMARTPARK_STAGING_GATE_ENABLED:"false",NEXT_TELEMETRY_DISABLED:"1"};
  delete env.SMARTPARK_STAGING_ACCESS_TOKEN; if(allowlist===undefined)delete env.SMARTPARK_GO_OTP_ALLOWED_ORIGINS;else env.SMARTPARK_GO_OTP_ALLOWED_ORIGINS=allowlist;
  child=spawn(process.execPath,[nextBin,"start","--hostname","127.0.0.1","--port",String(port)],{cwd:appDir,env,stdio:"ignore",windowsHide:true});
  let ready=false;for(let i=0;i<100;i++){try{const r=await fetch(origin+"/login");if(r.ok){ready=true;break;}}catch{}await wait(100);}
  assert(ready,"local Next server did not become ready");
}
async function stop(){if(child && child.exitCode===null){const done=new Promise(r=>child.once("exit",r));child.kill();await done;}child=undefined;}
const otpCount=()=>records.filter(r=>r.path.includes("/email-otp/")).length;
function raw(path,{method="POST",headers={},body="{}"}={}){return new Promise((ok,fail)=>{const req=httpRequest({hostname:"127.0.0.1",port,path,method,headers:method==="GET"?headers:{"content-type":"application/json","content-length":Buffer.byteLength(body),...headers}},res=>{res.resume();res.on("end",()=>ok({status:res.statusCode,cache:res.headers["cache-control"],cookie:res.headers["set-cookie"]}));});req.on("error",fail);req.end(method==="GET"?undefined:body);});}
function assertNoStore(value){assert.match(value??"",/(^|,)\s*no-store(?:\s*,|$)/i);}
const same={origin,"sec-fetch-site":"same-origin"};
try{
  await start(approved);browser=await chromium.launch({channel:"chrome"});const p=await browser.newPage();
  const allowedBrowserOrigins=new Set([origin,alias,`http://127.0.0.1:${hostilePort}`,`http://localhost:${hostilePort}`]);
  await p.route("**/*",r=>allowedBrowserOrigins.has(new URL(r.request().url()).origin)?r.continue():r.abort());
  await p.goto(origin+"/login");
  const requestBrowser=async(path,method,body)=>p.evaluate(async({path,method,body})=>{const r=await fetch(path,{method,headers:body===undefined?{}:{"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body),credentials:"include",cache:"no-store"});return {status:r.status,cache:r.headers.get("Cache-Control")};},{path,method,body});
  let r=await requestBrowser(base+"/request","POST",{email:"synthetic@example.invalid",purpose:"LOGIN"});assert.equal(r.status,202);const first=records.filter(x=>x.path.endsWith("/email-otp/request")).at(-1);assert.equal(first.origin,origin,"actual browser Origin must survive BFF");assert.equal(first.site,"same-origin");assert.equal(first.forwarded,undefined);assert.equal(r.cache,"private, no-store, max-age=0");
  r=await requestBrowser(base+"/registration-policy","GET");assert.equal(r.status,200);assert.equal(records.at(-1).site,"same-origin");assertNoStore(r.cache);
  r=await requestBrowser(base+"/login","POST",{challengeId:"synthetic",email:"synthetic@example.invalid",code:"mock-only"});assert.equal(r.status,200);assertNoStore(r.cache);const cookie=(await p.context().cookies()).find(c=>c.name==="sp_refresh_go");assert(cookie&&cookie.httpOnly&&cookie.path==="/api/backend/api/v1/auth");assert.equal(await p.evaluate(()=>document.cookie.includes("synthetic-refresh")),false);
  r=await raw(me+"/status",{method:"GET",headers:{"sec-fetch-site":"same-origin",authorization:"Bearer synthetic-token"}});assert.equal(r.status,200);assert.equal(records.at(-1).authorization,"Bearer synthetic-token");assertNoStore(r.cache);
  r=await raw(base+"/request",{headers:{...same,cookie:"sp_refresh_go=synthetic-refresh","x-forwarded-for":"198.51.100.123","x-forwarded-host":"evil.invalid"}});assert.equal(r.status,202);assert.equal(records.at(-1).cookie,"sp_refresh_token=synthetic-refresh");assert.equal(records.at(-1).forwarded,undefined);
  // Configured HTTPS alias: raw loopback connection only, no DNS/network to alias.
  r=await raw(base+"/request",{headers:{host:"go.example.invalid",origin:httpsAlias,"sec-fetch-site":"same-origin"}});assert.equal(r.status,202);assert.equal(records.at(-1).origin,httpsAlias);
  for(const headers of [ {}, {"sec-fetch-site":"same-origin"}, {origin:"null"}, {origin:alias,"sec-fetch-site":"same-origin"}, {origin,"sec-fetch-site":"cross-site"}, {origin,"sec-fetch-site":"same-site"}, {origin,"sec-fetch-site":"none"}, {origin:"https://evil.invalid","sec-fetch-site":"same-origin"}, {host:"evil.invalid",origin:"https://evil.invalid","x-forwarded-host":`127.0.0.1:${port}`,"sec-fetch-site":"same-origin"}, {origin:origin+"/path","sec-fetch-site":"same-origin"} ]){
    const before=otpCount();r=await raw(base+"/request",{headers});assert.equal(r.status,403);assertNoStore(r.cache);assert.equal(otpCount(),before,"rejected POST must not reach upstream");
  }
  let before=otpCount();for(const headers of [{"sec-fetch-site":"cross-site"},{},{origin:alias,"sec-fetch-site":"same-origin"}]){r=await raw(me+"/status",{method:"GET",headers});assert.equal(r.status,403);assertNoStore(r.cache);assert.equal(otpCount(),before);}
  r=await raw(base+"/request?error-no-cache",{headers:same});assert.equal(r.status,503);assertNoStore(r.cache);
  // Browser sends a simple cross-origin POST (no preflight), so BFF itself must refuse it.
  for(const site of [`http://127.0.0.1:${hostilePort}`,`http://localhost:${hostilePort}`]){
    await p.goto(site);before=otpCount();const response=p.waitForResponse(x=>x.url()===origin+base+"/request"&&x.request().method()==="POST");
    await p.evaluate(async(target)=>{await fetch(target,{method:"POST",mode:"no-cors",body:new URLSearchParams({email:"synthetic@example.invalid"})}).catch(()=>{});},origin+base+"/request");
    assert.equal((await response).status(),403);assert.equal(otpCount(),before);
  }
  // Legacy password login relays unchanged, not subject to the new OTP guard.
  r=await raw("/api/backend/api/v1/auth/login",{headers:{origin:"https://not-configured.invalid","sec-fetch-site":"cross-site",authorization:"Bearer synthetic-legacy"},body:JSON.stringify({identifier:"synthetic@example.invalid"})});assert.equal(r.status,200);assert.equal(records.at(-1).origin,undefined);assert.equal(records.at(-1).site,undefined);assert.equal(records.at(-1).authorization,"Bearer synthetic-legacy");assert.ok(r.cookie?.some(c=>c.includes("sp_refresh_go=")&&c.includes("Path=/api/backend/api/v1/auth")));
  console.log("Same-origin actual browser POST/GET, exact HTTPS alias, trusted header/cookie relay, no-store, 10 rejected POSTs + three rejected GETs + upstream error fallback + two hostile browser posts, legacy login PASS");
  await p.close();await browser.close();browser=undefined;await stop();await start(undefined);
  before=otpCount();r=await raw(base+"/request",{headers:same});assert.equal(r.status,503);assertNoStore(r.cache);assert.equal(otpCount(),before);
  r=await raw("/api/backend/api/v1/auth/login");assert.equal(r.status,200);console.log("Missing origin config fails closed for OTP only PASS"); await stop();await start(approved+",https://*.vercel.app");before=otpCount();r=await raw(base+"/request",{headers:same});assert.equal(r.status,503);assertNoStore(r.cache);assert.equal(otpCount(),before);console.log("Wildcard configuration fails closed PASS");
}finally{if(browser)await browser.close();await stop();await close(hostile);await close(upstream);}
// Exact staging gate branch: in-process upstream stub only, no HTTPS external traffic.
const fixtureKey=randomBytes(32).toString("hex"),spoof=randomBytes(32).toString("hex");
const keys=["SMARTPARK_API_URL","SMARTPARK_STAGING_GATE_ENABLED","SMARTPARK_STAGING_ACCESS_TOKEN","SMARTPARK_GO_OTP_ALLOWED_ORIGINS"];
const saved=Object.fromEntries(keys.map(k=>[k,process.env[k]])),savedFetch=global.fetch;
try{
  process.env.SMARTPARK_API_URL="https://backend.example.invalid";process.env.SMARTPARK_STAGING_GATE_ENABLED="true";process.env.SMARTPARK_STAGING_ACCESS_TOKEN=fixtureKey;process.env.SMARTPARK_GO_OTP_ALLOWED_ORIGINS=httpsAlias;
  const filename=resolve(appDir,"src/app/api/backend/[...path]/route.ts"),req=createRequire(filename),ts=req("typescript"),{NextRequest}=req("next/server"),m={exports:{}};
  new Function("require","module","exports",ts.transpileModule(readFileSync(filename,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(req,m,m.exports);
  let called=0;global.fetch=async(_url,options)=>{called++;assert.equal(options.headers.get("X-SmartPark-Staging-Key"),fixtureKey);assert.equal(options.headers.get("Origin"),httpsAlias);assert.equal(options.headers.get("Sec-Fetch-Site"),"same-origin");assert.equal(options.redirect,"error");return new Response("{}",{status:202,headers:{"Cache-Control":"no-store"}});};
  const path=["api","v1","auth","go","email-otp","request"];
  const result=await m.exports.POST(new NextRequest(httpsAlias+base+"/request",{method:"POST",headers:{host:"go.example.invalid",origin:httpsAlias,"sec-fetch-site":"same-origin","x-smartpark-staging-key":spoof},body:"{}"}),{params:Promise.resolve({path})});
  assert.equal(result.status,202);assert.equal(called,1);assertNoStore(result.headers.get("Cache-Control"));assert.equal(result.headers.get("X-SmartPark-Staging-Key"),null);assert(! (await result.text()).includes(fixtureKey));
  console.log("Exact OTP staging gate replaces spoofing, preserves approved Origin/site and no-store without leaking key PASS");
}finally{global.fetch=savedFetch;for(const k of keys){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}}