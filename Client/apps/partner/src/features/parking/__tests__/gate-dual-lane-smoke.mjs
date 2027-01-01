// Two genuinely concurrent UI requests through the production station, with synthetic intercepted
// images/QR/HTTP only. No real camera, identity, vehicle, finances, evidence store or gate.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
const { chromium } = createRequire(import.meta.url)("playwright");
const origin = "http://127.0.0.1:3401";
const lot = "11000000-0000-4000-8000-000000000001", otherLot = "11000000-0000-4000-8000-000000000002";
const operator = "22000000-0000-4000-8000-000000000001";
const b = "33000000-0000-4000-8000-000000000002", createdId = "33000000-0000-4000-8000-000000000003";
const make = (id, plate) => ({ id, lotId: lot, plate, vehicleType: "MOTORBIKE", customerName: "Khách tổng hợp", smartId: "SYNTH",
  entryAt: "2026-12-30T09:00:00Z", totalFee: 10000, status: "ACTIVE", ticketQrCode: "", theftLocked: false,
  requiresSmartPassQr: true, exitQrVerified: false, parkingNote: "" });
const deferred = () => { let release; const promise = new Promise(r => { release = r; }); return { promise, release }; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
const observations = [];
function pass(width, label, observed) { observations.push({ width, label, observed }); console.log("PASS", width, label, JSON.stringify(observed)); }
// Harmless text only QR marker from the existing frame lifecycle fixture, never a Gate credential.
const marker =Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAMAAAADACAYAAABS3GwHAAAAAklEQVR4AewaftIAAATXSURBVO3BQXIDRxIEwYgy/P/LubwK2weMEQNCqnQ3P6haaqhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKha7MHNVL5ZEk5UTpJwonJFEl6l8g5JOFH5Zkm4y1C12FC12FC12FC12FC12IM/koRPU3lVEk5U3kHlVUk4UTlJwm8l4dNUPm2oWmyoWmyoWmyoWuzBF1F5hyT8lspJEk5UTpLwWyonSfg0lXdIwjcYqhYbqhYbqhYbqhYbqhZ7UEdJOFE5ScKJykkSnqmcJOEKlZMk1D8NVYsNVYsNVYsNVYsNVYs9qEuScKJyhcqrVOoeQ9ViQ9ViQ9ViQ9ViQ9ViD75IEr6FykkSTpJwonKShFepXJGEuyThv2SoWmyoWmyoWmyoWmyoWuzBH1H5L1E5ScKJyrMkXJGEE5WTJLxKZYOharGharGharGhajHzg/o4lVcl4QqVkyTUPw1Viw1Viw1Viw1Viw1Viz24mcpJEp6pnCThHVRelYR3UHlVEk5UPk3lJAlXqJwk4ZnKSRLuMlQtNlQtNlQtNlQtNlQtZn7wB1R+KwknKidJeKZykoQTlSuScKJylyTcReUkCVeoPEvCpw1Viw1Viw1Viw1Viw1Vi5kffDmVK5JwovIsCXdSeVUS3kHlLkk4UbkiCc9UTpJwl6FqsaFqsaFqsaFqsaFqMfODP6DyLAlXqFyRhGcqfyEJz1ROknCicpKEK1Q+LQnfYKhabKhabKhabKhabKha7MG/gMoVSThReZaEE5WTJJyonCTht1SuULkiCb+lcoXKsyR82lC12FC12FC12FC12IN/gSRcoXKShN9SOUnCpyXhHVSeJeFE5SQJv6VykoS7DFWLDVWLDVWLDVWLDVWLmR/cSOUuSThReVUSTlROknCFykkS7qJykoQTlbsk4ZsNVYsNVYsNVYsNVYsNVYs9uFkSXqVykoR3SMIzlXdQOUnCq1ROknCicpKEK5LwWyonKidJ+AZD1WJD1WJD1WJD1WJD1WLmBzdS+S9JwhUqd0nCicq3SMKJyquScJeharGharGharGharGhajHzg/o/Ku+QhBOVT0vCb6mcJOFE5VVJ+LSharGharGharGharGharEHN1P5Zkn4dkk4UXkHlWdJuFMSvsFQtdhQtdhQtdhQtdiDP5KET1N5VRKuUDlRuUsSTlSuSMJvqZwk4ZsNVYsNVYsNVYsNVYsNVYs9+CIq75CEu6icJOEKlVepnCThCpW7JOFE5SQJz1ROknCXoWqxoWqxoWqxoWqxoWqxB/UWKidJOEnCM5U7JeFE5VkSTlTukoRPG6oWG6oWG6oWG6oWG6oWe1BHKidJOFE5Ufm0JJyonCThmcqdVF6VhLsMVYsNVYsNVYsNVYsNVYs9+CJJ+BZJuFMSnqmcJOFE5YoknKg8S8KdkvBM5dOGqsWGqsWGqsWGqsUe/BGVb6ZyRRJOVF6VhBOVK5JwovIqlZMknKhcofINhqrFhqrFhqrFhqrFhqrFzA+qlhqqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFvsf3Rmoig6eEsIAAAAASUVORK5CYII=","base64");

async function run(width, { failEntry = false, failPay = false, entryFirst = false, manual = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 900 }, isMobile: width < 500, hasTouch: width < 500 });
  const page = await context.newPage(); page.setDefaultTimeout(16000); await page.clock.install();
  const sessions = [make(b, "DEMO-B02")], writes = [], uploads = [], ocr = [], errors = [], unexpected = [];
  const entryHold = deferred(), payHold = deferred(), oldOcr = deferred(), lotOcr = deferred(), reloadHold = deferred();
  let holdReload = false;
  let holdOcr = null, imageSerial = 0;
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      configurable: true, value: () => { window.__realCameraAttempt = true; return Promise.reject(new DOMException("Synthetic denied", "NotAllowedError")); },
    });
    // Capture only synthetic JPEG object URLs at the browser boundary; avoid CSP-blocked blob fetch.
    window.__syntheticJpegs = new Map();
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = blob => { const url = create(blob); if (blob instanceof Blob && blob.type === "image/jpeg") window.__syntheticJpegs.set(url, blob); return url; };
    URL.revokeObjectURL = url => { window.__syntheticJpegs.delete(url); return revoke(url); };
  });
  await page.route("**/*", async route => {
    const req = route.request(), u = new URL(req.url()), p = u.pathname, m = req.method();
    if (u.hostname === "fonts.googleapis.com") return route.fulfill({ contentType: "text/css", body: "" });
    if (u.origin !== origin) return route.abort();
    if (p === "/api/alpr") {
      const held = holdOcr; holdOcr = null;
      ocr.push({ image: req.postDataJSON().image, held: Boolean(held) });
      if (held) await held.promise;
      try { return await route.fulfill({ json: { detected: true, plate: "DEMO-B02", confidence: 99, elapsedMs: 1 } }); }
      catch { return; }
    }
    if (!p.startsWith("/api/backend/")) return route.continue();
    let json = [], status = 200;
    if (p.includes("/auth/") && m === "POST") json = { accessToken: "synthetic", userId: operator, fullName: "Synthetic guard",
      roles: [{ role: "GUARD", lotId: lot }, { role: "GUARD", lotId: otherLot }] };
    else if (p.endsWith("/lots") && m === "GET") { if (holdReload) await reloadHold.promise; json = [
      { id: lot, name: "Bãi hai làn", capacity: 50, present: sessions.filter(s => s.status !== "COMPLETED").length, held: 0, operatingMode: "MANUAL", lotType: "PUBLIC" },
      { id: otherLot, name: "Bãi khác", capacity: 30, present: 0, held: 0, operatingMode: "MANUAL", lotType: "PUBLIC" }]; }
    else if (p.endsWith("/sessions") && m === "GET") json = p.includes(otherLot) ? [] : sessions;
    else if (p.endsWith("/sessions/entry") && m === "POST") {
      const body = req.postDataJSON(); writes.push({ kind: "ENTRY", body });
      await entryHold.promise;
      if (failEntry) { status = 409; json = { message: "SYNTH_ENTRY_REJECTED" }; }
      else { json = { ...make(createdId, body.plate), ticketQrCode: "SYNTHETIC-NOT-A-REAL-TICKET" }; sessions.push(json); }
    } else if (p.endsWith("/pay") && m === "POST") {
      writes.push({ kind: "PAY", id: b, body: req.postDataJSON() }); assert(p.includes(b));
      await payHold.promise;
      if (failPay) { status = 422; json = { message: "SYNTH_EXIT_REJECTED" }; }
      else { sessions[0].status = "PAID"; sessions[0].exitQrVerified = true; json = sessions[0]; }
    } else if (p.endsWith("/exit") && m === "POST") {
      writes.push({ kind: "EXIT", id: b, body: req.postDataJSON() }); assert(p.includes(b));
      assert.equal(sessions[0].status,"PAID"); sessions[0].status = "COMPLETED"; json = sessions[0];
    } else if (m === "POST" && /\/evidence\/(ENTRY|EXIT)$/.test(p)) {
      const match = p.match(/\/lots\/([^/]+)\/sessions\/([^/]+)\/evidence\/(ENTRY|EXIT)$/);
      assert(match); const [, uploadedLot, id, direction] = match;
      assert.equal(uploadedLot, lot); assert.equal(req.headers()["content-type"], "image/jpeg");
      const bytes = req.postDataBuffer(); assert(bytes?.length > 10 && bytes.length <= 512*1024);
      const row = sessions.find(s => s.id === id);
      assert.equal(row?.status, direction === "ENTRY" ? "ACTIVE" : "COMPLETED");
      uploads.push({ id, direction, bytes, key: req.headers()["idempotency-key"] });
      json = { imageId: "44000000-0000-4000-8000-" + String(++imageSerial).padStart(12, "0"), direction,
        capturedAt: "2026-12-30T10:00:00Z", deleteAfter: "2027-01-29T10:00:00Z", status: "READY" }; status = 201;
    } else if (p.endsWith("/workspace")) json = {lotId:p.split("/").at(-2), operatingMode:"AUTOMATED", configVersion:1,actorRoles:["GUARD"],enabledCapabilities:["MANUAL_ENTRY","QR_SCAN","PHOTO_CAPTURE","ALPR","AUTO_BARRIER"],allowedActions:["GATE_MANUAL_ENTRY","GATE_MANUAL_EXIT","GATE_QR_SCAN"]};
    else if (p.endsWith("/capabilities")) json = { capabilities: [], configVersion: 1 };
    else if (p.endsWith("/devices")) json = { devices: [] };
    else if (p.endsWith("/finance")) json = {};
    else if (m !== "GET" || !/\/(residents|staff|services|support)$/.test(p)) { unexpected.push(m + " " + p); return route.abort(); }
    return route.fulfill({ status, json });
  });
  const entry = page.locator('[data-gate-lane="ENTRY"]'), exit = page.locator('[data-gate-lane="EXIT"]');
  const focusEntry = page.getByRole("button", { name: "Làn Vào (Cấp vé QR)", exact: true });
  const focusExit = page.getByRole("button", { name: "Làn Ra (2 Yếu tố)", exact: true });
  const scanner = page.locator("[data-camera-owner]");
  const entryPlate = entry.getByLabel("Biển số xe vào *");
  const exitPlate = exit.getByLabel("1. Biển số đối chiếu tại cổng ra *");
  const exitQr = exit.getByLabel(/2\. Mã QR SmartPass/);
  const enter = entry.locator("button").filter({ hasText: /Ghi nhận Xe Vào Bãi|Đang ghi nhận/ });
  const pay = exit.getByRole("button", { name: /Bước 1/ }), confirmExit = exit.getByRole("button", { name: /Bước 2/ });
  const draft = lane => lane.getByAltText("Ảnh bằng chứng chưa lưu", { exact: true });
  async function focus(button, dir) { await button.click(); assert.equal(await scanner.count(), 1); assert.equal(await scanner.getAttribute("data-camera-owner"), dir); }
  async function fixture(color) {
    return Buffer.from(await page.evaluate(color => { const c=document.createElement("canvas"); c.width=320;c.height=180;
      const x=c.getContext("2d");x.fillStyle=color;x.fillRect(0,0,320,180);x.fillStyle="#eee";x.fillRect(20,20,50,50);
      return c.toDataURL("image/png").split(",")[1]; }, color), "base64");
  }
  async function draftBytes(lane) {
    const img = draft(lane); await img.waitFor({ state: "attached" });
    return Buffer.from(await img.evaluate(async el => {
      const blob = window.__syntheticJpegs.get(el.src); if (!blob) throw Error("No synthetic evidence JPEG object");
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let s=""; for (const ch of bytes) s+=String.fromCharCode(ch); return btoa(s);
    }), "base64");
  }
  const upload = (buffer) => scanner.locator('input[type=file]').setInputFiles({ name: "geometric-synthetic.png", mimeType: "image/png", buffer });
  async function waitForLength(array, n) { for(let i=0;i<160 && array.length<n;i++)await sleep(50);assert.equal(array.length,n); }
  try {
    await page.goto(origin+"/gate/simulator");
    await page.getByText("Bãi hai làn",{exact:false}).first().waitFor();
    await enter.waitFor(); await page.waitForFunction(()=>[...document.querySelectorAll('[data-gate-lane="ENTRY"] button')].some(b=>b.textContent.includes('Ghi nhận Xe Vào Bãi')&&!b.disabled));
    assert.equal(await entry.isVisible(), true);
    assert.equal(await exit.isVisible(), width>=1024);
    if(width>=1024){const a=await entry.boundingBox(),z=await exit.boundingBox();assert(Math.abs(a.y-z.y)<=2 && z.x>=a.x+a.width);}
    await page.locator('input[type=file]').waitFor({state:"attached"});
    assert.equal(await scanner.count(),1); assert.equal(await page.locator('input[type=file]').count(),1);
    pass(width,"responsive lane panels and single camera owner", { both:width>=1024, camera:await scanner.getAttribute("data-camera-owner") });

    await entryPlate.fill("DEMO-ENTRY");
    await upload(marker); await entry.getByText(/chụp ảnh phương tiện riêng/).first().waitFor(); await sleep(200);
    assert.equal(ocr.length,0); assert.equal(await draft(entry).count(),0); assert.equal(await exitQr.inputValue(),"");
    assert.equal(await entryPlate.inputValue(),"DEMO-ENTRY"); assert.equal(await scanner.getAttribute("data-camera-owner"),"ENTRY");
    pass(width,"entry QR-only image does not OCR, create evidence, set exit QR or switch lane",0);

    holdOcr = oldOcr; await upload(await fixture("#24a349")); await waitForLength(ocr,1); const entryPhoto=await draftBytes(entry);
    await entry.getByRole("button",{name:"Xác nhận ảnh cho DEMOENTRY"}).click();
    await focus(focusExit,"EXIT");
    await exit.getByLabel(/Phiên xe đang trong bãi/).selectOption(b);
    assert.equal(await exitPlate.inputValue(),"DEMO-B02");
    oldOcr.release(); await sleep(350);
    assert.equal(await entryPlate.inputValue(),"DEMO-ENTRY"); assert.deepEqual(await draftBytes(entry),entryPhoto);
    assert.equal(await page.getByRole("button",{name:"Dùng biển số gợi ý"}).count(),0);
    pass(width,"inactive entry draft retained; stale entry OCR cannot update either lane",entryPhoto.length);

    await upload(marker); await exit.getByText(/chụp ảnh phương tiện riêng/).first().waitFor(); await sleep(200);
    assert.equal(ocr.length,1); assert.equal(await draft(exit).count(),0); assert.equal(await exitPlate.inputValue(),"DEMO-B02");
    assert.deepEqual(await draftBytes(entry),entryPhoto);
    await exitQr.fill("SYNTHETIC-B");
    if(manual){await exit.getByRole("checkbox").check();await exit.getByPlaceholder(/Nhập lý do ngoại lệ/).fill("Synthetic reason for audit");}
    await upload(await fixture("#aa266c")); await waitForLength(ocr,2); const exitPhoto=await draftBytes(exit);
    assert.notDeepEqual(exitPhoto,entryPhoto);
    await exit.getByRole("button",{name:"Xác nhận ảnh cho DEMOB02"}).click();
    pass(width,"exit QR and actual distinct vehicle frame isolated from entry evidence",{entryBytes:entryPhoto.length,exitBytes:exitPhoto.length});

    await focus(focusEntry,"ENTRY");
    await enter.click(); await waitForLength(writes,1);
    assert.equal(await enter.isDisabled(),true); assert.equal(await focusExit.isEnabled(),true);
    await focus(focusExit,"EXIT");
    await pay.click(); await waitForLength(writes,2);
    assert.equal(await entry.getAttribute("aria-busy"),"true"); assert.equal(await exit.getAttribute("aria-busy"),"true");
    assert.equal(await pay.isDisabled(),true); assert.equal(await confirmExit.isDisabled(),true);
    assert.equal(await page.getByLabel("Chọn bãi xe trực cổng").isDisabled(),true);
    assert.equal(uploads.length,0);
    assert.deepEqual(writes[0],{kind:"ENTRY",body:{plate:"DEMO-ENTRY",vehicleType:"Xe máy"}});
    assert.deepEqual(writes[1],{kind:"PAY",id:b,body:manual?{exitPlate:"DEMO-B02",manualOverrideReason:"Synthetic reason for audit"}:{exitPlate:"DEMO-B02",qrToken:"SYNTHETIC-B"}});
    pass(width,"two simultaneous held requests, exact separate payloads, same-lane submit disabled",writes.map(w=>w.kind));

    if(entryFirst){
      entryHold.release(); await entry.getByText(failEntry?"SYNTH_ENTRY_REJECTED":/Đã ghi nhận xe DEMO-ENTRY vào bãi thành công/).first().waitFor({state:"attached"});
      assert.equal(await exit.getAttribute("aria-busy"),"true");assert.equal(await pay.isDisabled(),true);
      payHold.release();
    }else{
      if(width===360 && !failPay){
        holdReload=true; payHold.release();
        await focus(focusEntry,"ENTRY");
        await entry.getByText("Đang tải lại dữ liệu bãi. Chờ máy chủ xác nhận trước khi ghi nhận xe mới.",{exact:true}).waitFor();
        assert.equal(await entry.getByText("Bãi chưa cấp quyền ghi nhận xe vào thủ công.",{exact:true}).count(),0);
        assert.equal(await enter.isDisabled(),true);
        assert.deepEqual(await draftBytes(entry),entryPhoto);
        await focus(focusExit,"EXIT");
        assert.deepEqual(await draftBytes(exit),exitPhoto);
        holdReload=false;reloadHold.release();
        pass(width,"same-lot held data reload retains both exact photos and shows loading, not permission denied",true);
      } else payHold.release();
      await exit.getByText(failPay?"SYNTH_EXIT_REJECTED":/Bước 1 hoàn tất.*DEMO-B02/).first().waitFor();
      assert.equal(await entry.getAttribute("aria-busy"),"true");assert.equal(await enter.isDisabled(),true);
      entryHold.release();
    }
    await entry.getByText(failEntry?"SYNTH_ENTRY_REJECTED":/Đã ghi nhận xe DEMO-ENTRY vào bãi thành công/).first().waitFor({state:"attached"});
    await exit.getByText(failPay?"SYNTH_EXIT_REJECTED":/Bước 1 hoàn tất.*DEMO-B02/).first().waitFor();
    assert.equal(await entry.getAttribute("aria-busy"),"false");assert.equal(await exit.getAttribute("aria-busy"),"false");
    assert.equal((await entry.innerText()).includes("Bước 1 hoàn tất"),false);
    assert.equal((await exit.innerText()).includes("Đã ghi nhận xe DEMO-ENTRY"),false);
    if(!failEntry){await waitForLength(uploads,1);assert.equal(uploads[0].id,createdId);assert.equal(uploads[0].direction,"ENTRY");assert.deepEqual(uploads[0].bytes,entryPhoto);}
    else {assert.equal(uploads.length,0);assert.equal(await entry.getByText("KHÓA CẢNH BÁO",{exact:true}).count(),1);}
    assert.deepEqual(await draftBytes(exit),exitPhoto);
    pass(width,"out-of-order success/failure feedback and evidence remain on originating lanes",{entryFirst,failEntry,failPay,uploads:uploads.length});

    if(!failPay){
      await focus(focusExit,"EXIT"); await confirmExit.click();
      await exit.getByText(/Bước 2 hoàn tất.*DEMO-B02/).first().waitFor();
      await waitForLength(uploads,failEntry?1:2);
      const uploaded=uploads.find(x=>x.direction==="EXIT");assert.equal(uploaded.id,b);assert.deepEqual(uploaded.bytes,exitPhoto);
      assert.equal(writes.length,3);assert.equal(writes[2].kind,"EXIT");
      assert.notEqual(uploads.find(x=>x.direction==="ENTRY")?.key,uploaded.key);
      assert.equal(await exit.getByText("ĐANG ĐÓNG",{exact:true}).count(),1);
      pass(width,"only confirmed exit uploads its exact distinct photo and closes its own barrier",uploaded.bytes.length);
    }else{assert.equal(writes.length,2);assert.equal(uploads.filter(x=>x.direction==="EXIT").length,0);}
    await page.clock.fastForward(4100);
    if(!failEntry)assert.equal(await entry.getByText("ĐANG ĐÓNG",{exact:true}).count(),1);

    await focus(focusEntry,"ENTRY"); await entryPlate.fill("DEMO-OLDLOT");
    holdOcr=lotOcr; await upload(await fixture("#224488")); await waitForLength(ocr,3); await draftBytes(entry);
    await page.getByLabel("Chọn bãi xe trực cổng").selectOption(otherLot);
    await page.getByText("Bãi khác",{exact:false}).first().waitFor();
    lotOcr.release(); await sleep(350);
    assert.equal(await entryPlate.inputValue(),"");assert.equal(await exitQr.inputValue(),"");
    assert.equal(await draft(entry).count(),0);assert.equal(await draft(exit).count(),0);
    assert.equal(await entry.getByText("VÉ LƯỢT ĐIỆN TỬ VỪA PHÁT HÀNH",{exact:true}).count(),0);
    assert.equal(await page.getByRole("button",{name:"Dùng biển số gợi ý"}).count(),0);
    assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
    assert.equal(await page.evaluate(()=>Boolean(window.__realCameraAttempt)),false);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true);
    pass(width,"lot change clears both old scopes; no stale OCR/real camera/unexpected writes/overflow",{writes:writes.length});
    if(process.env.DUAL_SCREENSHOTS){fs.mkdirSync(process.env.DUAL_SCREENSHOTS,{recursive:true});await page.screenshot({path:process.env.DUAL_SCREENSHOTS+"/dual-"+width+".png",fullPage:true});}
  } finally {
    for(const x of [entryHold,payHold,oldOcr,lotOcr,reloadHold])x.release();
    await context.close();
  }
}
try {
  await run(360,{entryFirst:false});
  await run(390,{entryFirst:true,failEntry:true,manual:true});
  await run(1024,{entryFirst:false,failPay:true});
  await run(1440,{entryFirst:true});
} finally {
  await browser.close();
  if(process.env.DUAL_RESULTS)fs.writeFileSync(process.env.DUAL_RESULTS,JSON.stringify(observations,null,2));
  console.log("TOTAL",observations.length);
}
