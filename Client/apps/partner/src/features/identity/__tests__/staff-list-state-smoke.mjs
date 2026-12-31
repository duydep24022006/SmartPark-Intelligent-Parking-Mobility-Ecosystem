// Synthetic staff presentation and mutation receipts. All requests intercepted; no actual employees or live operations.
import {createRequire} from 'node:module';import fs from 'node:fs';
const {chromium}=createRequire(import.meta.url)('playwright');const origin=process.env.STAFF_ORIGIN||'http://127.0.0.1:3462';
const lotA='11000000-0000-4000-8000-000000000001',lotB='11000000-0000-4000-8000-000000000002';
const nameA='Nhân viên mẫu tổng hợp tên dài để kiểm thử hiển thị trên điện thoại',nameB='Nhân viên mẫu tại bãi thứ hai';
const lot=id=>({id,name:id===lotA?'Bãi tổng hợp mẫu A':'Bãi tổng hợp mẫu B',address:'Synthetic',capacity:50,present:0,held:0,operatingMode:'MANUAL',lotType:'PUBLIC'});
const staff=id=>[{roleGrantId:id===lotA?'fixture-staff-a':'fixture-staff-b',userId:id===lotA?'fixture-user-a':'fixture-user-b',smartId:'SYNTHETIC',fullName:id===lotA?nameA:nameB,email:'fixture@example.invalid',phone:'0000000000',role:'GUARD',status:'ACTIVE'}];
const records=[];const check=(width,group,label,pass,observed)=>{records.push({width,group,label,pass:!!pass,observed});console.log(pass?'PASS':'RED',width,group,label,JSON.stringify(observed));};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));const deferred=()=>{let release;const promise=new Promise(r=>release=r);return{promise,release};};
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:'chrome'})});
async function setup(width,mode='populated',twoLots=false,fixtureRole='OWNER'){const ctx=await browser.newContext({viewport:{width,height:844},isMobile:width<=430,hasTouch:width<=430}),p=await ctx.newPage();p.setDefaultTimeout(12000);const state={mode,hold:null,holdLot:null,requests:[],complete:[],unexpected:[],errors:[],mutationMode:null,mutationHold:null,mutations:[],rowStatus:'ACTIVE',created:[],variants:false,badRows:null,actor:'fixture-operator'};p.on('pageerror',e=>state.errors.push(e.message));
 await p.route('**/*',async r=>{const q=r.request(),u=new URL(q.url()),path=u.pathname;if(u.origin!==origin){if(u.hostname==='fonts.googleapis.com')return r.fulfill({contentType:'text/css',body:''});return r.abort();}if(!path.startsWith('/api/'))return r.continue();
 if(path.includes('/auth/')&&q.method()==='POST')return r.fulfill({json:{accessToken:'synthetic-only',tokenType:'Bearer',userId:state.actor,fullName:'Người thử tổng hợp',roles:[{role:fixtureRole,lotId:lotA},...(twoLots?[{role:fixtureRole,lotId:lotB}]:[])]}});

 if(state.mutationMode&&((q.method()==='PATCH'&&path.endsWith('/staff/fixture-staff-a'))||(q.method()==='POST'&&path.endsWith('/staff')))){
  const method=q.method(),body=q.postDataJSON(),mode=state.mutationMode;state.mutations.push({method,path,body});
  if(state.mutationHold)await state.mutationHold.promise;
  if(mode==='503'||mode==='403'||mode==='401')return r.fulfill({status:Number(mode),json:{message:'Synthetic staff update unavailable'}});
  if(mode==='malformed')return r.fulfill({status:200,json:{roleGrantId:'wrong-record',status:'ACTIVE'}});
  if(method==='PATCH'){state.rowStatus=body.status;return r.fulfill({json:{...staff(lotA)[0],status:state.rowStatus}});}
  const created={roleGrantId:'fixture-created',userId:'fixture-created-user',smartId:'SYNTHETIC',fullName:body.fullName,email:body.email.toLowerCase(),phone:body.phone.replace(/[\s.-]/g,''),role:body.role,status:'ACTIVE',mustChangePassword:true};
  state.created=[created];return r.fulfill({json:created});
 }
 if(q.method()!=='GET'){state.unexpected.push(q.method()+' '+path);return r.abort();}
 if(path.endsWith('/staff')){const id=path.includes(lotB)?lotB:lotA;state.requests.push(id);if(state.hold&&(!state.holdLot||state.holdLot===id))await state.hold.promise;const m=state.mode,code=m==='error'?503:m==='forbidden'?403:200;await r.fulfill({status:code,json:state.badRows??(m==='populated'||m==='other-error'?id===lotA?[{...staff(id)[0],status:state.rowStatus},...state.created,...(state.variants?[{...staff(lotA)[0],roleGrantId:'fixture-revoked',fullName:'Synthetic revoked',status:'REVOKED'},{...staff(lotA)[0],roleGrantId:'fixture-unknown',fullName:'Synthetic unknown',status:'UNEXPECTED'},{...staff(lotA)[0],roleGrantId:'fixture-unknown-role',fullName:'Synthetic unknown role',role:'UNEXPECTED'}]:[])]:staff(id):m==='empty'?[]:{message:'Synthetic unavailable'})});state.complete.push(id);return;}
 if(path.endsWith('/partner/lots')||path.endsWith('/public/lots'))return r.fulfill({json:twoLots?[lot(lotA),lot(lotB)]:[lot(lotA)]});
 if(path.endsWith('/capabilities')){const id=path.split('/').at(-2);return r.fulfill({json:{lotId:id,lotName:lot(id).name,lotStatus:'ACTIVE',lotType:'PUBLIC',environment:'OUTDOOR',operatingMode:'MANUAL',uiPreset:'STANDARD',configVersion:1,capabilities:["MANUAL_ENTRY","QR_SCAN","PHOTO_CAPTURE","RESIDENT_MANAGEMENT","MONTHLY_PASS","GUEST_PARKING","CASH_PAYMENT","WALLET_PAYMENT","RESERVATION","SHIFT_MANAGEMENT","MULTI_GATE","ALPR","AUTO_BARRIER"].map(capability=>({capability,enabled:capability==="MANUAL_ENTRY",version:1})),updatedAtUtc:'2026-12-30T00:00:00Z'}});}
 if(path.endsWith('/devices'))return r.fulfill({json:{devices:[]}});
 if(path.endsWith('/finance'))return r.fulfill({json:{}});
 if(path.endsWith('/support')&&state.mode==='other-error')return r.fulfill({status:503,json:{message:'Synthetic other list unavailable'}});
 return r.fulfill({json:[]});});
 return{ctx,p,state,close:async()=>{state.hold?.release();state.mutationHold?.release();await ctx.close();}};}
const label='danh sách nhân sự bãi xe';
const wait=async f=>{for(let i=0;i<100&&!f();i++)await sleep(50);return f();};
const emptyText='Danh sách nhân sự của bãi đã tải và chưa có bản ghi.';
const row=p=>p.getByText(nameA,{exact:true}).filter({visible:true});const loading=p=>p.getByText(`Đang tải ${label}...`,{exact:true});
async function capture(p,name){if(!process.env.SCREENSHOT_DIR)return;await p.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));await sleep(120);await p.screenshot({path:`${process.env.SCREENSHOT_DIR}/${name}.png`});}
async function geometry(p){
 const mobile=p.getByRole('list',{name:'Danh sách nhân sự bãi xe'});
 if(await mobile.isVisible()){
  const g=await mobile.evaluate(e=>{const r=e.getBoundingClientRect(),li=e.querySelector('li'),name=li.querySelector('h3'),action=li.querySelector('button'),nr=name.getBoundingClientRect(),ar=action.getBoundingClientRect(),status=li.innerText.includes('Đang trực');return{mobile:true,tableRight:Math.round(r.right),containerRight:Math.round(r.right),containerScroll:getComputedStyle(e).overflowX,viewport:innerWidth,doc:document.documentElement.scrollWidth,listClient:e.clientWidth,listScroll:e.scrollWidth,nameWidth:Math.round(nr.width),actionLeft:Math.round(ar.left),actionRight:Math.round(ar.right),actionHeight:Math.round(ar.height),status};});
  const action=mobile.getByRole('button').first();await action.focus();g.actionFocused=await action.evaluate(e=>document.activeElement===e);return g;
 }
 return p.getByRole('table').evaluate(e=>{const r=e.getBoundingClientRect(),a=e.parentElement.getBoundingClientRect();return{mobile:false,tableRight:Math.round(r.right),containerRight:Math.round(a.right),containerScroll:getComputedStyle(e.parentElement).overflowX,viewport:innerWidth,doc:document.documentElement.scrollWidth};});
}
async function statusGeometry(loc){if(!(await loc.isVisible()))return {pass:false,observed:'missing'};const g=await loc.evaluate(e=>{const b=e.getBoundingClientRect();return{left:Math.round(b.left),right:Math.round(b.right),client:e.clientWidth,scroll:e.scrollWidth,viewport:innerWidth};});return{pass:g.left>=0&&g.right<=g.viewport&&g.scroll<=g.client+1,observed:g};}
function safe(s,width,group){check(width,group,'no unexpected mutation/page error',s.state.errors.length===0&&s.state.unexpected.length===0,{errors:s.state.errors,unexpected:s.state.unexpected});}
async function held(width){const s=await setup(width),p=s.p,group='held';s.state.hold=deferred();try{await p.goto(origin+'/staff',{waitUntil:'domcontentloaded'});const requested=await wait(()=>s.state.requests.length===1);await sleep(100);check(width,group,'own held request shows loading, not empty/rows',requested&&await loading(p).isVisible()&&!(await row(p).isVisible())&&!(await p.getByText(emptyText,{exact:true}).isVisible()),{requested,complete:s.state.complete.length});check(width,group,'loading announced via role status',await p.getByRole('status').filter({hasText:`Đang tải ${label}...`}).isVisible(),await p.getByRole('status').allTextContents());s.state.hold.release();s.state.hold=null;await row(p).waitFor();check(width,group,'populated row, loading gone',await row(p).isVisible()&&!(await loading(p).isVisible()),true);const g=await geometry(p);check(width,group,'responsive list/table contained, no page overflow',g.doc<=g.viewport&&(g.tableRight<=g.viewport||(g.containerRight<=g.viewport&&['auto','scroll'].includes(g.containerScroll))),g);check(width,group,'mobile card readable name/status/action, no sideways scroll; desktop table retained',width<768?g.mobile&&g.listScroll<=g.listClient+1&&g.nameWidth>=180&&g.status&&g.actionLeft>=0&&g.actionRight<=g.viewport&&g.actionHeight>=44&&g.actionFocused:!g.mobile,g);await capture(p,`staff-populated-${width}`);safe(s,width,group);}catch(e){check(width,group,'fixture completed',false,String(e));}finally{await s.close();}}
async function caseState(width,mode){const s=await setup(width,mode),p=s.p,group=mode;try{await p.goto(origin+'/staff',{waitUntil:'domcontentloaded'});if(!await wait(()=>s.state.complete.length===1))throw Error('target request not completed');await p.getByRole('status').filter({hasText:mode==='empty'?'Đã tải dữ liệu':'Dữ liệu chưa tải đầy đủ'}).waitFor();const empty=p.getByText(emptyText,{exact:true});const retry=p.getByRole('button',{name:`Tải lại ${label}`,exact:true});
 if(mode==='empty'){check(width,group,'confirmed empty distinct and announced',await p.getByRole('status').filter({hasText:emptyText}).isVisible(),await p.getByRole('status').allTextContents());check(width,group,'no false loading or stale row',!(await loading(p).isVisible())&&!(await row(p).isVisible()),await loading(p).isVisible());check(width,group,'no error retry in confirmed empty',!(await retry.isVisible()),await retry.count());const g=await statusGeometry(empty);check(width,group,'status text fits without horizontal scroll',g.pass,g.observed);}
 else{const msg=mode==='forbidden'?`Bạn không có quyền xem ${label}.`:`Không thể tải ${label}. Vui lòng thử lại.`;const alert=p.getByRole('alert').filter({hasText:msg});check(width,group,'distinct local accessible error',await alert.isVisible(),await p.getByRole('alert').allTextContents());check(width,group,'no false loading/empty/row',!(await loading(p).isVisible())&&!(await empty.isVisible())&&!(await row(p).isVisible()),await loading(p).isVisible());const g=await statusGeometry(alert);check(width,group,'status text fits without horizontal scroll',g.pass,g.observed);
 if(mode==='forbidden')check(width,group,'no retry in forbidden',!(await retry.isVisible()),await retry.count());
 else{const has=await retry.isVisible(),box=has?await retry.boundingBox():null;check(width,group,'native retry at least44px',has&&box.height>=44,box?.height??null);await capture(p,`staff-${mode}-${width}`);
 if(has){s.state.mode='populated';s.state.hold=deferred();const before=s.state.requests.length;await retry.focus();await p.keyboard.press('Space');await wait(()=>s.state.requests.length>before);check(width,group,'keyboard retry exactly one GET and announces loading',s.state.requests.length===before+1&&await p.getByRole('status').filter({hasText:`Đang tải ${label}...`}).isVisible(),s.state.requests.length-before);check(width,group,'no empty or stale row during retry',!(await empty.isVisible())&&!(await row(p).isVisible()),true);s.state.hold.release();s.state.hold=null;await row(p).waitFor();check(width,group,'retry restores populated; error removed',await row(p).isVisible()&&!(await alert.isVisible()),true);}
 else{check(width,group,'keyboard retry exactly one GET and announces loading',false,'missing retry');check(width,group,'no empty or stale row during retry',false,'missing retry');check(width,group,'retry restores populated; error removed',false,'missing retry');}}
 }if(mode==='empty'||mode==='forbidden')await capture(p,`staff-${mode}-${width}`);safe(s,width,group);
 }catch(e){check(width,group,'fixture completed',false,{error:String(e),requests:s.state.requests.length,complete:s.state.complete.length,status:await p.getByRole('status').allTextContents()});}finally{await s.close();}}
async function switchLot(width){const s=await setup(width,'populated',true),p=s.p,group='switch-lot';try{await p.goto(origin+'/staff',{waitUntil:'domcontentloaded'});await row(p).waitFor();const select=p.getByRole('combobox',{name:'Chọn bãi xe đang quản lý'});await select.waitFor();s.state.hold=deferred();s.state.holdLot=lotB;await select.selectOption(lotB);await wait(()=>s.state.requests.includes(lotB));check(width,group,'pending new lot announces loading and hides old/current rows',await p.getByRole('status').filter({hasText:`Đang tải ${label}...`}).isVisible()&&!(await row(p).isVisible())&&!(await p.getByText(nameB,{exact:true}).filter({visible:true}).isVisible()),{old:await row(p).isVisible()});s.state.hold.release();s.state.hold=null;await p.getByText(nameB,{exact:true}).filter({visible:true}).waitFor();check(width,group,'only new lot row',!(await row(p).isVisible()),true);await select.selectOption(lotA);await row(p).waitFor();check(width,group,'return lot only original row',!(await p.getByText(nameB,{exact:true}).filter({visible:true}).isVisible()),true);safe(s,width,group);}catch(e){check(width,group,'fixture completed',false,String(e));}finally{await s.close();}}
async function otherError(){const width=390,s=await setup(width,'other-error'),p=s.p;try{await p.goto(origin+'/staff',{waitUntil:'domcontentloaded'});await row(p).waitFor();await p.getByRole('status').filter({hasText:'Dữ liệu chưa tải đầy đủ'}).waitFor();check(width,'other-error','unrelated list error does not hide loaded staff',await row(p).isVisible(),true);safe(s,width,'other-error');}catch(e){check(width,'other-error','fixture completed',false,String(e));}finally{await s.close();}}

const visibleStaffItem=(p,name)=>p.locator('li:visible,tr:visible').filter({hasText:name}).first();
const activeText=/\u0110ang tr\u1ef1c/, suspendText=/T\u1ea1m kh\u00f3a/, reopenText=/M\u1edf l\u1ea1i/;
const uncertainText=/Ch\u01b0a x\u00e1c nh\u1eadn k\u1ebft qu\u1ea3/;
async function statusMutation(width,mode){
 const s=await setup(width),p=s.p,group=`mutation-${mode}`;
 try{
  await p.goto(origin+'/staff',{waitUntil:'domcontentloaded'});await row(p).waitFor();
  const item=visibleStaffItem(p,nameA),action=item.getByRole('button');
  s.state.mutationMode=mode;s.state.mutationHold=deferred();
  await action.click();await wait(()=>s.state.mutations.length===1);
  check(width,group,'while PATCH held status stays server-active and action disabled',activeText.test(await item.innerText())&&await action.isDisabled(),await item.innerText());
  await action.dispatchEvent('click');await sleep(100);
  check(width,group,'one PATCH only despite duplicate action',s.state.mutations.length===1&&s.state.mutations[0].body.status==='SUSPENDED',s.state.mutations);
  s.state.mutationHold.release();s.state.mutationHold=null;
  const next=s.state.requests.length;
  if(mode==='success'){
   await p.getByText(/\u0110\u00e3 t\u1ea1m ng\u1eebng nh\u00e2n s\u1ef1/).waitFor();
   await item.getByRole('button',{name:reopenText}).waitFor();
   check(width,group,'only confirmed server receipt + authoritative refreshed row displays suspended',!activeText.test(await item.innerText())&&await item.getByRole('button',{name:reopenText}).isEnabled()&&s.state.rowStatus==='SUSPENDED',await item.innerText());
   await item.getByRole('button',{name:reopenText}).click();
   await p.getByText(/\u0110\u00e3 k\u00edch ho\u1ea1t l\u1ea1i nh\u00e2n s\u1ef1/).waitFor();
   check(width,group,'confirmed reopen restores active from authoritative list',activeText.test(await item.innerText())&&s.state.mutations.length===2&&s.state.mutations[1].body.status==='ACTIVE',await item.innerText());
  }else{
   await p.getByRole('alert').filter({hasText:uncertainText}).waitFor();
   await item.getByRole('button',{name:suspendText}).waitFor();
   check(width,group,'denied/malformed/503 keeps authoritative ACTIVE without false success',activeText.test(await item.innerText())&&await item.getByRole('button',{name:suspendText}).isEnabled()&&s.state.mutations.length===1,await item.innerText());
   check(width,group,'uncertain write reconciles list by GET, no replay',s.state.requests.length>next&&s.state.mutations.length===1,s.state.requests);
  }
  safe(s,width,group);
 }catch(e){check(width,group,'fixture completed',false,String(e));}finally{await s.close();}
}
async function createMutation(width){
 const s=await setup(width),p=s.p,group='create-truth',name='Synthetic Staff Candidate';
 try{
  await p.goto(origin+'/staff',{waitUntil:'domcontentloaded'});await row(p).waitFor();
  const form=p.locator('form').filter({has:p.locator('input[type=email]')}),add=form.locator('button[type=submit]');
  const fields=form.locator('input');
  await fields.nth(0).fill(name);await fields.nth(1).fill('staff-created@example.invalid');await fields.nth(2).fill('0000000001');
  s.state.mutationMode='malformed';await add.click();await p.getByRole('alert').filter({hasText:uncertainText}).waitFor();
  check(width,group,'malformed create never claims success, no local row, preserves inputs',await fields.nth(0).inputValue()===name&&!(await p.getByText(name,{exact:true}).filter({visible:true}).isVisible())&&s.state.mutations.length===1,s.state.mutations);
  s.state.mutationMode='success';s.state.mutationHold=deferred();
  await add.click();await wait(()=>s.state.mutations.length===2);
  check(width,group,'create in progress disabled and no fake row',await add.isDisabled()&&!(await p.getByText(name,{exact:true}).filter({visible:true}).isVisible()),s.state.mutations.length);
  s.state.mutationHold.release();s.state.mutationHold=null;
  await p.getByText(/\u0110\u00e3 t\u1ea1o t\u00e0i kho\u1ea3n nh\u00e2n s\u1ef1/).waitFor();
  await p.getByText(name,{exact:true}).filter({visible:true}).waitFor();
  check(width,group,'matching create receipt and refreshed server row, form reset',await fields.nth(0).inputValue()===''&&s.state.created.length===1&&s.state.mutations.length===2,s.state.created.length);
  safe(s,width,group);
 }catch(e){check(width,group,'fixture completed',false,String(e));}finally{await s.close();}
}
async function lateMutation(width){
 const s=await setup(width,'populated',true),p=s.p,group='late-mutation';
 try{
  await p.goto(origin+'/staff',{waitUntil:'domcontentloaded'});await row(p).waitFor();
  s.state.mutationMode='503';s.state.mutationHold=deferred();await visibleStaffItem(p,nameA).getByRole('button').click();
  await wait(()=>s.state.mutations.length===1);
  const select=p.getByRole('combobox',{name:/Ch\u1ecdn b\u00e3i xe \u0111ang qu\u1ea3n l\u00fd/});
  await select.selectOption(lotB);await p.getByText(nameB,{exact:true}).filter({visible:true}).waitFor();
  const before=s.state.requests.filter(id=>id===lotB).length;const response=p.waitForResponse(r=>r.request().method()==='PATCH'&&r.status()===503);
  s.state.mutationHold.release();s.state.mutationHold=null;await response;await sleep(300);
  check(width,group,'late old-lot result cannot alert or reload new lot',!(await p.getByText(uncertainText).isVisible())&&s.state.requests.filter(id=>id===lotB).length===before&&!(await row(p).isVisible()),s.state.requests);
  await select.selectOption(lotA);await row(p).waitFor();
  check(width,group,'return to old lot restores server state with no old notice',activeText.test(await visibleStaffItem(p,nameA).innerText())&&!(await p.getByText(uncertainText).isVisible()),await visibleStaffItem(p,nameA).innerText());
  safe(s,width,group);
 }catch(e){check(width,group,'fixture completed',false,String(e));}finally{await s.close();}
}
async function readOnlyRole(width,role){
 const s=await setup(width,'populated',false,role),p=s.p,group=`role-${role}`;
 try{
  await p.goto(origin+'/staff',{waitUntil:'domcontentloaded'});await row(p).waitFor();
  const add=p.locator('form button[type=submit]'),action=visibleStaffItem(p,nameA).getByRole('button');
  check(width,group,'non-owner sees list but mutation controls disabled',await add.isDisabled()&&await action.isDisabled(),role);
  await action.dispatchEvent('click');await add.dispatchEvent('click');await sleep(100);
  check(width,group,'no mutation even dispatched disabled clicks',s.state.mutations.length===0,s.state.mutations);safe(s,width,group);
 }catch(e){check(width,group,'fixture completed',false,String(e));}finally{await s.close();}
}

async function unrecognizedStatus(width){
 const s=await setup(width),p=s.p,group='status-variants';s.state.variants=true;
 try{
  await p.goto(origin+'/staff',{waitUntil:'domcontentloaded'});await row(p).waitFor();
  const revoked=visibleStaffItem(p,'Synthetic revoked'),unknown=visibleStaffItem(p,'Synthetic unknown'),unknownRole=visibleStaffItem(p,'Synthetic unknown role');
  await revoked.waitFor();await unknown.waitFor();await unknownRole.waitFor();
  check(width,group,'revoked has distinct status, no unsupported reopen action',/\u0110\u00e3 thu h\u1ed3i/.test(await revoked.innerText())&&await revoked.getByRole('button').count()===0,await revoked.innerText());
  check(width,group,'unknown status and role fail closed',/Ch\u01b0a x\u00e1c nh\u1eadn tr\u1ea1ng th\u00e1i/.test(await unknown.innerText())&&await unknown.getByRole('button').count()===0&&/Ch\u01b0a x\u00e1c nh\u1eadn vai tr\u00f2/.test(await unknownRole.innerText())&&await unknownRole.getByRole('button').count()===0,await unknown.innerText());
  safe(s,width,group);
 }catch(e){check(width,group,'fixture completed',false,String(e));}finally{await s.close();}
}

async function offlineReadOnly(width){
 const s=await setup(width),p=s.p,group='offline-read-only';
 try{
  await p.goto(origin+'/staff',{waitUntil:'domcontentloaded'});await row(p).waitFor();
  await p.locator('a[href="/operations"]:visible').first().click();await p.waitForURL(origin+'/operations');
  await p.getByRole('button',{name:/Gi\u1ea3 l\u1eadp m\u1ea5t m\u1ea1ng/}).click();
  await p.goBack();await p.waitForURL(origin+'/staff');await row(p).waitFor();
  await p.getByText(/Ch\u1ec9 xem\. Kh\u00f4ng th\u1ec3 thay \u0111\u1ed5i nh\u00e2n s\u1ef1/).waitFor();
  const add=p.locator('form button[type=submit]'),action=visibleStaffItem(p,nameA).getByRole('button');
  check(width,group,'offline mode exposes read-only notice and disables all writes',await add.isDisabled()&&await action.isDisabled(),await action.isDisabled());
  await action.dispatchEvent('click');await add.dispatchEvent('click');await sleep(100);
  check(width,group,'offline cannot synthesize staff success or send requests',s.state.mutations.length===0&&!(await p.getByText(/\u0110\u00e3 t\u1ea1o t\u00e0i kho\u1ea3n nh\u00e2n s\u1ef1/).isVisible()),s.state.mutations);safe(s,width,group);
 }catch(e){check(width,group,'fixture completed',false,String(e));}finally{await s.close();}
}
async function oldAccountMutation(){
 const width=1024,s=await setup(width),p=s.p,group='late-account';
 try{
  await p.goto(origin+'/staff',{waitUntil:'domcontentloaded'});await row(p).waitFor();
  s.state.mutationMode='503';s.state.mutationHold=deferred();await visibleStaffItem(p,nameA).getByRole('button').click();
  await wait(()=>s.state.mutations.length===1);await p.getByRole('button',{name:/\u0110\u0103ng xu\u1ea5t Partner/}).click();await p.waitForURL(origin+'/login');
  s.state.actor='fixture-next-operator';
  await p.locator('input[autocomplete=username]').fill('synthetic-next@example.invalid');
  await p.locator('input[autocomplete=current-password]').fill(crypto.randomUUID());
  await p.locator('form button[type=submit]').click();await p.waitForURL(origin+'/');
  await p.locator('a[href="/staff"]:visible').first().click();await p.waitForURL(origin+'/staff');await row(p).waitFor();
  const count=s.state.requests.length;
  s.state.mutationHold.release();s.state.mutationHold=null;await sleep(350);
  check(width,group,'late prior-account response cannot change new actor notice or reload scope',!(await p.getByText(uncertainText).isVisible())&&s.state.requests.length===count&&activeText.test(await visibleStaffItem(p,nameA).innerText()),s.state.requests);safe(s,width,group);
 }catch(e){check(width,group,'fixture completed',false,String(e));}finally{await s.close();}
}

const localError=/Kh\u00f4ng th\u1ec3 t\u1ea3i danh s\u00e1ch nh\u00e2n s\u1ef1 b\u00e3i xe/;
async function malformedRows(width,label,rows){
 const s=await setup(width),p=s.p,group=`malformed-${label}`;s.state.badRows=rows;
 try{
  await p.goto(origin+'/staff',{waitUntil:'domcontentloaded'});
  const error=p.getByRole('alert').filter({hasText:localError});await error.waitFor();
  const add=p.locator('form button[type=submit]');
  check(width,group,'malformed identity/list fails closed without rows or enabled create',!(await row(p).isVisible())&&await add.isDisabled()&&await error.isVisible(),await add.isDisabled());
  await add.dispatchEvent('click');check(width,group,'no mutation sent on invalid list',s.state.mutations.length===0,s.state.mutations);
  s.state.badRows=null;await p.getByRole('button',{name:/T\u1ea3i l\u1ea1i danh s\u00e1ch nh\u00e2n s\u1ef1/}).click();await row(p).waitFor();
  check(width,group,'valid retry restores authoritative list and enabled owner action',!(await error.isVisible())&&await visibleStaffItem(p,nameA).getByRole('button').isEnabled(),true);
  safe(s,width,group);
 }catch(e){check(width,group,'fixture completed',false,String(e));}finally{await s.close();}
}
async function unknownOptionalRows(width){
 const s=await setup(width),p=s.p,group='unknown-optional';
 s.state.badRows=[{...staff(lotA)[0],role:'__proto__',email:null,phone:null,status:null},
  {...staff(lotA)[0],roleGrantId:'fixture-toString',userId:'fixture-user-2',fullName:'Synthetic inherited role',role:'toString',status:'UNEXPECTED'},
  {...staff(lotA)[0],roleGrantId:'fixture-optional',userId:'fixture-user-3',fullName:'Synthetic optional phone',phone:null,email:null}];
 try{
  await p.goto(origin+'/staff',{waitUntil:'domcontentloaded'});await row(p).waitFor();
  const proto=visibleStaffItem(p,nameA),inherited=visibleStaffItem(p,'Synthetic inherited role'),optional=visibleStaffItem(p,'Synthetic optional phone');
  await inherited.waitFor();await optional.waitFor();
  const unknownRole=/Ch\u01b0a x\u00e1c nh\u1eadn vai tr\u00f2/;
  check(width,group,'prototype/inherited unknown role renders explicit label and no action',unknownRole.test(await proto.innerText())&&unknownRole.test(await inherited.innerText())&&await proto.getByRole('button').count()===0&&await inherited.getByRole('button').count()===0,await proto.innerText());
  check(width,group,'null contacts/status remain truthful and valid staff with optional contact still actionable',/Ch\u01b0a cung c\u1ea5p/.test(await proto.innerText())&&/Ch\u01b0a x\u00e1c nh\u1eadn tr\u1ea1ng th\u00e1i/.test(await proto.innerText())&&/Ch\u01b0a cung c\u1ea5p/.test(await optional.innerText())&&await optional.getByRole('button').isEnabled(),await optional.innerText());
  safe(s,width,group);
 }catch(e){check(width,group,'fixture completed',false,String(e));}finally{await s.close();}
}
async function malformedAfterReady(width){
 const s=await setup(width),p=s.p,group='malformed-after-ready';
 try{
  await p.goto(origin+'/staff',{waitUntil:'domcontentloaded'});await row(p).waitFor();
  s.state.mutationMode='503';s.state.badRows=[staff(lotA)[0],{...staff(lotA)[0],fullName:'Synthetic duplicate',userId:'other-user'}];
  await visibleStaffItem(p,nameA).getByRole('button').click();await p.getByRole('alert').filter({hasText:localError}).waitFor();
  const add=p.locator('form button[type=submit]');
  check(width,group,'new invalid refresh clears previous valid row and disables all mutations',!(await row(p).isVisible())&&await add.isDisabled()&&s.state.mutations.length===1,s.state.requests);
  await add.dispatchEvent('click');check(width,group,'ambiguous result cannot trigger additional mutation',s.state.mutations.length===1,s.state.mutations);
  s.state.badRows=null;await p.getByRole('button',{name:/T\u1ea3i l\u1ea1i danh s\u00e1ch nh\u00e2n s\u1ef1/}).click();await row(p).waitFor();
  check(width,group,'recovery restores confirmed active staff',activeText.test(await visibleStaffItem(p,nameA).innerText())&&await visibleStaffItem(p,nameA).getByRole('button').isEnabled(),true);
  safe(s,width,group);
 }catch(e){check(width,group,'fixture completed',false,String(e));}finally{await s.close();}
}
try{
 if(!process.argv.includes('--mutation-only')&&!process.argv.includes('--malformed-only')){for(const width of [360,390,430,1024,1440]){await held(width);for(const mode of ['empty','error','forbidden'])await caseState(width,mode);}await caseState(390,'malformed');await switchLot(390);await switchLot(1440);await otherError();}
 if(!process.argv.includes('--malformed-only')){for(const width of [360,1024]){for(const mode of ['503','403','401','malformed','success'])await statusMutation(width,mode);await createMutation(width);await lateMutation(width);await readOnlyRole(width,'MANAGER');await readOnlyRole(width,'GUARD');await unrecognizedStatus(width);await offlineReadOnly(width);}await oldAccountMutation();}
 for(const width of [360,1024]){await unknownOptionalRows(width);for(const [label,rows] of [['null-row',[null]],['duplicate-grant',[staff(lotA)[0],{...staff(lotA)[0],userId:'other-user'}]],['missing-grant',[{...staff(lotA)[0],roleGrantId:''}]],['missing-user',[{...staff(lotA)[0],userId:null}]],['invalid-name',[{...staff(lotA)[0],fullName:{}}]]])await malformedRows(width,label,rows);await malformedAfterReady(width);}
}finally{await browser.close();}
fs.writeFileSync(process.env.REPORT_FILE||'staff.json',JSON.stringify(records,null,2)+'\n');console.log(`TOTAL ${records.filter(x=>x.pass).length}/${records.length}`);if(records.some(x=>!x.pass))process.exitCode=1;
