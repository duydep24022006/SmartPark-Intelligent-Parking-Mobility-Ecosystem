import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const source = (name) => fs.readFileSync(path.resolve(__dirname, "../../../", name), "utf8");

test("Go bootstrap refreshes only an existing session, never submits embedded login credentials", () => {
  const context = source("providers/GoContext.tsx");
  const bootstrap = context.slice(context.indexOf("async function connectGo()"), context.indexOf("void connectGo();"));
  assert.ok(bootstrap.includes("/api/v1/auth/refresh"));
  assert.ok(bootstrap.includes("PUBLIC_GO_AUTH_ROUTES"));
  assert.doesNotMatch(bootstrap, /\/api\/v1\/auth\/login/);
  assert.doesNotMatch(bootstrap, /NODE_ENV|password\s*:/);
});

test("Go credential form requires explicit user input in every environment", () => {
  const page = source("features/identity/pages/GoLoginPage.tsx");
  assert.match(page, /const \[identifier, setIdentifier\] = useState\(""\)/);
  assert.match(page, /const \[password, setPassword\] = useState\(""\)/);
  assert.doesNotMatch(page, /DEV_GO_ACCOUNTS|NODE_ENV|IS_DEV/);
  assert.match(page, /autoComplete="username"/);
  assert.match(page, /autoComplete="current-password"/);
});
