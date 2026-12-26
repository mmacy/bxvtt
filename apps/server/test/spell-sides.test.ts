/**
 * The side that `spellSide` gives each spell in bxapi's own catalog. The catalog states no side, so the expected sides
 * are written here from each spell's page. A spell, a usage, or a kind of effect that a later bxapi adds fails here
 * until someone decides whom it is meant for.
 */
import type { SpellTemplate } from '@bxvtt/shared/protocol';
import { spellSide, type SpellSide } from '@bxvtt/shared/protocol';
import { beforeAll, describe, expect, it } from 'vitest';
import { BXAPI_URL } from './helpers';

/**
 * The usages that take one creature or several, or cover an area, as `spell_id:usage`, with `reversed` after the reverse of a spell. A
 * spell for a door has no side, and neither has *dispel magic*.
 */
const EXPECTED: Record<string, SpellSide | null> = {
  'charm_monster:individual': 'monsters',
  'charm_monster:group': 'monsters',
  'charm_person:charm': 'monsters',
  'confusion:confuse': 'monsters',
  'continual_light_c:illuminate': 'party',
  'continual_light_c:blind': 'monsters',
  'continual_light_c:cancel': 'party',
  'continual_light_c:darken:reversed': 'party',
  'continual_light_c:blind:reversed': 'monsters',
  'continual_light_c:cancel:reversed': 'party',
  'continual_light_mu:illuminate': 'party',
  'continual_light_mu:blind': 'monsters',
  'continual_light_mu:cancel': 'party',
  'continual_light_mu:darken:reversed': 'party',
  'continual_light_mu:blind:reversed': 'monsters',
  'continual_light_mu:cancel:reversed': 'party',
  'cure_disease:cure': 'party',
  'cure_disease:afflict:reversed': 'monsters',
  'cure_light_wounds:heal': 'party',
  'cure_light_wounds:cure_paralysis': 'party',
  'cure_light_wounds:harm:reversed': 'monsters',
  'cure_serious_wounds:heal': 'party',
  'cure_serious_wounds:harm:reversed': 'monsters',
  'death_spell:kill': 'monsters',
  'disintegrate:kill': 'monsters',
  'feeblemind:feeblemind': 'monsters',
  'fly:grant': 'party',
  'haste:haste': 'party',
  'hold_monster:individual': 'monsters',
  'hold_monster:group': 'monsters',
  'hold_person_c:individual': 'monsters',
  'hold_person_c:group': 'monsters',
  'hold_person_mu:individual': 'monsters',
  'hold_person_mu:group': 'monsters',
  'hold_portal:cast': null,
  'infravision:grant': 'party',
  'invisibility:invisibility': 'party',
  'knock:cast': null,
  'light_c:illuminate': 'party',
  'light_c:blind': 'monsters',
  'light_c:cancel': 'party',
  'light_c:darken:reversed': 'party',
  'light_c:blind:reversed': 'monsters',
  'light_c:cancel:reversed': 'party',
  'light_mu:illuminate': 'party',
  'light_mu:blind': 'monsters',
  'light_mu:cancel': 'party',
  'light_mu:darken:reversed': 'party',
  'light_mu:blind:reversed': 'monsters',
  'light_mu:cancel:reversed': 'party',
  'magic_missile:missiles': 'monsters',
  'neutralize_poison:neutralize': 'party',
  'protection_from_normal_missiles:ward': 'party',
  'raise_dead:restore_life': 'party',
  'raise_dead:destroy_undead': 'monsters',
  'raise_dead:kill:reversed': 'monsters',
  'remove_fear:remove': 'party',
  'remove_fear:frighten:reversed': 'monsters',
  'resist_fire:resist': 'party',
  'silence_15_radius:creature': 'monsters',
  'sleep:single_4_plus': 'monsters',
  'sleep:hd_budget': 'monsters',
  'stone_to_flesh:restore': 'party',
  'stone_to_flesh:petrify:reversed': 'monsters',
  'striking:enchant': 'party',
  'water_breathing:grant': 'party',
  'wizard_lock:cast': null,
  'bless:battle': 'party',
  'bless:battle:reversed': 'monsters',
  'dispel_magic:dispel': null,
  'fire_ball:damage': 'monsters',
  'invisibility_10_radius:invisibility': 'party',
  'lightning_bolt:damage': 'monsters',
  'protection_from_evil_10_radius_c:ward': 'party',
  'protection_from_evil_10_radius_mu:ward': 'party',
  'resist_cold:resist': 'party',
  'web:entangle': 'monsters',
};

/** The kinds of effect that the catalog's usages have, for any targeting. */
const KINDS = [
  'attach_only',
  'condition',
  'cure',
  'damage',
  'dispel',
  'door',
  'heal',
  'kill',
  'modifiers',
  'restore_life',
];

async function read<T>(path: string): Promise<T> {
  const response = await fetch(`${BXAPI_URL}${path}`);
  if (!response.ok) throw new Error(`${path} answered ${response.status}.`);
  return (await response.json()) as T;
}

describe('the side each spell is meant for', () => {
  let usages: { name: string; usage: SpellTemplate['modes'][number] }[] = [];

  beforeAll(async () => {
    const list = await read<{ items: { id: string }[]; total: number }>('/v1/rules/spells?limit=200');
    expect(list.items).toHaveLength(list.total);
    const spells = await Promise.all(
      list.items.map(({ id }) => read<SpellTemplate>(`/v1/rules/spells/${encodeURIComponent(id)}`)),
    );
    usages = spells.flatMap((spell) => [
      ...spell.modes.map((usage) => ({ name: `${spell.id}:${usage.key}`, usage })),
      ...(spell.reversed_form?.modes ?? []).map((usage) => ({
        name: `${spell.id}:${usage.key}:reversed`,
        usage,
      })),
    ]);
  });

  it('is the expected one for every usage that takes creatures or covers an area', () => {
    const chosen = usages.filter(({ usage }) =>
      ['single', 'up_to_n', 'hd_budget', 'area'].includes(usage.targeting?.mode ?? ''),
    );
    expect(Object.fromEntries(chosen.map(({ name, usage }) => [name, spellSide(usage)]))).toEqual(EXPECTED);
  });

  it('reads every kind of effect in the catalog', () => {
    const kinds = new Set(usages.flatMap(({ usage }) => (usage.effect ? [usage.effect.kind] : [])));
    expect([...kinds].sort()).toEqual(KINDS);
  });
});
