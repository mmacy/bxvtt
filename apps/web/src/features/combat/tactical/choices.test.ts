import type { TacticalTurnPreview } from '@bxvtt/shared/bxapi';
import { emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import {
  attackText,
  choiceLabel,
  choiceTipLine,
  choicesAt,
  clickChoice,
  enterChoice,
  enterSentence,
  menuChoices,
  noChoiceReason,
  type Choice,
  type Place,
} from './choices';

const ctx = emptyContext();
ctx.members['character-0002'] = { name: 'Wren' };
ctx.members['character-0003'] = { name: 'Osric' };
ctx.monsters['monster-0001'] = { label: 'goblin', labelPlural: 'goblins', tableName: 'Goblin' };

function preview(patch: Record<string, unknown>): TacticalTurnPreview {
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
    ...patch,
  } as unknown as TacticalTurnPreview;
}

const at = (patch: Partial<Place>): Place => ({
  square: null,
  cell: null,
  exitEdge: null,
  tokenId: null,
  ...patch,
});

const party = new Set(['character-0001', 'character-0002', 'character-0003']);

describe('the choices at a place', () => {
  it('offers each attack on a monster, and a back-stab as its own choice', () => {
    const turn = preview({
      attacks: [
        { target_id: 'monster-0001', kind: 'melee', weapon_id: 'sword', back_stab: null },
        { target_id: 'monster-0001', kind: 'melee', weapon_id: 'dagger', back_stab: 'hiding' },
      ],
    });
    const found = choicesAt(turn, at({ tokenId: 'monster-0001' }), [], party);
    expect(found.map((choice) => choiceLabel(choice, ctx))).toEqual([
      'Attack with the sword',
      'Back-stab with the dagger if hidden',
    ]);
    const stab = found[1];
    expect(stab && enterSentence(stab, 'Brenna', ctx)).toBe('Enter back-stabs with the dagger if hidden.');
  });

  it.each([
    ['surprise', 'by surprise'],
    ['engaged', 'from behind'],
  ] as const)('says a back-stab that no secret roll decides outright, for %s', (back_stab, reason) => {
    const turn = preview({
      attacks: [{ target_id: 'monster-0001', kind: 'melee', weapon_id: 'dagger', back_stab }],
    });
    const [stab] = choicesAt(turn, at({ tokenId: 'monster-0001' }), [], party);
    expect(stab && choiceLabel(stab, ctx)).toBe(`Back-stab with the dagger, ${reason}`);
    expect(enterSentence(stab, 'Brenna', ctx)).toBe('Enter back-stabs with the dagger.');
  });

  it('offers a move to a square with a body before a blow at the body, as a click and Enter take them', () => {
    const turn = preview({
      body_attacks: [{ target_id: 'monster-0001', kind: 'melee', weapon_id: 'sword' }],
      moves: [{ square: [3, 3], via: null, cost: 1, ends_move: false, hazards: [] }],
    });
    const place = at({ square: [3, 3], cell: [3, 3] });
    const found = choicesAt(turn, place, [{ id: 'monster-0001', square: [3, 3] }], party);
    expect(menuChoices(found, ctx).map((entry) => entry.label)).toEqual([
      'Move here',
      "Strike the goblin's body with the sword",
    ]);
    expect(enterChoice(found)?.kind).toBe('move');
  });

  it('words a blow at a body by the weapon, and names the body in the menu and not in the tip', () => {
    const labels = (body: Record<string, unknown>) => {
      const choice: Choice = {
        kind: 'body',
        option: { target_id: 'monster-0001', kind: 'missile', weapon_id: null, ...body },
      };
      return [choiceLabel(choice, ctx), choiceTipLine(choice, ctx)];
    };
    expect(labels({ kind: 'melee', weapon_id: 'sword' })).toEqual([
      "Strike the goblin's body with the sword",
      'Strike the body with the sword',
    ]);
    expect(labels({ kind: 'melee' })).toEqual(["Strike the goblin's body", 'Strike the body']);
    expect(labels({ weapon_id: 'dagger' })).toEqual([
      "Throw the dagger at the goblin's body",
      'Throw the dagger at the body',
    ]);
    expect(labels({ weapon_id: 'sling', ammunition_id: 'stones' })).toEqual([
      "Shoot the goblin's body with the sling",
      'Shoot the body with the sling',
    ]);
  });

  it('offers a blow at every body on a square, each by name', () => {
    const named = emptyContext();
    for (const nth of [1, 2])
      named.monsters[`monster-000${nth}`] = {
        label: `Goblin ${nth}`,
        labelPlural: 'goblins',
        tableName: `Goblin ${nth}`,
      };
    const strike = (target_id: string) => ({ target_id, kind: 'melee', weapon_id: 'sword' });
    const turn = preview({ body_attacks: [strike('monster-0001'), strike('monster-0002')] });
    const bodies = ['monster-0001', 'monster-0002'].map((id) => ({ id, square: [3, 3] as [number, number] }));
    const found = choicesAt(turn, at({ square: [3, 3], cell: [3, 3] }), bodies, party);
    expect(menuChoices(found, named).map((entry) => entry.label)).toEqual([
      "Strike Goblin 1's body with the sword",
      "Strike Goblin 2's body with the sword",
    ]);
    // The first body can be out of reach of every blow.
    const second = preview({ body_attacks: [strike('monster-0002')] });
    expect(choicesAt(second, at({ square: [3, 3], cell: [3, 3] }), bodies, party)).toHaveLength(1);
  });

  it('offers a blow at a body under a standing figure in the menu alone', () => {
    const turn = preview({
      attacks: [{ target_id: 'monster-0002', kind: 'melee', weapon_id: 'sword', back_stab: null }],
      body_attacks: [{ target_id: 'monster-0001', kind: 'melee', weapon_id: 'sword' }],
    });
    const over = at({ square: [3, 3], cell: [3, 3], tokenId: 'monster-0002' });
    const bodies = [{ id: 'monster-0001', square: [3, 3] as [number, number] }];
    const both = choicesAt(turn, over, bodies, party);
    expect(menuChoices(both, ctx).map((entry) => entry.label)).toEqual([
      'Attack with the sword',
      "Strike the goblin's body with the sword",
    ]);
    expect(enterChoice(both)?.kind).toBe('attack');
    // With no attack on the figure, a click or Enter still does nothing to the body.
    const only = choicesAt({ ...turn, attacks: [] }, over, bodies, party);
    expect(only).toHaveLength(1);
    expect(clickChoice(only)).toBeUndefined();
    expect(enterChoice(only)).toBeUndefined();
  });

  it('numbers the arrows of one bow, and not the bow, when two stacks read alike', () => {
    const shot = { target_id: 'monster-0001', kind: 'missile', weapon_id: 'short_bow' };
    const stacks = ['instance-0009', 'instance-0004'].map((ammunition_id) => ({ ...shot, ammunition_id }));
    const named = emptyContext();
    named.monsters['monster-0001'] = { label: 'goblin', labelPlural: 'goblins', tableName: 'Goblin' };
    named.items['instance-0004'] = 'arrows';
    named.items['instance-0009'] = 'arrows';
    const labels = (found: Choice[]) =>
      menuChoices(found, named, ['short_bow', 'instance-0004', 'instance-0009']).map((entry) => entry.label);
    const goblin = at({ square: [3, 3], cell: [3, 3], tokenId: 'monster-0001' });
    const attacks = stacks.map((option) => ({ ...option, range_band: 'short', back_stab: null }));
    expect(labels(choicesAt(preview({ attacks }), goblin, [], party))).toEqual([
      'Shoot with the short bow, second stack of arrows',
      'Shoot with the short bow, first stack of arrows',
    ]);
    const place = at({ square: [3, 3], cell: [3, 3] });
    const bodies = [{ id: 'monster-0001', square: [3, 3] as [number, number] }];
    expect(labels(choicesAt(preview({ body_attacks: stacks }), place, bodies, party))).toEqual([
      "Shoot the goblin's body with the short bow, second stack of arrows",
      "Shoot the goblin's body with the short bow, first stack of arrows",
    ]);
  });

  it('lists each command at a body once, by its ammunition or by an ordinal when two read alike', () => {
    const shot = (patch: Record<string, unknown>) => ({
      target_id: 'monster-0001',
      kind: 'missile',
      ...patch,
    });
    const turn = preview({
      body_attacks: [
        shot({ weapon_id: 'short_bow', ammunition_id: 'arrows' }),
        shot({ weapon_id: 'short_bow', ammunition_id: 'silver_tipped_arrow' }),
        shot({ weapon_id: 'short_bow', ammunition_id: 'arrows' }),
        shot({ weapon_id: 'instance-0007', ammunition_id: null }),
        shot({ weapon_id: 'instance-0003', ammunition_id: null }),
      ],
    });
    const named = emptyContext();
    named.monsters['monster-0001'] = { label: 'goblin', labelPlural: 'goblins', tableName: 'Goblin' };
    named.items['instance-0007'] = 'dagger';
    named.items['instance-0003'] = 'dagger';
    const place = at({ square: [3, 3], cell: [3, 3] });
    const found = choicesAt(turn, place, [{ id: 'monster-0001', square: [3, 3] }], party);
    const entries = menuChoices(found, named, ['instance-0003', 'instance-0007']);
    expect(entries.map((entry) => entry.label)).toEqual([
      "Shoot the goblin's body with the short bow, arrows",
      "Shoot the goblin's body with the short bow, silver tipped arrows",
      "Throw the second dagger at the goblin's body",
      "Throw the first dagger at the goblin's body",
    ]);
  });

  it('offers a blow at a body on a square out of reach, and a move to a body the member can’t strike', () => {
    const place = at({ square: [3, 3], cell: [3, 3] });
    const body = [{ id: 'monster-0001', square: [3, 3] as [number, number] }];
    const strike = preview({
      body_attacks: [{ target_id: 'monster-0001', kind: 'melee', weapon_id: 'sword' }],
    });
    expect(choicesAt(strike, place, body, party).map((choice) => choice.kind)).toEqual(['body']);
    const walk = preview({
      moves: [{ square: [3, 3], via: null, cost: 1, ends_move: false, hazards: [] }],
    });
    expect(choicesAt(walk, place, body, party).map((choice) => choice.kind)).toEqual(['move']);
  });

  it('offers a gift and a wake on a member of the party, and neither on a monster', () => {
    const turn = preview({
      magic: [
        { action: 'give_item', item_id: 'torch', targets: ['character-0002'], accepted_untargeted: false },
        { action: 'wake', item_id: null, targets: ['character-0003'], accepted_untargeted: false },
      ],
    });
    const gift = choicesAt(turn, at({ tokenId: 'character-0002' }), [], party);
    expect(gift.map((choice) => choice.kind)).toEqual(['give']);
    expect(gift[0] && choiceLabel(gift[0], ctx)).toMatch(/^Give .* to Wren$/);
    const wake = choicesAt(turn, at({ tokenId: 'character-0003' }), [], party);
    expect(wake[0] && choiceLabel(wake[0], ctx)).toBe('Wake Osric');
    expect(choicesAt(turn, at({ tokenId: 'monster-0001' }), [], party)).toEqual([]);
  });

  it('offers a move on a listed square and says an unlisted square is out of reach', () => {
    const turn = preview({
      moves: [{ square: [3, 3], via: null, cost: 1, ends_move: true, hazards: [] }],
    });
    const found = choicesAt(turn, at({ square: [3, 3], cell: [3, 3] }), [], party);
    expect(found[0] && enterSentence(found[0], 'Brenna', ctx)).toBe("Enter ends Brenna's move here.");
    expect(choicesAt(turn, at({ square: [4, 4], cell: [4, 4] }), [], party)).toEqual([]);
    expect(noChoiceReason(turn, at({ square: [4, 4] }), 'Brenna', ctx)).toBe("Out of Brenna's reach.");
  });

  it('says why the member can’t move on a square, naming the move once the party’s turn has passed movement', () => {
    const passed = preview({
      move_rejection: {
        code: 'tactical.phase.passed',
        params: { character: 'character-0002', phase: 'melee' },
      },
    });
    expect(noChoiceReason(passed, at({ square: [4, 4] }), 'Wren', ctx)).toBe(
      "It's too late in the party's turn for Wren to move.",
    );
    const casting = preview({
      move_rejection: { code: 'tactical.move.casting', params: { character: 'character-0002' } },
    });
    expect(noChoiceReason(casting, at({ square: [4, 4] }), 'Wren', ctx)).toBe(
      'Wren is casting a spell this round.',
    );
  });
});

describe('the words of an attack', () => {
  it('says a shot with its range, and an unarmed blow', () => {
    expect(
      attackText(
        {
          target_id: 'monster-0001',
          kind: 'missile',
          weapon_id: 'sling',
          ammunition_id: 'stones',
          range_band: 'short',
        } as never,
        ctx,
      ),
    ).toBe('Shoot with the sling, short range');
    expect(attackText({ target_id: 'monster-0001', kind: 'melee', weapon_id: null } as never, ctx)).toBe(
      'Attack unarmed',
    );
  });
});

describe('shoot, throw, or attack', () => {
  const option = (patch: Record<string, unknown>) =>
    ({ target_id: 'monster-0001', kind: 'missile', range_band: 'short', ...patch }) as never;

  it('reads a missile option with ammunition as a shot, and one without as a throw', () => {
    const shot = option({ weapon_id: 'sling', ammunition_id: 'stones' });
    const thrown = option({ weapon_id: 'dagger', ammunition_id: null });
    expect(attackText(shot, ctx)).toBe('Shoot with the sling, short range');
    expect(attackText(thrown, ctx)).toBe('Throw the dagger, short range');
    expect(attackText(option({ kind: 'melee', weapon_id: 'dagger', range_band: null }), ctx)).toBe(
      'Attack with the dagger',
    );
    const turn = preview({ attacks: [shot, thrown].map((entry) => entry) });
    const found = choicesAt(turn, at({ tokenId: 'monster-0001' }), [], party);
    expect(menuChoices(found, ctx).map((entry) => entry.label)).toEqual([
      'Shoot with the sling',
      'Throw the dagger',
    ]);
    expect(found.map((choice) => enterSentence(choice, 'Brenna', ctx))).toEqual([
      'Enter shoots with the sling, short range.',
      'Enter throws the dagger, short range.',
    ]);
  });

  it('names the ammunition when a weapon fires more than one kind, and lists identical choices once', () => {
    const turn = preview({
      attacks: [
        option({ weapon_id: 'short_bow', ammunition_id: 'arrows' }),
        option({ weapon_id: 'short_bow', ammunition_id: 'arrows' }),
        option({ weapon_id: 'short_bow', ammunition_id: 'quarrels' }),
        option({ weapon_id: 'dagger', ammunition_id: null }),
        option({ weapon_id: 'dagger', ammunition_id: null }),
      ],
    });
    const found = choicesAt(turn, at({ tokenId: 'monster-0001' }), [], party);
    const labels = menuChoices(found, ctx).map((entry) => entry.label);
    expect(labels).toHaveLength(3);
    expect(labels[0]).toMatch(/^Shoot with the short bow, .+$/);
    expect(labels[1]).toMatch(/^Shoot with the short bow, .+$/);
    expect(labels[0]).not.toBe(labels[1]);
    expect(labels[2]).toBe('Throw the dagger');
  });

  it('numbers two different weapons that read alike in the order the sheet lists them', () => {
    const turn = preview({
      attacks: [
        option({ weapon_id: 'instance-0007', kind: 'missile', ammunition_id: null }),
        option({ weapon_id: 'instance-0003', kind: 'missile', ammunition_id: null }),
      ],
    });
    const named = emptyContext();
    named.items['instance-0007'] = 'dagger';
    named.items['instance-0003'] = 'dagger';
    const found = choicesAt(turn, at({ tokenId: 'monster-0001' }), [], party);
    expect(menuChoices(found, named, ['instance-0003', 'instance-0007']).map((entry) => entry.label)).toEqual(
      ['Throw the second dagger', 'Throw the first dagger'],
    );
  });

  it('leaves the ammunition out when a weapon fires only one kind', () => {
    const turn = preview({ attacks: [option({ weapon_id: 'sling', ammunition_id: 'stones' })] });
    const found = choicesAt(turn, at({ tokenId: 'monster-0001' }), [], party);
    expect(menuChoices(found, ctx).map((entry) => entry.label)).toEqual(['Shoot with the sling']);
  });
});

describe('the sentences that say what Enter does', () => {
  it('walks on a click and lists both exits at a corner', () => {
    const turn = preview({
      moves: [
        {
          square: [0, 0],
          path: [
            [1, 0],
            [0, 0],
          ],
        },
      ],
      exits: ['0,0:west', '0,0:north'].map((exit) => ({ exit, square: [0, 0], cost: 2, movement_left: 4 })),
    });
    const options = choicesAt(turn, at({ square: [0, 0] }), [], party, undefined, true);
    expect(choicesAt(turn, at({ square: [0, 0] }), [], party).map((c) => c.kind)).toEqual(['move']);
    expect(clickChoice(options)?.kind).toBe('move');
    expect(menuChoices(options, ctx).map((row) => row.label)).toEqual([
      'Move here',
      'Leave by the west exit',
      'Leave by the north exit',
    ]);
  });

  it('leaves an occupied exit to the outdoor menu', () => {
    const turn = preview({ exits: [{ exit: '0,3:west', square: [0, 3], cost: 2, movement_left: 4 }] });
    const place = at({ square: [0, 3], cell: [0, 3], tokenId: 'character-0001' });
    const direct = choicesAt(turn, place, [], party);
    expect(clickChoice(direct)).toBeUndefined();
    expect(enterChoice(direct)).toBeUndefined();
    expect(menuChoices(direct, ctx)).toEqual([]);
    const menu = choicesAt(turn, place, [], party, undefined, true);
    expect(menuChoices(menu, ctx).map((row) => row.label)).toEqual(['Leave by the west exit']);
  });

  it('takes an exit, and strikes a body', () => {
    const turn = preview({
      exits: [{ exit: '0,3:west', square: [0, 3], cost: 2, movement_left: 4 }],
      body_attacks: [{ target_id: 'monster-0001', kind: 'melee', weapon_id: 'sword' }],
    });
    const out = choicesAt(turn, at({ cell: [-1, 3], exitEdge: '0,3:west' }), [], party);
    expect(out.map((choice) => choice.kind)).toEqual(['exit']);
    expect(enterSentence(enterChoice(out), 'Brenna', ctx)).toBe('Press Enter to try this exit.');
    const body = choicesAt(
      turn,
      at({ square: [3, 3], cell: [3, 3] }),
      [{ id: 'monster-0001', square: [3, 3] }],
      party,
    );
    expect(enterSentence(enterChoice(body), 'Brenna', ctx)).toBe('Enter strikes the body with the sword.');
    const sentence = (option: Record<string, unknown>) =>
      enterSentence(
        { kind: 'body', option: { target_id: 'monster-0001', kind: 'missile', weapon_id: null, ...option } },
        'Brenna',
        ctx,
      );
    expect(sentence({ weapon_id: 'dagger' })).toBe('Enter throws the dagger at the body.');
    expect(sentence({ weapon_id: 'sling', ammunition_id: 'stones' })).toBe(
      'Enter shoots the body with the sling.',
    );
    expect(sentence({ kind: 'melee' })).toBe('Enter strikes the body.');
  });

  it('gives one item, or points to the menu for several, and wakes a member', () => {
    const one = preview({
      magic: [
        { action: 'give_item', item_id: 'torch', targets: ['character-0002'], accepted_untargeted: false },
      ],
    });
    const gift = choicesAt(one, at({ tokenId: 'character-0002' }), [], party);
    expect(enterSentence(enterChoice(gift), 'Brenna', ctx, gift)).toMatch(/^Enter gives the .+ to Wren\.$/);
    const several = preview({
      magic: [
        { action: 'give_item', item_id: 'torch', targets: ['character-0002'], accepted_untargeted: false },
        { action: 'give_item', item_id: 'rope', targets: ['character-0002'], accepted_untargeted: false },
      ],
    });
    const gifts = choicesAt(several, at({ tokenId: 'character-0002' }), [], party);
    expect(enterChoice(gifts)).toBeUndefined();
    expect(enterSentence(gifts[0], 'Brenna', ctx, gifts)).toBe('Shift+F10 lists what Brenna can give.');
    const sleeper = preview({
      magic: [{ action: 'wake', item_id: null, targets: ['character-0003'], accepted_untargeted: false }],
    });
    const wake = choicesAt(sleeper, at({ tokenId: 'character-0003' }), [], party);
    expect(enterSentence(enterChoice(wake), 'Brenna', ctx, wake)).toBe('Enter wakes Osric.');
  });
});
