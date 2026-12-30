/**
 * Executes async task factories with a strict concurrency cap so background
 * provider hydration never saturates the browser's 6-connection HTTP/1.1 pool,
 * keeping connections available for instant Next.js route transitions.
 */
export async function runWithConcurrencyLimit<T>(
  factories: ReadonlyArray<() => Promise<T>>,
  maxConcurrency: number
): Promise<T[]> {
  const limit = Math.max(1, Math.floor(maxConcurrency));
  const total = factories.length;
  if (total === 0) return [];

  const results = new Array<T>(total);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (nextIndex < total) {
      const current = nextIndex;
      nextIndex += 1;
      const factory = factories[current];
      if (factory) {
        results[current] = await factory();
      }
    }
  }

  const workerCount = Math.min(limit, total);
  const workers: Promise<void>[] = [];
  for (let i = 0; i < workerCount; i += 1) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return results;
}
