// Actual production Go + BFF -> disposable local HTTP fixture. No external auth or email.
import assert from "node:assert/strict";
import { createServer, request as httpRequest } from "node:http";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
const require=createRequire(import.meta.url), {chromium}=require("playwright");
const appDir=resolve(dirname(fileURLToPath(import.meta.url)),"../../../..");
const nextBin=require.resolve("next/dist/bin/next");
const prefix="/api/v1/auth/go/email-otp", base="/api/backend"+prefix;
const email="synthetic@example.invalid", password="Synthetic9!", code="135790";
const actor={accessToken:"synthetic-access",tokenType:"Bearer",userId:"22000000-0000-4000-8000-000000000001",smartId:"SP-SYNTHETIC",fullName:"Synthetic driver",portal:"GO",roles:[{role:"DRIVER",lotId:null}],expiresIn:600};
const dashboard={userId:actor.userId,smartId:actor.smartId,fullName:actor.fullName,email,phone:"",wallet:{walletId:null,mainBalance:0,bonusBalance:0,oneTapEnabled:false,creditEnabled:false,creditLimit:0,creditUsed:0,creditStatus:"INACTIVE"},vehicles:[],sessions:[],reservations:[],transactions:[]};
const records=[], wait=ms=>new Promise(r=>setTimeout(r,ms));
function deferred(){let release;const promise=new Promise(r=>{release=r;});return {promise,release};}
let serial=0,state,child,browser;
function reset(){state={requestMode:202,verifyMode:200,holdRequest:null,holdVerify:null,session:false};records.length=0;}
reset();
const challenge=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const accepted=()=>({status:"ACCEPTED",challengeId:challenge(++serial),expiresInSeconds:300,retryAfterSeconds:60});
const upstream=createServer(async(req,res)=>{
  let data="";for await(const c of req)data+=c;
  const path=new URL(req.url,"http://127.0.0.1").pathname;
  let body;try{body=JSON.parse(data);}catch{body=null;}
  records.push({path,method:req.method,body,origin:req.headers.origin,site:req.headers["sec-fetch-site"],cookie:req.headers.cookie,forwarded:req.headers["x-forwarded-for"]});
  const send=(status,value)=>{res.statusCode=status;res.setHeader("Content-Type","application/json");res.setHeader("Cache-Control","no-store");res.end(JSON.stringify(value));};
  if(path===prefix+"/password/request"){
    if(state.holdRequest)await state.holdRequest.promise;
    if(state.requestMode==="malformed")return send(202,{status:"ACCEPTED",challengeId:"bad",expiresInSeconds:99999,retryAfterSeconds:0});
    if(state.requestMode!==202)return send(state.requestMode,{message:"DO_NOT_REVEAL_ACCOUNT"});
    return send(202,accepted());
  }
  if(path===prefix+"/password/login"){
    if(state.holdVerify)await state.holdVerify.promise;
    if(state.verifyMode==="wrong-role")return send(200,{...actor,roles:[{role:"GUEST",lotId:null}]});
    if(state.verifyMode==="malformed")return send(200,{accessToken:"synthetic-access"});
    if(state.verifyMode!==200||body?.password!==password||body?.code!==code)return send(state.verifyMode!==200?state.verifyMode:401,{message:"DO_NOT_REVEAL_ACCOUNT"});
    state.session=true;res.setHeader("Set-Cookie","sp_refresh_token=synthetic-refresh; Path=/api/v1/auth; HttpOnly; SameSite=Lax");
    return send(200,actor);
  }
  if(path==="/api/v1/auth/refresh")return state.session&&String(req.headers.cookie).includes("sp_refresh_token=synthetic-refresh")?send(200,actor):send(401,{});
  if(path==="/api/v1/me/dashboard")return send(200,dashboard);
  if(path==="/api/v1/me/passes")return send(200,{myPasses:[],availablePlans:[]});
  if(path==="/api/v1/me/residential")return send(200,{units:[],bills:[]});
  if(path.endsWith("/wallet/limits")||path.endsWith("/loyalty"))return send(503,{});
  if(path===prefix+"/registration-policy")return send(200,{policyId:challenge(999),version:1,title:"Synthetic",text:"Synthetic fixture"});
  if(req.method==="GET")return send(200,[]);
  return send(401,{message:"DO_NOT_REVEAL_ACCOUNT"});
});
const listen=server=>new Promise((ok,fail)=>{server.once("error",fail);server.listen(0,"127.0.0.1",()=>ok(server.address().port));});
const close=server=>new Promise(ok=>{server.close(ok);server.closeAllConnections?.();});
const upstreamPort=await listen(upstream),reserved=createServer(),port=await listen(reserved);await close(reserved);
const origin="http://127.0.0.1:"+port, alias="http://localhost:"+port;
async function start(strict,origins=origin+","+alias){
  const env={...process.env,SMARTPARK_API_URL:"http://127.0.0.1:"+upstreamPort,SMARTPARK_STAGING_GATE_ENABLED:"false",SMARTPARK_GO_EMAIL_OTP_LOGIN_REQUIRED:String(strict),SMARTPARK_GO_OTP_ALLOWED_ORIGINS:origins,NEXT_TELEMETRY_DISABLED:"1"};delete env.SMARTPARK_STAGING_ACCESS_TOKEN;
  child=spawn(process.execPath,[nextBin,"start","--hostname","127.0.0.1","--port",String(port)],{cwd:appDir,env,stdio:"ignore",windowsHide:true});
  for(let i=0;i<120;i++){try{if((await fetch(origin+"/login")).ok)return;}catch{}await wait(100);}throw new Error("Next start timeout");
}
async function stop(){if(child&&child.exitCode===null){const done=new Promise(r=>child.once("exit",r));child.kill();await done;}child=undefined;}
const otp=()=>records.filter(r=>r.path.startsWith(prefix)&&r.method==="POST");
const legacy=()=>records.filter(r=>r.method==="POST"&&(r.path==="/api/v1/auth/login"||r.path===prefix+"/request"||r.path===prefix+"/login"));
const errorText=mode=>mode===429?"Có quá nhiều yêu cầu. Vui lòng thử lại sau.":mode===503?"Xác thực email hiện chưa khả dụng. Vui lòng thử lại sau.":"Không thể hoàn tất xác thực. Kiểm tra thông tin hoặc yêu cầu mã mới.";
const results=[];
async function until(fn){for(let i=0;i<200;i++){if(await fn())return;await wait(50);}throw Error("condition timeout");}
async function run(name,width,fn){
  if(process.env.CASE_FILTER&&!name.includes(process.env.CASE_FILTER))return;
  reset();const ctx=await browser.newContext({viewport:{width,height:850}}),p=await ctx.newPage();p.setDefaultTimeout(12000);const errors=[],caches=[];p.on("pageerror",e=>errors.push(e.message));p.on("response",r=>{if(r.url().includes(base))caches.push(r.headers()["cache-control"]);});
  await ctx.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  const signin=async(pass=password)=>{await p.goto(origin+"/login");await p.getByLabel("Email",{exact:true}).fill(email);await p.getByLabel("Mật khẩu",{exact:true}).fill(pass);};
  const request=async(pass=password)=>{await signin(pass);await p.getByRole("button",{name:"Tiếp tục xác minh email"}).click();await p.waitForURL(origin+"/login/verify");await p.getByLabel("Mã xác thực").waitFor();};
  const verify=async(value=code)=>{await p.getByLabel("Mã xác thực").fill(value);await p.getByRole("button",{name:"Xác minh mã"}).click();};
  try{
    await fn({p,ctx,signin,request,verify,caches});assert.deepEqual(errors,[]);assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth),false);assert.equal(await p.locator("body").innerText().then(t=>t.includes("DO_NOT_REVEAL_ACCOUNT")),false);
    assert.ok(caches.every(v=>/no-store/.test(v??"")));
    results.push({name,width,pass:true});console.log("PASS",name,width);
  }catch(e){results.push({name,width,pass:false});console.error("RED",name,width,String(e));}
  finally{state.holdRequest?.release();state.holdVerify?.release();await ctx.close();}
}
function raw(path,headers,body){return new Promise((ok,fail)=>{const data=JSON.stringify(body),r=httpRequest({hostname:"127.0.0.1",port,path,method:"POST",headers:{"content-type":"application/json","content-length":Buffer.byteLength(data),...headers}},res=>{res.resume();res.on("end",()=>ok({status:res.statusCode,cache:res.headers["cache-control"]}));});r.on("error",fail);r.end(data);});}
try{
 await start(true);browser=await chromium.launch(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"});
 for(const width of [360,390,1024])await run("strict password then six-digit verification and real BFF cookie",width,async t=>{
   await t.request();assert.equal(await t.p.getByLabel("Mật khẩu",{exact:true}).count(),0);
   const first=otp().at(-1);assert.equal(first.path,prefix+"/password/request");assert.deepEqual(first.body,{email,password});assert.equal(first.origin,origin);assert.equal(first.site,"same-origin");
   assert.equal(await t.p.getByRole("link",{name:"Đăng nhập bằng mã email"}).count(),0);
   assert.match(await t.p.locator("main").innerText(),/nếu đủ điều kiện nhận mã/);
   assert.doesNotMatch(await t.p.locator("main").innerText(),/mật khẩu đúng|đã gửi mã/i);
   await t.p.getByLabel("Mã xác thực").fill("abc123");assert.equal(await t.p.getByRole("button",{name:"Xác minh mã"}).isDisabled(),true);
   const pendingStorage=await t.p.evaluate(()=>JSON.stringify({...localStorage,...sessionStorage}));for(const v of [password,challenge(serial),email])assert.equal(pendingStorage.includes(v),false);assert.equal((await t.ctx.cookies()).some(c=>c.name==="sp_refresh_go"),false);
   await t.verify();await t.p.waitForURL(origin+"/");await t.p.getByText(actor.smartId,{exact:true}).first().waitFor();
   const last=otp().at(-1);assert.equal(last.path,prefix+"/password/login");assert.deepEqual(last.body,{challengeId:challenge(serial),email,password,code,deviceLabel:"SmartPark Go Web"});assert.equal(last.origin,origin);assert.equal(last.site,"same-origin");assert.equal(last.forwarded,undefined);
   const cookie=(await t.ctx.cookies()).find(c=>c.name==="sp_refresh_go");assert.ok(cookie?.httpOnly);assert.equal(cookie.path,"/api/backend/api/v1/auth");assert.equal(await t.p.evaluate(()=>document.cookie.includes("synthetic-refresh")),false);
   const stored=await t.p.evaluate(()=>JSON.stringify({...localStorage,...sessionStorage}));for(const v of [password,code,challenge(serial),email])assert.equal(stored.includes(v),false);
   assert.equal(legacy().length,0);
 });
 await run("generic wrong password 202 and denied verify",390,async t=>{
   await t.request("SyntheticWrong9!");assert.deepEqual(otp().at(-1).body,{email,password:"SyntheticWrong9!"});await t.verify();await t.p.getByText(errorText(401),{exact:true}).waitFor();assert.equal(t.p.url(),origin+"/login/verify");assert.equal(legacy().length,0);assert.equal((await t.ctx.cookies()).some(c=>c.name==="sp_refresh_go"),false);
 });
 for(const mode of [429,503,"malformed"])await run("strict request rejected "+mode,390,async t=>{
   state.requestMode=mode;await t.signin();await t.p.getByRole("button",{name:"Tiếp tục xác minh email"}).click();await t.p.getByText(errorText(mode),{exact:true}).waitFor();assert.equal(t.p.url(),origin+"/login");assert.equal(otp().length,1);assert.equal(legacy().length,0);
 });
 for(const mode of [401,429,503,"malformed","wrong-role"])await run("strict verification rejects "+mode,390,async t=>{
   await t.request();state.verifyMode=mode;await t.verify();await t.p.getByText(errorText(mode),{exact:true}).waitFor();assert.equal(t.p.url(),origin+"/login/verify");assert.equal((await t.ctx.cookies()).some(c=>c.name==="sp_refresh_go"),false);assert.equal(legacy().length,0);
 });
 await run("strict resend before expiry, then expiry clears proof",390,async t=>{
   await t.p.clock.install();await t.request();const old=challenge(serial);assert.equal(await t.p.getByRole("button",{name:/Gửi lại sau/}).isDisabled(),true);
   await t.p.clock.fastForward(61000);await t.p.getByRole("button",{name:"Yêu cầu mã mới"}).click();await t.p.getByText(/Yêu cầu mã mới đã được tiếp nhận/).waitFor();assert.equal(otp().length,2);assert.deepEqual(otp().at(-1).body,{email,password});assert.notEqual(challenge(serial),old);
   await t.p.clock.fastForward(301000);await t.p.getByText(/Mã đã hết hạn. Vui lòng bắt đầu lại đăng nhập/).waitFor();assert.equal(await t.p.getByLabel("Mã xác thực").count(),0);assert.equal(await t.p.getByRole("button",{name:"Yêu cầu mã mới"}).count(),0);
   await t.p.getByRole("link",{name:"Bắt đầu lại",exact:true}).click();assert.equal(await t.p.getByLabel("Mật khẩu",{exact:true}).inputValue(),"");assert.equal(legacy().length,0);
 });
 await run("strict /login/otp redirected, verify direct no proof, reload clears",390,async t=>{
   await t.p.goto(origin+"/login/otp");await t.p.waitForURL(origin+"/login");assert.equal(await t.p.getByRole("link",{name:"Đăng nhập bằng mã email"}).count(),0);
   await t.p.goto(origin+"/login/verify");await t.p.getByText(/Không còn yêu cầu xác thực/).waitFor();assert.equal(await t.p.getByLabel("Mã xác thực").count(),0);assert.equal(otp().length,0);
   await t.request();assert.ok(!t.p.url().includes(email)&&!t.p.url().includes(password)&&!t.p.url().includes(challenge(serial)));
   await t.p.reload();await t.p.getByText(/Không còn yêu cầu xác thực/).waitFor();assert.equal(await t.p.getByLabel("Mã xác thực").count(),0);assert.equal(legacy().length,0);
 });
 await run("strict SPA back/forward cannot revive password proof",390,async t=>{
   await t.request();await t.p.getByRole("link",{name:"← Về đăng nhập"}).click();await t.p.waitForURL(origin+"/login");
   assert.equal(await t.p.getByLabel("Mật khẩu",{exact:true}).inputValue(),"");await t.p.goBack();await t.p.waitForURL(origin+"/login/verify");await t.p.getByText(/Không còn yêu cầu xác thực/).waitFor();assert.equal(await t.p.getByLabel("Mã xác thực").count(),0);assert.equal(otp().length,1);assert.equal(legacy().length,0);
 });
 await run("strict delayed resend after expiry cannot restore proof",390,async t=>{
   await t.p.clock.install();await t.request();await t.p.clock.fastForward(61000);state.holdRequest=deferred();await t.p.getByRole("button",{name:"Yêu cầu mã mới"}).click();await until(()=>otp().length===2);
   await t.p.clock.fastForward(240000);await t.p.getByText(/Mã đã hết hạn. Vui lòng bắt đầu lại đăng nhập/).waitFor();state.holdRequest.release();await wait(250);
   assert.equal(await t.p.getByLabel("Mã xác thực").count(),0);assert.equal(await t.p.getByRole("button",{name:"Yêu cầu mã mới"}).count(),0);assert.equal(legacy().length,0);
 });
 await run("strict duplicate submit and late route departure",390,async t=>{
   await t.signin();state.holdRequest=deferred();await t.p.locator("form").evaluate(form=>{form.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));form.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));});
   await until(()=>otp().length===1);await t.p.getByRole("link",{name:"Quên mật khẩu?"}).click();await t.p.waitForURL(origin+"/forgot-password");state.holdRequest.release();await wait(300);assert.equal(t.p.url(),origin+"/forgot-password");assert.equal(otp().length,1);
   state.holdRequest=null;await t.request();state.holdVerify=deferred();await t.p.getByLabel("Mã xác thực").fill(code);await t.p.locator("form").evaluate(form=>{form.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));form.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));});await until(()=>otp().filter(r=>r.path.endsWith("/password/login")).length===1);
   state.holdVerify.release();await t.p.waitForURL(origin+"/");assert.equal(otp().filter(r=>r.path.endsWith("/password/login")).length,1);assert.equal(legacy().length,0);
 });
 await run("strict BFF rejects untrusted origins for both paths",390,async t=>{
   for(const path of [base+"/password/request",base+"/password/login"]){
     for(const headers of [{},{origin:alias,"sec-fetch-site":"same-origin"},{origin,"sec-fetch-site":"same-site"},{origin:"https://evil.invalid","sec-fetch-site":"same-origin"}]){
       const before=otp().length,r=await raw(path,headers,{email,password,code});assert.equal(r.status,403);assert.match(r.cache,/no-store/);assert.equal(otp().length,before);
     }
   }
 });
 await stop();await start(false);
 await run("default OFF retains old explicit login and OTP-only routes",390,async t=>{
   await t.p.goto(origin+"/login");await t.p.getByRole("button",{name:"Đăng nhập SmartPark Go"}).waitFor();assert.equal(await t.p.getByLabel("Email hoặc Số điện thoại").inputValue(),"");assert.equal(await t.p.getByLabel("Mật khẩu",{exact:true}).inputValue(),"");
   await t.p.getByRole("link",{name:"Đăng nhập bằng mã email"}).click();await t.p.waitForURL(origin+"/login/otp");await t.p.getByLabel("Email",{exact:true}).waitFor();assert.equal(await t.p.getByLabel("Mật khẩu",{exact:true}).count(),0);assert.equal(otp().length,0);
 });
}finally{if(browser)await browser.close();await stop();await close(upstream);}
console.log(JSON.stringify({checks:results.length,pass:results.filter(r=>r.pass).length,red:results.filter(r=>!r.pass).length}));if(results.some(r=>!r.pass))process.exitCode=1;
