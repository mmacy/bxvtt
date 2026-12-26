/**
 * The battle as the screen shows it now, in one object. A question that waits for an answer reads it each time the battle
 * changes, so its words are never older than the battle.
 */
import type { EncounterGroupView, TacticalTurnPreview, TacticalView } from '@bxvtt/shared/bxapi';
import type { Phase, Work } from '@bxvtt/shared/protocol';
import { memberName, type TextContext } from '@bxvtt/shared/text';
import { useMemo } from 'react';
import { useIsReferee, useTextContext } from '@/app';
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

/** A person who hasn't decided what some members declare for the next round. */
export interface Undecided {
  owner: string;
  members: readonly {
    name: string;
    /** Whether the member can declare a spell from memory. */
    spells: boolean;
    /** Whether the member can declare that they read a scroll. */
    scrolls: boolean;
  }[];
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
  /** The other people who haven't decided, between rounds. The person's own members never count. */
  undecided: readonly Undecided[];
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
  const ctx = useTextContext();
  return useMemo(() => {
    if (view === null || state === null) return null;
    const byOwner = new Map<string, Undecided['members']>();
    for (const option of state.options?.members ?? []) {
      const id = option.character_id;
      if (people.isMine(id) || !hasSomethingToDeclare(option)) continue;
      // What a confused member declares might not happen, so the round doesn't wait for it.
      if (people.isConfused(id)) continue;
      if (declarationState(state.declarations[id]) !== 'undecided') continue;
      const owner = people.ownerOf(id)?.name ?? (isReferee ? 'You' : 'The referee');
      const member = {
        name: memberName(id, ctx),
        spells: option.spells.length > 0,
        scrolls: option.scrolls.length > 0,
      };
      byOwner.set(owner, [...(byOwner.get(owner) ?? []), member]);
    }
    const undecided = [...byOwner].map(([owner, members]) => ({ owner, members }));
    return { view, turns: state.turns, phase, workOf, moved, groups, undecided, ctx };
  }, [view, state, phase, workOf, moved, groups, people, isReferee, ctx]);
}
