import assert from "node:assert/strict";
import test from "node:test";
import { safeSandboxCheckoutUrl } from "./topup-order.ts";

const checkout = "/paymentv2/vpcpay.html?vnp_TxnRef=synthetic";
test("VNPAY accepts only exact official sandbox hosts and checkout path", () => {
  for (const host of ["sandbox.vnpaytest.vn", "sandbox.vnpayment.vn"]) {
    const url = `https://${host}${checkout}`;
    assert.equal(safeSandboxCheckoutUrl(url, "VNPAY"), url);
  }
  for (const url of [
    `http://sandbox.vnpaytest.vn${checkout}`,
    `https://sandbox.vnpaytest.vn.evil.invalid${checkout}`,
    `https://evil.sandbox.vnpaytest.vn${checkout}`,
    `https://sandbox.vnpaytest.vn:443${checkout}`,
    `https://sandbox.vnpaytest.vn@evil.invalid${checkout}`,
    `https://sandbox.vnpayment.vn.evil.invalid${checkout}`,
    `https://pay.vnpay.vn${checkout}`,
    `https://sandbox.vnpaytest.vn/other${checkout}`,
    `https://sandbox.vnpaytest.vn/paymentv2/../paymentv2/vpcpay.html?synthetic=1`,
    `https://sandbox.vnpaytest.vn${checkout}#fragment`,
  ]) assert.equal(safeSandboxCheckoutUrl(url, "VNPAY"), null);
});

test("MoMo sandbox isolation remains provider-specific", () => {
  const momo = "https://test-payment.momo.vn/v2/gateway/pay?synthetic=1";
  assert.equal(safeSandboxCheckoutUrl(momo, "MOMO"), momo);
  assert.equal(safeSandboxCheckoutUrl(momo, "VNPAY"), null);
  assert.equal(safeSandboxCheckoutUrl(`https://sandbox.vnpaytest.vn${checkout}`, "MOMO"), null);
});
