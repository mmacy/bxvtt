import type { EncounterGroupView, MonsterInstance, TacticalView } from '@bxvtt/shared/bxapi';
import type { RefereeState } from '@bxvtt/shared/protocol';
import { creatureNames } from '@bxvtt/shared/text';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installCanvas } from './board/testSupport';
import { partyMarks, tacticalTokens } from './tokens';

let restore: () => void;
beforeEach(() => {
  restore = installCanvas();
});
afterEach(() => restore());

// The second encounter of a game: monster IDs keep counting from the first, which had four wolves.
const wolves = ['monster-0005', 'monster-0006', 'monster-0007', 'monster-0008'];

function groupsOf(...groups: [string, string, string[]][]): EncounterGroupView[] {
  return groups.map(([id, label, ids]) => ({
    id,
    label,
    members: ids.map((member) => ({ id: member, status: 'alive' })),
  })) as unknown as EncounterGroupView[];
}

function viewOf(ids: readonly string[], groupId: string): TacticalView {
  return {
    combatants: ids.map((id, index) => ({
      id,
      group_id: groupId,
      square: [index, 0],
      facing: 'south',
      side: 'monsters',
      able: true,
      turn_over: false,
    })),
    acting: [],
    session_played: [],
    left: [],
    waiting: [],
    delayed: [],
    disrupted: [],
    round_open: true,
  } as unknown as TacticalView;
}

function badgesOf(tokens: ReturnType<typeof tacticalTokens>): [string, string | undefined][] {
  return tokens.map((token) => [token.name ?? '', token.badge]);
}

describe('the number on a monster token', () => {
  it('is the number in the monster’s name, in a second encounter as in the first', () => {
    const groups = groupsOf(['group-0002', 'wolf', wolves]);
    const tokens = tacticalTokens({ view: viewOf(wolves, 'group-0002'), party: [], groups, referee: null });
    expect(badgesOf(tokens)).toEqual([
      ['Wolf 1', '1'],
      ['Wolf 2', '2'],
      ['Wolf 3', '3'],
      ['Wolf 4', '4'],
    ]);
    expect(tokens.map((token) => token.badge)).toEqual(creatureNames(groups).map((c) => String(c.number)));
  });

  it('is left off a monster whose name has no number', () => {
    const groups = groupsOf(['group-0003', 'ogre', ['monster-0009']]);
    const tokens = tacticalTokens({
      view: viewOf(['monster-0009'], 'group-0003'),
      party: [],
      groups,
      referee: null,
    });
    expect(badgesOf(tokens)).toEqual([['Ogre', undefined]]);
  });

  it('matches the name of a monster the party can’t see, on the referee’s board', () => {
    const groups = groupsOf(['group-0002', 'wolf', wolves]);
    const seen = wolves.slice(0, 3);
    const hidden = wolves[3] ?? '';
    const referee = {
      encounter: { groups: [{ label: 'wolf', monster_ids: wolves }] },
      monsters: wolves.map((id) => ({
        id,
        current_hp: 5,
        max_hp: 5,
        conditions: [],
        template: { id: 'wolf', family_id: 'wolf', name: 'wolf', categories: [] },
      })) as unknown as MonsterInstance[],
      battle: {
        grid: { positions: { [hidden]: { square: [5, 5], facing: 'south' } } },
      },
    } as unknown as RefereeState;
    const tokens = tacticalTokens({ view: viewOf(seen, 'group-0002'), party: [], groups, referee });
    const unseen = tokens.find((token) => token.id === hidden);
    expect(unseen?.unseen).toBe(true);
    expect([unseen?.name, unseen?.badge]).toEqual(['Wolf 4', '4']);
  });
});

describe('the mark on a member of the party', () => {
  const marks = (names: string[], order?: string[]) => [
    ...partyMarks(
      names.map((name) => ({ id: name, name })),
      order,
    ).entries(),
  ];

  it('is their initials', () => {
    expect(marks(['Wren', 'Jo Reed'])).toEqual([
      ['Wren', 'W'],
      ['Jo Reed', 'JR'],
    ]);
  });

  it('is the first two letters of the name when two have the same initials', () => {
    expect(marks(['Wren', 'Walt', 'Pim'])).toEqual([
      ['Wren', 'Wr'],
      ['Walt', 'Wa'],
      ['Pim', 'P'],
    ]);
  });

  it('adds a number in marching order when those match too', () => {
    expect(marks(['Wren', 'Wrath'], ['Wrath', 'Wren'])).toEqual([
      ['Wrath', 'Wr1'],
      ['Wren', 'Wr2'],
    ]);
  });
});
