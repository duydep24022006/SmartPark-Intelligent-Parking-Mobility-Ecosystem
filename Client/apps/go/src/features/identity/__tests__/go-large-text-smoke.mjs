// Actual production browser, all backend and external calls synthetic. No live account, provider or device.
import assert from "node:assert/strict";import{createRequire}from"node:module";import fs from"node:fs";
const {chromium}=createRequire(import.meta.url)("playwright"),origin=process.env.GO_A11Y_URL||"http://127.0.0.1:3563";
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"})});
const user="22000000-0000-4000-8000-000000000001",smart="SP-SYNTH-2027";
const lot={id:"11000000-0000-4000-8000-000000000001",name:"Bãi thử chữ lớn",address:"Dữ liệu giả lập",lotType:"PUBLIC",latitude:20.97,longitude:105.74,capacity:20,carCapacity:10,motorbikeCapacity:10,carAvailable:3,motorbikeAvailable:5,available:8,present:12,held:0,status:"ACTIVE"};
const dashboard={userId:user,smartId:smart,fullName:"Nguyễn Văn Minh",email:"",phone:null,wallet:{walletId:null,mainBalance:0,bonusBalance:0,oneTapEnabled:false,creditEnabled:false,creditLimit:0,creditUsed:0,creditStatus:"INACTIVE"},vehicles:[],sessions:[],reservations:[],transactions:[]};
const notifications=[{id:"33000000-0000-4000-8000-000000000001",type:"SYSTEM",body:"Thông báo giả lập: hãy kiểm tra thông tin trước khi đến bãi.",status:"UNREAD",createdAt:"2027-01-01T00:00:00Z",readAt:null}];
const tile=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a98cAAAAASUVORK5CYII=","base64");
const results=[];const check=(group,name,ok,observed)=>{results.push({group,name,ok:!!ok,observed});console.log(ok?"PASS":"RED",group,name,JSON.stringify(observed??null))};
async function setup(width,blocked=false){const c=await browser.newContext({viewport:{width,height:844},isMobile:width<=430,hasTouch:width<=430}),p=await c.newPage(),errors=[],writes=[];
 p.setDefaultTimeout(10000);await p.addInitScript(()=>Object.defineProperty(navigator.geolocation,"getCurrentPosition",{value:(_ok,fail)=>fail({code:1,message:"Synthetic denied"})}));p.on("pageerror",e=>errors.push(e.message));if(blocked)await p.addInitScript(()=>Object.defineProperty(window,"localStorage",{get(){throw new DOMException("Restricted synthetic storage","SecurityError")}}));
 await p.route("**/*",async r=>{const q=r.request(),u=new URL(q.url()),path=u.pathname;if(u.hostname==="tile.openstreetmap.org")return r.fulfill({contentType:"image/png",body:tile});if(u.hostname==="fonts.googleapis.com")return r.fulfill({contentType:"text/css",body:""});if(u.origin!==origin)return r.abort();if(!path.startsWith("/api/"))return r.continue();
 if(path.endsWith("/auth/refresh"))return r.fulfill({json:{accessToken:"synthetic-only",tokenType:"Bearer",expiresIn:600,userId:user,smartId:smart,fullName:"Nguyễn Văn Minh",portal:"GO",roles:[{role:"DRIVER",lotId:null}]}});
 if(path.endsWith("/public/lots"))return r.fulfill({json:[lot]});
 if(path.endsWith("/me/dashboard"))return r.fulfill({json:dashboard});
 if(path.endsWith("/me/notifications"))return r.fulfill({json:notifications});
 if(path.endsWith("/me/smartpass-qr")&&q.method()==="POST"){const now=Date.now();return r.fulfill({json:{qrToken:"SYNTHETIC-ONLY-NOT-A-VALID-SMARTPASS",smartId:smart,issuedAt:new Date(now).toISOString(),expiresAt:new Date(now+60000).toISOString(),ttlSeconds:60}});}
 if(q.method()!=="GET"){writes.push(q.method()+" "+path);return r.abort();}
 if(path.endsWith("/me/passes"))return r.fulfill({json:{myPasses:[],availablePlans:[]}});
 if(path.endsWith("/me/residential"))return r.fulfill({json:{units:[],bills:[]}});
 if(path.endsWith("/me/loyalty"))return r.fulfill({json:{tier:"BASIC",pointsBalance:0,lifetimePoints:0,activePromotions:[]}});
 return r.fulfill({json:[]});});
 return{c,p,errors,writes};
}
const size=async locator=>{await locator.waitFor();return locator.evaluate(e=>parseFloat(getComputedStyle(e).fontSize))};
async function gotoNav(p,path){await p.getByRole("navigation",{name:"Điều hướng SmartPark Go"}).locator("a[href='"+path+"']").click();await p.waitForURL(origin+path);}
async function menuOverflow(p){return p.evaluate(()=>{const nav=document.querySelector("nav[aria-label='Điều hướng SmartPark Go']"),root=document.querySelector("[data-large-text]"),bad=[];if(!nav||!root)return["missing"];
 for(const a of nav.querySelectorAll("a")){const ar=a.getBoundingClientRect(),span=a.querySelector("span:last-child");if(!span)continue;const range=document.createRange();range.selectNodeContents(span);for(const r of range.getClientRects())if(r.left<ar.left-1||r.right>ar.right+1){bad.push({label:span.textContent,over:Math.max(ar.left-r.left,r.right-ar.right)});break;}}
 const header=root.querySelector("header"),main=root.querySelector("main");for(const [name,e] of [["header",header],["main",main],["root",root]])if(e&&e.scrollWidth>e.clientWidth+1)bad.push({name,scroll:e.scrollWidth,client:e.clientWidth});
 return bad;
});}
async function measure(p){
 const values={};values.homeCategory=await size(p.getByText("Ví chính SmartPark",{exact:true}));values.homeBody=await size(p.getByText(/Đưa mã QR cho bảo vệ hoặc cổng/));values.nav=await size(p.getByRole("navigation",{name:"Điều hướng SmartPark Go"}).getByText("SmartPass",{exact:true}));values.badge=await size(p.getByRole("link",{name:"Thông báo"}).locator("span"));
 const homeOverflow=await menuOverflow(p);
 await gotoNav(p,"/discover");values.legend=await size(p.getByText("Mức sức chứa:",{exact:true}));values.hold=await size(p.getByText(/Đang giữ suất: 0 chỗ/));await p.getByRole("button",{name:"Gần tôi"}).click();values.gpsNotice=await size(p.getByText("Không lấy được vị trí. Bạn vẫn có thể tìm bãi hoặc thử lại.",{exact:true}));const discoverOverflow=await menuOverflow(p);
 await gotoNav(p,"/smartpass");values.qrLabel=await size(p.getByText("Mã QR động của tài khoản",{exact:true}));const qr=p.getByRole("img",{name:"Mã QR SmartPass của tài khoản"});await qr.waitFor();await p.waitForFunction(()=>{const im=document.querySelector('img[alt="Mã QR SmartPass của tài khoản"]');return im?.complete&&im.naturalWidth>0;});const qrGeometry=await qr.evaluate(e=>{const r=e.getBoundingClientRect(),parent=e.parentElement.getBoundingClientRect();return {natural:e.naturalWidth,width:r.width,height:r.height,contained:r.left>=parent.left-1&&r.right<=parent.right+1&&r.top>=parent.top-1&&r.bottom<=parent.bottom+1};});if(process.env.SCREENSHOT_DIR&&await p.evaluate(()=>document.documentElement.dataset.largeText)==="true"&&p.viewportSize().width===390){await p.getByRole("region",{name:"Mã SmartPass tài khoản"}).scrollIntoViewIfNeeded();await p.screenshot({path:process.env.SCREENSHOT_DIR+"/SmartPark-Go-Aplus-QR-390.png",animations:"disabled"});}const smartpassOverflow=await menuOverflow(p);
 await gotoNav(p,"/profile");values.profileCategory=await size(p.getByRole("button",{name:"Xe & Hồ sơ"}));const profileOverflow=await menuOverflow(p);await p.getByRole("button",{name:/Ưu đãi/}).click();values.markRead=await size(p.getByRole("button",{name:"Đã đọc",exact:true}));
 await gotoNav(p,"/wallet");const walletOverflow=await menuOverflow(p);
 await gotoNav(p,"/");
 return{values,qrGeometry,overflow:{home:homeOverflow,discover:discoverOverflow,smartpass:smartpassOverflow,profile:profileOverflow,wallet:walletOverflow}};
}
try{
 for(const width of [360,390,1280]){const {c,p,errors,writes}=await setup(width);try{
  await p.goto(origin+"/");const toggle=p.getByRole("button",{name:"Chế độ chữ lớn cho người cao tuổi"});await toggle.waitFor();await p.getByText("SP-SYNTH-2027",{exact:true}).waitFor();
  const normal=await measure(p);await toggle.click();await p.waitForFunction(()=>document.documentElement.dataset.largeText==="true");
  const large=await measure(p);
  const expected={homeCategory:13,homeBody:14,nav:13,badge:10,legend:11,hold:11,gpsNotice:11,qrLabel:11,profileCategory:12,markRead:11};
  check(width,"normal font size unchanged",Object.entries(expected).every(([k,n])=>normal.values[k]===n),normal.values);
  check(width,"normal layout no clipped content",Object.values(normal.overflow).every(a=>a.length===0),normal.overflow);
  for(const [mode,q] of [["normal",normal.qrGeometry],["large",large.qrGeometry]])check(width,mode+" actual synthetic QR square and contained",q.natural>=384&&q.width>=150&&Math.abs(q.width-q.height)<1&&q.contained,q);
  for(const [field,base]of Object.entries(normal.values))check(width,"computed "+field,large.values[field]>base,{normal:base,large:large.values[field]});
  check(width,"large layout no clipped labels or scroll",Object.values(large.overflow).every(a=>a.length===0),large.overflow);
  check(width,"navigation persists A+",await toggle.getAttribute("aria-pressed")==="true"&&await p.evaluate(()=>document.documentElement.dataset.largeText)==="true",null);
  await p.reload();await p.waitForFunction(()=>document.documentElement.dataset.largeText==="true");check(width,"reload persists A+",await toggle.getAttribute("aria-pressed")==="true",null);
  const restored=await size(p.getByText("Ví chính SmartPark",{exact:true}));check(width,"restored computed size",restored===large.values.homeCategory,{restored});
  await toggle.click();await p.waitForFunction(()=>document.documentElement.dataset.largeText==="false");check(width,"toggle off",await size(p.getByText("Ví chính SmartPark",{exact:true}))===normal.values.homeCategory,null);
  check(width,"no errors or writes",errors.length===0&&writes.length===0,{errors,writes});
 }catch(e){check(width,"fixture",false,String(e))}finally{await c.close()}}
 const {c,p,errors,writes}=await setup(390,true);try{
  await p.goto(origin+"/");const t=p.getByRole("button",{name:"Chế độ chữ lớn cho người cao tuổi"});await t.waitFor();await p.getByText("SP-SYNTH-2027",{exact:true}).waitFor();await t.click();await p.waitForFunction(()=>document.documentElement.dataset.largeText==="true");await gotoNav(p,"/discover");check("blocked","same-session A+ when storage denied",await p.evaluate(()=>document.documentElement.dataset.largeText)==="true",null);await gotoNav(p,"/");await p.reload();await p.getByText("SP-SYNTH-2027",{exact:true}).waitFor();check("blocked","reload fallback normal and no crash",await t.getAttribute("aria-pressed")==="false"&&errors.length===0&&writes.length===0,{errors,writes});
 }catch(e){check("blocked","fixture",false,String(e))}finally{await c.close();}
}finally{await browser.close();fs.writeFileSync(process.env.REPORT_FILE||"/tmp/go-large-text-audit.json",JSON.stringify(results,null,2));}
console.log("TOTAL",results.filter(x=>x.ok).length+"/"+results.length);if(results.some(x=>!x.ok))process.exitCode=1;
