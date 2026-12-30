/**
 * Run async tasks with at most `limit` in flight, keeping results in task
 * order. A task starts only when a slot is free, so work it does (and any
 * timer it starts) begins then, not when the batch is queued.
 */
export async function runWithConcurrency<T>(
  tasks: ReadonlyArray<() => Promise<T>>,
  limit: number
): Promise<T[]> {
  const results = new Array<T>(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const index = next++;
      results[index] = await tasks[index]!();
    }
  };
  const workers = Math.max(1, Math.min(Math.floor(limit), tasks.length));
  await Promise.all(Array.from({ length: workers }, worker));
  return results;
}
