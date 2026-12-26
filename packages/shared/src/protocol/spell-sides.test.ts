import { describe, expect, it } from 'vitest';
import type { SpellTemplate } from '../bxapi';
import { catalogUsage, spellSide, type CatalogUsage } from './spell-sides';

const usage = (key: string, patch: Record<string, unknown>) =>
  ({ key, effect: null, save: null, ...patch }) as unknown as CatalogUsage;

// `apps/server/test/spell-sides.test.ts` checks the side of every spell in the real catalog.
describe('spellSide', () => {
  it('sends a usage with a saving throw at the monsters, whatever its effect', () => {
    expect(spellSide(usage('hex', { effect: { kind: 'modifiers' }, save: { category: 'spells' } }))).toBe(
      'monsters',
    );
  });

  it('does not tell for a usage that has not loaded, has no effect, or has an effect of a new kind', () => {
    expect(spellSide(undefined)).toBeNull();
    expect(spellSide(usage('cast', {}))).toBeNull();
    expect(spellSide(usage('cast', { effect: { kind: 'summon' } }))).toBeNull();
  });
});

describe('catalogUsage', () => {
  const spell = {
    modes: [usage('blind', {}), usage('cancel', {})],
    reversed_form: { modes: [usage('cancel', { save: {} })] },
  } as unknown as SpellTemplate;

  it('reads the usage from the form that is cast', () => {
    expect(catalogUsage(spell, 'cancel', false)).toBe(spell.modes[1]);
    expect(catalogUsage(spell, 'cancel', true)).toBe(spell.reversed_form?.modes[0]);
    expect(catalogUsage(spell, 'blind', true)).toBeUndefined();
    expect(catalogUsage(null, 'blind', false)).toBeUndefined();
  });
});
