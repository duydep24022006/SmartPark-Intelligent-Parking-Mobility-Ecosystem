// SRS FR-M2-16, FR-M3-04, BR-V3-04, BE-06. Production Partner UI with synthetic HTTP only.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
const origin = process.env.PARTNER_SESSION_SMOKE_URL ?? "http://127.0.0.1:3593";
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/, "only a loopback app is allowed");
// A functional snapshot wait, not a latency SLO; keep the default and all action waits at 7s.
const snapshotTimeout = Number(process.env.PARTNER_SESSION_SNAPSHOT_TIMEOUT_MS ?? 7000);
assert(Number.isInteger(snapshotTimeout) && snapshotTimeout >= 7000 && snapshotTimeout <= 60000,
  "PARTNER_SESSION_SNAPSHOT_TIMEOUT_MS must be an integer from 7000 to 60000");
console.log("Snapshot wait timeout (ms):", snapshotTimeout);
const lot = "11000000-0000-4000-8000-000000000001", otherLot = "11000000-0000-4000-8000-000000000002";
const fixture = (status, i, lotId = lot) => ({
  id: `session-${i}`, lotId, plate: i === 0 ? "29A-123.45" : `30K-${10000+i}`,
  vehicleType: "CAR", customerName: i === 0 ? "Nguyễn Văn An" : "Khách mẫu",
  smartId: "SYNTH", entryAt: "2026-12-30T09:00:00Z", totalFee: i === 4 ? 0 : 10000,
  status, ticketQrCode: "FAKE-TICKET", theftLocked: false, requiresSmartPassQr: false, exitQrVerified: status === "PAID"
});
const mixed = ["ACTIVE","PAID","COMPLETED","CANCELLED","CANCELLED","EXCEPTION"].map(fixtureStatus);
function fixtureStatus(status, i) { return fixture(status, i); }
const limited = Array.from({ length: 80 }, (_, i) => fixture("COMPLETED", 100 + i));
const delay = () => { let release; const promise = new Promise(r => release = r); return {promise, release}; };
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
const checks=[];
async function checked(label, assertion) {
  try { await assertion(); checks.push({label, ok:true}); console.log("PASS",label); }
  catch (error) { checks.push({label, ok:false}); console.error("FAIL", label, error.message); }
}
function expectText(locator, text) { return locator.getByText(text, {exact: true}).waitFor(); }
async function setup(width,height,{status=200,data=mixed,hold=false,role="OWNER",route="/operations"}={}){
  const page = await browser.newPage({ viewport: {width,height}, isMobile:width<=430, hasTouch:width<=430 });
  page.setDefaultTimeout(7000); await page.clock.install({time:new Date("2026-12-31T07:00:00Z")});
  let next={status,data,hold}, seq=0, authSeq=0, authRole=role, holdA=delay();
  const requests=[], mutations=[], errors=[], unexpected=[];
  page.on("pageerror",error=>errors.push(error.message));
  await page.route("**/*", async intercept => {
    const req=intercept.request(), u=new URL(req.url());
    if(u.origin!==origin) return intercept.abort();
    if(!u.pathname.startsWith("/api/")) return intercept.continue();
    const p=u.pathname, method=req.method(); requests.push({p,method});
    let body=[], code=200;
    if(p.endsWith("/auth/refresh") && method==="POST"){
      body={accessToken:`fixture-only-${++authSeq}`,userId:"synthetic-operator",smartId:"SYNTH",fullName:"Mẫu",roles:[{role:authRole,lotId:lot},{role:authRole,lotId:otherLot}]};
    } else if(method!=="GET"){mutations.push({p,method});return intercept.abort();}
    else if(p.endsWith("/partner/lots") || p.endsWith("/public/lots")){
      body=[{id:lot,name:"Bãi A",capacity:100,present:2,held:0,available:98,lotType:"PUBLIC",operatingMode:"MANUAL"},{id:otherLot,name:"Bãi B",capacity:100,present:0,held:0,available:100,lotType:"PUBLIC",operatingMode:"MANUAL"}];
    } else if(p.endsWith("/sessions")){
      const selected=p.includes(otherLot); if(!selected){seq++;const r=next;if(r.hold) await holdA.promise;if(r.status===0) return intercept.abort();code=r.status;body=code===200?r.data:{code:"SYNTH_FAILURE"};}
      else body=[];
    } else if(p.endsWith("/devices"))body={devices:[]};
    else if(p.endsWith("/workspace"))body={lotId:p.split("/").at(-2),operatingMode:"AUTOMATED",configVersion:1,actorRoles:[authRole],enabledCapabilities:["MANUAL_ENTRY","QR_SCAN","PHOTO_CAPTURE","ALPR","AUTO_BARRIER"],allowedActions:["GATE_MANUAL_ENTRY","GATE_MANUAL_EXIT","GATE_QR_SCAN"]};
    else if(p.endsWith("/capabilities")){const id=p.split("/").at(-2);body={lotId:id,lotName:id===lot?"Bãi A":"Bãi B",lotStatus:"ACTIVE",lotType:"PUBLIC",environment:"OUTDOOR",operatingMode:"MANUAL",uiPreset:"STANDARD",configVersion:1,capabilities:["MANUAL_ENTRY","QR_SCAN","PHOTO_CAPTURE","RESIDENT_MANAGEMENT","MONTHLY_PASS","GUEST_PARKING","CASH_PAYMENT","WALLET_PAYMENT","RESERVATION","SHIFT_MANAGEMENT","MULTI_GATE","ALPR","AUTO_BARRIER"].map(capability=>({capability,enabled:capability==="MANUAL_ENTRY",version:1})),updatedAtUtc:"2026-12-30T00:00:00Z"};}
    else if(p.endsWith("/finance"))body={};
    else if(!/\/(residents|services|staff|support)$/.test(p)){unexpected.push(p);return intercept.abort();}
    return intercept.fulfill({status:code,json:body});
  });
  await page.goto(origin+route,{waitUntil:"domcontentloaded"});
  return {page,requests,errors,mutations,unexpected,
    setResponse:(status,data,hold=false)=>{next={status,data,hold};holdA=delay();}, release:()=>holdA.release(), getSequence:()=>seq,
    setRole:r=>{authRole=r;}, getAuthCount:()=>authSeq,
    close:async()=>{holdA.release();await page.close();assert.deepEqual(errors,[]);assert.deepEqual(mutations,[]);assert.deepEqual(unexpected,[]);}
  };
}
const sectionOf=page=>page.locator("[data-session-list]");
const rowsOf=page=>sectionOf(page).locator("[data-session-row]:visible");
const waitState=async(page,expected)=>await page.waitForFunction(text=>document.querySelector("header [role=status]")?.textContent===text,expected,{timeout:snapshotTimeout});
const exitAction="Xử lý ra cổng";
try {
  for(const [w,h] of [[360,800],[390,844],[1024,768],[1440,900]]){
    const t=await setup(w,h),page=t.page,section=sectionOf(page),rows=rowsOf(page);
    try{
      await rows.first().waitFor();await waitState(page,"Đã tải dữ liệu");
      await checked(`CANCELLED terminal at ${w}`,async()=>{
        assert.equal(await rows.count(),mixed.length);
        for(const row of [rows.filter({hasText:"30K-10003"}),rows.filter({hasText:"30K-10004"})]){
          assert.match(await row.innerText(),/Đã hủy/);
          assert.equal(await row.getByRole("button",{name:exitAction}).count(),0);
        }
        await section.getByRole("button",{name:/Đang gửi/}).click();
        assert.equal(await rows.filter({hasText:"30K-10003"}).count(),0);
        assert.equal(await rows.filter({hasText:"30K-10004"}).count(),0);
        await section.getByRole("button",{name:/Đã hủy/}).click();assert.equal(await rows.count(),2);
        await section.getByRole("button",{name:/Tất cả/}).click();
      });
      await checked(`verified ACTIVE and PAID actions ${w}`,async()=>{
        const active=rows.filter({hasText:"29A-123.45"});
        const paid=rows.filter({hasText:"30K-10001"});
        await active.getByRole("button",{name:exitAction}).click();
        const dialog=page.getByRole("dialog");await dialog.waitFor();
        assert.equal(await dialog.getByRole("button",{name:/Bước 1/}).isEnabled(),true);
        await dialog.getByRole("button",{name:"Đóng chi tiết"}).click();
        await paid.getByRole("button",{name:exitAction}).click();await dialog.waitFor();
        assert.equal(await dialog.getByRole("button",{name:/Bước 1/}).count(),0);
        assert.equal(await dialog.getByRole("button",{name:/Bước 2/}).isEnabled(),true);
        await dialog.getByRole("button",{name:"Đóng chi tiết"}).click();
      });
      await checked(`responsive search and zero-overflow ${w}`,async()=>{
        const search=section.getByRole("searchbox");
        for(const query of ["nguyen van an","29a12345"]){await search.fill(query);assert.equal(await rows.count(),1);}
        await search.fill("");
        const m=await section.evaluate(el=>({width:el.getBoundingClientRect().width,main:document.querySelector("main").getBoundingClientRect().width,overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth}));
        assert(m.width/m.main>.82);assert.equal(m.overflow,0);
      });
    }finally{await t.close();}
    for(const code of [200,403,503]){
      const u=await setup(w,h,{status:code,data:[]});
      try{
        await waitState(u.page,code===200?"Đã tải dữ liệu":"Dữ liệu chưa tải đầy đủ");
        await checked(`initial ${code} ${w}`,async()=>{
          const s=sectionOf(u.page);
          assert.equal(await rowsOf(u.page).count(),0);
          if(code===200) await expectText(s,"Chưa có phiên xe tại bãi.");
          else {
            assert.equal(await s.getByText("Chưa có phiên xe tại bãi.").count(),0);
            await expectText(s,code===403?"Bạn không có quyền xem danh sách xe.":"Không thể tải danh sách xe. Chưa xác nhận dữ liệu.");
            assert.equal(await s.getByRole("searchbox").isDisabled(),true);
          }
        });
      }finally{await u.close();}
    }
  }
  const partial=await setup(390,844,{data:limited});
  try {
    await rowsOf(partial.page).first().waitFor();
    await checked("80-record subset is explicit; no global zero inference",async()=>{
      const s=sectionOf(partial.page);assert.equal(await rowsOf(partial.page).count(),80);
      await s.getByText(/Đã tải tối đa 80 phiên gần đây/).waitFor();
      await s.getByRole("button",{name:/Đang gửi/}).click();
      await expectText(s,"Không tìm thấy phiên phù hợp trong dữ liệu đã tải.");
      await s.getByRole("button",{name:/Tất cả/}).click();
      await s.getByRole("searchbox").fill("NO-OLDER-PLATE");
      await expectText(s,"Không tìm thấy phiên phù hợp trong dữ liệu đã tải.");
    });
  }finally{await partial.close();}
  for(const [name,status,data] of [["403",403,null],["401",401,null],["503",503,null],["malformed",200,[{...mixed[0],status:"UNKNOWN"}]],["wrong-lot",200,[{...mixed[0],lotId:otherLot}]],["aborted",0,null],["role-change",403,null]]){
    const t=await setup(390,844,{role:"GUARD"});
    try{
      const p=t.page,s=sectionOf(p),rows=rowsOf(p);
      await rows.first().waitFor();await waitState(p,"Đã tải dữ liệu");
      // Keep an old detail open when the new read starts.
      await rows.filter({hasText:"29A-123.45"}).getByRole("button",{name:exitAction}).click();
      await p.getByRole("dialog").waitFor();
      await p.getByRole("button",{name:"Mở Camera quét QR / Đọc biển số"}).waitFor();
      t.setResponse(status,data);
      if(name==="role-change") t.setRole("MANAGER");
      const response=status===0 ? p.waitForEvent("requestfailed", {predicate:r=>r.url().includes(lot)&&r.url().endsWith("/sessions")}) : p.waitForResponse(r=>r.url().includes(lot)&&r.url().endsWith("/sessions")&&r.status()===status);
      await p.clock.fastForward(8*60*1000+1000);await response;
      await waitState(p,"Dữ liệu chưa tải đầy đủ");
      await checked(`same-scope refresh ${name} clears old data and detail`,async()=>{
        await p.getByRole("dialog").waitFor({state:"hidden"});
        assert.equal(await rows.count(),0);assert.equal(await s.getByText("29A-123.45").count(),0);
        assert.equal(await s.getByRole("button",{name:exitAction}).count(),0);
        const retry=s.getByRole("button",{name:"Tải lại danh sách xe"});
        assert.equal(await retry.isEnabled(),true);
        t.setResponse(200,mixed);
        const before=t.requests.length;
        await retry.click();await rows.first().waitFor();
        assert.deepEqual(t.requests.slice(before).map(x=>x.p),[`/api/backend/api/v1/partner/lots/${lot}/sessions`]);
        assert.equal(await rows.count(),mixed.length);
        assert.equal(await p.getByRole("dialog").count(),0);
      });
    }finally{await t.close();}
  }
  const pending=await setup(390,844,{hold:true});
  try{
    await waitState(pending.page,"Đang tải dữ liệu");
    await checked("pending load is not empty; controls disabled",async()=>{
      const s=sectionOf(pending.page);
      await expectText(s,"Đang tải danh sách xe…");
      assert.equal(await s.getByText("Chưa có phiên xe tại bãi.").count(),0);
      assert.equal(await s.getByRole("searchbox").isDisabled(),true);
    });
    pending.release();await rowsOf(pending.page).first().waitFor();
  }finally{await pending.close();}
  const race=await setup(390,844,{hold:true});
  try{
    const selector=race.page.getByRole("combobox",{name:"Chọn bãi xe đang quản lý"});
    await selector.waitFor();
    for(let i=0;i<100&&race.getSequence()===0;i++) await new Promise(r=>setTimeout(r,20));
    assert(race.getSequence()>0, "lot A read started before scope change");
    await selector.selectOption(otherLot);
    await expectText(sectionOf(race.page),"Chưa có phiên xe tại bãi.");
    const late=race.page.waitForResponse(r=>r.url().includes(lot)&&r.url().endsWith("/sessions"));
    race.release();await late;
    await checked("late lot A response cannot replace chosen empty lot B",async()=>{
      assert.equal(await rowsOf(race.page).count(),0);
      assert.equal(await selector.inputValue(),otherLot);
      await expectText(sectionOf(race.page),"Chưa có phiên xe tại bãi.");
    });
  }finally{await race.close();}
  const simulator=await setup(390,844,{route:"/gate/simulator"});
  try {
    const p=simulator.page;await p.getByRole("button",{name:/Làn Ra/}).click();
    const selector=p.getByRole("combobox",{name:/Phiên xe đang trong bãi/});await selector.locator("option").filter({hasText:"29A-123.45"}).waitFor({state:"attached"});
    await p.getByRole("button",{name:"Mở Camera quét QR / Đọc biển số"}).waitFor();
    await checked("simulator excludes cancelled and disables unconfirmed exits",async()=>{
      assert.equal(await selector.locator("option").filter({hasText:/30K-10003|30K-10004/}).count(),0);
      simulator.setResponse(403,null);
      const response=p.waitForResponse(r=>r.url().includes(lot)&&r.url().endsWith("/sessions")&&r.status()===403);
      await p.clock.fastForward(8*60*1000+1000);await response;
      await p.getByText(/Bạn không có quyền xem danh sách xe\./).waitFor();
      assert.equal(await p.getByRole("button",{name:/Bước 1/}).isDisabled(),true);
      assert.equal(await p.getByRole("button",{name:/Bước 2/}).isDisabled(),true);
    });
  }finally{await simulator.close();}
}finally{
  await browser.close();
  const failures=checks.filter(x=>!x.ok);
  console.log(JSON.stringify({checks:checks.length, passed:checks.length-failures.length, failed:failures.length}));
  if(failures.length) process.exitCode=1;
}
