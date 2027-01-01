// Actual production Partner BFF + browser against synthetic loopback only.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {createServer,request as httpRequest} from "node:http";
import {spawn} from "node:child_process";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";
const cwd=resolve(dirname(fileURLToPath(import.meta.url)),"apps","partner"),rq=createRequire(resolve(cwd,"package.json"));
const {chromium}=rq("playwright");
const A="11000000-0000-4000-8000-000000000001",B="11000000-0000-4000-8000-000000000002",O="22000000-0000-4000-8000-000000000001";
const id=n=>"33000000-0000-4000-8000-"+String(n).padStart(12,"0"),S=id(1),booked=id(2),legacy=id(3),unknown=id(4);
const path="/api/backend/api/v1/partner/lots/"+A+"/sessions/"+S+"/walk-in-base-estimate";
const instant=ms=>new Date(ms).toISOString();
function fixture(lot=A,session=S,amount=1234,at=Date.now()) {
  return {lotId:lot,sessionId:session,vehicleType:"CAR",tariffId:id(8),tariffVersion:1,entryAt:instant(at-1000),
    quoteAt:instant(at),expiresAt:instant(at+300000),blockMinutes:30,blockPriceVnd:1234,baseAmountVnd:amount,
    basis:"BASE_ONLY",pricingStatus:"PENDING_CALCULATION",totalFee:null,paymentAuthorized:false,exitAuthorized:false};
}
let mode="valid",seen=[];
const upstream=createServer((req,res)=>{
  seen.push({url:req.url,method:req.method,headers:req.headers});
  res.setHeader("Content-Type","application/json");res.setHeader("Cache-Control","public,max-age=300");res.setHeader("Set-Cookie","sp_refresh_token=synthetic; Path=/");
  let data=fixture();
  if(mode==="zero")data={...data,baseAmountVnd:0,blockPriceVnd:0};
  if(mode==="accruedZero")data.entryAt=data.quoteAt;
  if(mode==="accruedZero")data.baseAmountVnd=0;
  if(["micro","microZero","microDouble"].includes(mode)){
    data.entryAt="2027-01-01T00:00:00.000000Z";data.quoteAt="2027-01-01T00:00:00.000001Z";data.expiresAt="2027-01-01T00:05:00.000001Z";
    data.baseAmountVnd=mode==="microZero"?0:mode==="microDouble"?2468:1234;
  }
  if(["exactBlock","overBlock"].includes(mode)){
    data.entryAt="2027-01-01T00:00:00.000000Z";
    data.quoteAt=mode==="exactBlock"?"2027-01-01T00:30:00.000000Z":"2027-01-01T00:30:00.000001Z";
    data.expiresAt=mode==="exactBlock"?"2027-01-01T00:35:00.000000Z":"2027-01-01T00:35:00.000001Z";
    data.baseAmountVnd=mode==="exactBlock"?1234:2468;
  }
  if(mode==="badMinutes")data.blockMinutes=2147483648;
  if(mode==="badVersion")data.tariffVersion=2147483648;
  if(mode==="wrongLot")data.lotId=B;
  if(mode==="wrongSession")data.sessionId=booked;
  if(mode==="unsafe")data.baseAmountVnd=9007199254740992;
  if(mode==="fraction")data.baseAmountVnd=1.5;
  if(mode==="expiry")data.expiresAt=instant(Date.parse(data.quoteAt)+360000);
  if(mode==="payable")data.paymentAuthorized=true;
  if(mode==="exit")data.exitAuthorized=true;
  if(mode==="zeroFinal")data.totalFee=0;
  if(mode==="extra")data.extra="unexpected";
  if(mode==="bad"){res.end("{broken");return;}
  if(mode==="denied"){res.statusCode=403;data={code:"FORBIDDEN",message:"private raw fixture"};}
  if(mode==="redirect"){res.writeHead(302,{Location:"/not-authorized"});res.end();return;}
  if(mode==="large"){res.end(JSON.stringify({data:"x".repeat(6000)}));return;}
  res.end(JSON.stringify(data));
});
const listen=s=>new Promise((ok,fail)=>{s.once("error",fail);s.listen(0,"127.0.0.1",()=>ok(s.address().port));});
const close=s=>new Promise(ok=>{s.close(ok);s.closeAllConnections?.();});
const upstreamPort=await listen(upstream),reserve=createServer(),port=await listen(reserve);await close(reserve);
const env={...process.env,SMARTPARK_API_URL:"http://127.0.0.1:"+upstreamPort,SMARTPARK_STAGING_GATE_ENABLED:"false",NEXT_TELEMETRY_DISABLED:"1"};
delete env.SMARTPARK_STAGING_ACCESS_TOKEN;
const child=spawn(process.execPath,[rq.resolve("next/dist/bin/next"),"start","--hostname","127.0.0.1","--port",String(port)],{cwd,env,stdio:"ignore",windowsHide:true});
const origin="http://127.0.0.1:"+port;
function call(p=path,method="GET",headers={}){return new Promise((ok,fail)=>{
  const req=httpRequest({hostname:"127.0.0.1",port,path:p,method,headers:{authorization:"Bearer synthetic-only",cookie:"sp_refresh_partner=synthetic",...headers}},res=>{
    const chunks=[];res.on("data",x=>chunks.push(x));res.on("end",()=>ok({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));
  });req.on("error",fail);req.end();
});}
function check(r,status){assert.equal(r.status,status);assert.equal(r.headers["cache-control"],"no-store");assert.equal(r.headers["set-cookie"],undefined);}
let browser;
try{
  let ready=false;for(let i=0;i<120;i++){try{if((await call("/login")).status===200){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}assert(ready);
  if(!process.env.ESTIMATE_UI_DISABLED){
  for(const name of ["valid","zero","accruedZero","micro","exactBlock","overBlock"]){mode=name;const r=await call();check(r,200);assert.equal(JSON.parse(r.body).totalFee,null);}
  mode="valid";check(await call(path,"GET",{"if-match":"synthetic","idempotency-key":"synthetic","content-type":"application/json","x-request-id":"synthetic"}),200);
  assert.equal(seen.at(-1).headers.cookie,undefined);assert.equal(seen.at(-1).headers.authorization,"Bearer synthetic-only");
  for(const header of ["if-match","idempotency-key","content-type","x-request-id"])assert.equal(seen.at(-1).headers[header],undefined);
  for(const name of ["wrongLot","wrongSession","unsafe","fraction","expiry","payable","exit","zeroFinal","extra","bad","large","microZero","microDouble","badMinutes","badVersion"]){mode=name;check(await call(),502);}
  mode="denied";const denied=await call();check(denied,403);assert.deepEqual(JSON.parse(denied.body),{code:"ESTIMATE_UNAVAILABLE"});
  mode="redirect";check(await call(),503);assert(!seen.some(x=>x.url==="/not-authorized"));
  const prior=seen.length;
  check(await call(path,"POST"),405);check(await call(path+"?query=1"),400);check(await call(path,"GET",{authorization:""}),401);
  check(await call(path,"GET",{"sec-fetch-site":"cross-site"}),403);check(await call(path+";alias"),400);
  check(await call(path.replace("walk-in-base-estimate","WALK-IN-BASE-ESTIMATE")),400);assert.equal(seen.length,prior);
  console.log("PASS BFF exact GET, canonical route, scoped safe amount/TTL, error and alias rejection, no cookie/cache/redirect");
  }

  browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH,args:["--no-sandbox","--disable-dev-shm-usage"]}:{channel:"chrome"})});
  const make=(session,marker,fee=null)=>({id:session,lotId:A,plate:"SYNTH"+session.slice(-3),vehicleType:"CAR",customerName:"Synthetic",smartId:"TEST",
    entryAt:"2027-01-01T09:00:00Z",totalFee:fee,pricingStatus:fee===null?"PENDING_CALCULATION":"LEGACY",status:"ACTIVE",
    ...(marker===undefined?{}:{walkInPricing:marker}),ticketQrCode:marker===true?null:"SYNTH-TICKET",theftLocked:false,requiresSmartPassQr:true,exitQrVerified:false,parkingNote:null});
  for(const width of process.env.ESTIMATE_UI_DISABLED?[390]:[360,1024]){
    const context=await browser.newContext({viewport:{width,height:900}}),p=await context.newPage();
    const reads=[],writes=[],errors=[];let estimateMode="valid",heldRelease=null;
    p.on("pageerror",e=>errors.push(e.message));p.setDefaultTimeout(15000);
    await p.addInitScript(()=>{if(navigator.mediaDevices)Object.defineProperty(navigator.mediaDevices,"getUserMedia",{configurable:true,value:()=>{window.__unexpectedCamera=true;return Promise.reject(new Error("synthetic"))}})});
    await p.route("**/*",async r=>{
      const q=r.request(),u=new URL(q.url()),v=u.pathname,m=q.method();
      if(u.origin!==origin)return r.abort();if(!v.startsWith("/api/"))return r.continue();
      let json=[],status=200;
      if(v.includes("/auth/"))json={accessToken:"synthetic",userId:O,fullName:"Synthetic",roles:[{role:"GUARD",lotId:A}]};
      else if(v.endsWith("/lots"))json=[{id:A,name:"Synthetic lot",address:"Synthetic",capacity:50,present:4,held:0,operatingMode:"MANUAL",lotType:"PUBLIC"}];
      else if(v.endsWith("/workspace"))json={lotId:A,operatingMode:"MANUAL",configVersion:1,actorRoles:["GUARD"],enabledCapabilities:["MANUAL_ENTRY","QR_SCAN"],allowedActions:["GATE_MANUAL_ENTRY","GATE_MANUAL_EXIT","GATE_QR_SCAN"]};
      else if(v.endsWith("/sessions"))json=[make(S,true),make(booked,false),make(legacy,false,10000),make(unknown,undefined)];
      else if(v.endsWith("/walk-in-base-estimate")){
        reads.push({method:m,path:v});const mode=estimateMode;
        if(mode==="hold")await new Promise(ok=>heldRelease=ok);
        if(mode==="bad"){status=503;json={code:"ESTIMATE_UNAVAILABLE"};}
        else if(mode==="short")json={...fixture(A,S,0,Date.now()-298000),blockPriceVnd:0};
        else json=fixture();
      }else if(m!=="GET"){writes.push(m+" "+v);status=403;json={};}
      try{await r.fulfill({status,json})}catch{}
    });
    try{
      await p.goto(origin+"/gate/simulator");await p.getByText(/Cấu hình đã xác nhận/).waitFor();
      await p.getByRole("button",{name:/Làn Ra/}).click();
      const lane=p.locator('[data-gate-lane="EXIT"]'),select=lane.getByLabel(/Phiên xe đang trong bãi/);
      await select.locator('option[value="'+S+'"]').waitFor({state:"attached"});
      const panel=lane.getByRole("region",{name:"Tính thử biểu phí cơ sở"});
      for(const row of [booked,legacy,unknown]){await select.selectOption(row);assert.equal(await panel.count(),0);}
      await select.selectOption(S);
      if(process.env.ESTIMATE_UI_DISABLED){
        assert.equal(await panel.count(),0);assert.deepEqual(reads,[]);assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
        console.log("PASS default-OFF UI: ordinary pending session has no estimate panel or private request");
        continue;
      }
      await panel.waitFor();
      assert.equal(reads.length,0,"no automatic private price read");
      await panel.getByRole("button",{name:"Kiểm tra biểu phí cơ sở",exact:true}).click();
      await panel.getByText(/Cơ sở tạm tính: 1[.\s]234/).waitFor();
      assert.match(await panel.innerText(),/không phải số tiền được thu/);
      const pay=lane.getByRole("button",{name:/Bước 1/}),exit=lane.getByRole("button",{name:/Bước 2/});
      assert.equal(await pay.isDisabled(),true);assert.equal(await exit.isDisabled(),true);
      estimateMode="bad";await panel.getByRole("button",{name:"Kiểm tra lại biểu phí cơ sở"}).click();
      await panel.getByRole("alert").waitFor();assert.equal(await panel.getByText(/Cơ sở tạm tính:/).count(),0);
      estimateMode="hold";await panel.getByRole("button",{name:"Kiểm tra biểu phí cơ sở",exact:true}).click();
      for(let i=0;i<100&&!heldRelease;i++)await new Promise(r=>setTimeout(r,20));assert(heldRelease);
      await select.selectOption(booked);await select.selectOption(S);heldRelease();
      await new Promise(r=>setTimeout(r,250));assert.equal(await panel.getByText(/Cơ sở tạm tính:/).count(),0,"held stale response must not resurrect after A-B-A");
      estimateMode="short";await panel.getByRole("button",{name:"Kiểm tra biểu phí cơ sở",exact:true}).click();
      await panel.getByText(/Giá trị cơ sở bằng 0 chưa phải xác nhận miễn phí/).waitFor();
      await panel.getByText(/Tính thử đã hết hạn/).waitFor();assert.equal(await panel.getByText(/Cơ sở tạm tính:/).count(),0);
      assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);assert.ok(reads.every(r=>r.method==="GET"&&r.path===path));
      assert.equal(await p.evaluate(()=>Boolean(window.__unexpectedCamera)),false);
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      console.log("PASS UI "+width+" ordinary-only estimate, zero/TTL, stale scope/rejection, no payment or exit actions");
    }finally{heldRelease?.();await context.close();}
  }
}finally{await browser?.close();if(child.exitCode===null){const done=new Promise(r=>child.once("exit",r));child.kill();await done;}await close(upstream);}
