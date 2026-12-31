// Local production Next BFF and Chromium synthetic Partner OTP acceptance. No email, accounts or external traffic.
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname,resolve,join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdir } from "node:fs/promises";
const require=createRequire(import.meta.url),nextBin=require.resolve("next/dist/bin/next");
const {chromium}=require("playwright");
const app=resolve(dirname(fileURLToPath(import.meta.url)),"../../../..");
const path="/api/backend/api/v1/auth/partner/email-otp",host="partner.example.invalid",origin="https://"+host;
const challengeId="af000000-0000-4000-8000-000000000001",email="synthetic@example.invalid",password="SyntheticPass9",code="123456";
const auth={accessToken:"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJzeW50aGV0aWMifQ.synthetic_signature",tokenType:"Bearer",expiresIn:600,portal:"PARTNER",userId:"22000000-0000-4000-8000-000000000001",smartId:"SP-DEMO",fullName:"Synthetic operator",roles:[{role:"GUARD",lotId:"11000000-0000-4000-8000-000000000001"}]};
const accepted={status:"ACCEPTED",challengeId,expiresInSeconds:300,retryAfterSeconds:60};
const seen=[];let requestStatus=202,verifyStatus=200,authResponse=auth;
const upstream=createServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=Buffer.concat(chunks);
  seen.push({url:req.url,method:req.method,body,headers:req.headers});
  res.setHeader("Content-Type","application/json");
  if(req.url.endsWith("/email-otp/request")){res.statusCode=requestStatus;res.setHeader("Set-Cookie","sp_refresh_token=should-not-adopt; Path=/api/v1/auth; HttpOnly");res.end(JSON.stringify({...accepted,accessToken:"should-not-expose"}));}
  else if(req.url.endsWith("/email-otp/login")){res.statusCode=verifyStatus;res.setHeader("Set-Cookie","sp_refresh_token=synthetic-cookie; Path=/api/v1/auth; HttpOnly; Secure");res.end(JSON.stringify(authResponse));}
  else if(req.url.endsWith("/auth/login")){res.statusCode=200;res.setHeader("Set-Cookie","sp_refresh_token=legacy-synthetic; Path=/api/v1/auth; HttpOnly");res.end(JSON.stringify(authResponse));}
  else{res.statusCode=401;res.end("{}");}
});
const listen=s=>new Promise((ok,fail)=>{s.once("error",fail);s.listen(0,"127.0.0.1",()=>ok(s.address().port));});
const close=s=>new Promise(ok=>{s.close(ok);s.closeAllConnections?.();});
const backendPort=await listen(upstream);
async function launch(enabled){
  const reservation=createServer(),port=await listen(reservation);await close(reservation);
  const env={...process.env,SMARTPARK_API_URL:"http://127.0.0.1:"+backendPort,SMARTPARK_STAGING_GATE_ENABLED:"false",NEXT_TELEMETRY_DISABLED:"1",SMARTPARK_PARTNER_EMAIL_OTP_UI_ENABLED:String(enabled),SMARTPARK_STAGING_PRIVILEGED_EMAIL_OTP_ENABLED:"true",SMARTPARK_STAGING_PARTNER_EMAIL_OTP_ALLOWED_ORIGINS:origin+",https://sibling.example.invalid"};
  delete env.SMARTPARK_STAGING_ACCESS_TOKEN;
  const child=spawn(process.execPath,[nextBin,"start","--hostname","127.0.0.1","--port",String(port)],{cwd:app,env,stdio:"ignore",windowsHide:true});
  function call(p,method="GET",body,headers={}){
    return new Promise((ok,fail)=>{const req=request({hostname:"127.0.0.1",port,path:p,method,headers},res=>{const chunks=[];res.on("data",x=>chunks.push(x));res.on("end",()=>ok({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));});req.on("error",fail);req.end(method==="GET"||body===undefined?undefined:JSON.stringify(body));});
  }
  for(let i=0;i<100;i++){try{if((await call("/login")).status===200)return {child,port,call};}catch{} await new Promise(r=>setTimeout(r,100));}
  child.kill();throw new Error("Next readiness failed");
}
const headers={Host:host,Origin:origin,"Sec-Fetch-Site":"same-origin","Content-Type":"application/json",Cookie:"sp_refresh_partner=synthetic-cookie",Authorization:"Bearer synthetic"};
const screenshot=process.env.PARTNER_OTP_SCREENSHOTS;
if(screenshot)await mkdir(screenshot,{recursive:true});
const browser=await chromium.launch({channel:"chrome"});
let server;
try{
  server=await launch(false);
  let before=seen.length,r=await server.call(path+"/request","POST",{email,password},headers);
  assert.equal(r.status,503);assert.equal(r.headers["cache-control"],"no-store");assert.equal(seen.length,before);
  let page=await browser.newPage();
  await page.route("**/*",route=>new URL(route.request().url()).origin==="http://127.0.0.1:"+server.port?route.continue():route.abort());
  await page.goto("http://127.0.0.1:"+server.port+"/login");await page.getByRole("button",{name:"Đăng nhập Partner",exact:true}).waitFor();assert.equal(await page.getByText("Bước 1/2",{exact:false}).count(),0);await page.close();
  server.child.kill();server=await launch(true);
  const call=(p,method="POST",body={email,password},h=headers)=>server.call(p,method,body,h);
  before=seen.length;
  for(const [p,method,h,expected] of [
    [path+"/request","GET",headers,405],[path+"/request","POST",{...headers,Origin:"https://evil.example.invalid"},403],
    [path+"/request","POST",{...headers,Origin:"https://sibling.example.invalid","Sec-Fetch-Site":"same-site"},403],
    [path+"/request","POST",{...headers,Host:"evil.example.invalid"},403],
    [path+"/request","POST",{...headers,Origin:""},403],
    ["/api/backend/api/v1/auth/control/email-otp/request","POST",headers,403],
    [path+"/unknown","POST",headers,403],[path+"/request?secret=synthetic","POST",headers,400]
  ]){r=await call(p,method,method==="GET"?undefined:{email,password},h);assert.equal(r.status,expected,p);assert.equal(r.headers["cache-control"],"no-store");}
  assert.equal(seen.length,before,"rejections never forward");
  r=await call(path+"/request");assert.equal(r.status,202);assert.deepEqual(JSON.parse(r.body),accepted);assert.equal(r.headers["set-cookie"],undefined);assert.equal(r.headers["cache-control"],"no-store");
  assert.equal(seen.at(-1).headers.origin,origin);assert.equal(seen.at(-1).headers["sec-fetch-site"],"same-origin");assert.equal(seen.at(-1).headers.cookie,undefined);assert.equal(seen.at(-1).headers.authorization,undefined);
  verifyStatus=401;r=await call(path+"/login","POST",{email,password,challengeId,code});assert.equal(r.status,401);assert.equal(r.headers["set-cookie"],undefined);assert(!JSON.parse(r.body).accessToken);
  verifyStatus=200;for(const malformed of [{...auth,portal:"CONTROL"},{...auth,userId:"bad"},{...auth,roles:[]},{...auth,roles:[{role:"DRIVER",lotId:"11000000-0000-4000-8000-000000000001"}]},{...auth,roles:[{role:"GUARD",lotId:null}]},{...auth,roles:[{role:"OWNER",lotId:"bad"}]},{...auth,accessToken:"not-a-jwt"}]){authResponse=malformed;r=await call(path+"/login","POST",{email,password,challengeId,code});assert.equal(r.status,502,"malformed auth must fail closed");assert.equal(r.headers["set-cookie"],undefined);assert.equal(r.headers["cache-control"],"no-store");}authResponse=auth;r=await call(path+"/login","POST",{email,password,challengeId,code});assert.equal(r.status,200);assert.match(r.headers["set-cookie"][0],/^sp_refresh_partner=synthetic-cookie/);assert.match(r.headers["set-cookie"][0],/Path=\/api;/);assert.match(r.headers["set-cookie"][0],/HttpOnly/);
  r=await call("/api/backend/api/v1/auth/login","POST",{identifier:email,password,portal:"PARTNER"});assert.equal(r.status,200);assert.match(r.headers["set-cookie"][0],/^sp_refresh_partner=legacy-synthetic/);
  console.log("PASS actual BFF: flag-off, exact HTTPS origins, sibling/foreign/missing/other-portal/method/query reject, challenge no token/cookie, failed/malformed login no cookie, verified and legacy cookie rewriting");
  for(const width of [360,390,1024]){
    const page=await browser.newPage({viewport:{width,height:800}});const base="http://127.0.0.1:"+server.port,errors=[];let requests=0,verifications=0,legacy=0,failRequest=true,failVerify=true,malformedVerify=false,delayRequest=false,releaseRequest;
    await page.clock.install(); page.on("pageerror",e=>errors.push(e.message));
    await page.route("**/*",async route=>{
      const req=route.request(),u=new URL(req.url());if(u.origin!==base)return route.abort();
      if(u.pathname===path+"/request"){requests++;assert.deepEqual(req.postDataJSON(),{email,password});if(delayRequest)await new Promise(resolve=>{releaseRequest=resolve;});return route.fulfill({status:failRequest?503:202,json:failRequest?{}:accepted});}
      if(u.pathname===path+"/login"){verifications++;assert.deepEqual(req.postDataJSON(),{email,password,challengeId,code,deviceLabel:"SmartPark Partner Web"});return route.fulfill({status:failVerify?401:200,json:failVerify?{}:malformedVerify?{...auth,roles:[]}:auth});}
      if(u.pathname.endsWith("/auth/login")){legacy++;return route.fulfill({status:401,json:{}});}
      if(u.pathname.endsWith("/auth/refresh"))return route.fulfill({status:401,json:{}});
      if(u.pathname.startsWith("/api/backend/"))return route.fulfill({json:[]});
      return route.continue();
    });
    const fill=async()=>{await page.getByLabel("Email",{exact:true}).fill(email);await page.getByLabel("Mật khẩu",{exact:true}).fill(password);await page.getByRole("button",{name:"Tiếp tục xác thực email"}).click();};
    await page.goto(base+"/login");await fill();await page.getByText("Dịch vụ xác thực tạm thời chưa phản hồi.",{exact:false}).waitFor();assert.equal(legacy,0);failRequest=false;
    await page.getByRole("button",{name:"Tiếp tục xác thực email"}).click();await page.waitForURL("**/login/verify");
    await page.getByRole("heading",{name:"Xác thực email"}).waitFor(); assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert.equal(await page.getByRole("button",{name:"Xác thực và đăng nhập"}).isDisabled(),true);
    assert.equal(await page.getByRole("button",{name:/Gửi lại mã sau/}).isDisabled(),true);
    const storage=await page.evaluate(()=>JSON.stringify({local:localStorage,session:sessionStorage,url:location.href}));assert(!storage.includes(password)&&!storage.includes(challengeId)&&!storage.includes(email));
    if(screenshot)await page.screenshot({path:join(screenshot,"verify-"+width+".png")});
    await page.getByLabel("Mã xác thực (6 chữ số)").fill(code);await page.getByRole("button",{name:"Xác thực và đăng nhập"}).click();
    await page.getByText("Mã xác thực hoặc thông tin đăng nhập không hợp lệ.",{exact:false}).waitFor();assert.equal(legacy,0);failVerify=false;malformedVerify=true;await page.getByLabel("Mã xác thực (6 chữ số)").fill(code);await page.getByRole("button",{name:"Xác thực và đăng nhập"}).click();await page.getByText("Dịch vụ xác thực tạm thời chưa phản hồi.",{exact:false}).waitFor();assert(page.url().endsWith("/login/verify"));malformedVerify=false;
    await page.clock.fastForward(61000);await page.getByRole("button",{name:"Gửi lại mã",exact:true}).click();await page.getByText("Yêu cầu mã mới đã được tiếp nhận.",{exact:false}).waitFor();
    await page.clock.fastForward(301000);await page.getByText("Mã đã hết hạn.",{exact:false}).waitFor();assert(await page.getByRole("button",{name:"Xác thực và đăng nhập"}).isDisabled());
    await page.reload();await page.getByRole("button",{name:"Về đăng nhập"}).waitFor();await page.getByRole("button",{name:"Về đăng nhập"}).click();await page.waitForURL("**/login");
    await fill();await page.waitForURL("**/login/verify");await page.goBack();await page.waitForURL("**/login");await page.goForward();await page.getByRole("button",{name:"Về đăng nhập"}).waitFor();await page.getByRole("button",{name:"Về đăng nhập"}).click();await page.waitForURL("**/login");
    assert.equal(await page.getByLabel("Mật khẩu",{exact:true}).inputValue(),""); delayRequest=true;await fill();await page.waitForFunction(()=>document.querySelector("button[type=submit]")?.disabled);while(!releaseRequest)await new Promise(r=>setTimeout(r,10));await page.reload();releaseRequest();delayRequest=false;await page.getByRole("button",{name:"Tiếp tục xác thực email"}).waitFor();assert(page.url().endsWith("/login"));
    await fill();await page.waitForURL("**/login/verify");failVerify=false;await page.getByLabel("Mã xác thực (6 chữ số)").fill(code);await page.getByRole("button",{name:"Xác thực và đăng nhập"}).click();await page.waitForURL(base+"/");
    assert.equal(legacy,0);assert.equal(verifications,3);assert(requests>=5);assert.deepEqual(errors,[]);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    console.log("PASS Chromium "+width+": request503/no fallback, separate OTP screen, wrong code, malformed auth rejected, resend/cooldown, expiry, reload/back clears, verified login, no storage/errors/overflow");
    await page.close();
  }
}finally{await browser.close();server?.child.kill();await close(upstream);}