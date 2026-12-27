/**
 * The offer: each member's one-click choice on the battle board and the action bar.
 *
 * From the second round on, the offer is the action the member declared last round, which the server keeps for the
 * table. With the browser's "Suggest actions" setting on, a member with no usable action from last round is offered
 * a suggestion instead: the first of their plausible choices, listed in order from facts the view states, that
 * bxapi accepts.
 *
 * A retainer who deserts takes no other order than to flee, so their offer is the retreat, or a hold when they can't
 * move, whatever they declared last round and whatever the setting says.
 *
 * The client never judges whether an action works. It sends last round's action and the suggestions as candidates
 * in one round preview request, which bxapi judges beside the declarations already saved, so clicking an enabled
 * offer never declares a choice the session would refuse as the plan stands.
 */
import type { EncounterView } from '@bxvtt/shared/bxapi';
import type { DeclarationBody, PreviewCandidate } from '@bxvtt/shared/protocol';
import { describeRejection, groupName, type TextContext } from '@bxvtt/shared/text';
import { useEffect, useState } from 'react';
import { getApi, toParamMap, useTableId } from '@/app';
import { useMemorySession } from './useSnapshots';
import { candidate, FAILED_ANSWER_MS, judgeCandidates, sharedAnswer, type PreviewCandidates } from './judge';
import {
  afterTheMove,
  distanceNow,
  attackBody,
  attackLabel,
  backStabCause,
  attackManner,
  declarationBody,
  describeDeclaration,
  type DeclarationScene,
  hasArmour,
  liveGroups,
  meleeWeapon,
  memberDistance,
  memorizedSpells,
  type ActingMember,
  type AttackOption,
  type MemberGear,
  type SuggestionFacts,
} from './model';

/** The row's highlighted choice, in words for its button. */
export interface QuickAction {
  kind: 'melee' | 'missile' | 'cast' | 'close' | 'hold' | 'flee';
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
  /** `previous` for the action the member declared last round. A suggestion leaves it out. */
  source?: 'previous';
  /** Why bxapi refuses last round's action now, for an offer the board shows disabled, or `null`. */
  refused?: string | null;
  /**
   * What the button shows as its tooltip: bxapi's reason for refusing the close and attack, for a "Close in on"
   * suggestion that takes its place, or what a deserter does.
   */
  note?: string | null;
}

/** That last round's action would make another member's declared action fail, when bxapi gives no reason. */
export const BREAKS_ANOTHER_REASON = 'That would stop another declared action from working.';

export interface QuickFacts extends SuggestionFacts {
  /** Whether bxapi lists the member in `can_back_stab` this round. */
  canBackStab?: boolean;
}

/**
 * One of a member's plausible choices: an attack or a close in on a group, which bxapi judges at the group, a choice
 * without a target, which it judges in the whole plan, or a choice it needn't judge.
 */
export type QuickCandidate =
  | {
      type: 'attack';
      group: string;
      option: AttackOption;
      backStab: boolean;
      /** Whether the back-stab depends on a hide, whose roll the players don't see. */
      ifHidden?: boolean;
    }
  | { type: 'close'; group: string; body: DeclarationBody }
  | { type: 'planned'; action: QuickAction & { body: DeclarationBody } }
  | { type: 'unchecked'; action: QuickAction };

/**
 * A deserter's two choices: to flee, and to hold when they can't move. A retreat has no target for bxapi to judge it
 * at, so the check of the whole plan judges it.
 *
 * @param name - The deserter's name.
 */
export function deserterCandidates(name: string): QuickCandidate[] {
  return [
    {
      type: 'planned',
      action: {
        kind: 'flee',
        label: 'Flee',
        body: { action: 'move', move: 'retreat' },
        reason: null,
        checked: true,
        note: `${name} won't do anything but flee.`,
      },
    },
    {
      type: 'unchecked',
      action: {
        kind: 'hold',
        label: 'Hold',
        body: { action: 'hold' },
        reason: null,
        checked: false,
        note: `${name} wants to flee but can't move.`,
      },
    },
  ];
}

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
  member: ActingMember,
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
    ...(backStab && backStabCause(encounter, member.id) === 'hiding' ? { ifHidden: true } : {}),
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
  if (entry.type === 'unchecked' || entry.type === 'planned') return null;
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
  if (entry.type === 'unchecked' || entry.type === 'planned') return entry.action;
  if (entry.type === 'close') {
    const body = { ...entry.body, target_group_id: entry.group };
    return { kind: 'close', label: describeDeclaration(body, ctx, gear), body, reason: null, checked: true };
  }
  const { option, backStab, ifHidden } = entry;
  const body: DeclarationBody = { ...option.body, target_group_id: entry.group };
  const manner = attackManner(option, kind);
  const label = attackLabel(option, manner, groupName(entry.group, ctx), backStab, ifHidden);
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
) => Promise<{
  accepted: boolean;
  unavailable: boolean;
  /** Why the session would refuse the declaration itself, when it would. */
  rejections?: ReadonlyArray<{ code: string; params: Record<string, unknown> }>;
}>;

/** The most choices a member's quick action checks in the whole plan before it gives up, as 0.6.0 did. */
export const MAX_PLAN_CHECKS = 3;

/** What a member's offer is chosen from: last round's action, and the suggestions when the setting is on. */
export interface OfferInput {
  /** The member's declaration last round, from the declarations state's `previous`, or `null` for none. */
  previous: DeclarationBody | null;
  /** The member's suggestions, best first, from {@link quickCandidates}, or `null` when suggestions are off. */
  suggestions: readonly QuickCandidate[] | null;
  /**
   * With suggestions off, for a member who only closed in last round: their attacks from where they stand, from
   * {@link standingAttacks}. They're never offered. One that bxapi accepts says that the member has no need to close
   * in again.
   */
  standing?: readonly QuickCandidate[];
}

/** Whether a declaration closes in without an attack. */
export function isPlainClose(body: DeclarationBody): boolean {
  return body.action === 'move' && body.move === 'close';
}

/** The attacks from where the member stands, from {@link quickCandidates}. */
export function standingAttacks(list: readonly QuickCandidate[]): QuickCandidate[] {
  return list.filter((entry) => entry.type === 'attack' && !entry.option.close);
}

/** A way to send last round's action again, with the candidate bxapi judges it as. */
interface PreviousVariant {
  body: DeclarationBody;
  candidate: PreviewCandidate;
  target: string;
}

/**
 * The ways to send last round's action again that bxapi judges, in the order the board offers the first one it
 * accepts, or an empty list for an action without one target, such as a hold, a hide, or a retreat, which the board
 * offers without asking. An attack that closed in last round is tried from where the member stands first, so a
 * member who reached melee is offered the plain attack.
 *
 * @param memberId - The member.
 * @param declaration - Last round's declaration.
 */
export function previousVariants(memberId: string, declaration: DeclarationBody): PreviousVariant[] {
  const body = declarationBody(declaration);
  const group = body.target_group_id;
  if (group) {
    const { target_group_id: _group, ...open } = body;
    const bodies: DeclarationBody[] = [];
    if (body.action === 'attack' && body.move === 'close') {
      const { move: _move, ...standing } = open;
      bodies.push(standing);
    }
    bodies.push(open);
    return bodies.map((b) => ({
      body: { ...b, target_group_id: group },
      candidate: candidate(memberId, b, 'target_group_id', [group]),
      target: group,
    }));
  }
  const targets = body.targets ?? [];
  const [only] = targets;
  if (targets.length === 1 && only !== undefined) {
    const { targets: _targets, ...open } = body;
    return [{ body, candidate: candidate(memberId, open, 'targets', [only]), target: only }];
  }
  return [];
}

/** The icon kind of last round's action, for the action bar, which shows no repeat icon. */
function previousKind(body: DeclarationBody, kind: 'melee' | 'missile' | null): QuickAction['kind'] {
  if (body.action === 'attack')
    return kind === 'missile' ? 'missile' : body.move === 'close' ? 'close' : 'melee';
  if (body.action === 'cast') return 'cast';
  if (isPlainClose(body)) return 'close';
  return 'hold';
}

/**
 * Picks each member's offer, from one request that carries every member's candidates. Each candidate is judged in
 * place of its member's saved declaration, beside everyone else's.
 *
 * 1. Last round's action, when bxapi accepts it (or nothing could be checked). After a close without an attack, a
 *    member who can attack from where they stand gets no second close: the offer is that attack with suggestions on,
 *    and nothing with suggestions off.
 * 2. Otherwise, with suggestions on, the first suggestion bxapi accepts.
 * 3. Otherwise last round's action, disabled, with bxapi's reason.
 *
 * A readying last round counts as no action, because the item is in hand now.
 *
 * A candidate's judgement reports only its own rejections, so a choice it accepts can still make another member's
 * saved declaration fail, such as a close and attack that takes the last place in the front rank. So the choice is
 * checked once more in the whole plan before the board offers it (mmacy/osrlib-python#424: remove the check when
 * the judgement reports that). A member gets at most {@link MAX_PLAN_CHECKS} such checks for suggestions. Past them,
 * or when a check fails, the member gets the next suggestion that needs no judgement, such as Hold, or none.
 *
 * @param inputs - Each member's last round's action and suggestions.
 * @param gear - Each member's gear, to name weapons.
 * @param ctx - The text context.
 * @param preview - Sends one candidate preview request.
 * @param check - Checks one declaration in the whole plan.
 * @param scene - Which creatures are down and the player view, for the words of last round's action.
 */
export async function pickOffers(
  inputs: Readonly<Record<string, OfferInput>>,
  gear: Readonly<Record<string, MemberGear>>,
  ctx: TextContext,
  preview: PreviewCandidates,
  check: CheckDeclaration,
  scene: Omit<DeclarationScene, 'memberId'> = {},
): Promise<Record<string, QuickAction | null>> {
  const sent: PreviewCandidate[] = [];
  const push = (c: PreviewCandidate): number => sent.push(c) - 1;
  // Where each member's candidates sit in the request.
  const previousAt: Record<string, number[]> = {};
  const variantsOf: Record<string, PreviousVariant[]> = {};
  const suggestionAt: Record<string, Array<number | undefined>> = {};
  // A readying last round leaves the item in hand, so there is nothing to offer again, and the member gets the
  // suggestion or nothing.
  inputs = Object.fromEntries(
    Object.entries(inputs).map(([memberId, input]) => [
      memberId,
      input.previous?.action === 'ready_item' ? { ...input, previous: null } : input,
    ]),
  );
  for (const [memberId, input] of Object.entries(inputs)) {
    if (input.previous !== null) {
      const variants = previousVariants(memberId, input.previous);
      variantsOf[memberId] = variants;
      previousAt[memberId] = variants.map((v) => push(v.candidate));
    }
    suggestionAt[memberId] = (input.suggestions ?? input.standing ?? []).map((entry) => {
      const c = previewOf(memberId, entry);
      return c === null ? undefined : push(c);
    });
  }
  const answer = await judgeCandidates(sent, preview);
  const runCheck = async (memberId: string, body: DeclarationBody): ReturnType<CheckDeclaration> => {
    try {
      return await check(memberId, body);
    } catch {
      return { accepted: false, unavailable: true };
    }
  };
  const rejectionText = (
    memberId: string,
    rejection: { code: string; params: Record<string, unknown> },
    body: DeclarationBody,
  ) =>
    afterTheMove(
      rejection,
      describeRejection({ code: rejection.code, params: toParamMap(rejection.params) }, ctx),
      body,
      distanceNow(scene.view?.encounter, memberId, body),
    );

  /** The first of the suggestions that bxapi accepts. With `standing`, only an attack from where the member stands. */
  const suggest = async (
    memberId: string,
    list: readonly QuickCandidate[],
    standing = false,
  ): Promise<QuickAction | null> => {
    const memberGear = gear[memberId] ?? { wielded: [], items: [] };
    let checks = 0;
    // bxapi's reason for refusing the close and attack, for the plain close that follows it.
    let closeRefusal: string | null = null;
    for (const [place, entry] of list.entries()) {
      if (standing && (entry.type !== 'attack' || entry.option.close)) continue;
      if (entry.type === 'planned') {
        const verdict = await runCheck(memberId, entry.action.body);
        // Only a refusal of the choice itself rules it out. The session decides the rest when the round resolves.
        if (verdict.accepted || verdict.unavailable || (verdict.rejections ?? []).length === 0)
          return entry.action;
        continue;
      }
      const index = suggestionAt[memberId]?.[place];
      if (index === undefined) return quickAction(entry, null, ctx, memberGear);
      if (entry.type === 'unchecked' || checks >= MAX_PLAN_CHECKS) continue;
      const judgement = answer.judgements[index];
      const rejections = judgement?.rejections[entry.group] ?? null;
      if (entry.type === 'attack' && entry.option.close && !entry.backStab) {
        const first = rejections?.[0];
        closeRefusal = first ? rejectionText(memberId, first, entry.option.body) : null;
      }
      if (!judgement || rejections?.length !== 0) continue;
      const action = quickAction(entry, judgement.attack_kinds[entry.group] ?? null, ctx, memberGear);
      if (entry.type === 'close' && closeRefusal !== null) action.note = closeRefusal;
      if (action.body === null) return action;
      checks += 1;
      const verdict = await runCheck(memberId, action.body);
      if (verdict.accepted) return action;
      // Without an answer nothing more can be checked, so only a choice that needs no check remains.
      if (verdict.unavailable) checks = MAX_PLAN_CHECKS;
    }
    return null;
  };

  const pickFor = async (memberId: string, input: OfferInput): Promise<QuickAction | null> => {
    const memberGear = gear[memberId] ?? { wielded: [], items: [] };
    const offerPrevious = (
      body: DeclarationBody,
      kind: 'melee' | 'missile' | null,
      refused: string | null,
    ): QuickAction => ({
      kind: previousKind(body, kind),
      label: describeDeclaration(body, ctx, memberGear, kind, { ...scene, memberId }),
      body,
      reason: null,
      checked: true,
      source: 'previous',
      refused,
    });
    if (input.previous !== null) {
      const original = declarationBody(input.previous);
      const variants = variantsOf[memberId] ?? [];
      let refusal: string | null = null;
      if (variants.length === 0) {
        // The session accepts a hold whatever the plan. Any other action without one target, such as a hide, a
        // retreat, or a magic missile at several monsters, can't be a candidate, so the whole plan judges it: a
        // spell cast last round may be spent, and a monster it aimed at may be dead.
        if (original.action === 'hold') return offerPrevious(original, null, null);
        const verdict = await runCheck(memberId, original);
        if (verdict.accepted || verdict.unavailable) return offerPrevious(original, null, null);
        const own = verdict.rejections?.[0];
        refusal = own ? rejectionText(memberId, own, original) : BREAKS_ANOTHER_REASON;
        const suggestion = input.suggestions === null ? null : await suggest(memberId, input.suggestions);
        return suggestion ?? offerPrevious(original, null, refusal);
      }
      // Nothing can be checked without an answer.
      if (answer.unavailable) return offerPrevious(original, null, null);
      // bxapi accepts a close at melee distance too, so a member who closed in last round and can attack from where
      // they stand isn't offered the close again, or **Declare all** would close in every round and never attack.
      const attacks = input.suggestions ?? input.standing;
      if (isPlainClose(original) && attacks !== undefined) {
        const attack = await suggest(memberId, attacks, true);
        if (attack !== null) return input.suggestions === null ? null : attack;
      }
      for (const [place, variant] of variants.entries()) {
        const judgement = answer.judgements[previousAt[memberId]?.[place] ?? -1];
        // The server judges a candidate only for a member who can still act, so there is nothing to go on.
        if (!judgement) return offerPrevious(original, null, null);
        const rejections = judgement.rejections[variant.target] ?? [];
        const kind = judgement.attack_kinds[variant.target] ?? null;
        const first = rejections[0];
        if (first) {
          // The reason shown is the one for the action as declared, which is the last way tried.
          refusal = rejectionText(memberId, first, variant.body);
          continue;
        }
        const verdict = await runCheck(memberId, variant.body);
        if (verdict.accepted || verdict.unavailable) return offerPrevious(variant.body, kind, null);
        const own = verdict.rejections?.[0];
        refusal ??= own ? rejectionText(memberId, own, variant.body) : BREAKS_ANOTHER_REASON;
      }
      const suggestion = input.suggestions === null ? null : await suggest(memberId, input.suggestions);
      return suggestion ?? offerPrevious(original, null, refusal ?? BREAKS_ANOTHER_REASON);
    }
    return input.suggestions === null ? null : suggest(memberId, input.suggestions);
  };

  const entries = Object.entries(inputs);
  const results = await Promise.all(entries.map(([memberId, input]) => pickFor(memberId, input)));
  const picked: Record<string, QuickAction | null> = {};
  entries.forEach(([memberId], index) => {
    picked[memberId] = results[index] ?? null;
  });
  return picked;
}

/**
 * Picks each member's suggestion, as {@link pickOffers} does for a member with no action from last round.
 *
 * @param lists - Each member's candidates, best first, from {@link quickCandidates}.
 * @param gear - Each member's gear, to name weapons.
 * @param ctx - The text context.
 * @param preview - Sends one candidate preview request.
 * @param check - Checks one declaration in the whole plan.
 */
export function pickQuickActions(
  lists: Readonly<Record<string, readonly QuickCandidate[]>>,
  gear: Readonly<Record<string, MemberGear>>,
  ctx: TextContext,
  preview: PreviewCandidates,
  check: CheckDeclaration,
): Promise<Record<string, QuickAction | null>> {
  const inputs: Record<string, OfferInput> = {};
  for (const [memberId, list] of Object.entries(lists))
    inputs[memberId] = { previous: null, suggestions: list };
  return pickOffers(inputs, gear, ctx, preview, check);
}

/** The quick actions of one answer, and whether bxapi's preview failed, so the answer is asked for again later. */
interface QuickPick {
  picked: Record<string, QuickAction | null>;
  failed: boolean;
}

/** No scene, for a caller that has none. */
const NO_SCENE: Omit<DeclarationScene, 'memberId'> = {};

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
 * Each member's offer for the state of the round. While bxapi's answer for this state is out, it keeps the
 * previous answer and says it's pending, so the board shows the old button as `loading` rather than a stale
 * choice that could be clicked, or a gap.
 *
 * @param lists - Each member's last round's action and suggestions, for the members who can take one now.
 * @param gear - Each member's gear, to name weapons.
 * @param ctx - The text context.
 * @param state - What the answer depends on besides the candidates: the game's revision and the saved
 *   declarations.
 * @param enabled - Whether to ask at all, such as not once the battle has ended.
 * @param scene - Which creatures are down and the player view, for the words of last round's action. Pass a
 *   stable object.
 */
export function useQuickActions(
  lists: Readonly<Record<string, OfferInput>>,
  gear: Readonly<Record<string, MemberGear>>,
  ctx: TextContext,
  state: string,
  enabled: boolean,
  scene: Omit<DeclarationScene, 'memberId'> = NO_SCENE,
): QuickAnswer {
  const tableId = useTableId();
  // A restored save starts at revision 0 again, so the session tells its answers from the game's before.
  const key = `${useMemorySession()}|${state}|${JSON.stringify(lists)}`;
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
        const picked = await pickOffers(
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
          scene,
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
  }, [key, enabled, lists, gear, ctx, tableId, retries, scene]);
  if (!enabled) return { actions: null, pending: false };
  return { actions: answer?.picked ?? null, pending: answer?.key !== key };
}
