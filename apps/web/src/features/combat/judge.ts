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
import { useMemorySession } from './useSnapshots';

/** Sends one preview request. */
export type PreviewCandidates = (candidates: readonly PreviewCandidate[]) => Promise<PreviewCandidatesResult>;

/** bxapi's answers for a list of candidates, in its order. */
export interface Judgements {
  /** One entry per candidate, or `null` for a candidate the server didn't judge. */
  judgements: Array<CandidateJudgement | null>;
  /** Whether the preview failed, so nothing was judged. */
  unavailable: boolean;
}

/** One piece of a candidate in a request: the candidate's place in the list, with some or all of its targets. */
interface CandidatePiece {
  source: number;
  candidate: PreviewCandidate;
}

/**
 * Splits candidates into requests that keep within the server's limits, in order, and drops nothing (spec 218, N-2):
 * a candidate with more targets than a request takes goes out in pieces, one per request. A menu almost always fits
 * in one request.
 *
 * @param candidates - The candidates, in order.
 */
export function splitCandidates(candidates: readonly PreviewCandidate[]): CandidatePiece[][] {
  const batches: CandidatePiece[][] = [];
  let batch: CandidatePiece[] = [];
  let targets = 0;
  const push = (piece: CandidatePiece) => {
    const size = piece.candidate.target_ids.length;
    if (
      batch.length > 0 &&
      (batch.length >= MAX_PREVIEW_CANDIDATES || targets + size > MAX_PREVIEW_TARGETS)
    ) {
      batches.push(batch);
      batch = [];
      targets = 0;
    }
    batch.push(piece);
    targets += size;
  };
  candidates.forEach((candidate, source) => {
    const ids = candidate.target_ids;
    if (ids.length <= MAX_PREVIEW_TARGETS) {
      push({ source, candidate });
      return;
    }
    for (let at = 0; at < ids.length; at += MAX_PREVIEW_TARGETS)
      push({ source, candidate: { ...candidate, target_ids: ids.slice(at, at + MAX_PREVIEW_TARGETS) } });
  });
  if (batch.length > 0) batches.push(batch);
  return batches;
}

/** One answer for a candidate sent in pieces: every piece's rejections and attack kinds together. */
function mergeJudgements(
  known: CandidateJudgement | null | undefined,
  next: CandidateJudgement | null,
): CandidateJudgement | null {
  if (next === null) return known ?? null;
  if (!known) return next;
  return {
    ...known,
    rejections: { ...known.rejections, ...next.rejections },
    attack_kinds: { ...known.attack_kinds, ...next.attack_kinds },
  };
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
  const judgements: Array<CandidateJudgement | null> = candidates.map(() => null);
  for (const batch of splitCandidates(candidates)) {
    let result: PreviewCandidatesResult;
    try {
      result = await preview(batch.map((piece) => piece.candidate));
    } catch {
      return nothing(true);
    }
    if (result.unavailable) return nothing(true);
    batch.forEach((piece, index) => {
      judgements[piece.source] = mergeJudgements(judgements[piece.source], result.judgements[index] ?? null);
    });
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

/**
 * How long a failed answer stays shared before the next component that asks sends a new request. The server waits as
 * long before it asks bxapi again for a failed preview of the stored declarations.
 */
export const FAILED_ANSWER_MS = 5000;

/**
 * Returns the answer already asked for under `key`, or asks with `ask` and keeps the answer, so components that ask
 * the same share one request. A successful answer stays until the cache passes `limit` entries. An answer that
 * `failed` says failed stays for {@link FAILED_ANSWER_MS} and is then forgotten, so a preview that failed once is
 * asked again rather than left unjudged for the rest of the state.
 *
 * @param cache - The answers, by key.
 * @param key - The state and the request, as one string.
 * @param limit - How many answers to keep.
 * @param ask - Sends the request.
 * @param failed - Whether an answer is a failure.
 */
export function sharedAnswer<T>(
  cache: Map<string, Promise<T>>,
  key: string,
  limit: number,
  ask: () => Promise<T>,
  failed: (answer: T) => boolean,
): Promise<T> {
  const known = cache.get(key);
  if (known !== undefined) return known;
  const promise = ask();
  cache.set(key, promise);
  void promise.then((answer) => {
    if (!failed(answer)) return;
    setTimeout(() => {
      if (cache.get(key) === promise) cache.delete(key);
    }, FAILED_ANSWER_MS);
  });
  // Keep only the recent states.
  if (cache.size > limit) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return promise;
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
  return sharedAnswer(
    answers,
    key,
    40,
    () => judgeCandidates(candidates, (batch) => getApi().previewCandidates(tableId, batch)),
    (answer) => answer.unavailable,
  );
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
  // A restored save starts at revision 0 again, so the session tells its answers from the game's before.
  const key = `${useMemorySession()}|${state}|${JSON.stringify(candidates)}`;
  const [answer, setAnswer] = useState<{ key: string; result: Judgements } | null>(null);
  // Counts the retries after a failed answer, so the effect asks again once the failure is forgotten.
  const [retries, setRetries] = useState(0);
  useEffect(() => {
    if (!enabled || candidates.length === 0) return;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    void cachedJudgements(tableId, key, candidates).then((result) => {
      if (cancelled) return;
      setAnswer((previous) =>
        previous?.key === key && previous.result === result ? previous : { key, result },
      );
      if (result.unavailable) retry = setTimeout(() => setRetries((n) => n + 1), FAILED_ANSWER_MS);
    });
    return () => {
      cancelled = true;
      clearTimeout(retry);
    };
  }, [key, enabled, candidates, tableId, retries]);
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
