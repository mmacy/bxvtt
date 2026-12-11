import type { RefereeState } from '@bxvtt/shared/protocol';
import type { TacticalBattle } from '@bxvtt/shared/bxapi';
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { installCanvas } from './board/testSupport';
import { boardField } from './field';
import { refereeMonsterName, tacticalTokens } from './tokens';

let restore: () => void;
beforeEach(() => {
  restore = installCanvas();
});
afterEach(() => restore());

function sceneOf(role: 'player' | 'referee') {
  const snapshot = fixtureSnapshot('tactical-round', role);
  const view = snapshot.game?.view.encounter?.tactical;
  if (!view || !snapshot.game) throw new Error('The fixture has no battle on the grid.');
  return { view, game: snapshot.game };
}

describe('what the lens adds to the field', () => {
  it('has the party battlefield with no darker squares without the referee grid', () => {
    const { view } = sceneOf('player');
    expect(boardField(view).unseen).toBeUndefined();
  });

  it('darkens the squares of the whole battlefield that the party has not seen, and leaves out rock', () => {
    const { view } = sceneOf('referee');
    const grid = {
      battlefield: { width: 3, height: 2, origin: [4, 5], blocked: [[6, 6]], walls: [], exits: [] },
      field: null,
    } as unknown as TacticalBattle;
    view.seen = [
      [4, 5],
      [5, 5],
    ];
    const field = boardField(view, grid);
    expect(field.unseen).toEqual([
      [6, 5],
      [4, 6],
      [5, 6],
    ]);
    expect(field.seen).toBeNull();
  });

  it('darkens nothing when the party sees the whole battlefield', () => {
    const { view } = sceneOf('referee');
    view.seen = null;
    const grid = {
      battlefield: { width: 2, height: 2, origin: [0, 0], blocked: [], walls: [], exits: [] },
      field: null,
    } as unknown as TacticalBattle;
    expect(boardField(view, grid).unseen).toEqual([]);
  });
});

describe('the hit points on a monster', () => {
  it('shows a bar over every monster to a referee with the lens on, and gives a player none', () => {
    const player = sceneOf('player');
    const asPlayer = tacticalTokens({
      view: player.view,
      party: player.game.view.party,
      groups: player.game.view.encounter?.groups,
      referee: null,
    });
    const monsters = asPlayer.filter((token) => token.side === 'monsters');
    expect(monsters.length).toBeGreaterThan(0);
    expect(monsters.every((token) => token.hp == null && !token.showHp)).toBe(true);

    const referee = sceneOf('referee');
    const asReferee = tacticalTokens({
      view: referee.view,
      party: referee.game.view.party,
      groups: referee.game.view.encounter?.groups,
      referee: referee.game.referee ?? null,
    });
    const seen = asReferee.filter((token) => token.side === 'monsters');
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((token) => token.hp !== null && token.showHp === true)).toBe(true);
  });
});

describe('the name of a monster the party cannot see', () => {
  it("is the roster's: its group's label and its place in the group, then its template, then nothing", () => {
    const referee = {
      encounter: {
        groups: [{ label: 'goblin', monster_ids: ['monster-0001', 'monster-0002', 'monster-0003'] }],
      },
      monsters: [{ id: 'monster-0009', template: { name: 'ogre' } }],
    } as unknown as RefereeState;
    expect(refereeMonsterName(referee, 'monster-0003')).toBe('Goblin 3');
    expect(refereeMonsterName(referee, 'monster-0009')).toBe('Ogre');
    expect(refereeMonsterName(referee, 'monster-0042')).toBeNull();
    expect(refereeMonsterName(null, 'monster-0001')).toBeNull();
  });
});
