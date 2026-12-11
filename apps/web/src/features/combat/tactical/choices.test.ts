import type { TacticalTurnPreview } from '@bxvtt/shared/bxapi';
import { emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { attackText, choiceLabel, choicesAt, enterSentence, noChoiceReason, type Place } from './choices';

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
        { target_id: 'monster-0001', kind: 'melee', weapon_id: 'dagger', back_stab: 'x2' },
      ],
    });
    const found = choicesAt(turn, at({ tokenId: 'monster-0001' }), [], party);
    expect(found.map((choice) => choiceLabel(choice, ctx))).toEqual([
      'Attack with the sword',
      'Back-stab with the dagger',
    ]);
    const stab = found[1];
    expect(stab && enterSentence(stab, 'Brenna', ctx)).toBe('Enter back-stabs with the dagger.');
  });

  it('offers a blow at the body on a square, and nothing at a body for a move', () => {
    const turn = preview({
      body_attacks: [{ target_id: 'monster-0001', kind: 'melee', weapon_id: 'sword' }],
      moves: [{ square: [3, 3], via: null, cost: 1, ends_move: false, hazards: [] }],
    });
    const place = at({ square: [3, 3], cell: [3, 3] });
    const found = choicesAt(turn, place, [{ id: 'monster-0001', square: [3, 3] }], party);
    expect(found.map((choice) => choice.kind)).toEqual(['body']);
    expect(found[0] && choiceLabel(found[0], ctx)).toBe('Strike the body with the sword');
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
    expect(found[0] && enterSentence(found[0], 'Brenna', ctx)).toBe(
      'Enter moves Brenna here. The move ends next to an enemy.',
    );
    expect(choicesAt(turn, at({ square: [4, 4], cell: [4, 4] }), [], party)).toEqual([]);
    expect(noChoiceReason(turn, at({ square: [4, 4] }), 'Brenna', ctx)).toBe("Out of Brenna's reach.");
  });
});

describe('the words of an attack', () => {
  it('says a shot with its range, and an unarmed blow', () => {
    expect(
      attackText(
        { target_id: 'monster-0001', kind: 'missile', weapon_id: 'sling', range_band: 'short' } as never,
        ctx,
      ),
    ).toBe('Shoot with the sling, short range');
    expect(attackText({ target_id: 'monster-0001', kind: 'melee', weapon_id: null } as never, ctx)).toBe(
      'Attack unarmed',
    );
  });
});
