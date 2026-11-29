import type { SpellModeView } from '@bxvtt/shared/bxapi';
import { describe, expect, it } from 'vitest';
import {
  chosenUsage,
  memberMissileCount,
  needsTarget,
  scrollMissileCount,
  spellUsages,
  targetPlan,
  usageOptions,
} from './spellUsages';

function usage(fields: Partial<SpellModeView> & Pick<SpellModeView, 'key'>): SpellModeView {
  return {
    display_name: fields.key,
    manual: false,
    min_targets: 1,
    max_targets: 1,
    one_target_per_missile: false,
    accepts_cells: false,
    target_group: 'none',
    ...fields,
  };
}

const harm = usage({ key: 'harm' });
const heal = usage({ key: 'heal' });
const view = { spell_modes: { cure: [heal, harm] }, reversed_spell_modes: { cure: [harm] } };

describe('spellUsages', () => {
  it('reads the normal form from spell_modes and the reverse from reversed_spell_modes', () => {
    expect(spellUsages(view, 'cure', false)).toEqual([heal, harm]);
    expect(spellUsages(view, 'cure', true)).toEqual([harm]);
  });

  it('lists none for a spell the view does not describe, or for no view', () => {
    expect(spellUsages(view, 'sleep', false)).toEqual([]);
    expect(spellUsages(null, 'cure', false)).toEqual([]);
    expect(spellUsages(undefined, 'cure', true)).toEqual([]);
  });

  it('lists none when a stored view lacks the maps', () => {
    // The generated type requires both maps, but a view from a stored game can lack them at run time.
    const stored = JSON.parse('{}') as typeof view;
    expect(spellUsages(stored, 'cure', false)).toEqual([]);
    expect(spellUsages(stored, 'cure', true)).toEqual([]);
  });
});

describe('chosenUsage', () => {
  it('picks the usage with the key, and the first usage for no key or a key of another form', () => {
    expect(chosenUsage([heal, harm], 'harm')).toBe(harm);
    expect(chosenUsage([heal, harm], null)).toBe(heal);
    expect(chosenUsage([harm], 'heal')).toBe(harm);
    expect(chosenUsage([], 'heal')).toBeUndefined();
  });
});

describe('usageOptions', () => {
  it("labels each usage by osrlib's display name", () => {
    expect(
      usageOptions(
        [
          { key: 'darken', display_name: 'Conjure darkness' },
          { key: 'blind', display_name: 'Blind a creature' },
        ],
        'Darkness',
      ),
    ).toEqual([
      { value: 'darken', label: 'Conjure darkness' },
      { value: 'blind', label: 'Blind a creature' },
    ]);
  });

  it("labels a form's only usage by the form's name, because osrlib labels it from its key", () => {
    expect(usageOptions([{ key: 'harm', display_name: 'Harm' }], 'Cause Light Wounds')).toEqual([
      { value: 'harm', label: 'Cause Light Wounds' },
    ]);
  });
});

describe('missile counts', () => {
  const missile = { one_target_per_missile: true };
  const member = { missile_counts: { magic_missile: 3 }, reversed_missile_counts: { magic_missile: 1 } };

  it("reads the member's count for the normal form and for the reverse", () => {
    expect(memberMissileCount(member, 'magic_missile', false, missile)).toBe(3);
    expect(memberMissileCount(member, 'magic_missile', true, missile)).toBe(1);
  });

  it('has no count for a usage that takes no target per missile, or for a spell with no entry', () => {
    expect(memberMissileCount(member, 'magic_missile', false, { one_target_per_missile: false })).toBeNull();
    expect(memberMissileCount(member, 'sleep', false, missile)).toBeNull();
  });

  it('has no count for a member from a stored view that lacks the maps', () => {
    const stored = JSON.parse('{}') as typeof member;
    expect(memberMissileCount(stored, 'magic_missile', false, missile)).toBeNull();
    expect(memberMissileCount(stored, 'magic_missile', true, missile)).toBeNull();
  });

  it("reads a scroll's count only for a usage that takes one target per missile", () => {
    expect(scrollMissileCount({ one_target_per_missile: true, scroll_missile_count: 2 })).toBe(2);
    expect(scrollMissileCount({ one_target_per_missile: true, scroll_missile_count: null })).toBeNull();
    expect(scrollMissileCount({ one_target_per_missile: false, scroll_missile_count: 2 })).toBeNull();
  });
});

describe('targetPlan and needsTarget', () => {
  it('takes one target per missile for two or more, and a single target for one', () => {
    const missile = { one_target_per_missile: true, max_targets: null };
    expect(targetPlan(missile, 3)).toEqual({ kind: 'missiles', count: 3 });
    expect(targetPlan(missile, 1)).toEqual({ kind: 'one' });
  });

  it('leaves the count to bxapi without one, and reads max_targets', () => {
    expect(targetPlan({ one_target_per_missile: true, max_targets: null }, null)).toEqual({ kind: 'many' });
    expect(targetPlan({ one_target_per_missile: true, max_targets: null }, 0)).toEqual({ kind: 'many' });
    expect(targetPlan({ one_target_per_missile: false, max_targets: 0 }, 3)).toEqual({ kind: 'none' });
    expect(targetPlan({ one_target_per_missile: false, max_targets: 1 }, undefined)).toEqual({ kind: 'one' });
    expect(targetPlan({ one_target_per_missile: false, max_targets: 4 }, undefined)).toEqual({
      kind: 'many',
    });
  });

  it('needs a target for each missile, or the usage’s fewest', () => {
    expect(needsTarget({ min_targets: 1 }, { kind: 'missiles', count: 3 }, ['a', 'b'])).toBe(true);
    expect(needsTarget({ min_targets: 1 }, { kind: 'missiles', count: 3 }, ['a', 'b', 'c'])).toBe(false);
    expect(needsTarget({ min_targets: 1 }, { kind: 'one' }, [])).toBe(true);
    expect(needsTarget({ min_targets: 0 }, { kind: 'none' }, [])).toBe(false);
  });
});
