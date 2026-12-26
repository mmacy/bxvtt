/**
 * The confirmations of a battle on the grid (spec 4.5, C1 to C7), as plain data. Each asks before a step that can't
 * be undone and that leaves something unused or someone behind. The text is the spec's.
 */
import { joinList } from '@bxvtt/shared/text';
import type { BattleNow, Undecided } from './battleNow';
import type { Phase, Work } from './tactics';

/** What a confirmation dialog shows. */
export interface Draft {
  id: 'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'C6' | 'C7';
  title: string;
  body: string;
  confirm: string;
}

/** A question that waits for an answer. */
export interface Confirmation {
  /**
   * The members whose turns it is about. The question is over when none of them still acts with the user giving their
   * orders.
   */
  memberIds?: readonly string[];
  /**
   * What the dialog shows in the battle as it is now, or `null` when the question is over: its action is no longer
   * offered, or nobody loses anything by it. The dialog asks again each time the battle changes.
   */
  words: (now: BattleNow) => Draft | null;
  /** Does what the confirm button says. */
  run: (now: BattleNow) => void;
}

/** What an undecided member can't do in a round that starts without their declaration, or `null` for nothing to say. */
function undeclaredLoss({ spells, scrolls }: { spells: boolean; scrolls: boolean }): string | null {
  const lost = [spells ? 'cast a spell' : null, scrolls ? 'read a scroll' : null].filter(
    (entry): entry is string => entry !== null,
  );
  return lost.length === 0 ? null : joinList(lost, 'or');
}

/** C1: starting a round while another person's member has something to declare and is undecided. */
export function startRound(round: number, undecided: readonly Undecided[]): Draft {
  const losses = new Map<string, string[]>();
  for (const member of undecided.flatMap(({ members }) => members)) {
    const loss = undeclaredLoss(member);
    if (loss !== null) losses.set(loss, [...(losses.get(loss) ?? []), member.name]);
  }
  return {
    id: 'C1',
    title: `Start round ${round}?`,
    body: [
      ...undecided.map(
        ({ owner, members }) =>
          `${owner} ${owner === 'You' ? "haven't" : "hasn't"} decided for ${joinList(members.map(({ name }) => name))}.`,
      ),
      ...[...losses].map(([loss, names]) => `${joinList(names)} won't get to ${loss} this round.`),
    ].join(' '),
    confirm: `Start round ${round}`,
  };
}

/** C2: ending the party's turn while an acting member still has work. */
export function endPartyTurn(names: readonly string[]): Draft {
  return {
    id: 'C2',
    title: "End the party's turn?",
    body: `${joinList(names)} won't get to act this round.`,
    confirm: "End the party's turn",
  };
}

const PHASE_NAMES: Record<Phase, string> = {
  movement: 'movement',
  missiles: 'missile fire',
  spells: 'spells',
  melee: 'melee',
};

/** What members left in a passed phase lose, as the sentence says it. */
function passedSentence(phase: Phase, names: readonly string[], moved: boolean): string {
  if (names.length === 0) return '';
  const list = joinList(names);
  switch (phase) {
    case 'movement':
      return moved ? `${list} will lose their remaining movement.` : `${list} won't get to move.`;
    case 'missiles':
      return `${list} won't get to shoot.`;
    case 'spells':
      return `${list} won't get to use magic.`;
    case 'melee':
      // Melee is the last phase, so no action passes it.
      return '';
  }
}

/**
 * C3: under phases, an action that closes a phase in which another acting member has work.
 *
 * @param passed - Each passed phase that leaves someone behind, with their names. `moved` has the names of those who
 *   have moved already and could move farther, and `names` leaves them out.
 * @param verb - The action's verb, such as Attack, Shoot, Cast, or Give.
 */
export function endPhases(
  passed: readonly { phase: Phase; names: readonly string[]; moved?: readonly string[] }[],
  verb: string,
): Draft {
  const names = passed.map((entry) => PHASE_NAMES[entry.phase]);
  return {
    id: 'C3',
    title: `End the ${joinList(names)} ${names.length === 1 ? 'phase' : 'phases'}?`,
    body: passed
      .flatMap((entry) => [
        passedSentence(entry.phase, entry.names, false),
        passedSentence(entry.phase, entry.moved ?? [], true),
      ])
      .filter((text) => text !== '')
      .join(' '),
    confirm: verb,
  };
}

/** C4: leaving by an exit. `last` is whether the member is the last who can still move. */
export function leaveBattle(name: string, last: boolean): Draft {
  return {
    id: 'C4',
    title: 'Leave the battle?',
    body: last ? `The party flees when ${name} leaves.` : `${name} takes no further part in this battle.`,
    confirm: 'Leave',
  };
}

/** C5: ending a member's turn while they still have work. Movement left over after a move is none. */
export function endTurn(name: string, work: Work): Draft {
  const list = [
    work.movement ? 'move' : null,
    work.missiles ? 'shoot' : null,
    work.spells ? 'use magic' : null,
    work.melee ? 'attack in melee' : null,
  ].filter((entry): entry is string => entry !== null);
  return {
    id: 'C5',
    title: `End ${name}'s turn?`,
    body: `${name} won't get to ${joinList(list, 'or')} this round.`,
    confirm: 'End turn',
  };
}

/** C6: turning undead when the party sees none. */
export function turnUndead(name: string): Draft {
  return {
    id: 'C6',
    title: 'Turn undead?',
    body: `The party doesn't see any undead. Turning takes ${name}'s action.`,
    confirm: 'Turn undead',
  };
}

/** C7: using a magic item the party hasn't identified. */
export function useUnknown(item: string, name: string): Draft {
  return {
    id: 'C7',
    title: `Use ${item}?`,
    body: `Nobody knows what it does. Using it takes ${name}'s action.`,
    confirm: 'Use it',
  };
}
