// Build Partner first. Actual Next BFF -> local binary fixture only. No real storage or credentials.
import assert from "node:assert/strict";
import { createServer,request as httpRequest } from "node:http";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname,resolve } from "node:path";
import { fileURLToPath } from "node:url";
const require=createRequire(import.meta.url),nextBin=require.resolve("next/dist/bin/next");
const appDir=resolve(dirname(fileURLToPath(import.meta.url)),"../../../..");
const lot="11000000-0000-4000-8000-000000000001",session="33000000-0000-4000-8000-000000000001",image="44000000-0000-4000-8000-000000000001",base=`/api/backend/api/v1/partner/lots/${lot}/sessions/${session}/evidence`;
const bytes=Buffer.from([0xff,0xd8,0x00,0x80,0xff,0xfe,0x01,0x02,0xff,0xd9]);const seen=[];let wrongType=false,tooLarge=false;
const upstream=createServer(async(req,res)=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=Buffer.concat(chunks);seen.push({url:req.url,method:req.method,body,headers:req.headers});if(req.url.endsWith("/content")){res.setHeader("Content-Type",wrongType?"text/plain":"image/jpeg");res.end(tooLarge?Buffer.alloc(512*1024+1,7):bytes);}else{res.setHeader("Content-Type","application/json");res.statusCode=req.method==="POST"?201:200;res.end(JSON.stringify(req.method==="POST"?{imageId:image,direction:"ENTRY",status:"READY",capturedAt:"2026-12-30T12:00:00Z",deleteAfter:"2027-01-29T12:00:00Z"}:[]));}});
const listen=s=>new Promise((ok,fail)=>{s.once("error",fail);s.listen(0,"127.0.0.1",()=>ok(s.address().port));}),close=s=>new Promise(ok=>{s.close(ok);s.closeAllConnections?.();});
const backendPort=await listen(upstream),reserve=createServer(),port=await listen(reserve);await close(reserve);
const env={...process.env,SMARTPARK_API_URL:`http://127.0.0.1:${backendPort}`,SMARTPARK_STAGING_GATE_ENABLED:"false",NEXT_TELEMETRY_DISABLED:"1"};delete env.SMARTPARK_STAGING_ACCESS_TOKEN;
const child=spawn(process.execPath,[nextBin,"start","--hostname","127.0.0.1","--port",String(port)],{cwd:appDir,env,stdio:"ignore",windowsHide:true});
function call(path,method="GET",body,headers={}){return new Promise((ok,fail)=>{const req=httpRequest({hostname:"127.0.0.1",port,path,method,headers:{authorization:"Bearer synthetic-only",...headers}},res=>{const chunks=[];res.on("data",x=>chunks.push(x));res.on("end",()=>ok({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));});req.on("error",fail);req.end(body);});}
try{
 let ready=false;for(let i=0;i<100;i++){try{if((await call("/login")).status===200){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}assert(ready);
 const key="55000000-0000-4000-8000-000000000001";
 let r=await call(base+"/ENTRY","POST",bytes,{"content-type":"image/jpeg","idempotency-key":key,cookie:"sp_refresh_partner=synthetic-cookie","x-forwarded-for":"198.51.100.5"});assert.equal(r.status,201);assert.equal(r.headers["cache-control"],"no-store");assert.deepEqual(seen.at(-1).body,bytes);assert.equal(seen.at(-1).headers.authorization,"Bearer synthetic-only");assert.equal(seen.at(-1).headers["idempotency-key"],key);assert.equal(seen.at(-1).headers.cookie,"sp_refresh_token=synthetic-cookie");assert.equal(seen.at(-1).headers["x-forwarded-for"],undefined);
 r=await call(base);assert.equal(r.status,200);assert.equal(r.headers["cache-control"],"no-store");r=await call(`${base}/${image}/content`);assert.equal(r.status,200);assert.equal(r.headers["content-type"],"image/jpeg");assert.equal(r.headers["cache-control"],"no-store");assert.deepEqual(r.body,bytes);assert.equal(seen.at(-1).headers.authorization,"Bearer synthetic-only");
 let count=seen.length;r=await call(base+"/ENTRY","POST",bytes,{"content-type":"text/plain"});assert.equal(r.status,415);assert.equal(r.headers["cache-control"],"no-store");assert.equal(seen.length,count);
 r=await call(base+"/EXIT","POST",Buffer.alloc(512*1024+1),{"content-type":"image/jpeg"});assert.equal(r.status,413);assert.equal(seen.length,count);assert.equal(r.headers["cache-control"],"no-store");
 r=await call(base+"/ENTRY","GET");assert.equal(r.status,405);assert.equal(seen.length,count);wrongType=true;r=await call(`${base}/${image}/content`);assert.equal(r.status,502);assert.equal(r.headers["cache-control"],"no-store");wrongType=false;tooLarge=true;r=await call(`${base}/${image}/content`);assert.equal(r.status,502);assert.equal(r.headers["cache-control"],"no-store");
 r=await call("/api/backend/api/v1/partner/lots","GET");assert.equal(r.status,200);assert.deepEqual(JSON.parse(r.body.toString("utf8")),[],"legacy JSON response unchanged");
 console.log("PASS actual Next BFF binary byte parity 512KiB bound, request/response MIME errors, exact route/method, auth/idempotency/cookie relay, no-store and legacy unchanged");
}finally{if(child.exitCode===null){const done=new Promise(r=>child.once("exit",r));child.kill();await done;}await close(upstream);}