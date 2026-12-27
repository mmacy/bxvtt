import { emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import type { Choice, Place } from './choices';
import { numberedParts, tipLines, TIP_LINES, type TipInput } from './tip';

const ctx = emptyContext();
ctx.monsters['monster-0001'] = { label: 'goblin', labelPlural: 'goblins', tableName: 'Goblin' };

const place: Place = { square: [3, 3], cell: [3, 3], exitEdge: null, tokenId: null };

function input(patch: Partial<TipInput>): TipInput {
  return {
    place,
    touch: false,
    ctx,
    selectedName: 'Brenna',
    preview: undefined,
    choices: [],
    token: undefined,
    member: undefined,
    body: undefined,
    terrain: ['Floor'],
    aiming: null,
    ...patch,
  };
}

const attack = {
  kind: 'attack',
  option: { target_id: 'monster-0001', kind: 'melee', weapon_id: 'sword' },
} as unknown as Choice;
const move = {
  kind: 'move',
  option: { square: [3, 3], via: null, cost: 1, ends_move: false, hazards: ['web'] },
} as unknown as Choice;

describe('the pointer tip', () => {
  it('says whom else a spell can reach, under the name of the creature', () => {
    const token = { name: 'Goblin 1', side: 'monsters', hp: null } as const;
    expect(tipLines(input({ token, reach: 'Can reach Goblin 1 and Goblin 2.' }))).toEqual([
      'Goblin 1',
      'Can reach Goblin 1 and Goblin 2.',
    ]);
  });

  it("says under a monster's name that it can't fight, and leaves a member to their conditions", () => {
    const beetle = { name: 'Fire beetle 1', side: 'monsters', able: false } as const;
    expect(tipLines(input({ token: beetle, choices: [attack] }))).toEqual([
      'Fire beetle 1',
      'Helpless',
      'Attack with the sword',
    ]);
    expect(tipLines(input({ token: { ...beetle, able: true } }))).toEqual(['Fire beetle 1']);
    const wren = { name: 'Wren', side: 'party', able: false } as const;
    const member = { class_id: 'fighter', class_name: 'Fighter', conditions: ['asleep'] } as never;
    expect(tipLines(input({ token: wren, member }))).not.toContain('Helpless');
  });

  it("never gives a player a monster's hit points, because the board gives a player none", () => {
    const lines = tipLines(
      input({ token: { name: 'Goblin 1', side: 'monsters', hp: null }, choices: [attack] }),
    );
    expect(lines).toEqual(['Goblin 1', 'Attack with the sword']);
    expect(lines.join(' ')).not.toMatch(/hit points/);
  });

  it('gives the hit points the board gives, to a referee with the lens on', () => {
    const lines = tipLines(
      input({ token: { name: 'Goblin 1', side: 'monsters', hp: { current: 3, max: 5 } }, choices: [attack] }),
    );
    expect(lines).toContain('3 of 5 hit points');
  });

  it('says whose retainer someone is on the line with their class', () => {
    const member = {
      id: 'character-0001',
      name: 'Aldous',
      class_id: 'fighter',
      class_name: 'Fighter',
      level: 1,
      current_hp: 5,
      max_hp: 6,
      conditions: [],
      kind: "Brannoch's retainer",
    } as unknown as TipInput['member'];
    const lines = tipLines(input({ token: { name: 'Aldous', side: 'party' }, member, choices: [move] }));
    expect(lines).toContain("Level 1 Fighter, Brannoch's retainer");
    expect(lines.length).toBeLessThanOrEqual(TIP_LINES);
  });

  it('says that a member whose turn the game plays takes no orders, after everything else', () => {
    const member = {
      class_id: 'fighter',
      class_name: 'Fighter',
      level: 1,
      current_hp: 5,
      max_hp: 6,
      conditions: ['confused'],
    } as unknown as TipInput['member'];
    const token = { name: 'Aldous', side: 'party', played: true } as const;
    expect(tipLines(input({ token, member }))).toEqual([
      'Aldous',
      'Level 1 Fighter',
      '5 of 6 hit points',
      'Confused',
      'Takes no orders',
    ]);
  });

  it('says a move, a hazard on the way, and what a touch does', () => {
    expect(tipLines(input({ choices: [move] }))).toEqual(['Move here', 'The way crosses a web.']);
    expect(tipLines(input({ choices: [move], touch: true }))[0]).toBe('Tap again to move here');
  });

  it('says a move to a square with a body, and that there are more choices', () => {
    const strike = {
      kind: 'body',
      option: { target_id: 'monster-0001', kind: 'melee', weapon_id: 'sword' },
    } as unknown as Choice;
    const body = { id: 'monster-0001', square: [3, 3] as [number, number], name: 'Goblin 1' };
    expect(tipLines(input({ body, choices: [move, strike] }))).toEqual([
      'Body of Goblin 1',
      'Move here',
      'The way crosses a web.',
      'Right-click for more choices',
    ]);
    expect(tipLines(input({ body, choices: [strike] }))).toEqual([
      'Body of Goblin 1',
      'Strike the body with the sword',
    ]);
  });

  it('says whom else a spell reaches from a body, as it does from a figure', () => {
    const body = { id: 'monster-0001', name: 'Goblin 1', square: [3, 3] as [number, number] };
    expect(tipLines(input({ body, reach: 'It can reach Goblin 2 too.' }))).toEqual([
      'Body of Goblin 1',
      'It can reach Goblin 2 too.',
    ]);
  });

  it('offers the menu on a figure that stands over a body the member can strike', () => {
    const under: Choice = {
      kind: 'body',
      option: { target_id: 'monster-0002', kind: 'melee', weapon_id: 'sword' },
      under: true,
    };
    const token = { name: 'Goblin 1', side: 'monsters' as const };
    expect(tipLines(input({ token, choices: [under] }))).toContain('Right-click for more choices');
  });

  it('offers the menu on a figure with more than one choice, by pointer or by press', () => {
    const dagger = {
      kind: 'attack',
      option: { target_id: 'monster-0001', kind: 'melee', weapon_id: 'dagger' },
    } as unknown as Choice;
    const two = [attack, dagger];
    const token = { name: 'Goblin 1', side: 'monsters' as const };
    expect(tipLines(input({ token, choices: two }))).toContain('Right-click for more choices');
    expect(tipLines(input({ token, choices: two, keyboard: true }))).toContain('Shift+F10 for more choices');
    expect(tipLines(input({ token, choices: two, touch: true }))).toContain(
      'Press and hold for more choices',
    );
  });

  it('shows choices that read the same as one, so it offers no menu for them', () => {
    const token = { name: 'Goblin 1', side: 'monsters' as const };
    const lines = tipLines(input({ token, choices: [attack, { ...attack }] }));
    expect(lines).toEqual(['Goblin 1', 'Attack with the sword']);
  });

  it('says a missile with no ammunition is thrown, and a shot from a weapon is shot', () => {
    const missile = (patch: Record<string, unknown>) =>
      ({
        kind: 'attack',
        option: { target_id: 'monster-0001', kind: 'missile', range_band: 'long', ...patch },
      }) as unknown as Choice;
    const token = { name: 'Goblin 1', side: 'monsters' as const };
    expect(
      tipLines(input({ token, choices: [missile({ weapon_id: 'dagger', ammunition_id: null })] }))[1],
    ).toBe('Throw the dagger, long range');
    expect(
      tipLines(input({ token, choices: [missile({ weapon_id: 'sling', ammunition_id: 'stones' })] }))[1],
    ).toBe('Shoot with the sling, long range');
  });

  it('says a figure is out of reach when the preview lists no attack on it', () => {
    const lines = tipLines(
      input({ token: { name: 'Goblin 1', side: 'monsters' }, preview: {} as never, choices: [] }),
    );
    expect(lines).toEqual(['Goblin 1', "Out of Brenna's reach."]);
  });

  it('shows only the area sentence while aiming, and nothing for an empty one', () => {
    expect(tipLines(input({ aiming: 'Catches Goblin 1.', choices: [move] }))).toEqual(['Catches Goblin 1.']);
    expect(tipLines(input({ aiming: '' }))).toEqual([]);
  });

  it('never breaks a line between a name and its number', () => {
    const parts = numberedParts('Catches Fire beetle 1, Goblin 2, and Goblin 13.');
    expect(parts.filter((_part, at) => at % 2 === 1)).toEqual(['beetle 1,', 'Goblin 2,', 'Goblin 13.']);
    expect(parts.join('')).toBe('Catches Fire beetle 1, Goblin 2, and Goblin 13.');
    expect(numberedParts('Move here')).toEqual(['Move here']);
  });

  it('names invisibility as the reason the party can’t see a monster when the referee’s state lists it', () => {
    const unseen = { name: 'Goblin 1', side: 'monsters', unseen: true } as const;
    expect(tipLines(input({ token: { ...unseen, invisible: true } }))).toContain('Invisible to the party');
    expect(tipLines(input({ token: unseen }))).toContain("The party can't see it.");
  });

  it('keeps to the most lines a tip shows', () => {
    const lines = tipLines(
      input({
        token: { name: 'Goblin 1', side: 'monsters', hp: { current: 1, max: 2 }, unseen: true },
        choices: [attack, { ...attack }],
      }),
    );
    expect(lines.length).toBeLessThanOrEqual(TIP_LINES);
  });
});
