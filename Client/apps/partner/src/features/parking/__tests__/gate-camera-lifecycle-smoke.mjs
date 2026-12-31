// Synthetic deferred MediaStream only; never requests or uses a hardware camera.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const {chromium}=createRequire(import.meta.url)("playwright");
const origin="http://127.0.0.1:3401",lot="11000000-0000-4000-8000-000000000001";
const browser=await chromium.launch({channel:"chrome"});
try{
 const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(10000);const errors=[];page.on("pageerror",e=>errors.push(e.message));
 await page.addInitScript(()=>{
  const p={calls:[],stops:[]};window.__cameraProof=p;
  Object.defineProperty(navigator.mediaDevices,"getUserMedia",{configurable:true,value:()=>new Promise((resolve,reject)=>{const id=p.calls.length;p.calls.push({resolve:()=>{const stream=new MediaStream();Object.defineProperty(stream,"getTracks",{value:()=>[{stop:()=>p.stops.push(id)}]});resolve(stream);},reject:()=>reject(new DOMException("synthetic denied","NotAllowedError"))});})});
 });
 await page.route("**/*",r=>{const u=new URL(r.request().url());if(u.origin!==origin)return r.abort();if(!u.pathname.startsWith("/api/backend/"))return r.continue();let json=[];if(u.pathname.includes("/auth/"))json={accessToken:"synthetic",userId:"22000000-0000-4000-8000-000000000001",fullName:"Synthetic",roles:[{role:"GUARD",lotId:lot}]};else if(u.pathname.endsWith("/lots"))json=[{id:lot,name:"Bãi thử",address:"Synthetic",capacity:50,present:0,held:0,operatingMode:"MANUAL",lotType:"PUBLIC"}];else if(u.pathname.endsWith("/workspace"))json={lotId:lot,operatingMode:"AUTOMATED",configVersion:1,actorRoles:["GUARD"],enabledCapabilities:["MANUAL_ENTRY","QR_SCAN","PHOTO_CAPTURE","ALPR","AUTO_BARRIER"],allowedActions:["GATE_MANUAL_ENTRY","GATE_MANUAL_EXIT","GATE_QR_SCAN"]};return r.fulfill({json});});
 await page.goto(origin+"/gate/simulator");await page.getByText("Bãi thử",{exact:false}).first().waitFor();
 const open=()=>page.getByRole("button",{name:"Mở Camera quét QR / Đọc biển số"});
 await open().click();await page.waitForFunction(()=>window.__cameraProof.calls.length===1);await page.getByRole("button",{name:/Làn Ra/}).click();await open().waitFor();await page.evaluate(()=>window.__cameraProof.calls[0].resolve());
 // Microtask resolution and rendering settle, no real hardware or stream data.
 try{await page.waitForFunction(()=>window.__cameraProof.stops.includes(0),{},{timeout:3000});}catch{const stopped=await page.evaluate(()=>window.__cameraProof.stops);throw Error(`Late getUserMedia after scope unmount was not stopped: ${JSON.stringify(stopped)}`);}
 assert.equal(await page.locator("video").count(),0);console.log("Late camera permission resolution after scanner scope unmount stops track PASS");
 await open().click();await page.waitForFunction(()=>window.__cameraProof.calls.length===2);await page.getByRole("button",{name:/Làn Vào/}).click();await open().waitFor();await page.evaluate(()=>window.__cameraProof.calls[1].reject());await page.waitForTimeout(300);assert.equal(await page.evaluate(()=>window.__cameraProof.calls.length),2,"stale rejected permission must not start fallback request");console.log("Stale rejected preferred-camera request does not spawn fallback PASS");
 await open().click();await page.waitForFunction(()=>window.__cameraProof.calls.length===3);await page.evaluate(()=>window.__cameraProof.calls[2].resolve());await page.getByRole("button",{name:"Tắt cam",exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.__cameraProof.stops.includes(2)),false);await page.getByRole("button",{name:"Tắt cam",exact:true}).click();await page.waitForFunction(()=>window.__cameraProof.stops.includes(2));assert.deepEqual(errors,[]);console.log("Current stream starts and explicit stop cleans track PASS");
}finally{await browser.close();}