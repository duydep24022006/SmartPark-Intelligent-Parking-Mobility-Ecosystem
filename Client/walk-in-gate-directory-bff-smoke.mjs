// Actual Partner production BFF -> loopback fixture. No user/device traffic.
import assert from "node:assert/strict";
import {createServer,request as httpRequest} from "node:http";
import {spawn} from "node:child_process";
import {createRequire} from "node:module";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";
const cwd=resolve(dirname(fileURLToPath(import.meta.url)),"apps","partner"),rq=createRequire(resolve(cwd,"package.json"));
const lot="11000000-0000-4000-8000-000000000001",gate="22000000-0000-4000-8000-000000000001";
const path="/api/backend/api/v1/partner/lots/"+lot+"/walk-in-entry/gates";
let mode="valid",seen=[];
const backend=createServer((req,res)=>{
 seen.push({url:req.url,headers:req.headers,method:req.method});
 res.setHeader("Content-Type","application/json");res.setHeader("Cache-Control","public,max-age=300");res.setHeader("Set-Cookie","sp_refresh_token=synthetic; Path=/");
 let data={lotId:lot,entryConfigured:true,photoMode:"PHOTO_REQUIRED",ocrConfigured:true,gates:[{gateId:gate,code:"ENTRY-1",direction:"ENTRY"}]};
 if(mode==="noCamera")data={...data,photoMode:"NO_CAMERA",ocrConfigured:false};
 if(mode==="unknown")data={...data,photoMode:"UNKNOWN",entryConfigured:false,ocrConfigured:false};
 if(mode==="wrongLot")data.lotId=gate;
 if(mode==="duplicate")data.gates.push(data.gates[0]);
 if(mode==="exit")data.gates[0].direction="EXIT";
 if(mode==="noGate")data.gates=[];
 if(mode==="badOcr")data.photoMode="NO_CAMERA";
 if(mode==="badCamera")data.photoMode="UNKNOWN";
 if(mode==="extra")data.gates[0].storageUrl="https://private.invalid";
 if(mode==="bad") {res.end("{broken");return;}
 if(mode==="denied"){res.statusCode=403;data={code:"FORBIDDEN",message:"Synthetic denied",fieldErrors:[],requestId:"synthetic"};}
 if(mode==="redirect"){res.writeHead(302,{Location:"/forbidden"});res.end();return;}
 res.end(JSON.stringify(data));
});
const listen=s=>new Promise((ok,fail)=>{s.once("error",fail);s.listen(0,"127.0.0.1",()=>ok(s.address().port));});
const close=s=>new Promise(ok=>{s.close(ok);s.closeAllConnections?.();});
const upstream=await listen(backend),reserve=createServer(),port=await listen(reserve);await close(reserve);
const env={...process.env,SMARTPARK_API_URL:"http://127.0.0.1:"+upstream,SMARTPARK_STAGING_GATE_ENABLED:"false",NEXT_TELEMETRY_DISABLED:"1"};
delete env.SMARTPARK_STAGING_ACCESS_TOKEN;
const child=spawn(process.execPath,[rq.resolve("next/dist/bin/next"),"start","--hostname","127.0.0.1","--port",String(port)],{cwd,env,stdio:"ignore",windowsHide:true});
function call(p=path,method="GET",headers={}){return new Promise((ok,fail)=>{
 const req=httpRequest({hostname:"127.0.0.1",port,path:p,method,headers:{authorization:"Bearer synthetic-only",cookie:"sp_refresh_partner=synthetic",...headers}},res=>{
  const c=[];res.on("data",x=>c.push(x));res.on("end",()=>ok({status:res.statusCode,headers:res.headers,body:Buffer.concat(c)}));
 });req.on("error",fail);req.end();
});}
function check(r,status){assert.equal(r.status,status);assert.equal(r.headers["cache-control"],"no-store");assert.equal(r.headers["set-cookie"],undefined);}
try{
 let ready=false;for(let i=0;i<120;i++){try{if((await call("/login")).status===200){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}assert(ready);
 for(const value of ["valid","noCamera","unknown"]){mode=value;check(await call(),200);}
 assert.equal(seen.at(-1).headers.cookie,undefined);assert.equal(seen.at(-1).headers.authorization,"Bearer synthetic-only");
 for(const value of ["wrongLot","duplicate","exit","noGate","badOcr","badCamera","extra","bad"]){mode=value;check(await call(),502);}
 mode="denied";const denied=await call();check(denied,403);assert.deepEqual(JSON.parse(denied.body),{code:"FORBIDDEN"});
 mode="redirect";const count=seen.length;check(await call(),503);assert.equal(seen.length,count+1);assert(!seen.some(x=>x.url==="/forbidden"));
 const prior=seen.length;check(await call(path,"POST"),405);check(await call(path+"?x=1"),400);check(await call(path,"GET",{"sec-fetch-site":"cross-site"}),403);assert.equal(seen.length,prior);
 console.log("PASS actual gate directory BFF: exact GET/read-only/no-store, real UUID list validation, no-camera vs unknown, duplicate/foreign/exit/contradiction rejection, no cookie/redirect");
}finally{if(child.exitCode===null){const done=new Promise(r=>child.once("exit",r));child.kill();await done;}await close(backend);}
