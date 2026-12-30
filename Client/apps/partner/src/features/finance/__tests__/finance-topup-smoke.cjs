/* eslint-disable @typescript-eslint/no-require-imports */
const { chromium } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
/* eslint-enable @typescript-eslint/no-require-imports */
const output = path.join(os.tmpdir(), 'SP23-rejection-evidence');
fs.mkdirSync(output, { recursive: true });
const url = 'http://127.0.0.1:3396/finance';
const lot = 'synthetic-lot';
const otherLot = 'synthetic-other';
const recipientValue = 'sp-synth-009';
const noteValue = 'Synthetic shift receipt';
const recipientId = recipientValue.toUpperCase();

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [1024, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [], writes = [], ledger = new Map();
      let credits = 0, replayRejections = 0;
      let releaseSuccess, signalSuccess;
      const successGate = new Promise(resolve => { releaseSuccess = resolve; });
      const successStarted = new Promise(resolve => { signalSuccess = resolve; });
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', route => new URL(route.request().url()).origin === new URL(url).origin ? route.continue() : route.abort());
      await page.route('**/api/backend/**', async route => {
        const request = route.request(), routePath = new URL(request.url()).pathname;
        const routeLot = routePath.includes(otherLot) ? otherLot : lot;
        const lotRows = [{ id: lot, name: 'Bãi thử nghiệm', capacity: 50, present: 10, held: 0, operatingMode: 'MANUAL', lotType: 'PUBLIC' }, { id: otherLot, name: 'Bãi thử khác', capacity: 30, present: 0, held: 0, operatingMode: 'MANUAL', lotType: 'PUBLIC' }];
        let data = [], status = 200;
        if (routePath.includes('/auth/')) data = { accessToken: 'synthetic-only', userId: 'synthetic-user', fullName: 'Nhân viên thử', smartId: 'SP-TEST', roles: [{ role: 'OWNER', lotId: lot }, { role: 'OWNER', lotId: otherLot }] };
        else if (routePath.endsWith('/partner/lots') || routePath.endsWith('/public/lots')) data = lotRows;
        else if (routePath.endsWith('/finance')) {
          const records = [...ledger.values()].filter(entry => entry.lot === routeLot);
          data = { lotId: routeLot, parkingRevenueVnd: 120000, residentRevenueVnd: 0, assistedTopupCashVnd: records.reduce((sum, entry) => sum + entry.response.amount, 0), pendingSettlementVnd: 0, paidSettlementVnd: 0, settlements: [], recentAssistedTopups: records.map(({ response }) => ({ paymentId: response.paymentId, code: response.orderCode, recipientSmartId: response.recipientSmartId, recipientName: response.recipientName, amount: response.amount, operatorName: 'Nhân viên thử', createdAt: '2026-12-30T10:00:00Z' })) };
        } else if (routePath.endsWith('/capabilities')) data = { capabilities: [], configVersion: 1 };
        else if (routePath.endsWith('/devices')) data = { devices: [], hasLiveHardwareTelemetry: false };
        else if (routePath.endsWith('/assisted-topup') && request.method() === 'POST') {
          const body = request.postDataJSON(), key = request.headers()['idempotency-key'];
          writes.push({ body, key, lot: routeLot });
          assert(key && key === body.idempotencyKey);
          assert.match(key, /^PT-[0-9a-f-]{36}$/i);
          const requestId = "00000000-0000-4000-8000-000000000123";
          const businessError = (status, code, message, canonical = true) => route.fulfill({
            status, headers: { "Content-Type": "application/json", "X-Request-Id": requestId },
            json: { code, message, fieldErrors: [], requestId: canonical ? requestId : "00000000-0000-4000-8000-000000000456" },
          });
          if (body.recipientSmartId === "SP-MISSING") return businessError(404, "NOT_FOUND", "Không tìm thấy ví SmartPark");
          if (body.recipientSmartId === "SP-LOCKED") return businessError(422, "VALIDATION_ERROR", "Tài khoản đang bị khóa");
          if (body.recipientSmartId === "SP-UNTRUSTED") return businessError(404, "NOT_FOUND", "Phản hồi không xác minh được", false);
          const ledgerKey = routeLot + ':' + key;
          const previous = ledger.get(ledgerKey);
          if (previous) {
            assert.deepEqual(body, previous.body);
            if (replayRejections++ === 0) return businessError(404, 'NOT_FOUND', 'Chưa xác nhận được đơn trước');
            signalSuccess();
            await successGate;
            data = { ...previous.response, idempotentReplay: true };
          } else {
            credits++;
            const response = { paymentId: 'synthetic-payment-' + credits, topupOrderId: 'synthetic-order-' + credits, orderCode: 'SYNTH-00' + credits, recipientName: 'Tài xế thử nghiệm', recipientSmartId: body.recipientSmartId, amount: body.amount, newMainBalance: body.amount, idempotentReplay: false };
            ledger.set(ledgerKey, { lot: routeLot, body, response });
            // Commit succeeded, but the acknowledgment/POS response is lost.
            status = 503;
            data = { code: 'SERVICE_UNAVAILABLE', message: 'Dịch vụ tạm thời gián đoạn' };
          }
        }
        await route.fulfill({ status, json: data });
      });
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90000 });
      await page.getByRole('heading', { name: /Nạp hộ Ví Khách hàng tại quầy/i }).waitFor();
      await page.getByRole('combobox', { name: /Chọn bãi xe đang quản lý/ }).waitFor({ timeout: 60000 });
      const recipient = page.getByRole('textbox', { name: /SmartID người nhận/ });
      const amount = page.getByRole('combobox', { name: /Mệnh giá nạp hộ/ });
      const note = page.getByRole('textbox', { name: /Ghi chú ca trực/ });
      const review = page.getByRole('button', { name: /Kiểm tra thông tin nạp hộ/ });
      const recovery = page.getByRole('button', { name: /Kiểm tra yêu cầu đang chờ/ });
      const dialog = page.getByRole('dialog');
      assert.equal(await recipient.inputValue(), '');
      assert.equal(await amount.inputValue(), '');
      assert(await review.isDisabled());
      await recipient.fill('   '); await amount.selectOption('200000');
      assert(await review.isDisabled());
      await recipient.fill(recipientValue); await amount.selectOption(''); assert(await review.isDisabled());
      await amount.selectOption('200000'); await note.fill(noteValue);
      await review.click(); await dialog.waitFor();
      assert.equal(writes.length, 0);
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'topup-review-title');
      assert.match(await dialog.innerText(), /SP-SYNTH-009/);
      assert.match(await dialog.innerText(), /200[.\s]000/);
      assert.match(await dialog.innerText(), /chưa xác minh/i);
      assert.equal(await dialog.evaluate(el => el.scrollWidth - el.clientWidth), 0);
      await dialog.getByRole('button', { name: /Quay lại sửa/ }).click();
      await dialog.waitFor({ state: 'hidden' }); assert.equal(writes.length, 0);

      // A definitive first-attempt rejection did not credit. Permit correcting a typo or locked ID.
      const pendingKeys = () => page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith('smartpark.partner.assisted.v1.')));
      for (const [invalidRecipient, message] of [['SP-MISSING', /Không tìm thấy ví SmartPark/], ['SP-LOCKED', /Tài khoản đang bị khóa/]]) {
        await recipient.fill(invalidRecipient);
        await review.click(); await dialog.waitFor();
        await dialog.getByRole('button', { name: /Đã thu tiền.*Cộng ví/i }).click();
        await dialog.waitFor({ state: 'hidden' });
        await page.getByText(message).waitFor();
        assert.equal(credits, 0);
        assert.equal((await pendingKeys()).length, 0);
        assert.equal(await recipient.inputValue(), invalidRecipient);
        assert(await review.isEnabled());
      }
      assert.equal(writes.length, 2);
      assert.notEqual(writes[0].key, writes[1].key);
      await recipient.fill(recipientValue);
      const firstAttemptIndex = writes.length;
      await review.click(); await dialog.waitFor();
      await dialog.getByRole('button', { name: /Đã thu tiền.*Cộng ví/i }).click();
      await dialog.waitFor({ state: 'hidden' });
      await page.getByText(/Dịch vụ tạm thời gián đoạn/).waitFor();
      assert.equal(writes.length, firstAttemptIndex + 1); assert.equal(credits, 1);
      assert.notEqual(writes[firstAttemptIndex].key, writes[0].key);
      assert.notEqual(writes[firstAttemptIndex].key, writes[1].key);
      assert.equal(await page.getByText(/Đã nạp hộ 200/).count(), 0);
      const saved = await page.evaluate(() => Object.entries(sessionStorage).filter(([key]) => key.startsWith('smartpark.partner.assisted.v1.')));
      assert.equal(saved.length, 1);
      assert(!JSON.stringify(saved).includes(recipientId));
      assert(!JSON.stringify(saved).includes(noteValue));
      assert(!JSON.stringify(saved).includes(lot));
      assert(!JSON.stringify(saved).includes('synthetic-user'));
      assert.equal(JSON.parse(saved[0][1]).key, writes[firstAttemptIndex].key);

      // Scope mismatch: another lot cannot recover or send the old intent.
      const selector = page.getByRole('combobox', { name: /Chọn bãi xe đang quản lý/ });
      await selector.selectOption(otherLot);
      await review.waitFor();
      assert.equal(await recipient.inputValue(), '');
      assert(await review.isDisabled()); assert.equal(writes.length, firstAttemptIndex + 1);
      await selector.selectOption(lot);
      await recovery.waitFor();
      assert.equal(await recipient.inputValue(), '');
      assert.equal(writes.length, firstAttemptIndex + 1);

      // Same-tab reload recovers opaque key, but not personal input.
      await page.reload({ waitUntil: 'domcontentloaded' });
      await recovery.waitFor({ timeout: 60000 });
      assert.equal(await recipient.inputValue(), '');
      assert.equal(await amount.inputValue(), '');
      assert.equal(await note.inputValue(), '');
      await page.screenshot({ path: path.join(output, `recovered-${width}.png`) });
      await recipient.fill(recipientValue); await amount.selectOption('100000'); await note.fill(noteValue);
      await recovery.click();
      await page.getByText(/Thông tin không khớp yêu cầu đang chờ/).waitFor();
      assert.equal(await dialog.count(), 0); assert.equal(writes.length, firstAttemptIndex + 1);
      await amount.selectOption('200000');
      await recovery.click(); await dialog.waitFor();
      assert.match(await dialog.innerText(), /Không thu tiền lần nữa/);
      assert.equal(writes.length, firstAttemptIndex + 1);
      await page.screenshot({ path: path.join(output, `retry-${width}.png`) });
      await dialog.getByRole('button', { name: /Gửi lại cùng yêu cầu/ }).click();
      await dialog.waitFor({ state: 'hidden' });
      await page.getByText(/Chưa xác nhận được đơn trước/).waitFor();
      assert.equal(writes.length, firstAttemptIndex + 2);
      assert.equal(credits, 1);
      const stillPending = await page.evaluate(() => Object.entries(sessionStorage).filter(([key]) => key.startsWith('smartpark.partner.assisted.v1.')));
      assert.deepEqual(stillPending, saved);
      assert.equal(writes[firstAttemptIndex].key, writes[firstAttemptIndex + 1].key);
      await recovery.click(); await dialog.waitFor();
      await dialog.getByRole('button', { name: /Gửi lại cùng yêu cầu/ }).click();
      let timer;
      try {
        await Promise.race([successStarted, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Replay not started')), 10000); })]);
        const pendingButton = dialog.getByRole('button', { name: /Đang gửi yêu cầu/ });
        assert(await pendingButton.isDisabled());
        await pendingButton.evaluate(button => button.click());
        assert.equal(writes.length, firstAttemptIndex + 3);
        assert.equal(writes[firstAttemptIndex].key, writes[firstAttemptIndex + 2].key);
        assert.equal(writes[firstAttemptIndex].lot, writes[firstAttemptIndex + 2].lot);
        assert.deepEqual(writes[firstAttemptIndex].body, writes[firstAttemptIndex + 2].body);
        assert.equal(credits, 1);
      } finally { clearTimeout(timer); releaseSuccess(); }
      await dialog.waitFor({ state: 'hidden' });
      await page.getByText(/Đã nạp hộ 200/).waitFor({timeout:10000});
      assert.equal(await recipient.inputValue(), '');
      assert.equal(await amount.inputValue(), '');
      assert(await review.isDisabled());
      assert.equal(await page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith('smartpark.partner.assisted.v1.')).length), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0);
      assert.equal(errors.length, 0);
      await page.screenshot({ path: path.join(output, `confirmed-${width}.png`) });
      // Status/code without matching backend request ID is not authoritative; preserve pending.
      await recipient.fill('SP-UNTRUSTED'); await amount.selectOption('200000');
      await review.click(); await dialog.waitFor();
      await dialog.getByRole('button', { name: /Đã thu tiền.*Cộng ví/i }).click();
      await dialog.waitFor({ state: 'hidden' });
      await page.getByText(/Phản hồi không xác minh được/).waitFor();
      await recovery.waitFor();
      assert.equal((await pendingKeys()).length, 1);
      assert.equal(writes.length, firstAttemptIndex + 4);
      assert.equal(credits, 1);
      console.log(JSON.stringify({ width, definitive404Cleared: true, definitive422Cleared: true, correctedRecipientNewIntent: true, untrusted404Pending: true, rejectedReplayStillPending: true, initialDisabled: true, committedButLost: true, sameKeyReplay: true, credits, writes: writes.length, differentPayloadBlocked: true, lotScopePreserved: true, reloadRecovered: true, noRawPII: true, overflow: 0, pageErrors: errors }));
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
