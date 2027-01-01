// Actual production Next BFF -> loopback synthetic fixture. No credentials or real data.
import assert from "node:assert/strict";
import {createServer,request} from "node:http";
import {spawn} from "node:child_process";
import {createRequire} from "node:module";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";
const require=createRequire(import.meta.url),nextBin=require.resolve("next/dist/bin/next");
const appDir=resolve(dirname(fileURLToPath(import.meta.url)),"../../../..");
const lot="11000000-0000-4000-8000-000000000001",other="11000000-0000-4000-8000-000000000002";
const path=`/api/backend/api/v1/partner/lots/${lot}/handover`,seen=[];
let mode="ok";
const session="33000000-0000-4000-8000-000000000001",image="44000000-0000-4000-8000-000000000001";
const jpeg=Buffer.from([0xff,0xd8,0x00,0x80,0xff,0xfe,0x01,0x02,0xff,0xd9]);
const upstream=createServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  seen.push({url:req.url,method:req.method,headers:req.headers,body:Buffer.concat(chunks)});
  if(req.url.endsWith("/evidence/ENTRY")){res.statusCode=201;res.setHeader("Content-Type","application/json");res.end(JSON.stringify({imageId:image,direction:"ENTRY",status:"READY"}));return;}
  if(req.url.endsWith("/evidence/"+image+"/content")){res.setHeader("Content-Type","image/jpeg");res.end(jpeg);return;}
  if(!req.url.endsWith("/handover")){res.setHeader("Content-Type","application/json");res.end("[]");return;}
  res.setHeader("Content-Type","application/json");
  res.setHeader("Cache-Control","public, max-age=3600");
  res.setHeader("Set-Cookie","sp_refresh_token=synthetic-unwanted; Path=/api/v1/auth");
  if(mode==="redirect"){res.statusCode=302;res.setHeader("Location","/other");res.end();return;}
  if(mode==="forbidden"){res.statusCode=403;res.end('{"code":"FORBIDDEN"}');return;}
  if(mode==="huge"){res.end(JSON.stringify({lotId:lot,blob:"x".repeat(128*1024)}));return;}
  if(mode==="html"){res.setHeader("Content-Type","text/html");res.end("<html>bad</html>");return;}
  if(mode==="invalid"){res.end("{oops");return;}
  const identity=req.headers.authorization;
  res.end(JSON.stringify({lotId:mode==="wrong-lot"?other:lot,identity,ownShift:{openingCashVnd:null},exceptions:{completeQueue:false}}));
});
const listen=s=>new Promise((ok,fail)=>{s.once("error",fail);s.listen(0,"127.0.0.1",()=>ok(s.address().port));});
const close=s=>new Promise(ok=>{s.close(ok);s.closeAllConnections?.();});
const backendPort=await listen(upstream),reserve=createServer(),port=await listen(reserve);await close(reserve);
const env={...process.env,SMARTPARK_API_URL:`http://127.0.0.1:${backendPort}`,SMARTPARK_STAGING_GATE_ENABLED:"false",NEXT_TELEMETRY_DISABLED:"1"};
delete env.SMARTPARK_STAGING_ACCESS_TOKEN;
const child=spawn(process.execPath,[nextBin,"start","--hostname","127.0.0.1","--port",String(port)],{cwd:appDir,env,stdio:"inherit",windowsHide:true});
function call(url,method="GET",identity="guard",body,extraHeaders={}){return new Promise((ok,fail)=>{
  const req=request({hostname:"127.0.0.1",port,path:url,method,headers:{authorization:`Bearer synthetic-${identity}`,cookie:"sp_refresh_partner=synthetic-cookie","x-forwarded-for":"198.51.100.5",...extraHeaders}},
    res=>{const chunks=[];res.on("data",c=>chunks.push(c));res.on("end",()=>ok({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString("utf8"),raw:Buffer.concat(chunks)}));});
  req.setTimeout(5000,()=>req.destroy(new Error("Synthetic HTTP timeout: "+url)));req.on("error",fail);req.end(body);
});}
try {
  let ready=false;for(let i=0;i<100;i++){try{if((await call("/login")).status===200){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}assert(ready);
  console.log("BFF ready");const response=await call(path);assert.equal(response.status,200);assert.equal(response.headers["cache-control"],"no-store");
  assert.equal(response.headers["set-cookie"],undefined);assert.equal(seen.at(-1).headers.cookie,undefined);assert.equal(seen.at(-1).headers["x-forwarded-for"],undefined);
  assert.equal(JSON.parse(response.body).identity,"Bearer synthetic-guard");assert.equal(JSON.parse(response.body).ownShift.openingCashVnd,null);
  console.log("Guard pass");const manager=await call(path,"GET","manager");assert.equal(JSON.parse(manager.body).identity,"Bearer synthetic-manager");assert.equal(manager.headers["cache-control"],"no-store");
  console.log("Manager pass");const n=seen.length;for(const [url,method,status] of [[path,"POST",405],[path,"PATCH",405],[path+"?actor=other","GET",400],[path.replace(lot,"1-1-1-1-1"),"GET",400],[path+"/unexpected","GET",400]]){
    const r=await call(url,method);assert.equal(r.status,status);assert.equal(r.headers["cache-control"],"no-store");
  }assert.equal(seen.length,n);
  for(const [kind,status] of [["forbidden",403],["huge",502],["html",502],["invalid",502],["wrong-lot",502],["redirect",503]]){
    mode=kind;console.log("Scenario",kind);const r=await call(path);assert.equal(r.status,status,kind);assert.equal(r.headers["cache-control"],"no-store");assert.equal(r.headers["set-cookie"],undefined);
  }
  // Existing gate binary behavior (normal-sized synthetic bytes only).
  const evidence=`/api/backend/api/v1/partner/lots/${lot}/sessions/${session}/evidence`;
  const upload=await call(evidence+"/ENTRY","POST","guard",jpeg,{"content-type":"image/jpeg","idempotency-key":"55000000-0000-4000-8000-000000000001"});
  assert.equal(upload.status,201);assert.equal(upload.headers["cache-control"],"no-store");
  assert.deepEqual(seen.at(-1).body,jpeg);assert.equal(seen.at(-1).headers["idempotency-key"],"55000000-0000-4000-8000-000000000001");
  assert.equal(seen.at(-1).headers.cookie,"sp_refresh_token=synthetic-cookie");
  const content=await call(evidence+"/"+image+"/content");
  assert.equal(content.status,200);assert.equal(content.headers["content-type"],"image/jpeg");
  assert.equal(content.headers["cache-control"],"no-store");assert.deepEqual(content.raw,jpeg);
  console.log("PASS existing gate binary normal upload/content byte parity and cookie/idempotency/auth forwarding");
  const legacy=await call("/api/backend/api/v1/partner/lots");assert.equal(legacy.status,200);assert.deepEqual(JSON.parse(legacy.body),[]);
  console.log("PASS actual Next handover BFF: GET-only, exact UUID/no query, no-store, no cookie/session adoption, per-actor request, bounded JSON, cross-lot rejection, error/redirect, legacy unchanged");
} finally {if(child.exitCode===null){const done=new Promise(r=>child.once("exit",r));child.kill();await Promise.race([done,new Promise(r=>setTimeout(r,3000))]);}await close(upstream);}
