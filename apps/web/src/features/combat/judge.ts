/**
 * bxapi's judgement of candidate declarations: for each action on a member's menu, whether the session would accept
 * it at each target, and whether an attack there would be a melee or a missile attack.
 *
 * The client never judges reach, range, or legality. It lists the candidates from the player view, the server asks
 * bxapi's round preview, and the composer and the quick action read the answers. While an answer is out, or when
 * the preview fails, every target stays open and bxapi's refusal shows when the player declares.
 */
import {
  MAX_PREVIEW_CANDIDATES,
  MAX_PREVIEW_TARGETS,
  type CandidateJudgement,
  type CandidateRejection,
  type DeclarationBody,
  type PreviewCandidate,
  type PreviewCandidatesResult,
} from '@bxvtt/shared/protocol';
import { useEffect, useState } from 'react';
import { getApi, useTableId } from '@/app';

/** Sends one preview request. */
export type PreviewCandidates = (candidates: readonly PreviewCandidate[]) => Promise<PreviewCandidatesResult>;

/** bxapi's answers for a list of candidates, in its order. */
export interface Judgements {
  /** One entry per candidate, or `null` for a candidate the server didn't judge. */
  judgements: Array<CandidateJudgement | null>;
  /** Whether the preview failed, so nothing was judged. */
  unavailable: boolean;
}

/**
 * Splits candidates into requests that keep within the server's limits. A menu almost always fits in one request.
 *
 * @param candidates - The candidates, in order.
 */
export function splitCandidates(candidates: readonly PreviewCandidate[]): PreviewCandidate[][] {
  const batches: PreviewCandidate[][] = [];
  let batch: PreviewCandidate[] = [];
  let targets = 0;
  for (const candidate of candidates) {
    const size = Math.min(candidate.target_ids.length, MAX_PREVIEW_TARGETS);
    const trimmed =
      size === candidate.target_ids.length
        ? candidate
        : { ...candidate, target_ids: candidate.target_ids.slice(0, size) };
    if (
      batch.length > 0 &&
      (batch.length >= MAX_PREVIEW_CANDIDATES || targets + size > MAX_PREVIEW_TARGETS)
    ) {
      batches.push(batch);
      batch = [];
      targets = 0;
    }
    batch.push(trimmed);
    targets += size;
  }
  if (batch.length > 0) batches.push(batch);
  return batches;
}

/**
 * Asks bxapi to judge the candidates, in as few requests as the limits allow. A failed request makes the whole
 * answer unavailable, so a menu never mixes judged and unjudged targets.
 *
 * @param candidates - The candidates.
 * @param preview - Sends one request.
 */
export async function judgeCandidates(
  candidates: readonly PreviewCandidate[],
  preview: PreviewCandidates,
): Promise<Judgements> {
  const nothing = (unavailable: boolean): Judgements => ({
    judgements: candidates.map(() => null),
    unavailable,
  });
  if (candidates.length === 0) return nothing(false);
  const judgements: Array<CandidateJudgement | null> = [];
  for (const batch of splitCandidates(candidates)) {
    let result: PreviewCandidatesResult;
    try {
      result = await preview(batch);
    } catch {
      return nothing(true);
    }
    if (result.unavailable) return nothing(true);
    for (let index = 0; index < batch.length; index += 1) judgements.push(result.judgements[index] ?? null);
  }
  return { judgements, unavailable: false };
}

/**
 * A candidate for a declaration whose target goes in `field`: the declaration without that field.
 *
 * @param memberId - The declaring member.
 * @param body - The declaration, without its target.
 * @param field - Where each target ID goes.
 * @param targetIds - The IDs to judge it at.
 */
export function candidate(
  memberId: string,
  body: DeclarationBody,
  field: PreviewCandidate['target_field'],
  targetIds: readonly string[],
): PreviewCandidate {
  return { member_id: memberId, declaration: body, target_field: field, target_ids: [...new Set(targetIds)] };
}

/** The key that finds a candidate's judgement: its member, its declaration, and its target field. */
export function candidateKey(
  memberId: string,
  body: DeclarationBody,
  field: PreviewCandidate['target_field'],
): string {
  return JSON.stringify([memberId, field, body]);
}

/** Looks up bxapi's judgement of a candidate, by the declaration it judged. */
export interface JudgementLookup {
  /**
   * The rejections of a declaration at a target, an empty list when the session would accept it there, or `null`
   * when there is no answer for it: while the answer is out, when the preview failed, or for a target it didn't
   * judge.
   */
  rejections: (
    memberId: string,
    body: DeclarationBody,
    field: PreviewCandidate['target_field'],
    targetId: string,
  ) => readonly CandidateRejection[] | null;
  /** Whether the attack would be a melee or a missile attack at a target, or `null` when the answer doesn't say. */
  attackKind: (memberId: string, body: DeclarationBody, targetId: string) => 'melee' | 'missile' | null;
  /** Whether the answer for these candidates is still out. */
  pending: boolean;
  /** Whether the preview failed. */
  unavailable: boolean;
}

/** A lookup with no answers, for a menu that sends nothing. */
export const NO_JUDGEMENTS: JudgementLookup = {
  rejections: () => null,
  attackKind: () => null,
  pending: false,
  unavailable: false,
};

/**
 * Builds a lookup from candidates and bxapi's answers for them.
 *
 * @param candidates - The candidates, in the order they were sent.
 * @param answers - bxapi's answers, or `null` while they're out.
 */
export function lookupJudgements(
  candidates: readonly PreviewCandidate[],
  answers: Judgements | null,
): JudgementLookup {
  const byKey = new Map<string, CandidateJudgement>();
  candidates.forEach((c, index) => {
    const judgement = answers?.judgements[index];
    if (judgement) byKey.set(candidateKey(c.member_id, c.declaration, c.target_field), judgement);
  });
  return {
    rejections: (memberId, body, field, targetId) =>
      byKey.get(candidateKey(memberId, body, field))?.rejections[targetId] ?? null,
    attackKind: (memberId, body, targetId) =>
      byKey.get(candidateKey(memberId, body, 'target_group_id'))?.attack_kinds[targetId] ?? null,
    pending: answers === null,
    unavailable: answers?.unavailable ?? false,
  };
}

/** The answers already asked for, by state and candidates, so components that ask the same share one request. */
const answers = new Map<string, Promise<Judgements>>();

/** Forgets the answers. Tests call it between cases. */
export function resetJudgements(): void {
  answers.clear();
}

/**
 * Asks once for each state and list of candidates, and shares the answer.
 *
 * @param tableId - The table.
 * @param key - The state and the candidates, as one string.
 * @param candidates - The candidates.
 */
export function cachedJudgements(
  tableId: string,
  key: string,
  candidates: readonly PreviewCandidate[],
): Promise<Judgements> {
  let promise = answers.get(key);
  if (promise === undefined) {
    promise = judgeCandidates(candidates, (batch) => getApi().previewCandidates(tableId, batch));
    answers.set(key, promise);
    // Keep only the recent states.
    if (answers.size > 40) {
      const oldest = answers.keys().next().value;
      if (oldest !== undefined) answers.delete(oldest);
    }
  }
  return promise;
}

/**
 * bxapi's judgement of a member's candidates, asked once for each state of the round.
 *
 * @param candidates - The candidates.
 * @param state - What the answer depends on besides the candidates: the revision and the saved declarations.
 * @param enabled - Whether to ask at all.
 */
export function useJudgements(
  candidates: readonly PreviewCandidate[],
  state: string,
  enabled: boolean,
): JudgementLookup {
  const tableId = useTableId();
  const key = `${tableId}|${state}|${JSON.stringify(candidates)}`;
  const [answer, setAnswer] = useState<{ key: string; result: Judgements } | null>(null);
  useEffect(() => {
    if (!enabled || candidates.length === 0) return;
    let cancelled = false;
    void cachedJudgements(tableId, key, candidates).then((result) => {
      if (!cancelled) setAnswer((previous) => (previous?.key === key ? previous : { key, result }));
    });
    return () => {
      cancelled = true;
    };
  }, [key, enabled, candidates, tableId]);
  if (!enabled || candidates.length === 0) return NO_JUDGEMENTS;
  return lookupJudgements(candidates, answer?.key === key ? answer.result : null);
}

/**
 * The badge for a refusal that says the member can't reach the target from where they stand this round. Another
 * member's plan or the monsters' move can change it, and the row already shows the distance.
 */
const POSITION_BADGES: Readonly<Record<string, string>> = {
  'combat.attack.out_of_reach': 'Too far',
  'combat.attack.out_of_range': 'Too far',
  'magic.cast.out_of_range': 'Too far',
  'battle.declaration.member_out_of_reach': 'Too far',
  'battle.declaration.not_in_front_rank': 'Blocked',
};

/** The badge text for a position refusal, or `null` for any other code. */
export function positionBadge(code: string): string | null {
  return POSITION_BADGES[code] ?? null;
}
