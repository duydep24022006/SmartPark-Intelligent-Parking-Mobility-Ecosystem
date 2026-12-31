// Actual native form validity against synthetic Control login; never submit KYC.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const {chromium}=createRequire(import.meta.url)("playwright");
const origin=process.env.CONTROL_DEPOSIT_TEST_URL||"http://127.0.0.1:3494";
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin));
const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{channel:"chrome"})});
let passed=0;
try{for(const width of [390,1024]){
 const ctx=await browser.newContext({viewport:{width,height:844}});const p=await ctx.newPage();p.setDefaultTimeout(15000);const writes=[],errors=[];
 p.on("pageerror",e=>errors.push(e.message));
 await ctx.route("**/*",async r=>{const q=r.request(),u=new URL(q.url()),path=u.pathname;if(u.hostname==="fonts.googleapis.com")return r.fulfill({contentType:"text/css",body:""});if(u.hostname==="tile.openstreetmap.org")return r.fulfill({contentType:"image/png",body:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a98cAAAAASUVORK5CYII=","base64")});if(u.origin!==origin)return r.abort();if(!path.startsWith("/api/"))return r.continue();if(path.endsWith("/auth/refresh"))return r.fulfill({json:{accessToken:"synthetic",userId:"22000000-0000-4000-8000-000000000001",roles:[{role:"SYS_ADMIN"}],fullName:"Synthetic admin"}});if(q.method()!=="GET"){writes.push(q.method()+" "+path);return r.abort();}return r.fulfill({json:[]});});
 try{await p.goto(origin+"/partners");await p.getByRole("button",{name:/Tiếp nhận hồ sơ Bãi xe mới/}).click();const type=p.locator("select").filter({has:p.locator('option[value="HOUSEHOLD"]')});await type.waitFor();const form=p.locator("form").filter({has:type});const byLabel=text=>form.locator("label").filter({hasText:text}).locator("input");const deposit=byLabel("Tiền ký quỹ bảo lãnh");
  for(const lotType of ["HOUSEHOLD","MINI_APARTMENT","COMMERCIAL","PUBLIC"]){await type.selectOption(lotType);assert.equal(await deposit.inputValue(),"10000000");assert.equal(await byLabel("Sức chứa xe máy").inputValue(),"80");assert.equal(await byLabel("Sức chứa ô tô").inputValue(),"20");}
  assert.equal(await deposit.getAttribute("step"),"1");assert.equal(await deposit.getAttribute("min"),"0");assert.equal(await deposit.getAttribute("max"),"10000000000");
  for(const [value,valid] of [["0",true],["1",true],["500000",true],["10000000000",true],["-1",false],["0.5",false],["10000000001",false]]){await deposit.fill(value);assert.equal(await deposit.evaluate(e=>e.validity.valid),valid,`native validity of ${value}`);console.log("PASS",width,value,valid);passed++;}
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);assert(await p.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
 }finally{await ctx.close();}
}}finally{await browser.close();}
console.log(JSON.stringify({checks:passed,pass:passed,realWrites:0}));
