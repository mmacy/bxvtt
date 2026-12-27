/**
 * The battle as the screen shows it now, in one object. A question that waits for an answer reads it each time the battle
 * changes, so its words are never older than the battle.
 */
import type {
  EncounterGroupView,
  TacticalDeclarationOption,
  TacticalTurnPreview,
  TacticalView,
} from '@bxvtt/shared/bxapi';
import type { Phase, Work } from '@bxvtt/shared/protocol';
import { memberName, type TextContext } from '@bxvtt/shared/text';
import { useMemo } from 'react';
import { useAlone, useIsReferee, useNoReferee, useTextContext } from '@/app';
import {
  useEncounterGroups,
  useMoved,
  usePhase,
  useShownPeople,
  useTacticalSlice,
  useTacticalView,
  useWorkOf,
} from './hooks';
import { declarationState, hasSomethingToDeclare } from './model';

/**
 * What a member can't do in a round that starts before anyone declares for them: cast a spell, read a scroll, attack with
 * a slow weapon, leave melee by a fighting withdrawal or a retreat, or leave it by a retreat alone.
 */
export type Loss = 'spell' | 'scroll' | 'slow' | 'moves' | 'retreat';

/** The members for whom somebody has yet to decide what they declare for the next round. */
export interface Undecided {
  /**
   * The people who decide for them, "You" or "The referee" first, without the person who reads this. A member whom nobody
   * plays adds none.
   */
  people: readonly string[];
  /** Every undecided member, the person's own among them. */
  members: readonly { name: string; losses: readonly Loss[] }[];
  /** Whether any of the members is somebody else's to decide for. Only then does starting the round open a question. */
  others: boolean;
}

/** What a member loses in a round that starts without their declaration: each choice that the game offers them. */
function lossesOf(option: TacticalDeclarationOption): Loss[] {
  const withdraws = option.moves.includes('fighting_withdrawal');
  const losses: [Loss, boolean][] = [
    ['spell', option.spells.length > 0],
    ['scroll', option.scrolls.length > 0],
    ['slow', option.slow_weapons.length > 0],
    ['moves', withdraws],
    ['retreat', !withdraws && option.moves.includes('retreat')],
  ];
  return losses.flatMap(([loss, offered]) => (offered ? [loss] : []));
}

export interface BattleNow {
  view: TacticalView;
  /** What each acting member may do, by member. Empty between rounds. */
  turns: Readonly<Record<string, TacticalTurnPreview>>;
  phase: Phase | null;
  /** What a member can still do. */
  workOf: (id: string) => Work;
  /** The members who have moved this round, as far as this browser knows (see {@link movedThisRound}). */
  moved: ReadonlySet<string>;
  groups: readonly EncounterGroupView[] | undefined;
  /** The members who are undecided between rounds. */
  undecided: Undecided;
  ctx: TextContext;
}

/**
 * What a member loses when their turn ends now. Movement left over after a move is no loss, so it leaves the list.
 */
export function lossOf(battle: Pick<BattleNow, 'workOf' | 'moved'>, id: string): Work {
  const left = battle.workOf(id);
  return battle.moved.has(id) ? { ...left, movement: false } : left;
}

/** The battle that the screen shows, or `null` when there is none. */
export function useBattleNow(): BattleNow | null {
  const view = useTacticalView();
  const { state } = useTacticalSlice();
  const phase = usePhase();
  const workOf = useWorkOf();
  const moved = useMoved();
  const groups = useEncounterGroups();
  const people = useShownPeople();
  const isReferee = useIsReferee();
  const noReferee = useNoReferee();
  const alone = useAlone();
  const ctx = useTextContext();
  return useMemo(() => {
    if (view === null || state === null) return null;
    const owners = new Set<string>();
    const members: Undecided['members'][number][] = [];
    let nobodyPlaysOne = false;
    let others = false;
    for (const option of state.options?.members ?? []) {
      const id = option.character_id;
      if (!hasSomethingToDeclare(option)) continue;
      const owner = people.ownerOf(id)?.name;
      // Anyone may give the orders of a member whom nobody plays, so with friends in the game they are nobody's own.
      const anyones = owner === undefined && noReferee && !alone;
      // What a confused member declares might not happen, so the round doesn't wait for it.
      if (people.isConfused(id)) continue;
      if (declarationState(state.declarations[id]) !== 'undecided') continue;
      members.push({ name: memberName(id, ctx), losses: lossesOf(option) });
      if (people.isMine(id) && !anyones) continue;
      others = true;
      if (owner === undefined) nobodyPlaysOne = true;
      else owners.add(owner);
    }
    // The referee gives the orders of a member whom nobody plays. A game with no referee has nobody to name for one.
    const referee = nobodyPlaysOne && !noReferee ? [isReferee ? 'You' : 'The referee'] : [];
    const undecided = { people: [...referee, ...owners], members, others };
    return { view, turns: state.turns, phase, workOf, moved, groups, undecided, ctx };
  }, [view, state, phase, workOf, moved, groups, people, isReferee, noReferee, alone, ctx]);
}
