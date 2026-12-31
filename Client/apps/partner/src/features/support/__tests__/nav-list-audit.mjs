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
  if(app==='partner'&&(p.endsWith('/support')||p.endsWith('/services'))){const items=p.endsWith('/support')?[ticket]:[service];const mode=state.modeTarget&&!p.endsWith(state.modeTarget)?'populated':state.mode;return route.fulfill({status:mode==='error'?503:200,json:mode==='populated'?items:mode==='empty'?[]:{message:'Synthetic unavailable'}});}
  let json=[];
  if(p.endsWith('/me/dashboard'))json={userId:'synthetic',smartId:'synthetic',fullName:'Người tổng hợp',email:'',phone:null,wallet:{walletId:null,mainBalance:0,bonusBalance:0,oneTapEnabled:false,creditEnabled:false,creditLimit:0,creditUsed:0,creditStatus:'INACTIVE'},vehicles:[],sessions:[],reservations:[],transactions:[]};
  else if(p.endsWith('/me/passes'))json={myPasses:[],availablePlans:[]};
  else if(p.endsWith('/me/residential'))json={units:[],bills:[]};
  else if(p.endsWith('/me/loyalty'))json={tier:'BASIC',pointsBalance:0,lifetimePoints:0,activePromotions:[]};
  else if(p.endsWith('/me/wallet/limits'))json={walletId:'synthetic',oneTapLimit:0,dailyLimit:0,lowBalanceThreshold:0,oneTapEnabled:false};
  else if(p.endsWith('/capabilities'))json={lotId,lotName:short?shortLot.name:longLot,lotStatus:'ACTIVE',lotType:'PUBLIC',environment:'OUTDOOR',operatingMode:'MANUAL',uiPreset:'STANDARD',configVersion:1,capabilities:["MANUAL_ENTRY","QR_SCAN","PHOTO_CAPTURE","RESIDENT_MANAGEMENT","MONTHLY_PASS","GUEST_PARKING","CASH_PAYMENT","WALLET_PAYMENT","RESERVATION","SHIFT_MANAGEMENT","MULTI_GATE","ALPR","AUTO_BARRIER"].map(capability=>({capability,enabled:capability==="MANUAL_ENTRY",version:1})),updatedAtUtc:'2026-12-30T00:00:00Z'};
  else if(p.endsWith('/devices'))json={devices:[]};
  else if(p.endsWith('/finance'))json={};
  return route.fulfill({json});
 });
 return {page,ctx,state,close:async()=>{state.hold?.release();await ctx.close();}};
}
async function geometry(p,locator){return await locator.evaluate(e=>{const r=e.getBoundingClientRect();const ancestors=[];for(let n=e.parentElement;n&&n!==document.body;n=n.parentElement){const b=n.getBoundingClientRect(),style=getComputedStyle(n);if(['auto','scroll','hidden','clip'].includes(style.overflowX))ancestors.push({tag:n.tagName,overflowX:style.overflowX,client:n.clientWidth,scroll:n.scrollWidth,left:Math.round(b.left),right:Math.round(b.right)});}return{left:Math.round(r.left),right:Math.round(r.right),width:Math.round(r.width),client:e.clientWidth,scroll:e.scrollWidth,viewport:innerWidth,document:document.documentElement.scrollWidth,ancestors};});}
async function capture(p,name){if(process.env.SCREENSHOT_DIR)await p.screenshot({path:`${process.env.SCREENSHOT_DIR}/${name}.png`,fullPage:false});}
async function waitRequest(s,suffix){for(let i=0;i<60;i++){if(s.requests.some(p=>p.endsWith(suffix)))return true;await sleep(100);}return false;}
async function go(width){const s=await setup('go',width,{holdTarget:'/public/lots'}),p=s.page,scope='go-discover';try{
 await p.goto(urls.go+'/discover',{waitUntil:'domcontentloaded'});await p.getByRole('heading',{name:'Tìm bãi gửi xe'}).waitFor();
 const req=await waitRequest(s.state,'/public/lots');const loading=p.getByText('Đang tải danh sách bãi xe...', {exact:true});check(scope,width,'pending explicitly loading',req&&await loading.isVisible(),req);
 s.state.hold.release();s.state.hold=null;
 const card=p.getByRole('button',{name:longLot,exact:true});await card.waitFor();const pos=await geometry(p,card);check(scope,width,'long title inside viewport',pos.left>=0&&pos.right<=pos.viewport&&pos.document<=pos.viewport,pos);
 const address=p.getByText(new RegExp(longAddress));const ap=await geometry(p,address);check(scope,width,'long address inside viewport',ap.right<=ap.viewport&&ap.scroll<=ap.client+1,ap);
 const nav=p.getByRole('navigation',{name:'Điều hướng SmartPark Go'});await nav.waitFor();check(scope,width,'current nav identifies discover',await nav.getByRole('link',{name:'Tìm bãi'}).getAttribute('aria-current')==='page',true);
 await capture(p,`go-discover-${width}`);
 const search=p.getByRole('searchbox');await search.fill('không khớp bất kỳ bãi nào');await p.getByText('Không tìm thấy bãi xe phù hợp với bộ lọc hiện tại.').waitFor();check(scope,width,'no filter match distinguished',await p.getByText('Không tìm thấy bãi xe phù hợp với bộ lọc hiện tại.').isVisible(),true);
 await p.getByRole('button',{name:'Xóa bộ lọc'}).click();await card.waitFor();check(scope,width,'clear filter restores list',await card.isVisible(),true);
 await nav.getByRole('link',{name:'Trang chủ'}).click();await p.waitForURL(urls.go+'/');check(scope,width,'read-only navigation home',new URL(p.url()).pathname==='/',true);
 await p.goBack();await p.waitForURL(urls.go+'/discover');await card.waitFor();check(scope,width,'back restores route/current',await p.getByRole('link',{name:'Tìm bãi'}).getAttribute('aria-current')==='page',true);
 check(scope,width,'no unexpected mutation/page errors',s.state.mutations.length===0&&s.state.pageerrors.length===0,{mutations:s.state.mutations,errors:s.state.pageerrors});
 }catch(e){check(scope,width,'fixture completed',false,{error:String(e),path:new URL(p.url()).pathname,headings:await p.getByRole('heading').allTextContents()});}finally{await s.close();}}
async function partner(width){const s=await setup('partner',width,{holdTarget:'/support'}),p=s.page,scope='partner-support';try{
 await p.goto(urls.partner+'/support',{waitUntil:'domcontentloaded'});await p.getByRole('heading',{name:/Hỗ trợ đối tác/}).first().waitFor();
 await p.getByText(longLot,{exact:false}).first().waitFor();const req=await waitRequest(s.state,'/support');await sleep(100);
 const empty=p.getByText(/Bãi xe này chưa có phiếu hỗ trợ nào/);const global=await p.getByRole('status').allTextContents();
 check(scope,width,'pending list must not claim empty',req&&!(await empty.isVisible()),{requestSeen:req,emptyMessage:await empty.isVisible(),global});
 await p.getByRole('heading',{name:/Danh sách phiếu hỗ trợ/}).scrollIntoViewIfNeeded();await capture(p,`partner-support-pending-${width}`);s.state.hold.release();s.state.hold=null;
 const subj=p.getByText(subject,{exact:true});await subj.waitFor();const pos=await geometry(p,subj);check(scope,width,'long subject outside viewport not clipped',pos.left>=0&&pos.right<=pos.viewport&&pos.document<=pos.viewport&&pos.scroll<=pos.client+1,pos);
 const sender=p.getByText(/Người gửi: Người dùng tổng hợp tên dài/);const sp=await geometry(p,sender);check(scope,width,'long sender remains readable',sp.right<=sp.viewport&&sp.scroll<=sp.client+1,sp);
 await capture(p,`partner-support-populated-${width}`);
 if(width<1024){const more=p.getByRole('button',{name:'Thêm',exact:true});await more.click();const dialog=p.getByRole('dialog',{name:'Chức năng khác'});await dialog.waitFor();check(scope,width,'more menu current Support',await dialog.getByRole('link',{name:'Hỗ trợ'}).getAttribute('aria-current')==='page',true);await p.keyboard.press('Escape');check(scope,width,'Escape closes menu and returns focus',!(await dialog.isVisible())&&await more.evaluate(e=>e===document.activeElement),true);await more.click();await dialog.getByRole('link',{name:'Dịch vụ & kinh doanh'}).click();}
 else{const nav=p.getByRole('navigation',{name:'Điều hướng SmartPark Partner'});await nav.getByRole('link',{name:/Hỗ trợ/}).waitFor();check(scope,width,'desktop current Support',await nav.getByRole('link',{name:/Hỗ trợ/}).getAttribute('aria-current')==='page',true);await nav.getByRole('link',{name:/Dịch vụ và kinh doanh/}).click();}
 await p.waitForURL(urls.partner+'/services');await p.getByText(serviceName,{exact:true}).waitFor();const table=p.getByRole('table');const tr=await geometry(p,table);check('partner-services',width,'table overflow contained in local scroll region',tr.document<=tr.viewport&&(tr.right<=tr.viewport||tr.ancestors.some(a=>['auto','scroll'].includes(a.overflowX)&&a.right<=tr.viewport)),tr);
 await capture(p,`partner-services-${width}`);await p.goBack();await p.waitForURL(urls.partner+'/support');await subj.waitFor();check(scope,width,'back restores support list',await subj.isVisible(),true);
 check(scope,width,'no unexpected mutation/page errors',s.state.mutations.length===0&&s.state.pageerrors.length===0,{mutations:s.state.mutations,errors:s.state.pageerrors});
 }catch(e){check(scope,width,'fixture completed',false,{error:String(e),path:new URL(p.url()).pathname,headings:await p.getByRole('heading').allTextContents(),requests:s.state.requests.map(x=>x.split('/').at(-1))});}finally{await s.close();}}
async function emptyError(app,target,mode){const width=390,s=await setup(app,width,{short:true}),p=s.page;const scope=`${app}-${target}`;s.state.mode=mode;s.state.modeTarget='/'+target;try{await p.goto(urls[app]+'/'+target,{waitUntil:'domcontentloaded'});if(!await waitRequest(s.state,app==='go'?'/public/lots':'/'+target))throw new Error('target fixture never requested');if(app==='partner')await p.getByRole('status').filter({hasText:mode==='error'?'Dữ liệu chưa tải đầy đủ':'Đã tải dữ liệu'}).waitFor();else await sleep(600);const texts=await p.getByRole('status').allTextContents();const empty=app==='go'?p.getByText('Hiện chưa có bãi xe nào đang hoạt động.',{exact:true}):target==='support'?p.getByText(/Bãi xe này chưa có phiếu hỗ trợ nào/):p.getByText(/Chưa có gói vé tháng hoặc dịch vụ nào/);const err=app==='go'?await p.getByRole('alert').allTextContents():texts;
 check(scope,width,`${mode}: empty message truthful`,mode==='empty'?await empty.isVisible():!(await empty.isVisible()),{empty:await empty.isVisible(),statuses:texts,error:err});
 if(app==='go'&&mode==='error'){check(scope,width,'error has retry and distinct alert',await p.getByRole('button',{name:'Thử lại'}).isVisible()&&err.length>0,err);s.state.mode='populated';await p.getByRole('button',{name:'Thử lại'}).click();await p.getByRole('button',{name:'Bãi mẫu',exact:true}).waitFor();check(scope,width,'retry restores list',true,true);}
 check(scope,width,`${mode}: no unexpected mutation/page errors`,s.state.mutations.length===0&&s.state.pageerrors.length===0,{mutations:s.state.mutations,errors:s.state.pageerrors});if(app==='partner'){const list=target==='support'?p.getByRole('heading',{name:/Danh sách phiếu hỗ trợ/}):p.getByRole('table');await list.scrollIntoViewIfNeeded();}await capture(p,`${scope}-${mode}`);
 }catch(e){check(scope,width,`${mode}: fixture completed`,false,{error:String(e),headings:await p.getByRole('heading').allTextContents()});}finally{await s.close();}}
async function pendingService(width){const s=await setup('partner',width,{short:true,holdTarget:'/services'}),p=s.page,scope='partner-services';try{await p.goto(urls.partner+'/services',{waitUntil:'domcontentloaded'});await p.getByRole('heading',{name:'Dịch vụ, Biểu phí & Kinh doanh'}).waitFor();const req=await waitRequest(s.state,'/services');const empty=p.getByText(/Chưa có gói vé tháng hoặc dịch vụ nào/);check(scope,width,'pending list must not claim empty',req&&!(await empty.isVisible()),{requestSeen:req,empty:await empty.isVisible(),statuses:await p.getByRole('status').allTextContents()});await p.getByRole('table').scrollIntoViewIfNeeded();await capture(p,`partner-services-pending-${width}`);s.state.hold.release();s.state.hold=null;await p.getByText(serviceName,{exact:true}).waitFor();check(scope,width,'populated after delayed response',true,true);check(scope,width,'no unexpected mutation/page errors',s.state.mutations.length===0&&s.state.pageerrors.length===0,{mutations:s.state.mutations,errors:s.state.pageerrors});}catch(e){check(scope,width,'pending fixture completed',false,String(e));}finally{await s.close();}}
try{for(const width of [320,390,768,1440]){await go(width);await partner(width);await pendingService(width);}for(const [app,target] of [['go','discover'],['partner','support'],['partner','services']])for(const mode of ['empty','error'])await emptyError(app,target,mode);}finally{await browser.close();}
fs.writeFileSync(process.env.REPORT_FILE||'results.json',JSON.stringify(records,null,2)+'\n');console.log('TOTAL',records.filter(x=>x.pass).length+'/'+records.length);if(records.some(x=>!x.pass))process.exitCode=1;
