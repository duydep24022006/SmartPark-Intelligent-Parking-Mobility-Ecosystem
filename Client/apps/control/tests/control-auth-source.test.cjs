const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const app = path.resolve(__dirname, "..");
const provider = fs.readFileSync(path.join(app, "src/providers/RoleContext.tsx"), "utf8");
const loginPage = fs.readFileSync(path.join(app, "src/features/identity/pages/ControlLoginPage.tsx"), "utf8");

test("Control source has no embedded dev account credentials or public credential envs", () => {
  for (const source of [provider, loginPage]) {
    assert.doesNotMatch(source, /DEV_CONTROL_ACCOUNTS|ROLE_EMAILS|(?:admin|accountant|support)\.dev@/i);
    assert.doesNotMatch(source, /(?:password|totpCode)\s*:\s*["'][^"']+["']/i);
    assert.doesNotMatch(source, /NEXT_PUBLIC_[A-Z0-9_]*(?:PASSWORD|TOTP|OTP_CODE|CREDENTIAL)/);
  }
  for (const field of ["email", "password", "otp"]) {
    assert.match(loginPage, new RegExp("const \\[" + field + ",\\s*\\w+\\]\\s*=\\s*useState\\(\"\"\\)"));
  }
});

test("Control can only call password login from the explicit credential submission function", () => {
  assert.equal((provider.match(/\/api\/v1\/auth\/login/g) || []).length, 1);
  const manual = provider.slice(provider.indexOf("const loginWithCredentials ="), provider.indexOf("const loginWithEmailOtp ="));
  assert.ok(manual.includes("/api/v1/auth/login"));
  assert.match(manual, /identifier:\s*payload\.identifier/);
  assert.match(manual, /password:\s*payload\.password/);
  assert.match(manual, /totpCode:\s*payload\.totpCode/);
  const refresh = provider.slice(provider.indexOf("const refreshOrReauthenticate ="), provider.indexOf("const authedFetch ="));
  assert.ok(refresh.includes("/api/v1/auth/refresh"));
  assert.match(refresh, /window\.location\.replace\("\/login"\)/);
  assert.doesNotMatch(refresh, /\/api\/v1\/auth\/login/);
});