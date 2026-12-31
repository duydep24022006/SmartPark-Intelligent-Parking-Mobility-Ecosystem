// Read-only synthetic UI QA; no real data, location, device, or business mutations.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const urls={go:'http://127.0.0.1:3463',partner:'http://127.0.0.1:3462'};
const lotId='11000000-0000-4000-8000-000000000001';
const longLot='Bãi tổng hợp khu nhà sinh hoạt cộng đồng tỉnh thử nghiệm có nhiều tên dài dành cho khách vãng lai';
const longAddress='Đường thử nghiệm các khu vực dân cư và trung tâm dịch vụ, phường tổng hợp, thành phố giả lập';
const publicLots=[{id:lotId,name:longLot,address:longAddress,lotType:'PUBLIC',capacity:80,present:13,held:1,available:66,carCapacity:30,carAvailable:25,motorbikeCapacity:50,motorbikeAvailable:41,status:'ACTIVE',partnerName:'Đơn vị tổng hợp',operatingMode:'MANUAL',uiPreset:'STANDARD'}];
const shortLot={...publicLots[0],name:'Bãi mẫu',address:'Đường mẫu'};
const subject='Yêu cầu hỗ trợ tổng hợp về hiển thị thông tin trong danh sách dành cho người sử dụng màn hình nhỏ và có chữ dài';
const ticket={id:'t-1',code:'SUP-TEST-00000001',createdAt:'2026-12-30T09:00:00Z',requesterName:'Người dùng tổng hợp tên dài nhiều thành phần',subject,status:'IN_PROGRESS',latestMessage:'Thông báo tổng hợp đầy đủ, không phải phiếu thật.',messageCount:2,closedAt:null};
const serviceName='Gói dịch vụ tổng hợp theo tháng dùng để kiểm thử hiển thị một tên tiếng Việt dài trên màn hình điện thoại';
const service={id:'s-1',name:serviceName,vehicleType:'MOTORBIKE',price:150000,validDays:30,active:true};
const records=[];const check=(scope,width,label,pass,observed)=>{records.push({scope,width,label,pass:Boolean(pass),observed});console.log(pass?'PASS':'FINDING',scope,width,label,JSON.stringify(observed));};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));const deferred=()=>{let release;const promise=new Promise(r=>release=r);return{promise,release};};
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:'chrome'})});
async function setup(app,width,{short=false,holdTarget}={}){
 const origin=urls[app],ctx=await browser.newContext({viewport:{width,height:844},isMobile:width<=430,hasTouch:width<=430});const page=await ctx.newPage();page.setDefaultTimeout(10000);
 const state={mode:'populated',modeTarget:null,hold:holdTarget?deferred():null,holdPath:holdTarget,requests:[],mutations:[],pageerrors:[]};
 page.on('pageerror',e=>state.pageerrors.push(e.message));
 await page.route('**/*',async route=>{const req=route.request(),u=new URL(req.url()),p=u.pathname,method=req.method();
  if(u.origin!==origin){if(u.hostname==='fonts.googleapis.com')return route.fulfill({contentType:'text/css',body:''});return route.abort();}
  if(!p.startsWith('/api/'))return route.continue();
  if(p.includes('/auth/')&&method==='POST')return route.fulfill({json:{accessToken:'synthetic-only',tokenType:'Bearer',userId:'22000000-0000-4000-8000-000000000001',fullName:'Người thử tổng hợp',roles:[{role:'OWNER',lotId}]}});
  if(method!=='GET'){state.mutations.push(method+' '+p);return route.abort();}
  state.requests.push(p);
  if(state.hold&&p.endsWith(state.holdPath))await state.hold.promise;
  if(p.endsWith('/public/lots')&&app==='go')return route.fulfill({status:state.mode==='error'?503:200,json:state.mode==='populated'?(short?[shortLot]:publicLots):state.mode==='empty'?[]:{message:'Synthetic unavailable'}});
  if(p.endsWith('/partner/lots')||p.endsWith('/public/lots'))return route.fulfill({json:[short?shortLot:publicLots[0]]});
  if(app==='partner'&&(p.endsWith('/support')||p.endsWith('/services'))){const items=p.endsWith('/support')?[ticket]:[service];const mode=state.modeTarget&&!p.endsWith(state.modeTarget)?'populated':state.mode;return route.fulfill({status:mode==='error'?503:mode==='forbidden'?403:200,json:mode==='populated'?items:mode==='empty'?[]:{message:'Synthetic unavailable'}});}
  let json=[];
  if(p.endsWith('/me/dashboard'))json={userId:'synthetic',smartId:'synthetic',fullName:'Người tổng hợp',email:'',phone:null,wallet:{walletId:null,mainBalance:0,bonusBalance:0,oneTapEnabled:false,creditEnabled:false,creditLimit:0,creditUsed:0,creditStatus:'INACTIVE'},vehicles:[],sessions:[],reservations:[],transactions:[]};
  else if(p.endsWith('/me/passes'))json={myPasses:[],availablePlans:[]};
  else if(p.endsWith('/me/residential'))json={units:[],bills:[]};
  else if(p.endsWith('/me/loyalty'))json={tier:'BASIC',pointsBalance:0,lifetimePoints:0,activePromotions:[]};
  else if(p.endsWith('/me/wallet/limits'))json={walletId:'synthetic',oneTapLimit:0,dailyLimit:0,lowBalanceThreshold:0,oneTapEnabled:false};
  else if(p.endsWith('/capabilities'))json={capabilities:[],configVersion:1};
  else if(p.endsWith('/devices'))json={devices:[]};
  else if(p.endsWith('/finance'))json={};
  return route.fulfill({json});
 });
 return {page,ctx,state,close:async()=>{state.hold?.release();await ctx.close();}};
}
async function capture(p,name){if(process.env.SCREENSHOT_DIR)await p.screenshot({path:`${process.env.SCREENSHOT_DIR}/${name}.png`,fullPage:false});}
async function waitRequest(s,suffix){for(let i=0;i<60;i++){if(s.requests.some(p=>p.endsWith(suffix)))return true;await sleep(100);}return false;}

async function stateCase(target,width,mode){
 const s=await setup('partner',width,{short:true}),p=s.page,scope='partner-'+target,label=target==='support'?'danh sách phiếu hỗ trợ':'danh sách dịch vụ';
 const rowText=target==='support'?subject:serviceName;
 s.state.mode=mode;s.state.modeTarget='/'+target;
 try{
  await p.goto(urls.partner+'/'+target,{waitUntil:'domcontentloaded'});
  if(!await waitRequest(s.state,'/'+target))throw new Error('target fixture never requested');
  await p.getByRole('status').filter({hasText:'Dữ liệu chưa tải đầy đủ'}).waitFor();
  const empty=target==='support'?p.getByText(/Bãi xe này chưa có phiếu hỗ trợ nào/):p.getByText(/Chưa có gói vé tháng hoặc dịch vụ nào/);
  const errorText=mode==='forbidden'?`Bạn không có quyền xem ${label}.`:`Không thể tải ${label}. Vui lòng thử lại.`;
  const alert=p.getByRole('alert').filter({hasText:errorText});
  const retry=p.getByRole('button',{name:`Tải lại ${label}`,exact:true});
  check(scope,width,mode+' distinct local accessible message',await alert.isVisible(),await p.getByRole('alert').allTextContents());
  check(scope,width,mode+' never claims empty or rows',!(await empty.isVisible())&&!(await p.getByText(rowText,{exact:true}).isVisible()),await empty.isVisible());
  if(target==='support'){const heading=await p.getByRole('heading',{name:/Danh sách phiếu hỗ trợ/}).innerText();check(scope,width,mode+' no unconfirmed zero count',!heading.includes('(0)'),heading);}
  if(mode==='forbidden'){check(scope,width,'forbidden does not offer retry',!(await retry.isVisible()),await retry.count());}
  else{const exists=await retry.isVisible();const box=exists?await retry.boundingBox():null;check(scope,width,mode+' native retry >=44px',exists&&box.height>=44,box?.height??null);
   if(exists){
    await p.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));await capture(p,`${target}-${mode}-${width}`);
    const before=s.state.requests.filter(x=>x.endsWith('/'+target)).length;
    s.state.mode='populated';s.state.hold=deferred();s.state.holdPath='/'+target;
    await retry.focus();await p.keyboard.press('Space');
    for(let i=0;i<60&&!s.state.requests.slice().filter(x=>x.endsWith('/'+target)).slice(before).length;i++)await sleep(100);
    const calls=s.state.requests.filter(x=>x.endsWith('/'+target)).length-before;
    const loading=p.getByRole('status').filter({hasText:`Đang tải ${label}...`});
    check(scope,width,'retry keyboard starts one read and shows pending',calls===1&&await loading.isVisible(),{calls,loading:await loading.isVisible()});
    check(scope,width,'retry pending never claims empty or old rows',!(await empty.isVisible())&&!(await p.getByText(rowText,{exact:true}).isVisible()),await empty.isVisible());
    s.state.hold.release();s.state.hold=null;
    await p.getByText(rowText,{exact:true}).waitFor();
    check(scope,width,'retry recovers populated and removes error',!(await alert.isVisible())&&await p.getByText(rowText,{exact:true}).isVisible(),true);
   }else{check(scope,width,'retry keyboard starts one read and shows pending',false,'missing retry');check(scope,width,'retry pending never claims empty or old rows',false,'missing retry');check(scope,width,'retry recovers populated and removes error',false,'missing retry');}
  }
  check(scope,width,'no unexpected mutations/page errors',s.state.mutations.length===0&&s.state.pageerrors.length===0,{mutations:s.state.mutations,errors:s.state.pageerrors});
 }catch(e){check(scope,width,'fixture completed',false,String(e));}finally{await s.close();}
}
async function independent(target,width){const s=await setup('partner',width,{short:true}),p=s.page,other=target==='support'?'services':'support',row=target==='support'?subject:serviceName;try{s.state.mode='error';s.state.modeTarget='/'+other;await p.goto(urls.partner+'/'+target,{waitUntil:'domcontentloaded'});await p.getByText(row,{exact:true}).waitFor();await p.getByRole('status').filter({hasText:'Dữ liệu chưa tải đầy đủ'}).waitFor();check('partner-'+target,width,'other list 503 never suppresses own loaded list',await p.getByText(row,{exact:true}).isVisible(),true);check('partner-'+target,width,'no unexpected mutations/page errors',s.state.mutations.length===0&&s.state.pageerrors.length===0,{mutations:s.state.mutations,errors:s.state.pageerrors});}catch(e){check('partner-'+target,width,'independent fixture completed',false,String(e));}finally{await s.close();}}
try{for(const width of [320,390,768,1440])for(const target of ['support','services']){await stateCase(target,width,'error');await stateCase(target,width,'forbidden');}for(const target of ['support','services']){await stateCase(target,390,'malformed');await independent(target,390);}}finally{await browser.close();}
fs.writeFileSync(process.env.REPORT_FILE||'results.json',JSON.stringify(records,null,2)+'\n');console.log('TOTAL',records.filter(x=>x.pass).length+'/'+records.length);if(records.some(x=>!x.pass))process.exitCode=1;
