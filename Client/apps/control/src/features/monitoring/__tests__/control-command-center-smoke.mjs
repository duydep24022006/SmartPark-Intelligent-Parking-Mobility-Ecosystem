// Read-only synthetic Command Center audit, all backend/network calls intercepted.
import assert from 'node:assert/strict';import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const origin=process.env.CONTROL_COMMAND_TEST_URL||'http://127.0.0.1:3483';const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});const results=[];
const A='11000000-0000-4000-8000-000000000001',B='11000000-0000-4000-8000-000000000002',DA='33000000-0000-4000-8000-000000000001',DB='33000000-0000-4000-8000-000000000002',DC='33000000-0000-4000-8000-000000000003';
const flags=['MANUAL_ENTRY','QR_SCAN','PHOTO_CAPTURE','RESIDENT_MANAGEMENT','MONTHLY_PASS','GUEST_PARKING','CASH_PAYMENT','WALLET_PAYMENT','RESERVATION','SHIFT_MANAGEMENT','MULTI_GATE','ALPR','AUTO_BARRIER'];
const names={[A]:'Synthetic same-name lot',[B]:'Synthetic same-name lot'};
const rows=[{id:A,name:names[A],address:'Synthetic',latitude:21.03,longitude:105.82,partnerName:'Synthetic owner',lotType:'HOUSEHOLD',environment:'OUTDOOR',operatingMode:'MANUAL',uiPreset:'LITE',status:'ACTIVE',configVersion:1,capacity:10,present:10,held:0,available:0,motorbikeCapacity:10,motorbikeAvailable:0,carCapacity:0,carAvailable:0,capabilities:Object.fromEntries(flags.map(f=>[f,f==='MANUAL_ENTRY']))},{id:B,name:names[B],address:'Synthetic',latitude:21.04,longitude:105.84,partnerName:'Synthetic owner',lotType:'MINI_APARTMENT',environment:'OUTDOOR',operatingMode:'MANUAL',uiPreset:'STANDARD',status:'PENDING',configVersion:3,capacity:20,present:3,held:2,available:15,motorbikeCapacity:20,motorbikeAvailable:15,carCapacity:0,carAvailable:0,capabilities:Object.fromEntries(flags.map(f=>[f,f==='MANUAL_ENTRY']))}];
const session={id:'44000000-0000-4000-8000-000000000001',lotId:A,lotName:names[A],plate:'SYNTH-PLATE',vehicleType:'MOTORBIKE',customerName:'Synthetic customer',smartId:'SYNTH',entryAt:'2026-12-30T00:00:00Z',paidAt:null,exitAt:null,totalFee:5000,pricingStatus:'LEGACY',status:'ACTIVE',parkingNote:null};
const partners=rows.map(r=>({lotId:r.id,name:r.name,ownerName:'Synthetic owner',lotType:r.lotType,operatingMode:r.operatingMode,status:r.status==='PENDING'?'PENDING_APPROVAL':'ACTIVE',lotsCount:1,monthlyRevenue:0}));
const vehicle={vehicleId:'55000000-0000-4000-8000-000000000001',smartId:'SYNTH',ownerName:'Synthetic customer',plate:'SYNTH-PLATE',vehicleType:'MOTORBIKE',verified:false,status:'PENDING'};
const mkDevice=(id,name,lotId,status,latencyMs,telemetryMode)=>({id,name,lotId,lotName:names[lotId],gateCode:'SYNTH-GATE',connectionType:'IP',status,latencyMs,telemetryMode,pendingCommand:null,lastHeartbeatAt:telemetryMode==='LIVE_HEARTBEAT'?'2026-12-30T00:00:00Z':null,lastSeenAt:'2026-12-30T00:00:00Z'});
const active=mkDevice(DA,'Synthetic active high latency',A,'ACTIVE',4000,'LIVE_HEARTBEAT'),offline=mkDevice(DB,'Synthetic offline B',B,'OFFLINE',null,'NO_HARDWARE_TELEMETRY'),maintenance=mkDevice(DC,'Synthetic maintenance A',A,'MAINTENANCE',2000,'SANDBOX_SIMULATED');
const monitoring=(devices,incidents)=>{const measured=devices.filter(d=>d.latencyMs>0).map(d=>d.latencyMs);return{totalDevices:devices.length,onlineDevices:devices.filter(d=>d.status==='ACTIVE').length,warningDevices:devices.filter(d=>d.status!=='ACTIVE').length,avgLatencySec:measured.length?Math.round(measured.reduce((a,b)=>a+b,0)/measured.length/1000*100)/100:null,openIncidents:incidents,hasLiveHardwareTelemetry:devices.some(d=>d.telemetryMode==='LIVE_HEARTBEAT'),devices};};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function deferred(){let release;const promise=new Promise(r=>{release=r;});return{promise,release};}async function until(fn){for(let n=0;n<160;n++){if(await fn())return;await sleep(50);}throw Error('condition timeout');}
async function run(name,opts,fn){if(process.env.CASE_FILTER&&!name.includes(process.env.CASE_FILTER))return;const ctx=await browser.newContext({viewport:{width:opts.width||1024,height:844}});const p=await ctx.newPage();p.setDefaultTimeout(15000);if(opts.rotate)await p.clock.install({time:new Date('2027-01-01T00:00:00Z')});const state={mode:opts.mode||'mixed',lotMode:opts.lotMode||'ready',failSlices:false,auths:0,actor:'22000000-0000-4000-8000-000000000001',reads:[],writes:[],errors:[],hold:deferred()};p.on('pageerror',e=>state.errors.push(e.message));
 await ctx.route('**/*',async r=>{const q=r.request(),u=new URL(q.url()),path=u.pathname,m=q.method();if(u.hostname==='fonts.googleapis.com')return r.fulfill({contentType:'text/css',body:''});if(u.hostname==='tile.openstreetmap.org')return r.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a98cAAAAASUVORK5CYII=','base64')});if(u.origin!==origin)return r.abort();if(!path.startsWith('/api/'))return r.continue();if(path.endsWith('/auth/refresh')){state.auths++;return r.fulfill({json:{accessToken:'synthetic-'+state.auths,userId:state.actor,roles:[{role:opts.role||'SYS_ADMIN'}],fullName:'Synthetic admin'}});}if(m!=='GET'){state.writes.push(m+' '+path);return r.abort();}
 const key=path.split('/').at(-1);state.reads.push({key,token:q.headers()['authorization']?.replace(/^Bearer /,'')||''});
 if(path.endsWith('/super-admin/lots')){if(typeof state.lotMode==='number')return r.fulfill({status:state.lotMode,json:{message:'Synthetic unavailable'}});return r.fulfill({json:state.lotMode==='empty'?[]:state.lotMode==='onlyA'?[rows[0]]:rows});}
 if(path.endsWith('/super-admin/sessions')||path.endsWith('/super-admin/partners')||path.endsWith('/kyc-vehicles')){if(state.failSlices)return r.fulfill({status:503,json:{message:'Synthetic unavailable'}});return r.fulfill({json:opts.noAlerts?[]:key==='sessions'?[session]:key==='partners'?partners:[vehicle]});}
 if(path.endsWith('/super-admin/monitoring')){if(state.mode==='held'){await state.hold.promise;return r.fulfill({json:monitoring([active],2)});}if(typeof state.mode==='number')return r.fulfill({status:state.mode,json:{message:'Synthetic unavailable'}});return r.fulfill({json:state.mode==='empty'?monitoring([],0):state.mode==='incidentOnly'?monitoring([active],2):state.mode==='newActor'?monitoring([mkDevice(DC,'Synthetic new token device',B,'ACTIVE',1000,'LIVE_HEARTBEAT')],0):monitoring([active,offline,maintenance],3)});}
 if(path.endsWith('/capabilities')){const row=rows.find(x=>x.id===path.split('/').at(-2));return r.fulfill({json:{lotId:row.id,lotName:row.name,lotStatus:row.status,lotType:row.lotType,environment:row.environment,operatingMode:row.operatingMode,uiPreset:row.uiPreset,configVersion:row.configVersion,capabilities:flags.map(capability=>({capability,enabled:row.capabilities[capability],version:1})),updatedAtUtc:'2026-12-30T00:00:00Z'}});}
 return r.fulfill({json:[]});});
 const card=label=>p.getByText(label,{exact:true}).locator('..');async function bell(){await p.getByRole('button',{name:'Thông báo hệ thống'}).click();return p.getByRole('region',{name:'Danh sách cảnh báo vận hành'});}
 try{const observed=await fn({p,state,card,bell});const result={name,width:opts.width||1024,observed,overflow:await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),errors:state.errors,writes:state.writes};assert.deepEqual(state.errors,[]);assert.deepEqual(state.writes,[]);assert.ok(result.overflow<=1, 'horizontal overflow: '+result.overflow);results.push(result);console.log(JSON.stringify(result));}
 catch(e){results.push({name,error:String(e),errors:state.errors,writes:state.writes});console.log('HARNESS',name,String(e),JSON.stringify({errors:state.errors,writes:state.writes}));}
 finally{state.hold.release();await ctx.close();}}
const deviceHeadings = p => p.locator('main section').last().getByRole('heading',{level:3}).allTextContents();
const monitoringSummary = p => p.getByRole('region',{name:'Giám sát kỹ thuật toàn mạng'});
const listed = async (p, names) => until(async()=>JSON.stringify((await deviceHeadings(p)).sort())===JSON.stringify([...names].sort()));
const noActions = async p => assert.equal(await p.getByRole('button',{name:/Khởi động lại Synthetic|Ping kiểm tra Synthetic|Bảo trì Synthetic/}).count(),0);
const scopeStatus = p => p.getByText('Không hiển thị thiết bị ngoài phạm vi liên kết đã xác nhận.',{exact:false});
try{
 for(const width of [360,390,1024])await run('dashboard mixed, exact same-name lot link, global aggregate '+width,{width},async t=>{
  await t.p.goto(origin+'/');const summary=monitoringSummary(t.p);await summary.waitFor();
  await until(async()=> (await summary.getByText('Thiết bị hoạt động / Tổng',{exact:true}).locator('..').innerText()).includes('1 / 3'));
  assert.match(await summary.getByText('Thiết bị cần chú ý',{exact:true}).locator('..').innerText(),/\n2\n/);
  assert.match(await summary.getByText('Sự cố kỹ thuật đang mở',{exact:true}).locator('..').innerText(),/\n3\nTổng toàn mạng/);
  const bell=await t.bell();
  const warning=bell.getByRole('link',{name:/2 thiết bị cần chú ý/});await warning.waitFor();assert.match(await warning.innerText(),/suy giảm, ngoại tuyến hoặc bảo trì/);
  assert.doesNotMatch(await warning.innerText(),/độ trễ vượt ngưỡng/);
  assert.equal(await warning.getAttribute('href'),'/monitoring?attention=1');
  const inc=bell.getByRole('link',{name:/3 sự cố kỹ thuật đang mở/});assert.match(await inc.innerText(),/tổng toàn mạng; chưa có chi tiết từng sự cố/);
  await bell.getByRole('button',{name:'Đóng'}).click();
  const target=t.p.locator('main a[href="/monitoring?lotId='+B+'"]').filter({visible:true});assert.equal(await target.count(),1);await target.click();
  await t.p.waitForURL('**/monitoring?lotId='+B);
  await t.p.getByText('Bãi đang xem: '+names[B],{exact:true}).waitFor();await listed(t.p,[offline.name]);
  assert.match(await t.card('Sự cố kỹ thuật đang mở').innerText(),/\n3\nTổng toàn mạng/);
  assert.equal(await t.p.getByRole('button',{name:'Khởi động lại '+offline.name}).isEnabled(),true);
  return {warning:2,incidents:3,exactLot:B};});
 await run('incident-only group independent; no invented detail',{mode:'incidentOnly',noAlerts:true},async t=>{
  await t.p.goto(origin+'/');const summary=monitoringSummary(t.p);await until(async()=> (await summary.getByText('Sự cố kỹ thuật đang mở',{exact:true}).locator('..').innerText()).includes('\n2\n'));
  const bell=await t.bell();const inc=bell.getByRole('link',{name:/2 sự cố kỹ thuật đang mở/});await inc.waitFor();
  assert.equal(await bell.getByRole('link').count(),1);assert.match(await inc.innerText(),/chưa có chi tiết từng sự cố/);await inc.click();
  await t.p.waitForURL('**/monitoring');await listed(t.p,[active.name]);assert.match(await t.card('Thiết bị cần chú ý').innerText(),/\n0$/);return{};});
 await run('attention link selects only non-ACTIVE; clear link restores all',{},async t=>{
  await t.p.goto(origin+'/');const bell=await t.bell();const warn=bell.getByRole('link',{name:/2 thiết bị cần chú ý/});await warn.waitFor();await warn.click();await t.p.waitForURL('**/monitoring?attention=1');await listed(t.p,[offline.name,maintenance.name]);
  assert.equal(await t.p.getByRole('button',{name:'Ping kiểm tra '+active.name}).count(),0);
  await t.p.getByRole('link',{name:'Bỏ bộ lọc từ liên kết'}).click();await listed(t.p,[active.name,offline.name,maintenance.name]);return{};});
 await run('exact lot and attention intersection',{},async t=>{await t.p.goto(origin+'/monitoring?lotId='+A+'&attention=1');await listed(t.p,[maintenance.name]);assert.equal(await t.p.getByRole('button',{name:'Khởi động lại '+offline.name}).count(),0);return{};});
 for (const [query,reason] of [['lotId=bad','Liên kết giám sát không hợp lệ.'],['lotId='+A+'&lotId='+B,'Liên kết giám sát không hợp lệ.'],['lotId=','Liên kết giám sát không hợp lệ.'],['attention=1&attention=1','Liên kết giám sát không hợp lệ.'],['attention=2','Liên kết giám sát không hợp lệ.'],['lotId=11000000-0000-4000-8000-000000000099','Chưa xác nhận bãi xe được yêu cầu.']])await run('invalid or unknown exact scope '+query,{},async t=>{await t.p.goto(origin+'/monitoring?'+query);await until(async()=> (await t.card('Thiết bị hoạt động / Tổng').innerText()).includes('1 / 3'));await t.p.getByText(reason,{exact:true}).waitFor();await scopeStatus(t.p).waitFor();await noActions(t.p);assert.deepEqual(await deviceHeadings(t.p),[]);return{};});
 for(const lotMode of [403,503,'empty','onlyA'])await run('unconfirmed exact B scope '+lotMode,{lotMode},async t=>{await t.p.goto(origin+'/monitoring?lotId='+B);await until(async()=> (await t.card('Thiết bị hoạt động / Tổng').innerText()).includes('1 / 3'));await scopeStatus(t.p).waitFor();await noActions(t.p);assert.deepEqual(await deviceHeadings(t.p),[]);return{};});
 await run('valid B no devices distinct from denied',{mode:'incidentOnly'},async t=>{await t.p.goto(origin+'/monitoring?lotId='+B);await t.p.getByText('Không có thiết bị trong phạm vi liên kết đã xác nhận.',{exact:true}).waitFor();assert.equal(await scopeStatus(t.p).count(),0);await noActions(t.p);return{};});
 for(const mode of [403,503,'empty'])await run('dashboard monitoring refresh '+mode,{noAlerts:true},async t=>{
  await t.p.goto(origin+'/');const summary=monitoringSummary(t.p);await until(async()=> (await summary.getByText('Sự cố kỹ thuật đang mở',{exact:true}).locator('..').innerText()).includes('\n3\n'));
  t.state.mode=mode;await t.p.getByRole('button',{name:'Tải lại dữ liệu',exact:true}).click();
  const card=summary.getByText('Sự cố kỹ thuật đang mở',{exact:true}).locator('..');
  await until(async()=> (await card.innerText()).includes(mode==='empty'?'\n0\n':'Chưa có dữ liệu'));
  const bell=await t.bell();assert.equal(await bell.getByRole('link',{name:/thiết bị cần chú ý|sự cố kỹ thuật đang mở/}).count(),0);
  if(mode!=='empty')assert.match(await summary.innerText(),/Không thể xác nhận dữ liệu giám sát/);
  return{};});
 for(const initial of [true,false])await run('held monitoring read is unconfirmed, never stale or zero '+initial,{mode:initial?'held':'mixed',noAlerts:true},async t=>{
  await t.p.goto(origin+'/');const summary=monitoringSummary(t.p);const card=summary.getByText('Sự cố kỹ thuật đang mở',{exact:true}).locator('..');
  if(!initial){await until(async()=> (await card.innerText()).includes('\n3\n'));t.state.mode='held';await t.p.getByRole('button',{name:'Tải lại dữ liệu',exact:true}).click();}
  await summary.getByText('Đang tải dữ liệu giám sát.',{exact:true}).waitFor();assert.match(await card.innerText(),/Chưa có dữ liệu/);
  const bell=await t.bell();assert.equal(await bell.getByRole('link',{name:/thiết bị cần chú ý|sự cố kỹ thuật đang mở/}).count(),0);
  await bell.getByText(/Chưa xác nhận đầy đủ nguồn cảnh báo/).waitFor();t.state.hold.release();
  await until(async()=> (await card.innerText()).includes('\n2\n'));await bell.getByRole('link',{name:/2 sự cố kỹ thuật đang mở/}).waitFor();
  assert.equal(await bell.getByRole('link',{name:/thiết bị cần chú ý/}).count(),0);return{};});
 await run('silent actor change invalidates linked B and prior device under new bearer',{rotate:true},async t=>{
  await t.p.goto(origin+'/monitoring?lotId='+B);await listed(t.p,[offline.name]);
  t.state.actor='22000000-0000-4000-8000-000000000002';t.state.lotMode='onlyA';t.state.mode='newActor';
  const refreshed=t.p.waitForResponse(r=>r.url().includes('/auth/refresh')&&r.status()===200);await t.p.clock.fastForward(8*60*1000+100);await refreshed;
  await until(()=>t.state.reads.some(r=>r.key==='lots'&&r.token==='synthetic-2'));
  await scopeStatus(t.p).waitFor();await noActions(t.p);assert.deepEqual(await deviceHeadings(t.p),[]);return{};});
 await run('accountant exact lot remains read-only',{role:'SYS_ACCOUNTANT'},async t=>{await t.p.goto(origin+'/monitoring?lotId='+B);await listed(t.p,[offline.name]);assert.equal(await t.p.getByRole('button',{name:'Khởi động lại '+offline.name}).isEnabled(),false);return{};});
}finally{await browser.close();}
console.log(JSON.stringify({checks:results.length,pass:results.filter(r=>!r.error).length,red:results.filter(r=>r.error).length}));if(results.some(r=>r.error))process.exitCode=1;
