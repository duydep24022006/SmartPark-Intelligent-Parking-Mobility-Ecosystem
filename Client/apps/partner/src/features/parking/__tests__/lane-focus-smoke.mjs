// Presentation-only browser smoke: synthetic lot labels, no real camera or operations.
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const origin = 'http://127.0.0.1:3419';
const lot = '11000000-0000-4000-8000-000000000001';
const results = [];
const check = (width, label, pass, observed) => {
  results.push({ width, label, pass: Boolean(pass), observed });
  console.log(pass ? 'PASS' : 'RED', width, label, JSON.stringify(observed));
};
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' }) });
try {
  for (const width of [360, 390, 768, 1024, 1440]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, isMobile: width <= 430, hasTouch: width <= 430 });
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    const errors = [], unexpected = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {configurable:true, value: () => { window.__mediaRequested = true; return Promise.reject(new DOMException('Synthetic denied','NotAllowedError')); }}));
    await page.route('**/*', async route => {
      const q = route.request(), u = new URL(q.url());
      if (u.origin !== origin) return route.abort();
      if (u.pathname.startsWith('/api/backend/') && u.pathname.includes('/auth/') && q.method() === 'POST') return route.fulfill({json:{accessToken:'synthetic',userId:'22000000-0000-4000-8000-000000000001',fullName:'Nhân viên thử',roles:[{role:'GUARD',lotId:lot}]}});
      if (q.method() !== 'GET') { unexpected.push(q.method() + ' ' + u.pathname); return route.abort(); }
      if (!u.pathname.startsWith('/api/backend/')) { if (u.pathname.startsWith('/api/')) return route.abort(); return route.continue(); }
      let json = [];
      if (u.pathname.endsWith('/partner/lots') || u.pathname.endsWith('/public/lots')) json = [{id:lot,name:'Bãi thử nghiệm',address:'Synthetic',capacity:50,present:0,held:0,operatingMode:'MANUAL',lotType:'PUBLIC'}];
      else if (u.pathname.endsWith("/workspace")) json = {lotId:u.pathname.split("/").at(-2), operatingMode:"AUTOMATED", configVersion:1,actorRoles:["GUARD"],enabledCapabilities:["MANUAL_ENTRY","QR_SCAN","PHOTO_CAPTURE","ALPR","AUTO_BARRIER"],allowedActions:["GATE_MANUAL_ENTRY","GATE_MANUAL_EXIT","GATE_QR_SCAN"]};
    else if (u.pathname.endsWith('/capabilities')) json = {capabilities:[],configVersion:1};
      return route.fulfill({ json });
    });
    try {
      await page.goto(origin + '/gate/simulator');
      await page.getByRole('heading',{name:'Trạm Điều Khiển Cổng Trực Tiếp'}).waitFor();
      const entry = page.getByRole('button',{name:'Làn Vào (Cấp vé QR)',exact:true});
      const exit = page.getByRole('button',{name:'Làn Ra (2 Yếu tố)',exact:true});
      await entry.waitFor(); await exit.waitFor();
      await page.getByText(/Cấu hình đã xác nhận/).waitFor();
      await page.locator('input[type=file]').waitFor({state:'attached'});
      const group = page.getByRole('group',{name:'Chọn làn đang làm việc'});
      check(width,'labelled focus group',await group.count()===1,await group.count());
      check(width,'both focus controls visible',await entry.isVisible()&&await exit.isVisible(),true);
      const ea = await entry.boundingBox(), xa = await exit.boundingBox();
      check(width,'44px controls',ea.height>=44&&xa.height>=44,[ea.height,xa.height]);
      if(width>=1024) check(width,'desktop side by side',Math.abs(ea.y-xa.y)<=2&&xa.x>=ea.x+ea.width,[ea.x,ea.y,xa.x,xa.y]);
      check(width,'initial focus accurately announced',await entry.getAttribute('aria-pressed')==='true'&&await exit.getAttribute('aria-pressed')==='false',[await entry.getAttribute('aria-pressed'),await exit.getAttribute('aria-pressed')]);
      const explanation = await page.getByText('Màn hình rộng hiển thị cả hai làn; màn nhỏ chọn làn để thao tác. Camera nếu mở chỉ thuộc làn đang chọn; Ảnh tạm và thao tác mỗi làn được giữ riêng.',{exact:true}).isVisible();
      check(width,'dual-lane / single-camera explanation',explanation,explanation);
      const initialVisible = (await entry.innerText()).includes('Đang chọn • Camera nếu mở') && (await exit.innerText()).includes('Làn còn lại');
      check(width,'explicit visual focus not color alone',initialVisible,initialVisible);
      const entryPanel=page.locator('[data-gate-lane="ENTRY"]'),exitPanel=page.locator('[data-gate-lane="EXIT"]');
      check(width,'actual initial lane panels',await entryPanel.isVisible()&&(await exitPanel.isVisible())===(width>=1024),width>=1024);
      check(width,'one mounted camera in entry',await page.locator('[data-camera-owner="ENTRY"]').count()===1&&await page.locator('input[type=file]').count()===1,true);
      await exit.focus(); await page.keyboard.press('Space');
      check(width,'keyboard focus state changes',await exit.getAttribute('aria-pressed')==='true'&&await entry.getAttribute('aria-pressed')==='false',[await entry.getAttribute('aria-pressed'),await exit.getAttribute('aria-pressed')]);
      check(width,'keyboard focus retained',await exit.evaluate(e=>e===document.activeElement),true);
      const switchedVisible = (await exit.innerText()).includes('Đang chọn • Camera nếu mở') && (await entry.innerText()).includes('Làn còn lại');
      check(width,'visual status follows focus',switchedVisible,switchedVisible);
      check(width,'actual focused lane panels',await exitPanel.isVisible()&&(await entryPanel.isVisible())===(width>=1024),width>=1024);
      // This fixture has no eligible exit session; focus still belongs to EXIT without offering a useless media action.
      check(width,'exit focus waits for confirmed session before mounting camera',await page.locator('[data-camera-owner="EXIT"]').count()===1&&await page.locator('input[type=file]').count()===0&&await exitPanel.getByText(/Chọn phiên xe đã được xác nhận để bật camera làn ra/).isVisible(),true);

      await entry.click();
      check(width,'pointer focus state changes',await entry.getAttribute('aria-pressed')==='true'&&await exit.getAttribute('aria-pressed')==='false',[await entry.getAttribute('aria-pressed'),await exit.getAttribute('aria-pressed')]);
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth);
      check(width,'no horizontal overflow',overflow<=0,overflow);
      check(width,'no page errors',errors.length===0,errors);
      check(width,'no mutation or media request',unexpected.length===0&&!(await page.evaluate(()=>window.__mediaRequested)),unexpected);
      if(process.env.SCREENSHOT_DIR) await page.screenshot({path:`${process.env.SCREENSHOT_DIR}/focus-${width}.png`,fullPage:false});
    } catch (error) { check(width,'browser fixture completed',false,{error:String(error),path:new URL(page.url()).pathname,headings:await page.getByRole('heading').allTextContents()}); }
    finally { await ctx.close(); }
  }
} finally { await browser.close(); }
if(process.env.REPORT_FILE) fs.writeFileSync(process.env.REPORT_FILE,JSON.stringify(results,null,2)+'\n');
console.log(`TOTAL ${results.filter(x=>x.pass).length}/${results.length}`);
if(results.some(x=>!x.pass)) process.exitCode=1;
