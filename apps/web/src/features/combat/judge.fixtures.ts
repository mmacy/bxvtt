/** Fake answers of bxapi's candidate preview, for the combat tests. */
import type { PreviewCandidate, PreviewCandidatesResult } from '@bxvtt/shared/protocol';

/**
 * An answer that accepts every candidate at every target, with each attack judged as `kind`.
 *
 * @param candidates - The candidates the request carried.
 * @param kind - How each attack would be made, or a function that decides per candidate.
 */
export function acceptAll(
  candidates: readonly PreviewCandidate[],
  kind: 'melee' | 'missile' | ((c: PreviewCandidate) => 'melee' | 'missile') = 'melee',
): PreviewCandidatesResult {
  return {
    revision: 0,
    unavailable: false,
    judgements: candidates.map((c) => ({
      rejections: Object.fromEntries(c.target_ids.map((id) => [id, []])),
      attack_kinds:
        c.declaration.action === 'attack'
          ? Object.fromEntries(c.target_ids.map((id) => [id, typeof kind === 'function' ? kind(c) : kind]))
          : {},
    })),
  };
}

/**
 * An answer that refuses the candidates `refuse` picks with one rejection, and accepts the rest.
 *
 * @param candidates - The candidates the request carried.
 * @param refuse - The rejection for a candidate at a target, or `null` to accept it there.
 * @param kind - How each accepted attack would be made.
 */
export function judgeWith(
  candidates: readonly PreviewCandidate[],
  refuse: (c: PreviewCandidate, target: string) => { code: string; params?: Record<string, unknown> } | null,
  kind: 'melee' | 'missile' | ((c: PreviewCandidate) => 'melee' | 'missile') = 'melee',
): PreviewCandidatesResult {
  const base = acceptAll(candidates, kind);
  return {
    ...base,
    judgements: candidates.map((c, index) => {
      const judgement = base.judgements[index];
      if (!judgement) return null;
      const rejections = Object.fromEntries(
        c.target_ids.map((id) => {
          const rejection = refuse(c, id);
          return [id, rejection ? [{ code: rejection.code, params: rejection.params ?? {} }] : []];
        }),
      );
      return { ...judgement, rejections };
    }),
  };
}
