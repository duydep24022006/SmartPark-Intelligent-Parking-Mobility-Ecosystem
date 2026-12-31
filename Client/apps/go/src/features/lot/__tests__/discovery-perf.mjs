// Synthetic production browser benchmark: fixed local GET delay, unrelated bootstrap fixture delay, no live data/location/provider.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
const { chromium }=createRequire(import.meta.url)('playwright');
const origin='http://127.0.0.1:3493', n=Number(process.env.PERF_RUNS||12);
const tile=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a98cAAAAASUVORK5CYII=','base64');
const lots=Array.from({length:100},(_,i)=>({id:`synthetic-${i}`,name:`Bãi Tổng hợp ${String(i).padStart(4,'0')}`,address:`Khu Đường thử ${String(i).padStart(4,'0')}`,lotType:i%2?'OFFICE':'PUBLIC',latitude:20.97+(i%10)*.012,longitude:105.74+Math.floor(i/10)*.012,capacity:20,carCapacity:10,motorbikeCapacity:10,carAvailable:i%11,motorbikeAvailable:(i*3)%11,available:(i%11)+(i*3)%11,present:20-(i%11)-(i*3)%11,held:0,status:'ACTIVE',partnerName:'Synthetic',environment:'OUTDOOR',operatingMode:'MANUAL',uiPreset:'STANDARD',configVersion:1,capabilities:{}}));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));const round=x=>Math.round(x*10)/10;
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:'chrome'})});const records=[];
async function trial(index,refreshDelay){const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),p=await ctx.newPage();p.setDefaultTimeout(15000);
 let base=performance.now();const calls=[],errors=[],mutations=[],external=[];p.on('pageerror',e=>errors.push(e.message));
 p.on('response',r=>{const path=new URL(r.url()).pathname;if(path.endsWith('/public/lots')||path.endsWith('/auth/refresh')){const call=calls.find(x=>x.path===path&&x.end==null);if(call)call.end=performance.now()-base;}});
 await p.route('**/*',async r=>{const q=r.request(),u=new URL(q.url()),path=u.pathname;
  if(u.hostname==='tile.openstreetmap.org')return r.fulfill({contentType:'image/png',body:tile});
  if(u.hostname==='fonts.googleapis.com')return r.fulfill({contentType:'text/css',body:''});
  if(u.origin!==origin){external.push(u.hostname);return r.abort();}
  if(!path.startsWith('/api/'))return r.continue();
  if(path.endsWith('/public/lots')||path.endsWith('/auth/refresh')){const entry={path,start:performance.now()-base,end:null};calls.push(entry);await sleep(path.endsWith('/public/lots')?60:refreshDelay);return r.fulfill({json:path.endsWith('/public/lots')?lots:{accessToken:'synthetic-fixture-only',tokenType:'Bearer',expiresIn:600,userId:'22000000-0000-4000-8000-000000000001',smartId:'synthetic',fullName:'Synthetic',portal:'GO',roles:[{role:'DRIVER',lotId:null}]}});}
  if(q.method()!=='GET'){mutations.push(q.method()+' '+path);return r.abort();}
  if(path.endsWith('/me/dashboard'))return r.fulfill({json:{userId:'22000000-0000-4000-8000-000000000001',smartId:'synthetic',fullName:'Synthetic',email:'',phone:null,wallet:{walletId:null,mainBalance:0,bonusBalance:0,oneTapEnabled:false,creditEnabled:false,creditLimit:0,creditUsed:0,creditStatus:'INACTIVE'},vehicles:[],sessions:[],reservations:[],transactions:[]}});
  if(path.endsWith('/me/passes'))return r.fulfill({json:{myPasses:[],availablePlans:[]}});
  if(path.endsWith('/me/residential'))return r.fulfill({json:{units:[],bills:[]}});
  if(path.endsWith('/me/loyalty'))return r.fulfill({json:{tier:'BASIC',pointsBalance:0,lifetimePoints:0,activePromotions:[]}});
  if(path.endsWith('/me/wallet/limits'))return r.fulfill({json:{walletId:'synthetic',oneTapLimit:0,dailyLimit:0,lowBalanceThreshold:0,oneTapEnabled:false}});
  return r.fulfill({json:[]});
 });
 try{base=performance.now();await p.goto(origin+'/discover',{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>document.querySelector('button[id="discover-lot-synthetic-0"]')!==null);const coldList=performance.now()-base;
  await p.waitForFunction(()=>document.querySelectorAll('.parking-point').length===100);const coldMap=performance.now()-base;
  // Let the unrelated startup response finish before warm navigation to keep samples comparable.
  for(let i=0;i<100&&!calls.some(x=>x.path.endsWith('/auth/refresh')&&x.end!=null);i++)await sleep(10);
  const initialPublic=calls.filter(x=>x.path.endsWith('/public/lots'));
  const initialRefresh=calls.find(x=>x.path.endsWith('/auth/refresh'));
  const warm=[],search=[];
  for(let k=0;k<3;k++){const nav=p.getByRole('navigation',{name:'Điều hướng SmartPark Go'});await nav.getByRole('link',{name:'Trang chủ'}).click();await p.waitForURL(origin+'/');
   const t=performance.now();await nav.getByRole('link',{name:'Tìm bãi'}).click();await p.waitForURL(origin+'/discover');await p.waitForFunction(()=>document.querySelector('button[id="discover-lot-synthetic-0"]')!==null);const list=performance.now()-t;await p.waitForFunction(()=>document.querySelectorAll('.parking-point').length===100);warm.push({list:round(list),map:round(performance.now()-t)});
   const searchbox=p.getByRole('searchbox');const target=10+k;const before=performance.now();await searchbox.fill('bai tong hop '+String(target).padStart(4,'0'));await p.waitForFunction(id=>document.querySelectorAll('article button[id^="discover-lot-"]').length===1&&document.getElementById(`discover-lot-synthetic-${id}`)!==null,target);const listSearch=performance.now()-before;await p.waitForFunction(()=>document.querySelectorAll('.parking-point').length===1);search.push({list:round(listSearch),map:round(performance.now()-before)});
   await searchbox.fill('');await p.waitForFunction(()=>document.querySelectorAll('.parking-point').length===100&&document.querySelectorAll('article button[id^="discover-lot-"]').length===24);
  }
  const q=initialPublic[0];const row={index,refreshDelay,coldList:round(coldList),coldMap:round(coldMap),publicStart:round(q.start),publicEnd:round(q.end),publicDuration:round(q.end-q.start),afterPublicToList:round(coldList-q.end),refreshEnd:round(initialRefresh.end),listBeforeRefresh:coldList<initialRefresh.end,publicCalls:calls.filter(x=>x.path.endsWith('/public/lots')).length,warm,search,errors,mutations,external:[...new Set(external)],overflow:await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth)};records.push(row);console.log(JSON.stringify(row));
 }catch(e){records.push({index,refreshDelay,error:String(e),errors,mutations});console.log(JSON.stringify(records.at(-1)));}finally{await ctx.close();}}
try{for(let i=0;i<n;i++){await trial(i,60);await trial(i,450);}}finally{await browser.close();}
function stats(a){const x=[...a].sort((a,b)=>a-b);return{n:x.length,p50:round(x[Math.ceil(x.length*.5)-1]),p95:round(x[Math.ceil(x.length*.95)-1])};}
const groups={};for(const delay of [60,450]){const g=records.filter(x=>x.refreshDelay===delay&&!x.error);groups[delay]={coldList:stats(g.map(x=>x.coldList)),coldMap:stats(g.map(x=>x.coldMap)),publicDuration:stats(g.map(x=>x.publicDuration)),afterPublicToList:stats(g.map(x=>x.afterPublicToList)),warmList:stats(g.flatMap(x=>x.warm.map(y=>y.list))),warmMap:stats(g.flatMap(x=>x.warm.map(y=>y.map))),searchList:stats(g.flatMap(x=>x.search.map(y=>y.list))),searchMap:stats(g.flatMap(x=>x.search.map(y=>y.map))),beforeRefresh:g.filter(x=>x.listBeforeRefresh).length,publicCalls:g.map(x=>x.publicCalls),errors:g.flatMap(x=>x.errors),mutations:g.flatMap(x=>x.mutations),overflow:g.map(x=>x.overflow)};}
const result={groups,records};fs.writeFileSync(process.env.REPORT_FILE||'perf.json',JSON.stringify(result,null,2)+'\n');console.log('SUMMARY',JSON.stringify(groups));if(records.some(x=>x.error||x.errors.length||x.mutations.length||x.overflow>0)||records.length!==n*2)process.exitCode=1;
