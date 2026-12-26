import type { TacticalDeclaration, TacticalTurnPreview, TacticalView } from '@bxvtt/shared/bxapi';
import { emptyContext } from '@bxvtt/shared/text';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { installCanvas } from './board/testSupport';
import { boardField } from './field';
import {
  declarationState,
  declarationSummary,
  groupAttacks,
  hasSomethingToDeclare,
  listedStatus,
  memberStatus,
  moveHint,
  moveTo,
  pathTo,
  roundToShow,
} from './model';
import { tacticalTokens } from './tokens';

function tacticalOf(stage: 'tactical-declare' | 'tactical-round', role: 'player' | 'referee') {
  const snapshot = fixtureSnapshot(stage, role);
  const view = snapshot.game?.view.encounter?.tactical;
  if (!view || !snapshot.game) throw new Error('The fixture has no battle on the grid.');
  return { snapshot, game: snapshot.game, view };
}

function preview(fields: Partial<TacticalTurnPreview>): TacticalTurnPreview {
  return {
    character_id: 'character-0001',
    rejection: null,
    move_rejection: null,
    moves: [],
    pass_through: [],
    exits: [],
    attacks: [],
    body_attacks: [],
    can_hide: false,
    doors: [],
    disrupted: false,
    magic: [],
    ...fields,
  } as TacticalTurnPreview;
}

describe('pathTo', () => {
  it('follows each move back to the square the member stands on', () => {
    const turn = preview({
      moves: [
        { square: [1, 0], via: [0, 0], cost: 2, movement_left: 10, ends_move: false, hazards: [] },
        { square: [2, 0], via: [1, 0], cost: 4, movement_left: 8, ends_move: true, hazards: [] },
      ],
    });
    expect(pathTo(turn, [2, 0])).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
    ]);
    expect(moveTo(turn, [2, 0])?.ends_move).toBe(true);
    expect(moveTo(turn, [5, 5])).toBeUndefined();
  });

  it('goes through an ally the preview lists as passed through', () => {
    const turn = preview({
      moves: [{ square: [2, 0], via: [1, 0], cost: 4, movement_left: 8, ends_move: false, hazards: [] }],
      pass_through: [
        [
          [1, 0],
          [0, 0],
        ],
      ],
    });
    expect(pathTo(turn, [2, 0])).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
    ]);
  });
});

describe('the move hint', () => {
  const ctx = emptyContext();
  ctx.members['character-0001'] = { name: 'Tinks' };

  it('says why the member can’t move when the reason is a standing one', () => {
    const turn = preview({
      move_rejection: { code: 'tactical.move.casting', params: { character: 'character-0001' } },
    });
    expect(moveHint(turn, ctx)).toBe('Tinks is casting a spell this round.');
  });

  it('shows no refusal of an action the person hasn’t tried, once the party’s turn has moved past movement', () => {
    const turn = preview({
      move_rejection: {
        code: 'tactical.phase.passed',
        params: { character: 'character-0001', phase: 'melee' },
      },
    });
    expect(moveHint(turn, ctx)).toBeNull();
  });
});

describe('declarations', () => {
  const none: TacticalDeclaration | undefined = undefined;

  it('tells undecided, nothing this round, and declared apart', () => {
    expect(declarationState(none)).toBe('undecided');
    expect(declarationState({ character_id: 'c', reversed: false })).toBe('nothing');
    expect(declarationState({ character_id: 'c', reversed: false, move: 'retreat' })).toBe('declared');
  });

  it('counts a spell, a scroll, a slow weapon, or a move, and not a gaze guard', () => {
    const base = {
      character_id: 'c',
      moves: [],
      weapons: [],
      slow_weapons: [],
      spells: [],
      scrolls: [],
      gaze_defenses: ['avert_eyes' as const],
    };
    expect(hasSomethingToDeclare(base)).toBe(false);
    expect(hasSomethingToDeclare({ ...base, moves: ['retreat'] })).toBe(true);
    expect(hasSomethingToDeclare({ ...base, slow_weapons: ['two_handed_sword'] })).toBe(true);
    expect(hasSomethingToDeclare(undefined)).toBe(false);
  });

  it('writes the summary with the later parts in lower case', () => {
    const ctx = { members: {}, monsters: {} } as never;
    const text = declarationSummary(
      { character_id: 'c', reversed: false, weapon_id: 'sword', move: 'fighting_withdrawal' },
      ctx,
    );
    expect(text).toMatch(/^Declared: [A-Z].*, fighting withdrawal$/);
  });
});

describe('the first round of the fixture', () => {
  const { view } = tacticalOf('tactical-round', 'player');

  it('names the round and each member status', () => {
    expect(roundToShow(view)).toBe(1);
    expect(memberStatus(view, 'character-0001')).toBe('acting');
    expect(memberStatus(view, 'monster-0001')).toBe('waiting');
  });

  it('lists only the statuses that single a member out while the party acts in phases', () => {
    const wren = 'character-0001';
    const listed = (patch: Partial<TacticalView>, inPhases: boolean) =>
      listedStatus({ ...view, acting: [], ...patch }, wren, inPhases);
    expect(listed({ acting: [wren] }, true)).toBeNull();
    expect(listed({}, true)).toBeNull();
    expect(listed({ delayed: [wren] }, true)).toBe('delayed');
    expect(listed({ left: [wren] }, true)).toBe('left');
    expect(listed({ waiting: [wren] }, true)).toBe('entering');
    expect(listed({ acting: [wren] }, false)).toBe('acting');
    expect(listed({}, false)).toBe('waiting');
    expect(listed({ round_open: false }, true)).toBeNull();
    // Everyone acts at once in phases, so a lost spell singles its caster out. In a turn of their own, acting does.
    expect(listed({ acting: [wren], disrupted: [wren] }, true)).toBe('disrupted');
    expect(listed({ acting: [wren], disrupted: [wren], delayed: [wren] }, false)).toBe('acting');
    expect(listed({ disrupted: [wren] }, false)).toBe('disrupted');
  });

  it('says that a member who delayed is delayed only until their turn comes back', () => {
    const at = (patch: Partial<TacticalView>, over = false): TacticalView => ({
      ...view,
      delayed: ['character-0001'],
      combatants: view.combatants.map((entry) =>
        entry.id === 'character-0001' ? { ...entry, turn_over: over } : entry,
      ),
      ...patch,
    });
    expect(memberStatus(at({ acting: ['character-0002'] }), 'character-0001')).toBe('delayed');
    expect(memberStatus(at({ acting: ['character-0001'] }), 'character-0001')).toBe('acting');
    expect(memberStatus(at({ acting: ['character-0002'] }, true), 'character-0001')).toBe('done');
  });

  it('says that a move ends next to an enemy only when no web ends it', () => {
    const move = { square: [1, 0], via: [0, 0], cost: 2, movement_left: 10, ends_move: true };
    const hint = (hazards: string[]) =>
      moveHint(preview({ moves: [{ ...move, hazards }] as TacticalTurnPreview['moves'] }), emptyContext());
    expect(hint([])).toBe('Select a highlighted square to move. A move ends next to an enemy.');
    expect(hint(['web'])).toBe('Select a highlighted square to move.');
  });

  it('names the next round between rounds', () => {
    expect(roundToShow(tacticalOf('tactical-declare', 'player').view)).toBe(1);
    const between: TacticalView = { ...view, round_open: false, round: 3 };
    expect(roundToShow(between)).toBe(4);
    expect(memberStatus(between, 'character-0001')).toBeNull();
  });

  it('groups a preview of attacks by target, in the order the preview lists them', () => {
    const groups = groupAttacks(
      preview({
        attacks: [
          { target_id: 'monster-0002', weapon_id: 'sword', kind: 'melee' },
          { target_id: 'monster-0001', weapon_id: 'sword', kind: 'melee' },
          { target_id: 'monster-0002', weapon_id: 'torch', kind: 'melee' },
        ] as never,
      }),
    );
    expect(groups.map((group) => [group.targetId, group.options.length])).toEqual([
      ['monster-0002', 2],
      ['monster-0001', 1],
    ]);
  });
});

describe('the board field', () => {
  it('sizes a field the player view gives no size from the squares the party has seen', () => {
    const { view } = tacticalOf('tactical-round', 'player');
    const field = boardField(view);
    expect(field.width).toBeGreaterThan(0);
    expect(field.height).toBeGreaterThan(0);
    expect(field.seen?.length).toBe(view.seen?.length);
  });

  it('shows a referee with the lens on the whole field, with nothing marked unseen', () => {
    const { game } = tacticalOf('tactical-round', 'referee');
    const view = game.view.encounter?.tactical;
    const grid = game.referee?.battle?.grid;
    if (!view || !grid) throw new Error('The referee fixture has no grid.');
    const field = boardField(view, grid);
    expect(field.seen).toBeNull();
    expect(field.width).toBe(grid.battlefield.width);
  });
});

describe('the tokens', () => {
  let restore = () => {};
  beforeEach(() => {
    restore = installCanvas();
  });
  afterEach(() => restore());

  it("gives a monster's hit points to a referee with the lens on and to nobody else", () => {
    const player = tacticalOf('tactical-round', 'player');
    const referee = tacticalOf('tactical-round', 'referee');
    const forPlayer = tacticalTokens({
      view: player.view,
      party: player.game.view.party,
      groups: player.game.view.encounter?.groups,
      referee: null,
    });
    const forReferee = tacticalTokens({
      view: referee.view,
      party: referee.game.view.party,
      groups: referee.game.view.encounter?.groups,
      referee: referee.game.referee ?? null,
    });
    const monster = (tokens: typeof forPlayer) => tokens.find((token) => token.side === 'monsters');
    expect(monster(forPlayer)?.hp ?? null).toBeNull();
    expect(monster(forReferee)?.hp?.max).toBeGreaterThan(0);
  });

  it('names a monster from the encounter groups and a member from the party', () => {
    const { view, game } = tacticalOf('tactical-round', 'player');
    const tokens = tacticalTokens({
      view,
      party: game.view.party,
      groups: game.view.encounter?.groups,
      referee: null,
      selected: 'character-0001',
    });
    expect(tokens.find((token) => token.id === 'character-0001')?.name).toBe('Brenna');
    expect(tokens.find((token) => token.id === 'character-0001')?.selected).toBe(true);
    expect(tokens.find((token) => token.id === 'monster-0001')?.name).toMatch(/goblin/i);
  });
});
