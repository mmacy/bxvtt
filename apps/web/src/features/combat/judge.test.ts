import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_PREVIEW_CANDIDATES, MAX_PREVIEW_TARGETS, type PreviewCandidate } from '@bxvtt/shared/protocol';
import {
  candidate,
  FAILED_ANSWER_MS,
  judgeCandidates,
  lookupJudgements,
  sharedAnswer,
  splitCandidates,
} from './judge';
import { acceptAll, judgeWith } from './judge.fixtures';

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

describe('splitting candidates into requests (spec 218, N-2)', () => {
  const ids = (n: number, prefix = 'monster') =>
    Array.from({ length: n }, (_, i) => `${prefix}-${String(i + 1).padStart(4, '0')}`);
  const tile = (n: number, weapon: string): PreviewCandidate =>
    candidate(
      'character-0001',
      { action: 'attack', weapon_id: weapon, target_group_id: 'group-0001' },
      'targets',
      ids(n),
    );

  it('keeps every request within both limits, in order, and drops no candidate', () => {
    const list = Array.from({ length: 70 }, (_, i) => tile(20, `w${i}`));
    const batches = splitCandidates(list);
    for (const batch of batches) {
      expect(batch.length).toBeLessThanOrEqual(MAX_PREVIEW_CANDIDATES);
      expect(batch.reduce((sum, p) => sum + p.candidate.target_ids.length, 0)).toBeLessThanOrEqual(
        MAX_PREVIEW_TARGETS,
      );
    }
    expect(batches.flat().map((p) => p.source)).toEqual(list.map((_, i) => i));
  });

  it('sends a candidate with too many targets in pieces and merges its answer', async () => {
    const big = tile(MAX_PREVIEW_TARGETS + 10, 'sword');
    const preview = vi.fn(async (batch: readonly PreviewCandidate[]) => acceptAll(batch));
    const answer = await judgeCandidates([big], preview);
    expect(preview).toHaveBeenCalledTimes(2);
    expect(Object.keys(answer.judgements[0]?.rejections ?? {})).toHaveLength(MAX_PREVIEW_TARGETS + 10);
  });

  it('keeps each piece’s refusals with its own targets when it merges the answer', async () => {
    const big = tile(MAX_PREVIEW_TARGETS + 10, 'sword');
    const [inFirst, firstRefused, inSecond, secondRefused] = [
      1,
      3,
      MAX_PREVIEW_TARGETS + 2,
      MAX_PREVIEW_TARGETS + 5,
    ].map((n) => `monster-${String(n).padStart(4, '0')}`);
    const refused = new Set([firstRefused, secondRefused]);
    const preview = vi.fn(async (batch: readonly PreviewCandidate[]) =>
      judgeWith(batch, (_, target) =>
        refused.has(target) ? { code: 'battle.declaration.out_of_reach' } : null,
      ),
    );
    const answer = await judgeCandidates([big], preview);
    expect(preview).toHaveBeenCalledTimes(2);
    // The second request carries only the targets past the first piece.
    expect(preview.mock.calls[1]?.[0][0]?.target_ids).toContain(secondRefused);
    expect(preview.mock.calls[1]?.[0][0]?.target_ids).not.toContain(firstRefused);
    const lookup = lookupJudgements([big], answer);
    const at = (target = '') => lookup.rejections(big.member_id, big.declaration, 'targets', target);
    expect(at(firstRefused)).toEqual([{ code: 'battle.declaration.out_of_reach', params: {} }]);
    expect(at(secondRefused)).toEqual([{ code: 'battle.declaration.out_of_reach', params: {} }]);
    expect(at(inFirst)).toEqual([]);
    expect(at(inSecond)).toEqual([]);
  });

  it('judges nothing when a later piece’s request fails', async () => {
    const big = tile(MAX_PREVIEW_TARGETS + 10, 'sword');
    let calls = 0;
    const preview = vi.fn(async (batch: readonly PreviewCandidate[]) => {
      calls += 1;
      if (calls === 2) throw new Error('The preview failed.');
      return acceptAll(batch);
    });
    const answer = await judgeCandidates([big], preview);
    expect(answer).toEqual({ judgements: [null], unavailable: true });
    const lookup = lookupJudgements([big], answer);
    expect(lookup.unavailable).toBe(true);
    expect(lookup.rejections(big.member_id, big.declaration, 'targets', 'monster-0001')).toBeNull();
  });
});
