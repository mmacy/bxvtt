/**
 * The quick action: each member's highlighted one-click choice on the battle board and the action bar.
 *
 * The client never judges whether an attack reaches. It lists each member's plausible choices in order, from facts
 * the view states, and sends them all as candidates in one round preview request, which bxapi judges beside the
 * declarations already saved. The quick action is the first choice bxapi accepts, so clicking it never declares a
 * choice the session would refuse as the plan stands.
 */
import type { EncounterView, MemberView } from '@bxvtt/shared/bxapi';
import type { DeclarationBody, PreviewCandidate } from '@bxvtt/shared/protocol';
import { groupName, type TextContext } from '@bxvtt/shared/text';
import { useEffect, useState } from 'react';
import { getApi, useTableId } from '@/app';
import { candidate, FAILED_ANSWER_MS, judgeCandidates, sharedAnswer, type PreviewCandidates } from './judge';
import {
  attackBody,
  attackManner,
  describeDeclaration,
  hasArmour,
  liveGroups,
  meleeWeapon,
  memberDistance,
  memorizedSpells,
  type AttackOption,
  type MemberGear,
  type SuggestionFacts,
} from './model';

/** The row's highlighted choice, in words for its button. */
export interface QuickAction {
  kind: 'melee' | 'missile' | 'cast' | 'close' | 'hold';
  label: string;
  /** What the button declares, or `null` for a choice that opens the composer (a spell). */
  body: DeclarationBody | null;
  /** Why the suggestion is to hold, shown under the member's name. */
  reason: string | null;
  /**
   * Whether bxapi's preview has to accept the choice before the board offers it. A spell, which only opens the
   * composer, and a hold, which the session always accepts, don't need it.
   */
  checked: boolean;
}

export interface QuickFacts extends SuggestionFacts {
  /** Whether bxapi lists the member in `can_back_stab` this round. */
  canBackStab?: boolean;
}

/**
 * One of a member's plausible choices: an attack or a close in on a group, which bxapi judges, or a choice it
 * needn't judge.
 */
export type QuickCandidate =
  | {
      type: 'attack';
      group: string;
      option: AttackOption;
      backStab: boolean;
    }
  | { type: 'close'; group: string; body: DeclarationBody }
  | { type: 'unchecked'; action: QuickAction };

/**
 * A member's plausible one-click choices, best first. bxapi judges every attack and move, and the board offers
 * the first one it accepts:
 *
 * 1. A back-stab on the nearest group, for a member bxapi lists in `can_back_stab`, from where they stand and
 *    then closing in.
 * 2. An attack on the nearest group from where the member stands, with the wielded melee weapon.
 * 3. An attack on the nearest group from where the member stands, with each wielded missile weapon.
 * 4. The Cast tab, for a member with a spell memorized. It never casts for them.
 * 5. For a member who looks like a front-line fighter (in the party's `front_rank`, wielding a real melee weapon,
 *    wearing armour or a shield, of a class that casts no spells, and not `immobile`): closing in and attacking
 *    the nearest group, then closing in without attacking.
 * 6. Holding, for any other member without a missile weapon.
 *
 * @param member - The member.
 * @param encounter - The encounter view.
 * @param gear - The member's gear.
 * @param facts - What the class catalog and bxapi's lists say about the member.
 */
export function quickCandidates(
  member: MemberView,
  encounter: EncounterView | null,
  gear: MemberGear,
  facts: QuickFacts,
): QuickCandidate[] {
  if (encounter === null) return [];
  const groups = liveGroups(encounter);
  const nearest = [...groups].sort((a, b) => memberDistance(a, member.id) - memberDistance(b, member.id))[0];
  if (!nearest) return [];
  const group = nearest.id;
  const list: QuickCandidate[] = [];
  const melee = meleeWeapon(gear);
  const immobile = encounter.immobile.includes(member.id);
  const attack = (weapon: typeof melee, close: boolean, backStab: boolean): QuickCandidate => ({
    type: 'attack',
    group,
    option: { close, weapon, body: attackBody(weapon, { close, backStab }) },
    backStab,
  });

  if (facts.canBackStab) {
    list.push(attack(melee, false, true));
    if (!immobile) list.push(attack(melee, true, true));
  }
  list.push(attack(melee, false, false));
  for (const weapon of gear.wielded) {
    if (weapon.missile && weapon.id !== melee?.id) list.push(attack(weapon, false, false));
  }
  if (memorizedSpells(member).length > 0) {
    list.push({
      type: 'unchecked',
      action: { kind: 'cast', label: 'Choose a spell', body: null, reason: null, checked: false },
    });
    return list;
  }
  const fighter =
    encounter.front_rank.includes(member.id) &&
    gear.wielded.some((w) => w.melee && !w.improvised) &&
    hasArmour(member) &&
    !facts.casts &&
    !immobile;
  if (fighter) {
    list.push(attack(melee, true, false));
    list.push({ type: 'close', group, body: { action: 'move', move: 'close' } });
  } else if (!gear.wielded.some((w) => w.missile)) {
    // A member with no way to strike from afar who isn't a front-line fighter holds when bxapi refuses the attack.
    list.push({
      type: 'unchecked',
      action: { kind: 'hold', label: 'Hold', body: { action: 'hold' }, reason: null, checked: false },
    });
  }
  return list;
}

/** The candidate that bxapi judges for a quick candidate, or `null` for one it needn't judge. */
function previewOf(memberId: string, entry: QuickCandidate): PreviewCandidate | null {
  if (entry.type === 'unchecked') return null;
  const body = entry.type === 'attack' ? entry.option.body : entry.body;
  return candidate(memberId, body, 'target_group_id', [entry.group]);
}

/**
 * The quick action for a candidate bxapi accepted, with its label from the preview's `attack_kinds`.
 *
 * @param entry - The candidate.
 * @param kind - The preview's `attack_kinds` entry for the group, or `null` when it has none.
 * @param ctx - The text context.
 * @param gear - The member's gear, to name weapons.
 */
export function quickAction(
  entry: QuickCandidate,
  kind: 'melee' | 'missile' | null,
  ctx: TextContext,
  gear: MemberGear,
): QuickAction {
  if (entry.type === 'unchecked') return entry.action;
  if (entry.type === 'close') {
    const body = { ...entry.body, target_group_id: entry.group };
    return { kind: 'close', label: describeDeclaration(body, ctx, gear), body, reason: null, checked: true };
  }
  const { option, backStab } = entry;
  const body: DeclarationBody = { ...option.body, target_group_id: entry.group };
  const the = groupName(entry.group, ctx);
  const weapon = option.weapon?.name;
  const manner = attackManner(option, kind);
  let label: string;
  if (backStab) label = `Back-stab ${the}${option.close ? ', closing in' : ''}`;
  else if (manner === 'throw')
    label = option.close ? `Close in and throw ${weapon} at ${the}` : `Throw ${weapon} at ${the}`;
  else if (manner === 'shoot')
    label = option.close ? `Close in and shoot at ${the} with ${weapon}` : `Shoot at ${the} with ${weapon}`;
  else label = `Attack ${the}${weapon ? ` with ${weapon}` : ''}${option.close ? ', closing in' : ''}`;
  const icon: QuickAction['kind'] = manner !== 'strike' ? 'missile' : option.close ? 'close' : 'melee';
  return { kind: icon, label, body, reason: null, checked: true };
}

/**
 * Previews one declaration in the whole plan and says whether the session would accept it and every saved
 * declaration it accepted before. `unavailable` is true when the preview failed.
 */
export type CheckDeclaration = (
  memberId: string,
  body: DeclarationBody,
) => Promise<{ accepted: boolean; unavailable: boolean }>;

/** The most choices a member's quick action checks in the whole plan before it gives up, as 0.6.0 did. */
export const MAX_PLAN_CHECKS = 3;

/**
 * Picks each member's quick action: the first of their candidates that bxapi accepts, from one request that carries
 * every member's candidates. Each candidate is judged in place of its member's saved declaration, beside everyone
 * else's.
 *
 * A candidate's judgement reports only its own rejections, so a choice it accepts can still make another member's
 * saved declaration fail, such as a close and attack that takes the last place in the front rank. So the choice is
 * checked once more in the whole plan before the board offers it (mmacy/osrlib-python#424: remove the check when
 * the judgement reports that). A member gets at most {@link MAX_PLAN_CHECKS} such checks. Past them, or when a check
 * fails, the member gets the next choice that needs no judgement, such as Hold, or no quick action.
 *
 * @param lists - Each member's candidates, best first, from {@link quickCandidates}.
 * @param gear - Each member's gear, to name weapons.
 * @param ctx - The text context.
 * @param preview - Sends one candidate preview request.
 * @param check - Checks one declaration in the whole plan.
 */
export async function pickQuickActions(
  lists: Readonly<Record<string, readonly QuickCandidate[]>>,
  gear: Readonly<Record<string, MemberGear>>,
  ctx: TextContext,
  preview: PreviewCandidates,
  check: CheckDeclaration,
): Promise<Record<string, QuickAction | null>> {
  const sent: PreviewCandidate[] = [];
  // Where each member's candidates sit in the request, by their place in the member's list.
  const positions: Record<string, Array<number | undefined>> = {};
  for (const [memberId, list] of Object.entries(lists)) {
    positions[memberId] = list.map((entry) => {
      const c = previewOf(memberId, entry);
      if (c === null) return undefined;
      sent.push(c);
      return sent.length - 1;
    });
  }
  const answer = await judgeCandidates(sent, preview);
  const pickFor = async (memberId: string, list: readonly QuickCandidate[]): Promise<QuickAction | null> => {
    const memberGear = gear[memberId] ?? { wielded: [], items: [] };
    let checks = 0;
    for (const [place, entry] of list.entries()) {
      const index = positions[memberId]?.[place];
      if (index === undefined) return quickAction(entry, null, ctx, memberGear);
      if (entry.type === 'unchecked' || checks >= MAX_PLAN_CHECKS) continue;
      const judgement = answer.judgements[index];
      if (!judgement || (judgement.rejections[entry.group] ?? null)?.length !== 0) continue;
      const action = quickAction(entry, judgement.attack_kinds[entry.group] ?? null, ctx, memberGear);
      if (action.body === null) return action;
      checks += 1;
      let verdict: { accepted: boolean; unavailable: boolean };
      try {
        verdict = await check(memberId, action.body);
      } catch {
        verdict = { accepted: false, unavailable: true };
      }
      if (verdict.accepted) return action;
      // Without an answer nothing more can be checked, so only a choice that needs no check remains.
      if (verdict.unavailable) checks = MAX_PLAN_CHECKS;
    }
    return null;
  };
  const entries = Object.entries(lists);
  const results = await Promise.all(entries.map(([memberId, list]) => pickFor(memberId, list)));
  const picked: Record<string, QuickAction | null> = {};
  entries.forEach(([memberId], index) => {
    picked[memberId] = results[index] ?? null;
  });
  return picked;
}

/** The quick actions of one answer, and whether bxapi's preview failed, so the answer is asked for again later. */
interface QuickPick {
  picked: Record<string, QuickAction | null>;
  failed: boolean;
}

/** The answers already asked for, by state, so the board and the action bar share one set of requests. */
const answers = new Map<string, Promise<QuickPick>>();

/** Forgets the answers. Tests call it between cases. */
export function resetQuickActions(): void {
  answers.clear();
}

/** Each member's quick action, and whether bxapi's answer for the current state is still out. */
export interface QuickAnswer {
  /**
   * The quick actions of the latest answer, by member, or `null` before any answer. While `pending`, they are the
   * previous state's, so a button can stay in place as `loading` and nothing moves.
   */
  actions: Record<string, QuickAction | null> | null;
  /** Whether the answer for the current state is still out, so a quick action shown now must not be clicked. */
  pending: boolean;
}

/**
 * Each member's quick action for the state of the round. While bxapi's answer for this state is out, it keeps the
 * previous answer and says it's pending, so the board shows the old button as `loading` rather than a stale
 * choice that could be clicked, or a gap.
 *
 * @param lists - Each member's candidates, from {@link quickCandidates}, for the members who can take one now.
 * @param gear - Each member's gear, to name weapons.
 * @param ctx - The text context.
 * @param state - What the answer depends on besides the candidates: the game's revision and the saved
 *   declarations.
 * @param enabled - Whether to ask at all, such as not once the battle has ended.
 */
export function useQuickActions(
  lists: Readonly<Record<string, readonly QuickCandidate[]>>,
  gear: Readonly<Record<string, MemberGear>>,
  ctx: TextContext,
  state: string,
  enabled: boolean,
): QuickAnswer {
  const tableId = useTableId();
  const key = `${tableId}|${state}|${JSON.stringify(lists)}`;
  const [answer, setAnswer] = useState<{ key: string; picked: Record<string, QuickAction | null> } | null>(
    null,
  );
  // Counts the retries after a failed answer, so the effect asks again once the failure is forgotten.
  const [retries, setRetries] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const promise = sharedAnswer(
      answers,
      key,
      20,
      async () => {
        let failed = false;
        const picked = await pickQuickActions(
          lists,
          gear,
          ctx,
          async (candidates) => {
            try {
              const result = await getApi().previewCandidates(tableId, candidates);
              if (result.unavailable) failed = true;
              return result;
            } catch (error) {
              failed = true;
              throw error;
            }
          },
          async (memberId, body) => {
            try {
              const result = await getApi().checkDeclaration(tableId, memberId, body);
              if (result.unavailable) failed = true;
              return result;
            } catch (error) {
              failed = true;
              throw error;
            }
          },
        );
        return { picked, failed };
      },
      (answer) => answer.failed,
    );
    void promise.then(({ picked, failed }) => {
      if (cancelled) return;
      // The effect runs again whenever the caller builds new lists, so it sets the answer only once per answer.
      setAnswer((previous) =>
        previous?.key === key && previous.picked === picked ? previous : { key, picked },
      );
      if (failed) retry = setTimeout(() => setRetries((n) => n + 1), FAILED_ANSWER_MS);
    });
    return () => {
      cancelled = true;
      clearTimeout(retry);
    };
  }, [key, enabled, lists, gear, ctx, tableId, retries]);
  if (!enabled) return { actions: null, pending: false };
  return { actions: answer?.picked ?? null, pending: answer?.key !== key };
}
