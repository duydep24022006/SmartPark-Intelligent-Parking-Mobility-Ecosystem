// Run after both production builds. Actual Next HTTP proxies to a local synthetic upstream.
import assert from "node:assert/strict";
import {createServer,request as httpRequest} from "node:http";
import {spawn} from "node:child_process";
import {createRequire} from "node:module";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";
const root=dirname(fileURLToPath(import.meta.url));
const lot="11000000-0000-4000-8000-000000000001",key="22000000-0000-4000-8000-000000000001";
const token="SP-WALK-IN-ENTRY-"+"A".repeat(43);
const go="/api/backend/api/v1/me/lots/"+lot+"/walk-in-entry-qr";
const verify="/api/backend/api/v1/partner/lots/"+lot+"/walk-in-entry-qr/verify";
const confirm="/api/backend/api/v1/partner/lots/"+lot+"/walk-in-entry/confirm";
let mode=200,seen=[];
const upstream=createServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  seen.push({url:req.url,headers:req.headers,body:Buffer.concat(chunks).toString("utf8")});
  if(mode===302){res.statusCode=302;res.setHeader("Location","/redirect-target");res.end();return;}
  const status=["badError","errorExtra","nestedErr","rawMessage","rawField","rawRequest","rawCode"].includes(mode)?422:typeof mode==="string"?200:mode===999?200:mode;
  res.statusCode=status;
  res.setHeader("Content-Type","application/json");
  res.setHeader("Cache-Control","public,max-age=600");
  res.setHeader("Set-Cookie","sp_refresh_token=synthetic-not-for-qr; Path=/api/v1/auth");
  const url=req.url??"";
  const expiresAt="2027-01-01T00:01:00.123456Z",issuedAt="2027-01-01T00:00:00.123456Z";
  let fixture=url.endsWith("/walk-in-entry-qr")?{qrToken:token,lotId:lot,issuedAt,expiresAt}:
      url.endsWith("/verify")?{lotId:lot,expiresAt}:
      url.endsWith("/confirm")?{sessionId:key,lotId:lot,gateId:key,plate:"SYNTHETIC",vehicleType:"CAR",tariffId:key,
        tariffVersion:1,entryAt:issuedAt,evidenceState:"MISSING_MANUAL",pricingStatus:"PENDING_CALCULATION",totalFee:null,
        paymentAuthorized:false,exitAuthorized:false,idempotentReplay:status===200}:{fixture:true};
  if(status>=400)fixture={code:"QR_INVALID",message:"Synthetic error",fieldErrors:[],requestId:"synthetic"};
  if(mode===404)fixture={status:404,error:"Not Found",path:url};
  if(mode===999)fixture={oversize:"x".repeat(4096)};
  if(mode==="malformed"){res.end("{broken");return;}
  if(mode==="empty"){res.end("");return;}
  if(mode==="array")fixture=[];
  if(mode==="null")fixture=null;
  if(mode==="wrongShape")fixture={fixture:true};
  if(mode==="wrongLot")fixture={...fixture,lotId:key};
  if(mode==="extra")fixture={...fixture,userId:key};
  if(mode==="unsafe")fixture={...fixture,paymentAuthorized:true};
  if(mode==="wrongReplay")fixture={...fixture,idempotentReplay:false};
  if(mode==="badError")fixture={fixture:true};
  if(mode==="errorExtra")fixture={...fixture,qrToken:token};
  if(mode==="nestedErr")fixture={code:"QR_INVALID",message:{qrToken:token},fieldErrors:[{qrToken:token}]};
  if(mode==="rawMessage")fixture={code:"QR_INVALID",message:token};
  if(mode==="rawField")fixture={code:"QR_INVALID",fieldErrors:[{field:"qrToken",message:token}]};
  if(mode==="rawRequest")fixture={code:"QR_INVALID",requestId:token};
  if(mode==="rawCode")fixture={code:"A".repeat(43)};
  if(mode==="ttlLong")fixture={...fixture,expiresAt:"2027-01-01T01:00:00.123456Z"};
  if(mode==="ttlMaxPlus")fixture={...fixture,expiresAt:"2027-01-01T00:01:00.123457Z"};
  if(mode==="ttlZero")fixture={...fixture,expiresAt:issuedAt};
  if(mode==="ttlBack")fixture={...fixture,expiresAt:"2027-01-01T00:00:00.123455Z"};
  if(mode==="ttlShort")fixture={...fixture,expiresAt:"2027-01-01T00:00:00.123457Z"};
  if(mode==="ttlNear")fixture={...fixture,expiresAt:"2027-01-01T00:01:00.123455Z"};
  if(mode==="badCalendar")fixture=url.endsWith("/confirm")?{...fixture,entryAt:"2027-02-30T00:00:00Z"}:{...fixture,expiresAt:"2027-02-30T00:00:00Z"};
  if(mode==="badPrecision")fixture=url.endsWith("/confirm")?{...fixture,entryAt:"2027-01-01T00:00:00.1234567Z"}:{...fixture,expiresAt:"2027-01-01T00:01:00.1234567Z"};
  res.end(JSON.stringify(fixture));
});
const listen=s=>new Promise((ok,fail)=>{s.once("error",fail);s.listen(0,"127.0.0.1",()=>ok(s.address().port));});
const close=s=>new Promise(ok=>{s.close(ok);s.closeAllConnections?.();});
const upstreamPort=await listen(upstream);
const children=[];
async function start(app){
  const cwd=resolve(root,"apps",app),require=createRequire(resolve(cwd,"package.json"));
  const server=createServer(),port=await listen(server);await close(server);
  const env={...process.env,SMARTPARK_API_URL:"http://127.0.0.1:"+upstreamPort,SMARTPARK_STAGING_GATE_ENABLED:"false",NEXT_TELEMETRY_DISABLED:"1"};
  delete env.SMARTPARK_STAGING_ACCESS_TOKEN;
  const child=spawn(process.execPath,[require.resolve("next/dist/bin/next"),"start","--hostname","127.0.0.1","--port",String(port)],{cwd,env,stdio:"ignore",windowsHide:true});
  children.push(child);
  for(let i=0;i<120;i++){try{if((await call(port,"/login","GET")).status===200)return port;}catch{}await new Promise(r=>setTimeout(r,100));}
  throw new Error(app+" did not start");
}
function call(port,path,method="POST",body,extra={}){
  return new Promise((ok,fail)=>{
    const headers={authorization:"Bearer synthetic-only",...extra};
    if(body!==undefined&&!headers["content-type"])headers["content-type"]="application/json";
    const req=httpRequest({hostname:"127.0.0.1",port,path,method,headers},res=>{
      const chunks=[];res.on("data",chunk=>chunks.push(chunk));res.on("end",()=>ok({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
    });req.on("error",fail);req.end(body);
  });
}
function check(response,status){assert.equal(response.status,status);assert.equal(response.headers["cache-control"],"no-store");assert.equal(response.headers["set-cookie"],undefined);}
try{
  const gp=await start("go"),pp=await start("partner");
  for(const status of [200,400,401,403,422,429,503]){
    mode=status;const goResponse=await call(gp,go,"POST",undefined,{cookie:"sp_refresh_go=synthetic-cookie"});check(goResponse,status);
    if(status===200)assert.equal(JSON.parse(goResponse.body).qrToken,token);else assert.equal(JSON.parse(goResponse.body).code,"QR_INVALID");
    assert.equal(seen.at(-1).headers.cookie,undefined);
    assert.equal(seen.at(-1).headers.authorization,"Bearer synthetic-only");
    assert.equal(seen.at(-1).body,"");
    const verifyResponse=await call(pp,verify,"POST",JSON.stringify({qrToken:token}),{cookie:"sp_refresh_partner=synthetic-cookie"});check(verifyResponse,status);
    if(status===200)assert.deepEqual(Object.keys(JSON.parse(verifyResponse.body)).sort(),["expiresAt","lotId"]);else assert.equal(JSON.parse(verifyResponse.body).code,"QR_INVALID");
    assert.equal(seen.at(-1).headers.cookie,undefined);
    assert.equal(seen.at(-1).body,JSON.stringify({qrToken:token}));
  }
  mode=201;
  const payload=JSON.stringify({entryQr:token,physicalConfirmed:true,actualPlate:"SYNTHETIC"});
  check(await call(pp,confirm,"POST",payload,{"idempotency-key":key}),201);
  assert.equal(seen.at(-1).headers["idempotency-key"],key);assert.equal(seen.at(-1).body,payload);
  let before=seen.length;
  check(await call(gp,go,"GET"),405);check(await call(gp,go+"?token=invalid"),400);
  check(await call(gp,go,"POST","{}",{"content-length":"2"}),413);
  check(await call(pp,verify,"GET"),405);check(await call(pp,verify+"?x=1","POST","{}"),400);
  check(await call(pp,verify,"POST","{}",{"content-type":"text/plain"}),415);
  check(await call(pp,verify,"POST","{}",{"sec-fetch-site":"cross-site"}),403);
  check(await call(pp,verify,"POST","x".repeat(2049)),413);
  assert.equal(seen.length,before);
  mode=302;before=seen.length;check(await call(gp,go),503);check(await call(pp,verify,"POST","{}"),503);
  assert.equal(seen.length,before+2);assert(!seen.some(x=>x.url==="/redirect-target"));
  mode=999;check(await call(gp,go),502);check(await call(pp,verify,"POST","{}"),502);

  mode=404;const absent=await call(gp,go);check(absent,404);assert.equal(JSON.parse(absent.body).status,404);
  const replay=await (async()=>{mode=200;return call(pp,confirm,"POST",payload,{"idempotency-key":key});})();
  check(replay,200);assert.equal(JSON.parse(replay.body).idempotentReplay,true);
  for(const bad of ["malformed","empty","array","null","wrongShape","wrongLot","extra","badError","errorExtra"]){
    mode=bad;
    for(const response of [await call(gp,go),await call(pp,verify,"POST","{}"),await call(pp,confirm,"POST",payload)]){
      check(response,502);assert.equal(JSON.parse(response.body).code,"INVALID_QR_RESPONSE");
    }
  }
  for(const bad of ["unsafe","wrongReplay"]){
    mode=bad;const response=await call(pp,confirm,"POST",payload);check(response,502);
    assert.equal(JSON.parse(response.body).code,"INVALID_QR_RESPONSE");
  }
  console.log("PASS 29 malformed/shape/scope/authorization/replay rejection checks, default-off 404 and genuine replay preserved");

  for(const bad of ["nestedErr","rawMessage","rawField","rawRequest","rawCode"]){
    mode=bad;
    for(const response of [await call(gp,go),await call(pp,verify,"POST","{}"),await call(pp,confirm,"POST",payload)]){
      check(response,502);assert.equal(JSON.parse(response.body).code,"INVALID_QR_RESPONSE");
      assert(!response.body.toString().includes(token));
    }
  }
  for(const bad of ["ttlLong","ttlMaxPlus","ttlZero","ttlBack"]){
    mode=bad;check(await call(gp,go),502);
  }
  for(const valid of ["ttlShort","ttlNear"]){
    mode=valid;check(await call(gp,go),200);
  }
  for(const bad of ["badCalendar","badPrecision"]){
    mode=bad;check(await call(gp,go),502);check(await call(pp,verify,"POST","{}"),502);check(await call(pp,confirm,"POST",payload),502);
  }
  console.log("PASS 25 nested/raw-proof/error and precise expiry rejections; 1us and 59.999999s valid");
  mode=200;assert.equal((await call(gp,"/api/backend/api/v1/public/lots","GET")).status,200);
  assert.equal((await call(pp,"/api/backend/api/v1/partner/lots","GET")).status,200);
  console.log("PASS actual Go/Partner Next QR BFF: statuses 200/201/400/401/403/405/413/415/422/429/502/503, no-store, no cookie or redirect, exact body and idempotency forwarding, prior routes unchanged");
}finally{
  for(const child of children)if(child.exitCode===null){const done=new Promise(r=>child.once("exit",r));child.kill();await done;}
  await close(upstream);
}
