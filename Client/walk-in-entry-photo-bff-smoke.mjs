// Run after Partner production build. Exact HTTP BFF -> loopback synthetic upstream; no provider.
import assert from "node:assert/strict";
import {createServer,request as httpRequest} from "node:http";
import {spawn} from "node:child_process";
import {createRequire} from "node:module";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";
const root=dirname(fileURLToPath(import.meta.url)),cwd=resolve(root,"apps","partner");
const require=createRequire(resolve(cwd,"package.json"));
const lot="11000000-0000-4000-8000-000000000001",gate="22000000-0000-4000-8000-000000000001",key="33000000-0000-4000-8000-000000000001",image="44000000-0000-4000-8000-000000000001";
const raw="SP-WALK-IN-ENTRY-"+"A".repeat(43),plate="TEST123";
const stage="/api/backend/api/v1/partner/lots/"+lot+"/gates/"+gate+"/walk-in-entry-evidence";
const confirm="/api/backend/api/v1/partner/lots/"+lot+"/walk-in-entry/confirm";
const bytes=Buffer.from([255,216,0,128,255,217]);
let mode="ready",seen=[];
const backend=createServer(async(req,res)=>{
 const chunks=[];for await(const c of req)chunks.push(c);
 const body=Buffer.concat(chunks);seen.push({url:req.url,body,headers:req.headers});
 res.setHeader("Content-Type","application/json");res.setHeader("Cache-Control","public,max-age=600");res.setHeader("Set-Cookie","sp_refresh_token=synthetic; Path=/api/v1/auth");
 const capturedAt="2027-01-01T00:00:00.123456Z",expiresAt="2027-01-01T00:15:00.123456Z";
 let data={claimId:image,capturedAt,expiresAt,state:"READY_FOR_CONFIRMATION"};
 if(req.url.endsWith("/confirm")){
   const photo=JSON.parse(body.toString()).evidenceState==="VERIFIED_CAPTURE";
   res.statusCode=201;
   data={sessionId:key,lotId:lot,gateId:gate,plate,vehicleType:"CAR",tariffId:key,tariffVersion:1,entryAt:capturedAt,
      evidenceState:photo?"VERIFIED_CAPTURE":"MISSING_MANUAL",pricingStatus:"PENDING_CALCULATION",totalFee:null,
      paymentAuthorized:false,exitAuthorized:false,idempotentReplay:false,...(photo?{evidenceClaimId:image}:{})};
 }else if(!req.url.includes("walk-in-entry-evidence"))data={fixture:true};
 if(mode==="pending")data.state="AWAITING_STORAGE";
 if(mode==="attached")data.state="ATTACHED";
 if(mode==="expired")data.state="EXPIRED";
 if(mode==="wrongClaim")data.evidenceClaimId=key;
 if(mode==="wrongPlate")data.plate="WRONG123";
 if(mode==="unsafe")data.paymentAuthorized=true;
 if(mode==="extra")data.storageUrl="https://private.example.invalid/object";
 if(mode==="badExpiry")data.expiresAt="2027-01-01T01:00:00.123456Z";
 if(mode==="bad" ){res.end("{broken");return;}
 if(mode==="failure"){res.statusCode=503;data={code:"DEPENDENCY_UNAVAILABLE",message:"Synthetic storage not ready",fieldErrors:[],requestId:"synthetic"};}
 if(mode==="redirect"){res.writeHead(302,{Location:"/forbidden-upstream"});res.end();return;}
 res.end(JSON.stringify(data));
});
const listen=s=>new Promise((ok,fail)=>{s.once("error",fail);s.listen(0,"127.0.0.1",()=>ok(s.address().port));});
const close=s=>new Promise(ok=>{s.close(ok);s.closeAllConnections?.();});
const upstreamPort=await listen(backend),reserve=createServer(),port=await listen(reserve);await close(reserve);
const env={...process.env,SMARTPARK_API_URL:"http://127.0.0.1:"+upstreamPort,SMARTPARK_STAGING_GATE_ENABLED:"false",NEXT_TELEMETRY_DISABLED:"1"};
delete env.SMARTPARK_STAGING_ACCESS_TOKEN;
const child=spawn(process.execPath,[require.resolve("next/dist/bin/next"),"start","--hostname","127.0.0.1","--port",String(port)],{cwd,env,stdio:"ignore",windowsHide:true});
const photoHeaders={"content-type":"image/jpeg","idempotency-key":key,"x-actual-plate":plate,"x-vehicle-type":"CAR"};
function call(path,method="POST",body,extra={}){
 return new Promise((ok,fail)=>{
 const req=httpRequest({hostname:"127.0.0.1",port,path,method,headers:{authorization:"Bearer synthetic-only",cookie:"sp_refresh_partner=synthetic-cookie",...extra}},res=>{
  const c=[];res.on("data",x=>c.push(x));res.on("end",()=>ok({status:res.statusCode,headers:res.headers,body:Buffer.concat(c)}));
 });req.on("error",fail);req.end(body);
 });
}
function check(r,status){assert.equal(r.status,status);assert.equal(r.headers["cache-control"],"no-store");assert.equal(r.headers["set-cookie"],undefined);}
try{
 let ready=false;for(let i=0;i<120;i++){try{if((await call("/login","GET")).status===200){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}assert(ready);
 let r=await call(stage,"POST",bytes,photoHeaders);check(r,200);assert.equal(JSON.parse(r.body).state,"READY_FOR_CONFIRMATION");
 assert.deepEqual(seen.at(-1).body,bytes);assert.equal(seen.at(-1).headers["x-actual-plate"],plate);assert.equal(seen.at(-1).headers["x-vehicle-type"],"CAR");
 assert.equal(seen.at(-1).headers["idempotency-key"],key);assert.equal(seen.at(-1).headers.cookie,undefined);
 for(const state of ["ready","pending","attached","expired"]){mode=state;r=await call(stage+"/"+key,"GET",undefined,photoHeaders);check(r,200);assert(!seen.at(-1).headers["x-actual-plate"]);assert(!seen.at(-1).headers["x-vehicle-type"]);}
 mode="pending";check(await call(stage,"POST",bytes,photoHeaders),502);
 for(const bad of ["extra","badExpiry","bad"]){mode=bad;check(await call(stage,"POST",bytes,photoHeaders),502);check(await call(stage+"/"+key,"GET"),502);}
 mode="failure";r=await call(stage,"POST",bytes,photoHeaders);check(r,503);assert.deepEqual(JSON.parse(r.body),{code:"DEPENDENCY_UNAVAILABLE"});
 mode="redirect";const before=seen.length;check(await call(stage,"POST",bytes,photoHeaders),503);assert.equal(seen.length,before+1);assert(!seen.some(x=>x.url==="/forbidden-upstream"));
 mode="ready";const count=seen.length;
 check(await call(stage,"GET"),405);check(await call(stage+"/"+key,"POST",bytes,photoHeaders),405);
 check(await call(stage+"?unexpected=1","POST",bytes,photoHeaders),400);
 check(await call(stage,"POST",bytes,{...photoHeaders,"x-actual-plate":"lower"}),400);
 check(await call(stage,"POST",bytes,{...photoHeaders,"x-vehicle-type":"UNKNOWN"}),400);
 check(await call(stage,"POST",bytes,{...photoHeaders,"content-type":"text/plain"}),415);
 check(await call(stage,"POST",Buffer.alloc(524289),photoHeaders),413);
 check(await call(stage,"POST",bytes,{...photoHeaders,"sec-fetch-site":"cross-site"}),403);
 assert.equal(seen.length,count);
 const photo=JSON.stringify({entryQr:raw,gateId:gate,actualPlate:plate,actualVehicleType:"CAR",physicalConfirmed:true,evidenceState:"VERIFIED_CAPTURE",evidenceClaimId:image});
 const confirmHeaders={"content-type":"application/json","idempotency-key":key};
 r=await call(confirm,"POST",photo,confirmHeaders);check(r,201);assert.equal(JSON.parse(r.body).evidenceClaimId,image);
 assert.equal(seen.at(-1).body.toString(),photo);
 for(const bad of ["wrongClaim","wrongPlate","unsafe"]){mode=bad;check(await call(confirm,"POST",photo,confirmHeaders),502);}
 mode="ready";
 const manual=JSON.stringify({entryQr:raw,gateId:gate,actualPlate:plate,actualVehicleType:"CAR",physicalConfirmed:true,evidenceState:"MISSING_MANUAL",missingEvidenceReason:"No camera"});
 r=await call(confirm,"POST",manual,confirmHeaders);check(r,201);assert.equal(Object.keys(JSON.parse(r.body)).length,14);
 r=await call("/api/backend/api/v1/partner/lots","GET",undefined,photoHeaders);assert.equal(r.status,200);assert(!seen.at(-1).headers["x-actual-plate"]);
 console.log("PASS actual Partner photo BFF: binary byte/header parity, exact authenticated routes, bounded JPEG/JSON, private status and error schema, verified claim+plate/authorization binding, no-store/no cookie/no redirect, manual/legacy preserved");
}finally{if(child.exitCode===null){const done=new Promise(r=>child.once("exit",r));child.kill();await done;}await close(backend);}
