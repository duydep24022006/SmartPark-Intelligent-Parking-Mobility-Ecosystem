const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const path = require("node:path");

const HEADER = "x-smartpark-staging-key";
const fixtureKey = randomBytes(32).toString("hex");
const unrelatedKey = randomBytes(32).toString("hex");
const savedFetch = global.fetch;
const savedEnv = Object.fromEntries(["SMARTPARK_API_URL", "SMARTPARK_STAGING_GATE_ENABLED",
  "SMARTPARK_STAGING_ACCESS_TOKEN"].map(k => [k, process.env[k]]));

function routeFor(app, base = "https://backend.invalid") {
  process.env.SMARTPARK_API_URL = base;
  const filename = path.join(__dirname, "apps", app, "src", "app", "api", "backend", "[...path]", "route.ts");
  const useRequire = createRequire(filename);
  const ts = useRequire("typescript");
  const { NextRequest } = useRequire("next/server");
  const output = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const module = { exports: {} };
  new Function("require", "module", "exports", output)(useRequire, module, module.exports);
  const target = app === "control" ? ["api", "v1", "super-admin", "lots"] : ["api", "v1", "public", "lots"];
  const call = () => module.exports.GET(new NextRequest("https://frontend.invalid/api/backend/" + target.join("/"), {
    headers: { [HEADER]: unrelatedKey, authorization: "Bearer synthetic-user" },
  }), { params: Promise.resolve({ path: target }) });
  return { call, target };
}

(async () => {
  try {
    for (const app of ["go", "partner", "control"]) {
      let calls = [];
      global.fetch = async (input, init) => {
        calls.push({ input, init });
        return new Response(JSON.stringify([{ id: "synthetic-lot" }]), { status: 200, headers: { "content-type": "application/json" } });
      };
      process.env.SMARTPARK_STAGING_GATE_ENABLED = "true";
      process.env.SMARTPARK_STAGING_ACCESS_TOKEN = fixtureKey;
      const route = routeFor(app);
      const result = await route.call();
      assert.equal(result.status, 200);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].input, "https://backend.invalid/" + route.target.join("/"));
      assert(calls[0].init.headers.get(HEADER) === fixtureKey, "server credential must replace unsolicited incoming header");
      assert.equal(calls[0].init.headers.get("authorization"), "Bearer synthetic-user");
      assert.equal(calls[0].init.redirect, "error");
      assert(result.headers.get(HEADER) === null);
      const body = await result.text();
      assert(!body.includes(fixtureKey) && !body.includes(unrelatedKey));
      calls = [];
      delete process.env.SMARTPARK_STAGING_ACCESS_TOKEN;
      assert.equal((await route.call()).status, 503);
      assert.equal(calls.length, 0);
      process.env.SMARTPARK_STAGING_ACCESS_TOKEN = fixtureKey;
      assert.equal((await routeFor(app, "http://backend.invalid").call()).status, 503);
      assert.equal(calls.length, 0);
      delete process.env.SMARTPARK_STAGING_GATE_ENABLED;
      const normal = await routeFor(app, "http://127.0.0.1:8080").call();
      assert.equal(normal.status, 200);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].init.headers.get(HEADER), null);
      assert.equal(calls[0].init.redirect, undefined);
      console.log(app + " PASS stage credential/missing config/HTTPS/non-staging/spoofed input");
    }
  } finally {
    global.fetch = savedFetch;
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
})().catch(err => { console.error(err.message); process.exitCode = 1; });
