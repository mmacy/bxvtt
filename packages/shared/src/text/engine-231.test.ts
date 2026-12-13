import { describe, expect, it } from 'vitest';
import { describeEvents, describeRejection, emptyContext, type LooseEvent, type TextContext } from './index';

function context(): TextContext {
  const ctx = emptyContext();
  ctx.members['character-0001'] = { name: 'Wren' };
  return ctx;
}

const NAMES: Record<string, string> = {
  short_bow: 'Short bow',
  long_bow: 'Long bow',
  shield: 'Shield',
  spear: 'Spear',
  halberd: 'Halberd',
  two_handed_sword: 'Two-handed sword',
  'magic-item-0004': 'Sword',
};

function readied(item: string, putAway: string[]): LooseEvent {
  const ids = [item, ...putAway];
  return {
    event_type: 'item_readied',
    code: 'items.item.readied',
    visibility: 'player',
    character_id: 'character-0001',
    item_id: item,
    put_away_ids: putAway,
    item_names: Object.fromEntries(ids.map((id) => [id, NAMES[id] ?? id])),
    item_names_plural: Object.fromEntries(ids.map((id) => [id, `${NAMES[id] ?? id}s`])),
  } as unknown as LooseEvent;
}

const line = (event: LooseEvent) => describeEvents([event], context())[0];

describe('osrlib 2.31.0 readying a weapon or shield in the feed', () => {
  it('names the readied item and each item put away, in the order osrlib lists them', () => {
    expect(line(readied('short_bow', []))?.text).toBe('Wren readies a short bow.');
    expect(line(readied('long_bow', ['shield']))?.text).toBe(
      'Wren readies a long bow and puts away the shield.',
    );
    expect(line(readied('shield', ['spear', 'two_handed_sword']))?.text).toBe(
      'Wren readies a shield and puts away the spear and the two-handed sword.',
    );
    expect(line(readied('shield', ['spear', 'halberd', 'two_handed_sword']))?.text).toBe(
      'Wren readies a shield and puts away the spear, the halberd, and the two-handed sword.',
    );
  });

  it('reads the same for the players and the referee, as an item line about the member', () => {
    const player = line(readied('long_bow', ['shield']));
    const referee = line({ ...readied('long_bow', ['shield']), visibility: 'referee' } as LooseEvent);
    expect(referee?.text).toBe(player?.text);
    expect(player).toMatchObject({ category: 'item', tone: 'neutral', icon: 'dagger' });
    expect(player?.actorIds).toEqual(['character-0001']);
  });

  it("names a masked magic item by the event's name, and counts repeated items as one phrase", () => {
    expect(line(readied('magic-item-0004', []))?.text).toBe('Wren readies a sword.');
    expect(line(readied('shield', ['spear', 'spear']))?.text).toBe(
      'Wren readies a shield and puts away the 2 spears.',
    );
  });

  it('says a readying fizzled, with the reason, and names no item a curse holds', () => {
    const fizzle = (reason: string) =>
      line({
        event_type: 'declaration_fizzled',
        code: 'battle.ready.fizzled',
        visibility: 'player',
        actor_id: 'character-0001',
        item_id: 'short_bow',
        reason,
        item_names: { short_bow: 'Short bow' },
        item_names_plural: { short_bow: 'Short bows' },
      } as unknown as LooseEvent);
    const stuck = fizzle('items.curse.stuck');
    expect(stuck?.text).toBe("Wren can't ready a short bow.");
    expect(stuck?.detail).toBe("A curse keeps Wren from putting away what's in hand.");
    expect(stuck).toMatchObject({ category: 'item', tone: 'bad', icon: 'dagger' });
    const afraid = fizzle('battle.declaration.member_afraid');
    expect(afraid?.text).toBe("Wren can't ready a short bow.");
    expect(afraid?.detail).toBe('Wren is afraid.');
  });

  it('refuses an item that is not a weapon or a shield', () => {
    expect(
      describeRejection(
        { code: 'items.ready.not_weapon_or_shield', params: { item: 'chainmail' } },
        context(),
      ),
    ).toBe("A suit of chainmail can't be readied in a fight.");
  });
});
