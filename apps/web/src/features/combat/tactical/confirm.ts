/**
 * The confirmations of a battle on the grid (spec 4.5, C1 to C7), as plain data. Each asks before a step that can't
 * be undone and that leaves something unused or someone behind. The text is the spec's.
 */
import { joinList } from '@bxvtt/shared/text';
import type { Phase, Work } from './tactics';

/** What a confirmation dialog shows, and what its confirm button does. */
export interface Confirmation {
  id: 'C1' | 'C2' | 'C3' | 'C4' | 'C5' | 'C6' | 'C7';
  title: string;
  body: string;
  confirm: string;
  run: () => void;
}

type Draft = Omit<Confirmation, 'run'>;

/** C1: starting a round while another person's member has something to declare and is undecided. */
export function startRound(
  round: number,
  undecided: readonly { owner: string; members: readonly string[] }[],
): Draft {
  return {
    id: 'C1',
    title: `Start round ${round}?`,
    body: undecided
      .map(
        ({ owner, members }) =>
          `${owner} ${owner === 'You' ? "haven't" : "hasn't"} decided for ${joinList(members)} yet.`,
      )
      .join(' '),
    confirm: `Start round ${round}`,
  };
}

/** C2: ending the party's turn while an acting member still has work. */
export function endPartyTurn(names: readonly string[]): Draft {
  return {
    id: 'C2',
    title: "End the party's turn?",
    body: `${joinList(names)} can still act this round.`,
    confirm: "End the party's turn",
  };
}

const PHASE_NAMES: Record<Phase, string> = {
  movement: 'movement',
  missiles: 'missile fire',
  spells: 'spells',
  melee: 'melee',
};

/** What a member left in a passed phase can still do, as the sentence says it. */
function passedSentence(phase: Phase, names: readonly string[]): string {
  const list = joinList(names);
  const many = names.length > 1;
  switch (phase) {
    case 'movement':
      return `${list} ${many ? "haven't" : "hasn't"} moved.`;
    case 'missiles':
      return `${list} can still shoot.`;
    case 'spells':
      return `${list} can still use magic.`;
    case 'melee':
      // Melee is the last phase, so no action passes it.
      return '';
  }
}

/**
 * C3: under phases, an action that closes a phase in which another acting member has work.
 *
 * @param passed - Each passed phase that leaves someone behind, with their names.
 * @param verb - The action's verb: Attack, Shoot, Cast, Use, Throw, or Turn.
 */
export function endPhases(
  passed: readonly { phase: Phase; names: readonly string[] }[],
  verb: string,
): Draft {
  const names = passed.map((entry) => PHASE_NAMES[entry.phase]);
  return {
    id: 'C3',
    title: `End the ${joinList(names)} ${names.length === 1 ? 'phase' : 'phases'}?`,
    body: [
      ...passed.map((entry) => passedSentence(entry.phase, entry.names)).filter((text) => text !== ''),
      'This ends the phase for the whole party.',
    ].join(' '),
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

/** C5: ending a member's turn while they still have work. */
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
    body: `${name} can still ${joinList(list)}.`,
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
    body: `Nobody knows what it does yet. Using it takes ${name}'s action.`,
    confirm: 'Use it',
  };
}
