import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FAILED_ANSWER_MS, sharedAnswer } from './judge';

describe('sharedAnswer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shares an answer, and keeps a successful one', async () => {
    const cache = new Map<string, Promise<string>>();
    const ask = vi.fn(async () => 'judged');
    await sharedAnswer(cache, 'state', 10, ask, () => false);
    await sharedAnswer(cache, 'state', 10, ask, () => false);
    await vi.advanceTimersByTimeAsync(FAILED_ANSWER_MS * 2);
    await sharedAnswer(cache, 'state', 10, ask, () => false);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('asks again for a state whose preview failed, once the failure has been shared for a while', async () => {
    const cache = new Map<string, Promise<string>>();
    const ask = vi.fn(async () => 'failed');
    const failed = (answer: string) => answer === 'failed';
    await sharedAnswer(cache, 'state', 10, ask, failed);
    // Components that ask at the same time share the failure, so a failing service gets one request.
    await sharedAnswer(cache, 'state', 10, ask, failed);
    expect(ask).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(FAILED_ANSWER_MS);
    await sharedAnswer(cache, 'state', 10, ask, failed);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('keeps only the most recent states', async () => {
    const cache = new Map<string, Promise<number>>();
    for (const n of [1, 2, 3])
      await sharedAnswer(
        cache,
        `state-${n}`,
        2,
        async () => n,
        () => false,
      );
    expect([...cache.keys()]).toEqual(['state-2', 'state-3']);
  });
});
