// Read-only synthetic OCR GUI tests. Generated geometric images; all business requests intercepted, no real camera/gate/payment/evidence write.
import {createRequire} from "node:module";import fs from "node:fs";
const {chromium}=createRequire(import.meta.url)("playwright");
const QRCode=createRequire(new URL("../../../../../../packages/ui/package.json",import.meta.url))("qrcode");
const origin="http://127.0.0.1:3401",lot="11000000-0000-4000-8000-000000000001",otherLot="11000000-0000-4000-8000-000000000002",operator="22000000-0000-4000-8000-000000000001";
const a="33000000-0000-4000-8000-000000000001",b="33000000-0000-4000-8000-000000000002";
const make=(id,plate)=>({id,lotId:lot,plate,vehicleType:"MOTORBIKE",customerName:"Khách tổng hợp",smartId:"TEST",entryAt:"2026-12-30T09:00:00Z",totalFee:10000,status:"ACTIVE",ticketQrCode:"",theftLocked:false,requiresSmartPassQr:true,exitQrVerified:false,parkingNote:""});
const result=(plate,confidence=90)=>({detected:true,plate,rawPlate:plate,confidence,elapsedMs:5});
const observations=[],groups=[];let current="";
function check(label,value,observed){observations.push({group:current,label,pass:!!value,observed});console.log(value?"PASS":"RED",current,label,JSON.stringify(observed));}
const pause=()=>{let release;const promise=new Promise(r=>release=r);return{promise,release}};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"})});
async function setup(w,routePath="/gate/simulator",opts={}){
 const ctx=await browser.newContext({viewport:{width:w,height:w<=430?844:900},isMobile:w<=430,hasTouch:w<=430}),page=await ctx.newPage();
 page.setDefaultTimeout(12000);const state={queue:[],calls:[],errors:[],unexpected:[],external:[],holds:[],cameraCalls:0};
 page.on("pageerror",e=>state.errors.push(e.message));
 await page.addInitScript(()=>Object.defineProperty(navigator.mediaDevices,"getUserMedia",{configurable:true,value:()=>{window.__syntheticCameraCalls=(window.__syntheticCameraCalls||0)+1;return Promise.reject(new DOMException("Synthetic denied","NotAllowedError"));}}));
 await page.route("**/*",async r=>{
  const q=r.request(),u=new URL(q.url()),p=u.pathname,m=q.method();if(u.origin!==origin){state.external.push(u.origin);if(u.hostname==="fonts.googleapis.com")return r.fulfill({contentType:"text/css",body:""});return r.abort();}
  if(p==="/api/alpr"){const item=state.queue.shift()||{json:{detected:false,plate:null}};const payload=q.postDataJSON(),raw=payload.image;state.calls.push({kind:"ocr",bytes:raw.length,source:raw,scopeOk:q.headers().authorization==="Bearer synthetic"&&payload.lotId===lot&&payload.role==="GUARD"&&Object.keys(payload).sort().join(",")==="image,lotId,role"&&!q.headers().cookie});if(item.hold){state.holds.push(item.hold);await item.hold.promise;}try{return await r.fulfill({status:item.status||200,json:item.json});}catch{return;}}
  if(!p.startsWith("/api/backend/"))return r.continue();
  if(p.includes("/auth/")&&m==="POST")return r.fulfill({json:{accessToken:"synthetic",userId:operator,fullName:"Nhân viên thử",roles:[{role:"GUARD",lotId:lot},{role:"GUARD",lotId:otherLot}]}});
  if(m!=="GET"){state.unexpected.push(m+" "+p);return r.abort();}
  let json=[];
  if(p.endsWith("/partner/lots")||p.endsWith("/public/lots"))json=[{id:lot,name:"Bãi thử nghiệm",address:"Synthetic",capacity:50,present:2,held:0,operatingMode:"MANUAL",lotType:"PUBLIC"},{id:otherLot,name:"Bãi thử khác",address:"Synthetic",capacity:50,present:0,held:0,operatingMode:"MANUAL",lotType:"PUBLIC"}];
  else if(p.endsWith("/sessions"))json=p.includes(otherLot)?[]:[make(a,"DEMO-A01"),make(b,"DEMO-B02")];
  else if (p.endsWith("/workspace")&&opts.workspaceUnavailable) return r.fulfill({status:503,json:{message:"Synthetic unavailable"}});
  else if (p.endsWith("/workspace")) json = {lotId:p.split("/").at(-2), operatingMode:"AUTOMATED", configVersion:1,actorRoles:["GUARD"],enabledCapabilities:opts.caps??["MANUAL_ENTRY","QR_SCAN","PHOTO_CAPTURE","ALPR","AUTO_BARRIER"],allowedActions:["GATE_MANUAL_ENTRY","GATE_MANUAL_EXIT",...(opts.noQrAction||opts.caps&&!opts.caps.includes("QR_SCAN")?[]:["GATE_QR_SCAN"])]};
    else if(p.endsWith("/capabilities"))json={capabilities:[],configVersion:1};
  else if(p.endsWith("/finance")||p.endsWith("/devices"))json={devices:[]};
  return r.fulfill({json});
 });
 await page.goto(origin+routePath);if(routePath.includes("simulator")){await page.getByText("Bãi thử nghiệm",{exact:false}).first().waitFor();await page.getByRole("heading",{name:"Trạm Điều Khiển Cổng Trực Tiếp"}).waitFor();}else await page.locator("[data-session-row]:visible").filter({hasText:"DEMO-A01"}).first().waitFor();
 const fixture=async(color)=>Buffer.from(await page.evaluate(color=>{const c=document.createElement("canvas");c.width=320;c.height=180;const x=c.getContext("2d");x.fillStyle=color;x.fillRect(0,0,320,180);x.fillStyle="#eee";x.fillRect(30,30,100,60);return c.toDataURL("image/png").split(",")[1];},color),"base64");
 const n=()=>state.calls.filter(x=>x.kind==="ocr").length;
 async function upload(container=page,color="#194267"){const before=n();await container.locator('input[type=file]').setInputFiles({name:"synthetic.png",mimeType:"image/png",buffer:await fixture(color)});for(let i=0;i<100&&n()===before;i++)await sleep(50);if(n()===before)throw Error("OCR mock request not observed");}
 async function settle(){await sleep(350);}
 return {ctx,page,state,fixture,n,upload,settle};
}
const suggest=p=>p.getByText(/Gợi ý OCR — chưa xác nhận/).first();
const accept=p=>p.getByRole("button",{name:"Dùng biển số gợi ý",exact:true});
const preview=p=>p.locator('img[alt="Ảnh nguồn của camera"],img[alt="Ảnh chụp đã khoanh vùng AI ALPR"]');
const draft=p=>p.getByAltText("Ảnh bằng chứng chưa lưu",{exact:true});
async function text(p){return p.locator("body").innerText();}
async function group(w,name,path,fn,opts={}){current=name+" "+w;let t;try{t=await setup(w,path,opts);await fn(t);const p=t.page,d=await p.evaluate(()=>({doc:document.documentElement.scrollWidth-document.documentElement.clientWidth,body:document.body.scrollWidth-document.body.clientWidth,main:document.querySelector("main")?.scrollWidth-document.querySelector("main")?.clientWidth||0}));check("no overflow",Object.values(d).every(x=>x<=1),d);check("every OCR request scoped to current bearer/lot/role without cookie",t.state.calls.every(c=>c.scopeOk),t.state.calls.length);check("no actual camera/other mutations/errors",!t.state.unexpected.length&&!t.state.errors.length&&(await p.evaluate(()=>window.__syntheticCameraCalls||0))===0,{unexpected:t.state.unexpected,errors:t.state.errors,calls:t.n(),external:t.state.external.length});groups.push({name:current,complete:true,calls:t.n()});}catch(e){console.log("HARNESS",current,e.message);groups.push({name:current,complete:false,error:e.message.slice(0,600)});}finally{if(t){for(const h of t.state.holds)h.release();await t.ctx.close()}}}
try{
for(const w of [360,390,1024,1440])await group(w,"single frame/manual suggestion","/gate/simulator",async t=>{
 const p=t.page,input=p.getByLabel("Biển số xe vào *");await input.fill("DEMO-MANUAL");t.state.queue.push({json:result("DEMO-OCR01")});await t.upload();await draft(p).waitFor();await t.settle();
 check("one OCR mock request, source preview equals same captured JPEG",t.n()===1&&await preview(p).getAttribute("src")===t.state.calls[0].source,t.n());
 check("source draft present but OCR does not silently overwrite",await input.inputValue()==="DEMO-MANUAL"&&await draft(p).count()===1,await input.inputValue());
 check("explicit unverified suggestion and confirm control",await suggest(p).count()===1&&await accept(p).count()===1,(await text(p)).includes("DEMO-OCR01"));
 if(await accept(p).count()){const box=await accept(p).boundingBox();check("touch44 and keyboard selectable",box.height>=44&&box.width>=44,box);await accept(p).focus();await accept(p).press("Enter");await t.settle();}else check("touch44 and keyboard selectable",false,null);
 check("deliberate accept fills only input, keeps source draft",await input.inputValue()==="DEMO-OCR01"&&await draft(p).count()===1,await input.inputValue());
 check("evidence still unconfirmed",await p.getByRole("button",{name:/Xác nhận ảnh cho/}).count()===1,true);
 check("raw preview has truthful accessible label",await preview(p).getAttribute("alt")==="Ảnh nguồn của camera",await preview(p).getAttribute("alt"));
 if(w===390&&process.env.ALPR_SCREENSHOTS){fs.mkdirSync(process.env.ALPR_SCREENSHOTS,{recursive:true});await p.screenshot({path:process.env.ALPR_SCREENSHOTS+"/entry-390.png",fullPage:true});}
});
await group(390,"late result after manual edit","/gate/simulator",async t=>{
 const p=t.page,input=p.getByLabel("Biển số xe vào *");await input.fill("DEMO-OLD");const h=pause();t.state.queue.push({json:result("DEMO-STALE"),hold:h});await t.upload();await draft(p).waitFor();
 await input.fill("DEMO-EDITED");h.release();await t.settle();check("late OCR never overwrites manually revised input",await input.inputValue()==="DEMO-EDITED",await input.inputValue());check("stale suggestion hidden and no endless loading",await accept(p).count()===0&&!(await text(p)).includes("đang khoanh vùng"),true);
});
await group(390,"replace and discard frame","/gate/simulator",async t=>{
 const p=t.page,input=p.getByLabel("Biển số xe vào *");await input.fill("DEMO-KEEP");const h=pause();t.state.queue.push({json:result("DEMO-OLD"),hold:h});await t.upload();await draft(p).waitFor();t.state.queue.push({json:result("DEMO-NEXT",12)});await t.upload(p,"#cc6020");await t.settle();h.release();await t.settle();
 check("only latest frame remains source preview",await preview(p).getAttribute("src")===t.state.calls[1].source,t.n());
 check("stale first result never replaces latest suggestion or input",await input.inputValue()==="DEMO-KEEP"&&await suggest(p).count()===1&&(await text(p)).includes("DEMO-NEXT")&&!(await text(p)).includes("DEMO-OLD"),await input.inputValue());
 const h2=pause();t.state.queue.push({json:result("DEMO-DISCARD"),hold:h2});await t.upload(p,"#3355aa");await draft(p).waitFor();await p.getByRole("button",{name:"Xóa",exact:true}).click();h2.release();await t.settle();
 check("discard prevents late result and removes in-memory preview",await preview(p).count()===0&&await draft(p).count()===0&&await accept(p).count()===0&&await input.inputValue()==="DEMO-KEEP",await input.inputValue());
});
await group(390,"scope changed while pending","/gate/simulator",async t=>{
 const p=t.page,input=p.getByLabel("Biển số xe vào *");await input.fill("DEMO-CONTEXT");const h=pause();t.state.queue.push({json:result("DEMO-LATE"),hold:h});await t.upload();await draft(p).waitFor();
 await p.getByRole("button",{name:/Làn Ra/}).click();await p.getByRole("button",{name:/Làn Vào/}).click();await input.waitFor();h.release();await t.settle();
 check("direction switch retains original lane draft but drops stale OCR/preview",await input.inputValue()==="DEMO-CONTEXT"&&await preview(p).count()===0&&await accept(p).count()===0&&await draft(p).count()===1,await input.inputValue());
});
await group(390,"lot switch while OCR pending","/gate/simulator",async t=>{
 const p=t.page,input=p.getByLabel("Biển số xe vào *");await input.fill("DEMO-LOT");const h=pause();t.state.queue.push({json:result("DEMO-OLDLOT"),hold:h});await t.upload();await draft(p).waitFor();
 const selector=p.getByLabel("Chọn bãi xe trực cổng");await selector.selectOption(otherLot);await selector.selectOption(lot);await t.settle();h.release();await t.settle();
 check("previous lot frame cannot modify current input/draft",await input.inputValue()===""&&await preview(p).count()===0&&await draft(p).count()===0&&await accept(p).count()===0,await input.inputValue());
});
await group(390,"timeout fallback and retry","/gate/simulator",async t=>{
 const p=t.page,input=p.getByLabel("Biển số xe vào *");await p.clock.install();await input.fill("DEMO-TIMEOUT");const h=pause();t.state.queue.push({json:result("DEMO-LATE"),hold:h});await t.upload();await p.clock.fastForward(31000);await t.settle();
 check("bounded timeout ends loading and retains input",/quá thời gian chờ/.test(await text(p))&&await input.inputValue()==="DEMO-TIMEOUT"&&await accept(p).count()===0,true);
 h.release();await t.settle();check("timeout late result remains discarded",await input.inputValue()==="DEMO-TIMEOUT"&&await accept(p).count()===0,true);
});
await group(390,"separate QR and vehicle frames","/gate/simulator",async t=>{
 const p=t.page,input=p.getByLabel("Biển số xe vào *");await input.fill("DEMO-QR-FIRST");
 // This fixture encodes harmless text only, not a gate token, account or payment QR.
 const marker=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAMAAAADACAYAAABS3GwHAAAAAklEQVR4AewaftIAAATXSURBVO3BQXIDRxIEwYgy/P/LubwK2weMEQNCqnQ3P6haaqhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKhabKha7MHNVL5ZEk5UTpJwonJFEl6l8g5JOFH5Zkm4y1C12FC12FC12FC12FC12IM/koRPU3lVEk5U3kHlVUk4UTlJwm8l4dNUPm2oWmyoWmyoWmyoWuzBF1F5hyT8lspJEk5UTpLwWyonSfg0lXdIwjcYqhYbqhYbqhYbqhYbqhZ7UEdJOFE5ScKJykkSnqmcJOEKlZMk1D8NVYsNVYsNVYsNVYsNVYs9qEuScKJyhcqrVOoeQ9ViQ9ViQ9ViQ9ViQ9ViD75IEr6FykkSTpJwonKShFepXJGEuyThv2SoWmyoWmyoWmyoWmyoWuzBH1H5L1E5ScKJyrMkXJGEE5WTJLxKZYOharGharGharGhajHzg/o4lVcl4QqVkyTUPw1Viw1Viw1Viw1Viw1Viz24mcpJEp6pnCThHVRelYR3UHlVEk5UPk3lJAlXqJwk4ZnKSRLuMlQtNlQtNlQtNlQtNlQtZn7wB1R+KwknKidJeKZykoQTlSuScKJylyTcReUkCVeoPEvCpw1Viw1Viw1Viw1Viw1Vi5kffDmVK5JwovIsCXdSeVUS3kHlLkk4UbkiCc9UTpJwl6FqsaFqsaFqsaFqsaFqMfODP6DyLAlXqFyRhGcqfyEJz1ROknCicpKEK1Q+LQnfYKhabKhabKhabKhabKha7MG/gMoVSThReZaEE5WTJJyonCTht1SuULkiCb+lcoXKsyR82lC12FC12FC12FC12IN/gSRcoXKShN9SOUnCpyXhHVSeJeFE5SQJv6VykoS7DFWLDVWLDVWLDVWLDVWLmR/cSOUuSThReVUSTlROknCFykkS7qJykoQTlbsk4ZsNVYsNVYsNVYsNVYsNVYs9uFkSXqVykoR3SMIzlXdQOUnCq1ROknCicpKEK5LwWyonKidJ+AZD1WJD1WJD1WJD1WJD1WLmBzdS+S9JwhUqd0nCicq3SMKJyquScJeharGharGharGharGhajHzg/o/Ku+QhBOVT0vCb6mcJOFE5VVJ+LSharGharGharGharGharEHN1P5Zkn4dkk4UXkHlWdJuFMSvsFQtdhQtdhQtdhQtdiDP5KET1N5VRKuUDlRuUsSTlSuSMJvqZwk4ZsNVYsNVYsNVYsNVYsNVYs9+CIq75CEu6icJOEKlVepnCThCpW7JOFE5SQJz1ROknCXoWqxoWqxoWqxoWqxoWqxB/UWKidJOEnCM5U7JeFE5VkSTlTukoRPG6oWG6oWG6oWG6oWG6oWe1BHKidJOFE5Ufm0JJyonCThmcqdVF6VhLsMVYsNVYsNVYsNVYsNVYs9+CJJ+BZJuFMSnqmcJOFE5YoknKg8S8KdkvBM5dOGqsWGqsWGqsWGqsUe/BGVb6ZyRRJOVF6VhBOVK5JwovIqlZMknKhcofINhqrFhqrFhqrFhqrFhqrFzA+qlhqqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFhuqFvsf3Rmoig6eEsIAAAAASUVORK5CYII=","base64");
 await p.locator('input[type=file]').setInputFiles({name:"synthetic-marker.png",mimeType:"image/png",buffer:marker});await t.settle();
 await sleep(350);
 check("recognized QR-only frame does not enter OCR or evidence",t.n()===0&&await draft(p).count()===0&&await preview(p).count()===0&&/chụp ảnh phương tiện riêng/.test(await text(p)),t.n());
 check("manual vehicle input remains unchanged",await input.inputValue()==="DEMO-QR-FIRST",await input.inputValue());
 t.state.queue.push({json:result("DEMO-VEHICLE")});await t.upload(p,"#505a61");await draft(p).waitFor();await t.settle();
 check("separate vehicle frame once, raw preview equals OCR image",t.n()===1&&await preview(p).getAttribute("src")===t.state.calls.at(-1).source&&await accept(p).count()===1,t.n());
});
await group(390,"unreadable upload","/gate/simulator",async t=>{
 const p=t.page,input=p.getByLabel("Biển số xe vào *");await input.fill("DEMO-KEEP");
 await p.locator('input[type=file]').setInputFiles({name:"synthetic-invalid.png",mimeType:"image/png",buffer:Buffer.from("not an image")});await t.settle();
 check("decode error offers manual fallback, no OCR request",/Không thể đọc ảnh/.test(await text(p))&&t.n()===0&&await input.inputValue()==="DEMO-KEEP",t.n());
});
for(const [label,j,status] of [["no detection",{detected:false,plate:null},200],["503",{detected:false,message:"Synthetic unavailable"},503],["invalid confidence",{detected:true,plate:"DEMO-UNCERTAIN",confidence:-1},200]])await group(390,label,"/gate/simulator",async t=>{
 const p=t.page,input=p.getByLabel("Biển số xe vào *");await input.fill("DEMO-KEEP");t.state.queue.push({json:j,status});await t.upload();await t.settle();check("never falsely fills or claims verified",await input.inputValue()==="DEMO-KEEP"&&!(await text(p)).includes("đã tự điền"),await input.inputValue());
 check("source preview retained for manual fallback",await preview(p).count()===1,true);
 if(status===503){check("explicit unavailable",/tạm thời|không kết nối|Synthetic unavailable/i.test(await text(p)),true);t.state.queue.push({json:result("DEMO-RETRY")});await t.upload();await t.settle();check("manual retry offers new suggestion",await accept(p).count()===1&&await input.inputValue()==="DEMO-KEEP",await input.inputValue());}
});
await group(390,"operations different selected record","/operations",async t=>{
 const p=t.page,row=p.locator("[data-session-row]:visible").filter({hasText:"DEMO-A01"}).first();await row.getByRole("button",{name:"Xử lý ra cổng"}).click();
 const dialog=p.getByRole("dialog");await dialog.waitFor();await dialog.getByRole("button",{name:"Mở Camera quét QR / Đọc biển số"}).waitFor();const input=dialog.getByLabel("1. Biển số quét tại cổng ra *");t.state.queue.push({json:result("DEMO-B02")});await t.upload(dialog);await t.settle();
 check("OCR does not select different session",await dialog.getByRole("heading",{name:/Xử lý ra cổng.*DEMO-A01/}).count()===1,await input.inputValue());
 if(await accept(dialog).count()){await accept(dialog).click();await t.settle();}
 check("explicit mismatch does not change selected identity",await dialog.getByRole("heading",{name:/Xử lý ra cổng.*DEMO-A01/}).count()===1&&await input.inputValue()==="DEMO-A01",await input.inputValue());
 t.state.queue.push({json:result("DEMO-A01",95)});await t.upload(dialog,"#446688");await t.settle();if(await accept(dialog).count())await accept(dialog).click();await t.settle();
 check("same selected record keeps current scope and unconfirmed source draft",await input.inputValue()==="DEMO-A01"&&await draft(dialog).count()===1&&await dialog.getByRole("heading",{name:/Xử lý ra cổng.*DEMO-A01/}).count()===1,await input.inputValue());
 await dialog.getByLabel("Phiên xe đang xử lý").selectOption(b);await t.settle();check("deliberate session selection clears prior draft and preview",await draft(dialog).count()===0&&await preview(dialog).count()===0,true);
 await dialog.getByRole("button",{name:"Đóng chi tiết"}).click();await dialog.waitFor({state:"hidden"});
});
for(const [label,caps,photoAllowed] of [["photo without ALPR",["MANUAL_ENTRY","QR_SCAN","PHOTO_CAPTURE"],true],["no photo or ALPR",["MANUAL_ENTRY","QR_SCAN"],false]])await group(390,"Operations "+label,"/operations",async t=>{
 const p=t.page;await p.locator("[data-session-row]:visible").filter({hasText:"DEMO-A01"}).first().getByRole("button",{name:"Xử lý ra cổng"}).click();
 const dialog=p.getByRole("dialog");await dialog.waitFor();await dialog.getByRole("button",{name:"Mở Camera quét QR",exact:true}).waitFor();
 if(photoAllowed)await dialog.getByRole("button",{name:"Chụp ảnh xe",exact:true}).waitFor();
 const qr=await QRCode.toBuffer("SYNTHETIC-QR-NOT-VEHICLE",{type:"png",width:256});
 await dialog.locator('input[type=file]').setInputFiles({name:"synthetic-qr.png",mimeType:"image/png",buffer:qr});await t.settle();await t.settle();
 check("QR-only frame never OCRs or creates evidence when ALPR unavailable",t.n()===0&&await draft(dialog).count()===0&&await accept(dialog).count()===0,t.n());
 if(photoAllowed){
   await dialog.getByRole("button",{name:"Chụp ảnh xe",exact:true}).click();await dialog.getByRole("button",{name:"Mở Camera chụp ảnh xe"}).waitFor();
   const qrInput=dialog.getByPlaceholder("Dán mã SP-QR-... từ SmartPark Go"),before=await qrInput.inputValue();
   await dialog.locator('input[type=file]').setInputFiles({name:"synthetic-qr-only-photo.png",mimeType:"image/png",buffer:qr});
   await dialog.getByText(/Chụp ảnh xe riêng/).waitFor();check("explicit PHOTO rejects decoded QR without evidence, OCR or QR field change",t.n()===0&&await draft(dialog).count()===0&&await accept(dialog).count()===0&&await qrInput.inputValue()===before&&await dialog.getByRole("button",{name:/Xác nhận ảnh cho/}).count()===0,true);
   await dialog.locator('input[type=file]').setInputFiles({name:"synthetic-photo.png",mimeType:"image/png",buffer:await t.fixture("#334455")});await draft(dialog).waitFor();check("explicit photo mode prepares evidence without invoking OCR",t.n()===0&&await draft(dialog).count()===1,t.n());
 }else check("photo mode not offered without verified capability",await dialog.getByRole("button",{name:"Chụp ảnh xe",exact:true}).count()===0,true);
 check("manual plate and existing settlement controls remain available",await dialog.getByLabel("1. Biển số quét tại cổng ra *").isEnabled()&&await dialog.getByRole("button",{name:/Bước 1/}).isEnabled(),true);
}, {caps});
for(const [label,opts,photoAllowed] of [
 ["QR cap and action absent",{caps:["MANUAL_ENTRY"]},false],
 ["QR cap granted but action absent",{caps:["MANUAL_ENTRY","QR_SCAN"],noQrAction:true},false],
 ["workspace authority unavailable",{workspaceUnavailable:true},false],
 ["photo-only no QR cap",{caps:["MANUAL_ENTRY","PHOTO_CAPTURE"]},true],
 ["OCR-capable no QR cap",{caps:["MANUAL_ENTRY","PHOTO_CAPTURE","ALPR"]},true]
])await group(390,"Operations "+label,"/operations",async t=>{
 const p=t.page;await p.locator("[data-session-row]:visible").filter({hasText:"DEMO-A01"}).first().getByRole("button",{name:"Xử lý ra cổng"}).click();
 const d=p.getByRole("dialog");await d.waitFor();await t.settle();await t.settle();
 check("no camera QR action when workspace permission unavailable",await d.getByRole("button",{name:/Mở Camera quét QR/}).count()===0&&await d.getByRole("button",{name:"Quét mã QR",exact:true}).count()===0,true);
 const qrInput=d.getByPlaceholder("Dán mã SP-QR-... từ SmartPark Go");await qrInput.fill("SYNTHETIC-PLATE-MANUAL");
 if(photoAllowed){
   await d.getByRole("button",{name:opts.caps.includes("ALPR")?"Mở Camera đọc biển số":"Mở Camera chụp ảnh xe",exact:true}).waitFor();
   const qr=await QRCode.toBuffer("SYNTHETIC-QR-NOT-VEHICLE",{type:"png",width:256});
   await d.locator('input[type=file]').setInputFiles({name:"synthetic-qr-only.png",mimeType:"image/png",buffer:qr});
   await d.getByText(/Chụp ảnh xe riêng/).waitFor();check("decoded QR rejected without field mutation, evidence or network OCR",t.n()===0&&await qrInput.inputValue()==="SYNTHETIC-PLATE-MANUAL"&&await draft(d).count()===0&&await d.getByRole("button",{name:/Xác nhận ảnh cho/}).count()===0,true);
   if(!opts.caps.includes("ALPR")){await d.locator('input[type=file]').setInputFiles({name:"synthetic-photo.png",mimeType:"image/png",buffer:await t.fixture("#334455")});await draft(d).waitFor();check("photo-only lot can still prepare ordinary photo with no OCR",t.n()===0,true);}
 }else{await d.getByText(/Chưa xác nhận tính năng camera/).waitFor();check("no scanner or file upload with no confirmed camera capability",await d.locator('input[type=file]').count()===0&&t.n()===0,true);}
 check("manual typed QR, plate and settlement remain available",await qrInput.inputValue()==="SYNTHETIC-PLATE-MANUAL"&&await d.getByLabel("1. Biển số quét tại cổng ra *").isEnabled()&&await d.getByRole("button",{name:/Bước 1/}).isEnabled(),true);
},opts);
for(const [label,caps] of [["explicit photo with QR capability",["MANUAL_ENTRY","QR_SCAN","PHOTO_CAPTURE"]],["photo-only no QR capability",["MANUAL_ENTRY","PHOTO_CAPTURE"]],["OCR without QR capability",["MANUAL_ENTRY","PHOTO_CAPTURE","ALPR"]]])await group(390,"G01 "+label,"/gate/simulator",async t=>{
 const p=t.page;const entry=p.getByLabel("Biển số xe vào *");await entry.fill("DEMO-MANUAL");
 if(caps.includes("QR_SCAN"))await p.getByRole("button",{name:"Chụp ảnh xe",exact:true}).click();
 await p.getByRole("button",{name:caps.includes("ALPR")?"Mở Camera đọc biển số":"Mở Camera chụp ảnh xe",exact:true}).waitFor();
 const qr=await QRCode.toBuffer("SYNTHETIC-QR-ONLY",{type:"png",width:256});await p.locator('input[type=file]').setInputFiles({name:"synthetic-qr-only.png",mimeType:"image/png",buffer:qr});
 await p.getByText(/Chụp ảnh xe riêng/).waitFor();check("QR-only frame rejected before evidence/OCR and no manual input change",t.n()===0&&await draft(p).count()===0&&await preview(p).count()===0&&await entry.inputValue()==="DEMO-MANUAL"&&await accept(p).count()===0,true);
 if(!caps.includes("ALPR")){await p.locator('input[type=file]').setInputFiles({name:"synthetic-photo.png",mimeType:"image/png",buffer:await t.fixture("#334455")});await draft(p).waitFor();check("ordinary photo still works with no OCR",t.n()===0,true);}
}, {caps});
}finally{await browser.close();const r={groups,checks:observations.length,pass:observations.filter(x=>x.pass).length,red:observations.filter(x=>!x.pass).length,observations};console.log(JSON.stringify({groups:groups.length,complete:groups.filter(x=>x.complete).length,checks:r.checks,pass:r.pass,red:r.red}));if(process.env.ALPR_RESULTS)fs.writeFileSync(process.env.ALPR_RESULTS,JSON.stringify(r,null,2));if(r.red||groups.some(x=>!x.complete))process.exitCode=1;}
