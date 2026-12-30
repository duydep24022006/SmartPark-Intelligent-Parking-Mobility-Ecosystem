import assert from "node:assert/strict";
import test from "node:test";

async function runWithConcurrencyLimit(factories, maxConcurrency) {
  const limit = Math.max(1, Math.floor(maxConcurrency));
  const total = factories.length;
  if (total === 0) return [];
  const results = new Array(total);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < total) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await factories[current]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, total) }, () => worker()));
  return results;
}

test("caps peak concurrent tasks to maxConcurrency and preserves order", async () => {
  let active = 0;
  let peak = 0;
  const factories = Array.from({ length: 12 }, (_, idx) => async () => {
    active += 1;
    if (active > peak) peak = active;
    await new Promise((r) => setTimeout(r, 8));
    active -= 1;
    return idx * 10;
  });

  const out = await runWithConcurrencyLimit(factories, 3);
  assert.equal(peak, 3);
  assert.deepEqual(out, [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110]);
});
