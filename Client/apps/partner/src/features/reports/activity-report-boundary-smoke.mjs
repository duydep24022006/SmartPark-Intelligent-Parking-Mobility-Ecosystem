import assert from "node:assert/strict";
import {createServer,request} from "node:http";import {spawn} from "node:child_process";import {resolve,dirname} from "node:path";import {fileURLToPath} from "node:url";import {createRequire} from "node:module";
const cwd=resolve(dirname(fileURLToPath(import.meta.url)),"../../.."),require=createRequire(resolve(cwd,"package.json"));
const lot="11000000-0000-4000-8000-000000000001",path="/api/backend/api/v1/partner/lots/"+lot+"/reports/activity?from=2026-12-31&to=2026-12-31";
const valid={lotId:lot,from:"2026-12-31",to:"2026-12-31",asOf:"2027-01-01T00:00:00.000001Z",days:[{date:"2026-12-31",entries:1,exits:0}],vehicles:["MOTORBIKE","CAR","BICYCLE","EBIKE","TRUCK"].map((type,i)=>({type,entries:i===0?1:0,exits:0})),currentPresence:{active:1,awaitingPayment:0,paidWaitingExit:0,exception:0,pendingPrice:0},currentCapacity:{total:10,present:1,held:0,available:9,observedAt:"2027-01-01T00:00:00.000002Z"},parkingPaymentRecords:[],reconciledCashVnd:null,netRevenueVnd:null};
let mode="valid",seen=[],failed=0;
const backend=createServer((req,res)=>{
 seen.push({url:req.url,method:req.method,headers:req.headers});res.setHeader("Content-Type","application/json");res.setHeader("Set-Cookie","sp_refresh_token=synthetic-only");res.setHeader("Cache-Control","public,max-age=100");
 if(mode==="redirect"){res.writeHead(302,{Location:"/unexpected"});return res.end();}
 if(mode==="denied"){res.statusCode=403;return res.end(JSON.stringify({code:"FORBIDDEN",extra:"synthetic-private"}));}
 if(mode==="large")return res.end(JSON.stringify({...valid,extra:"x".repeat(70000)}));
 const data=mode==="asOfInvalid"?{...valid,asOf:"2027-02-30T00:00:00Z"}:mode==="asOfBeforeRange"?{...valid,asOf:"2026-12-30T16:59:59Z"}:mode==="asOfHanoiMidnight"?{...valid,asOf:"2026-12-30T17:00:00Z"}:mode==="asOfInvalidTime"?{...valid,asOf:"2026-12-31T24:00:00Z"}:mode==="capacityDateInvalid"?{...valid,currentCapacity:{...valid.currentCapacity,observedAt:"2027-02-30T00:00:00Z"}}:mode==="extra"?{...valid,privateId:"synthetic-private",days:[{...valid.days[0],rawPlate:"synthetic-plate"}]}:mode==="cashClaim"?{...valid,reconciledCashVnd:100}:valid;
 res.end(JSON.stringify(data));
});
const listen=s=>new Promise((ok,fail)=>{s.once("error",fail);s.listen(0,"127.0.0.1",()=>ok(s.address().port));});const close=s=>new Promise(ok=>{s.close(ok);s.closeAllConnections?.();});
const upstream=await listen(backend),reserve=createServer(),port=await listen(reserve);await close(reserve);
const env={...process.env,SMARTPARK_API_URL:"http://127.0.0.1:"+upstream,SMARTPARK_STAGING_GATE_ENABLED:"false",NEXT_TELEMETRY_DISABLED:"1"};delete env.SMARTPARK_STAGING_ACCESS_TOKEN;
const child=spawn(process.execPath,[require.resolve("next/dist/bin/next"),"start","--hostname","127.0.0.1","--port",String(port)],{cwd,env,stdio:"ignore"});
const call=(p=path,method="GET",headers={},body=undefined)=>new Promise((ok,fail)=>{const req=request({hostname:"127.0.0.1",port,path:p,method,headers:{authorization:"Bearer synthetic-only",cookie:"sp_refresh_partner=synthetic-only",...headers}},res=>{const c=[];res.on("data",b=>c.push(b));res.on("end",()=>ok({status:res.statusCode,headers:res.headers,body:Buffer.concat(c).toString()}));});req.on("error",fail);req.end(body);});
function check(v,label,actual){if(!v)failed++;console.log(v?"PASS":"RED",label,actual??"");}
try{
 let ready=false;for(let i=0;i<100;i++){try{if((await call("/login")).status===200){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}assert(ready);
 let r=await call();check(r.status===200&&r.headers["cache-control"]==="no-store"&&!r.headers["set-cookie"]&&!seen.at(-1).headers.cookie,"valid no-store/private cookie",r.status);
 for(const m of ["asOfInvalid","asOfBeforeRange","asOfInvalidTime","capacityDateInvalid"]){mode=m;r=await call();check(r.status===502,"reject "+m,r.status);}
 mode="asOfHanoiMidnight";r=await call();check(r.status===200,"Hanoi exact local midnight accepted",r.status);
 mode="extra";r=await call();check(r.status===200&&!r.body.includes("synthetic-private")&&!r.body.includes("synthetic-plate"),"no extra raw identifiers",r.status);
 mode="cashClaim";r=await call();check(r.status===502,"cash reconciliation claim rejected",r.status);
 mode="large";r=await call();check(r.status===502,"large report fail closed",r.status);
 mode="denied";r=await call();check(r.status===403&&r.headers["cache-control"]==="no-store"&&!r.body.includes("synthetic-private"),"sanitized forbidden",r.status);
 mode="redirect";const n=seen.length;r=await call();check(r.status===503&&seen.length===n+1&&!seen.some(x=>x.url==="/unexpected"),"redirect blocked",r.status);
 mode="valid";let before=seen.length;r=await call(path,"GET",{authorization:"Basic synthetic"});check(r.status===401&&seen.length===before,"reject non-bearer before upstream",r.status);
 before=seen.length;r=await call(path,"GET",{"content-length":"1"},"x");check(r.status>=400&&r.status<500&&seen.length===before,"reject GET body before upstream",r.status);
 before=seen.length;r=await call(path,"GET",{"if-match":"synthetic","idempotency-key":"synthetic","x-request-id":"synthetic"});check(r.status===200&&seen.length===before+1&&!seen.at(-1).headers["if-match"]&&!seen.at(-1).headers["idempotency-key"]&&!seen.at(-1).headers["x-request-id"],"no mutation headers on report",JSON.stringify({ifMatch:!!seen.at(-1).headers["if-match"],idempotency:!!seen.at(-1).headers["idempotency-key"]}));
}finally{if(child.exitCode===null){const done=new Promise(r=>child.once("exit",r));child.kill();await done;}await close(backend);}
console.log("FAILED",failed);process.exitCode=failed?1:0;
