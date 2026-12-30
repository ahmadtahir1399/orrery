import { runWithConcurrency } from '../run-with-concurrency';

function deferredTask(log: string[], name: string, inFlight: { now: number; max: number }) {
  return async () => {
    inFlight.now += 1;
    inFlight.max = Math.max(inFlight.max, inFlight.now);
    log.push(`start ${name}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
    inFlight.now -= 1;
    return name;
  };
}

describe('runWithConcurrency', () => {
  it('never runs more than the limit at once and keeps results in task order', async () => {
    const log: string[] = [];
    const inFlight = { now: 0, max: 0 };
    const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

    const results = await runWithConcurrency(
      names.map((name) => deferredTask(log, name, inFlight)),
      3
    );

    expect(results).toEqual(names);
    expect(inFlight.max).toBe(3);
    // A task starts only once a slot frees up.
    expect(log.slice(0, 3)).toEqual(['start a', 'start b', 'start c']);
  });

  it('handles an empty list and a limit larger than the list', async () => {
    await expect(runWithConcurrency([], 4)).resolves.toEqual([]);
    await expect(runWithConcurrency([async () => 1, async () => 2], 10)).resolves.toEqual([1, 2]);
  });
});
