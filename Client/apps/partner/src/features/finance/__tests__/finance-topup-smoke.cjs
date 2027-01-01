/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { createServer } = require("node:http");
const { spawn } = require("node:child_process");
const { resolve } = require("node:path");
/* eslint-enable @typescript-eslint/no-require-imports */

const A="11000000-0000-4000-8000-000000000001",B="11000000-0000-4000-8000-000000000002";
const actor="22000000-0000-4000-8000-000000000001",payment="33000000-0000-4000-8000-000000000001";
const history=lot=>({lotId:lot,parkingRevenueVnd:120000,residentRevenueVnd:0,assistedTopupCashVnd:lot===A?20000:0,
  pendingSettlementVnd:0,paidSettlementVnd:0,settlements:[],recentAssistedTopups:lot===A?[{
    paymentId:payment,code:"LEGACY-SYNTH-001",recipientName:"Synthetic driver",recipientSmartId:"SYNTH-001",
    amount:20000,operatorName:"Synthetic owner",createdAt:"2026-12-30T10:00:00Z"
  }]:[]});
const listen=server=>new Promise(ok=>server.listen(0,"127.0.0.1",()=>ok(server.address().port)));
const close=server=>new Promise(ok=>server.close(ok));
(async()=>{
  let browser,child,stub;
  try {
    const upstream=[];
    stub=createServer((req,res)=>{
      upstream.push({method:req.method,url:req.url});
      res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify(history(A)));
    });
    const stubPort=await listen(stub),reserve=createServer(),port=await listen(reserve);await close(reserve);
    const origin="http://127.0.0.1:"+port;
    const env={...process.env,SMARTPARK_API_URL:"http://127.0.0.1:"+stubPort,SMARTPARK_STAGING_GATE_ENABLED:"false",NEXT_TELEMETRY_DISABLED:"1"};
    delete env.SMARTPARK_STAGING_ACCESS_TOKEN;
    child=spawn(process.execPath,[require.resolve("next/dist/bin/next"),"start","--hostname","127.0.0.1","--port",String(port)],
      {cwd:resolve(__dirname,"../../../.."),env,stdio:"ignore",windowsHide:true});
    for(let i=0;i<100;i++){try{if((await fetch(origin+"/login")).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
    const retired=origin+"/api/backend/api/v1/partner/lots/"+A+"/finance/assisted-topup";
    const aliases=[
      ["POST",retired],["POST",retired+"?old=1"],["GET",retired],["POST",retired+"/retry"],
      ["POST",retired+";legacy=true"],["POST",retired+"%3Blegacy=true"],
      ["POST",retired.replace("assisted-topup","%2561ssisted-topup")],
      ["POST",retired+"%253Blegacy=true"],
      ["POST",retired.replace("assisted-topup","%252561ssisted-topup")],
      ["POST",retired.replace("/finance/","/%2566inance/")],
      ["POST",retired.replace("assisted-topup","ASSISTED-TOPUP")],
      ["POST",retired.replace("assisted-topup","%61ssisted-topup")],
      ["POST",retired+"/"],
      ["POST",retired.replace(A+"/finance",A+";x=1/finance;v=2")],
    ];
    for(const [method,url] of aliases){
      const response=await fetch(url,{method,...(method==="POST"?{headers:{"Content-Type":"application/json",Authorization:"Bearer synthetic"},body:"{}"}:{})});
      assert.equal(response.status,410);assert.equal((await response.json()).code,"ASSISTED_TOPUP_RETIRED");
      assert.match(response.headers.get("cache-control"),/no-store/);
    }
    const slashAlias=await fetch(retired+"%2Fretry",{method:"POST",body:"{}"});
    assert.equal(slashAlias.status,400);
    assert.deepEqual(upstream,[]);
    const read=await fetch(origin+"/api/backend/api/v1/partner/lots/"+A+"/finance",{headers:{Authorization:"Bearer synthetic"}});
    assert.equal(read.status,200);assert.equal((await read.json()).recentAssistedTopups[0].paymentId,payment);
    assert.deepEqual(upstream,[{method:"GET",url:"/api/v1/partner/lots/"+A+"/finance"}]);
    console.log("PASS actual BFF retirement 15 path variants, historical GET still proxied");
    browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"})});
    for(const width of [360,390,1024,1440]){
      const context=await browser.newContext({viewport:{width,height:900}});
      const page=await context.newPage(),errors=[],writes=[];
      page.on("pageerror",err=>errors.push(err.message));
      await context.route("**/*",async route=>{
        const req=route.request(),u=new URL(req.url()),p=u.pathname;
        if(u.origin!==origin)return route.abort();
        if(!p.startsWith("/api/backend/"))return route.continue();
        if(p.includes("/auth/"))return route.fulfill({json:{accessToken:"synthetic",userId:actor,smartId:"TEST",fullName:"Synthetic",roles:[{role:"OWNER",lotId:A},{role:"OWNER",lotId:B}]}});
        if(req.method()!=="GET"){writes.push(req.method()+" "+p);return route.abort();}
        let json=[];
        if(p.endsWith("/lots"))json=[{id:A,name:"Synthetic lot A",address:"Synthetic",capacity:50,present:10,held:0,operatingMode:"MANUAL",lotType:"PUBLIC"},{id:B,name:"Synthetic lot B",address:"Synthetic",capacity:30,present:0,held:0,operatingMode:"MANUAL",lotType:"PUBLIC"}];
        else if(p.endsWith("/finance"))json=history(p.includes(B)?B:A);
        else if(p.endsWith("/devices"))json={};
        return route.fulfill({json});
      });
      await page.goto(origin+"/finance",{waitUntil:"domcontentloaded"});
      await page.getByText("LEGACY-SYNTH-001",{exact:true}).waitFor({timeout:20000});
      await page.getByText(/Bãi xe không còn nhận nạp hộ ví/).waitFor();
      assert.equal(await page.getByRole("button",{name:/nạp hộ|kiểm tra yêu cầu đang chờ/i}).count(),0);
      assert.equal(await page.getByRole("textbox",{name:/SmartID người nhận/i}).count(),0);
      assert.equal(await page.getByRole("combobox",{name:/mệnh giá nạp hộ/i}).count(),0);
      assert.equal(await page.getByText("Synthetic driver",{exact:true}).count(),1);
      const lotPicker=page.getByRole("combobox",{name:/Chọn bãi xe đang quản lý/});
      await lotPicker.selectOption(B);
      await page.getByText(/Chưa có giao dịch nạp hộ tiền mặt nào/).waitFor();
      assert.equal(await page.getByText("LEGACY-SYNTH-001",{exact:true}).count(),0);
      assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),"horizontal overflow");
      console.log("PASS finance historical-only, scoped lot switch, no topup controls/writes width",width);
      await context.close();
    }
  }catch(error){console.error(error);process.exitCode=1;}
  finally{await browser?.close();child?.kill();if(stub)await close(stub);}
})();
