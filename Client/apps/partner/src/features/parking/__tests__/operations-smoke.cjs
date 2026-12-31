// Keep this standalone CommonJS runner compatible with NODE_PATH-provisioned Playwright.
/* eslint-disable @typescript-eslint/no-require-imports */
const { chromium } = require('@playwright/test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
/* eslint-enable @typescript-eslint/no-require-imports */
const phase=process.argv[2]||'after';
const configuredBase=process.env.SP17B_BASE_URL||'http://127.0.0.1:3395';
// A mock-only smoke must never open a remote host, credentials or URL subpaths.
if(!/^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?\/?$/i.test(configuredBase)){
  throw new Error('SP17B_BASE_URL must be an http(s) loopback origin without credentials, path, query or fragment.');
}
const baseUrl=new URL(configuredBase).origin;
const folder=process.env.SP17B_EVIDENCE_DIR||path.join(os.tmpdir(),'SP17B-evidence');fs.mkdirSync(folder,{recursive:true});
const lot='11000000-0000-4000-8000-000000000001';
const otherLot='11000000-0000-4000-8000-000000000002';
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}
async function awaitSignal(signal,label){let timer;try{await Promise.race([signal.promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(label+' timed out')),10000);})]);}finally{clearTimeout(timer);}}
const fixture=Array.from({length: 12},(_,i)=>({id:'synthetic-'+i,lotId:lot,plate:i===0?'29A-123.45':`30K-${10000+i}`,customerName:i===0?'Nguyễn Văn An':`Khách thử ${i+1}`,smartId:'SP-SYNTH-'+i,entryAt:'2026-12-30T09:00:00Z',totalFee:10000+i*1000,status:i===1?'PAID':i===2?'COMPLETED':'ACTIVE',ticketQrCode:'TEST-TICKET-'+i,theftLocked:i===3,requiresSmartPassQr:i===0,exitQrVerified:i===1,parkingNote:i===4?'Evidence':null}));
(async()=>{
const browser=await chromium.launch({headless:true});
try{
for(const [width,height] of [[1440,900],[1024,768],[390,844]]){
const page=await browser.newPage({viewport:{width,height}});
await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(baseUrl).origin?route.continue():route.abort());
const sessions=fixture.map(s=>({...s}));const mutations=[];const errors=[];let hiddenId='';let hideAfterPay=false;
const alprStarted=deferred(), releaseAlpr=deferred(), alprSettled=deferred(), payStarted=deferred(), releasePay=deferred();
await page.route('**/api/alpr',async route=>{
  alprStarted.resolve();
  await releaseAlpr.promise;
  try { await route.fulfill({json:{detected:true,plate:'30K-10004',confidence:99,elapsedMs:1}}); } catch { /* cancellation is expected after beginning pay */ } finally { alprSettled.resolve(); }
});
page.on('pageerror',err=>errors.push(err.message));
await page.route('**/api/backend/**',async route=>{
const request=route.request(), url=new URL(request.url()), p=url.pathname, method=request.method();
let data=[];let http=200;
if(p.includes('/auth/'))data={accessToken:'synthetic-test-only',fullName:'Nhân viên thử',userId:'synthetic-user',smartId:'SP-TEST',roles:[{role:'OWNER',lotId:lot},{role:'OWNER',lotId:otherLot}]};
else if(p.endsWith('/partner/lots')||p.endsWith('/public/lots')) data=[{id:lot,name:'Bãi thử nghiệm',address:'Địa chỉ mẫu',capacity:50,present:10,held:0,operatingMode:'MANUAL',lotType:'PUBLIC'},{id:otherLot,name:'Bãi thử thứ hai',address:'Địa chỉ mẫu',capacity:50,present:0,held:0,operatingMode:'MANUAL',lotType:'PUBLIC'}];
else if(p.endsWith('/sessions'))data=p.includes(otherLot)?[]:sessions.filter(s=>s.id!==hiddenId);
else if(p.endsWith('/workspace'))data={lotId:p.split('/').at(-2),operatingMode:'AUTOMATED',configVersion:1,actorRoles:['OWNER'],enabledCapabilities:['MANUAL_ENTRY','QR_SCAN','PHOTO_CAPTURE','ALPR'],allowedActions:['GATE_MANUAL_ENTRY','GATE_MANUAL_EXIT','GATE_QR_SCAN']};
else if(p.endsWith('/capabilities'))data={capabilities:[],configVersion:1};
else if(p.endsWith('/finance')||p.endsWith('/devices'))data={};
else if(method==='POST'&&(/\/(pay|exit)$/).test(p)){const target=sessions.find(s=>p.includes('/'+s.id+'/'));mutations.push({path:p,body:request.postDataJSON()});if(target){if(p.endsWith('/pay')){
  if(mutations.length===1){payStarted.resolve();await releasePay.promise;}
  const body=request.postDataJSON();
  if(body.exitPlate!==target.plate){http=422;data={code:'VALIDATION_ERROR',message:'Biển số không khớp'};}
  else {target.status='PAID';target.exitQrVerified=true;if(hideAfterPay)hiddenId=target.id;}
}else if(target.status==='PAID'){target.status='COMPLETED';}else{http=409;}if(http===200)data=target;}}
await route.fulfill({status:http,contentType:'application/json',body:JSON.stringify(data)});
});
await page.goto(baseUrl+'/operations',{waitUntil:'domcontentloaded',timeout:90000});
await page.locator('[data-session-row]:visible').filter({hasText:'29A-123.45'}).first().waitFor({timeout:60000});
await page.screenshot({path:path.join(folder,`${phase}-${width}.png`)});
const measure=await page.evaluate(()=>{
const section=document.querySelector('[data-session-list]')||document.querySelector('table')?.closest('section');const main=document.querySelector('main');
const rows=[...section.querySelectorAll('[data-session-row],tbody tr')].filter(e=>e.getBoundingClientRect().width>0);
const visible=rows.filter(e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=Math.min(innerHeight,main.getBoundingClientRect().bottom)}).length;
return {listWidth:Math.round(section.getBoundingClientRect().width),mainWidth:Math.round(main.getBoundingClientRect().width),visible,total:rows.length,overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth};
});
console.log(JSON.stringify({phase,width,...measure,errors}));
if(phase==='after'){
assert.equal(measure.total,12);assert.equal(measure.overflow,0);assert.equal(errors.length,0);assert(measure.listWidth/measure.mainWidth>0.82);
const search=page.getByRole('searchbox');await search.fill('29a12345');
assert.equal(await page.locator('[data-session-row]:visible').count(),1);
await search.fill('nguyen van an');assert.equal(await page.locator('[data-session-row]:visible').count(),1);
await search.fill('');await page.getByRole('button',{name:/Đã thu phí/}).click();
assert.equal(await page.locator('[data-session-row]:visible').count(),1);
await page.getByRole('button',{name:/Tất cả/}).click();
const active=page.locator('[data-session-row]:visible').filter({hasText:'29A-123.45'});await active.getByRole('button',{name:/Xử lý ra cổng/}).click();
const dialog=page.getByRole('dialog');await dialog.waitFor();assert.equal(mutations.length,0);assert.equal(await dialog.evaluate(e=>e.scrollWidth-e.clientWidth),0);assert.equal(await dialog.evaluate(()=>document.activeElement?.id),'exit-details-title');
await dialog.getByPlaceholder(/SmartPark Go/).fill('SYNTH-QR');
await dialog.getByRole('button',{name:'Mở Camera quét QR / Đọc biển số'}).waitFor();
// Start a synthetic uploaded-image recognition before pay; release its result while pay is pending.
await dialog.locator('input[type=file]').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=','base64')});
await awaitSignal(alprStarted,'ALPR request');
await dialog.getByRole('button',{name:/Bước 1/}).click();
await awaitSignal(payStarted,'Pay request');
try {
  releaseAlpr.resolve();
  await awaitSignal(alprSettled,'ALPR cancellation/settlement');
  // Starting pay cancels the previous OCR generation; no stale suggestion should render.
  assert.equal(await dialog.getByRole('button',{name:'Dùng biển số gợi ý'}).count(),0);
  assert.equal(await dialog.getByText(/Gợi ý OCR — chưa xác nhận/).count(),0);
  assert.match(await dialog.getByRole('heading',{name:/Xử lý ra cổng/}).innerText(),/29A-123.45/);
  assert.equal(await dialog.getByPlaceholder(/Nhập\/quét lại biển số/).inputValue(),'29A-123.45');
} finally {
  releaseAlpr.resolve();releasePay.resolve();
}
await dialog.getByRole('button',{name:/Bước 2/}).waitFor();await page.waitForFunction(()=>document.querySelector('dialog')?.textContent.includes('Đã thanh toán'));
assert.equal(mutations.length,1);assert(mutations[0].path.endsWith('/pay'));assert.equal(mutations[0].body.exitPlate,'29A-123.45');assert.equal(mutations[0].body.qrToken,'SYNTH-QR');
await page.screenshot({path:path.join(folder,`detail-${width}.png`)});
await dialog.getByRole('button',{name:/Đóng/}).click();await dialog.waitFor({state:'hidden'});
assert.equal(mutations.length,1);
const paid=page.locator('[data-session-row]:visible').filter({hasText:'29A-123.45'});assert.match(await paid.innerText(),/Đã thanh toán/);await paid.getByRole('button',{name:/Xử lý ra cổng/}).click();await dialog.waitFor();assert.equal(await dialog.getByRole('button',{name:/Bước 1/}).count(),0);await dialog.getByRole('button',{name:/Bước 2/}).click();await dialog.waitFor({state:'hidden'});assert.equal(mutations.length,2);assert(mutations[1].path.endsWith('/exit'));assert.match(await paid.innerText(),/Đã ra khỏi bãi/);
// Simulate list refresh where the same ID disappears and later returns (stale backend view).
sessions[0].status='ACTIVE';sessions[0].exitQrVerified=false;
const selector=page.getByRole('combobox',{name:/Chọn bãi xe đang quản lý/});
await selector.selectOption(otherLot);
await page.locator('[data-session-row]:visible').first().waitFor({state:'detached'});
await selector.selectOption(lot);
await paid.waitFor();
assert.equal(await dialog.count(),0,'refreshed row must not auto-open an old dialog');
await paid.getByRole('button',{name:/Xử lý ra cổng/}).click();await dialog.waitFor();
assert.equal(await dialog.getByPlaceholder(/SmartPark Go/).inputValue(),'');
assert.equal(await dialog.getByRole('checkbox').isChecked(),false);
// Wrong plate is submitted as entered and mock contract rejects it without mutating session state.
const plateInput=dialog.getByPlaceholder(/Nhập\/quét lại biển số/);
await plateInput.fill('WRONG-PLATE');await dialog.getByPlaceholder(/SmartPark Go/).fill('WRONG-QR');
await dialog.getByRole('button',{name:/Bước 1/}).click();
await dialog.getByText('Biển số không khớp',{exact:false}).last().waitFor();
assert.equal(sessions[0].status,'ACTIVE');assert.equal(mutations.length,3);
await plateInput.fill('29A-123.45');await dialog.getByRole('checkbox').check();
assert.equal(await dialog.getByPlaceholder(/SmartPark Go/).isDisabled(),true);
await dialog.getByPlaceholder(/Nhập lý do ngoại lệ/).fill('Synthetic reason for audit');
hideAfterPay=true;
await dialog.getByRole('button',{name:/Bước 1/}).click();
await dialog.waitFor({state:'hidden'});
assert.equal(mutations.length,4);
assert.equal(mutations[3].body.manualOverrideReason,'Synthetic reason for audit');
assert.equal('qrToken' in mutations[3].body,false);
assert.equal(sessions[0].status,'PAID'); // no exit was sent
// Also verify disappearing due to an ordinary reload, not already-successful exit.
hiddenId='';hideAfterPay=false;
await selector.selectOption(otherLot);
await page.locator('[data-session-row]:visible').first().waitFor({state:'detached'});
await selector.selectOption(lot);await paid.waitFor();
assert.equal(await dialog.count(),0);
await paid.getByRole('button',{name:/Xử lý ra cổng/}).click();await dialog.waitFor();
assert.equal(await dialog.getByRole('checkbox').isChecked(),false);
assert.equal(await dialog.getByPlaceholder(/Nhập lý do ngoại lệ/).count(),0);
await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
await page.getByRole('button',{name:/Giả lập mất mạng/}).click();
await page.getByRole('button',{name:/Tắt chế độ Ngoại tuyến/}).waitFor();
await page.getByRole('button',{name:/Tắt chế độ Ngoại tuyến/}).click();
const locked=page.locator('[data-session-row]:visible').filter({hasText:'30K-10003'});await locked.getByRole('button',{name:/Xử lý ra cổng/}).click();await dialog.waitFor();assert.match(await dialog.innerText(),/CẤM MỞ CỔNG/);await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});assert.equal(mutations.length,4);
assert.equal(errors.length,0);
}
await page.close();
}
}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
