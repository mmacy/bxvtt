import type { MemberView } from '@bxvtt/shared/bxapi';
import { describe, expect, it } from 'vitest';
import type { PlayerView } from '@bxvtt/shared/protocol';
import { NO_LIGHT_TEXT, isDaylit, levelLight, partyLevelDaylit, partyLightFrom } from './light';
import { fixtureSnapshot } from './testing/fixtures';
import { memberEffect, playerView } from './testing/views';

const party = fixtureSnapshot('exploring', 'player').game?.view.party ?? [];
const [brenna] = party as MemberView[];

describe('partyLightFrom', () => {
  it('says the party has no light when nothing burns', () => {
    expect(partyLightFrom([], party).text).toBe(NO_LIGHT_TEXT);
  });

  it('names the source from the effect and the time left', () => {
    if (!brenna) throw new Error('The fixture has no party.');
    const light = partyLightFrom(
      [{ kind: 'light', character_id: brenna.id, remaining_rounds: 360, light_source: 'lantern' }],
      party,
    );
    expect(light.lit).toBe(true);
    expect(light.text).toBe(`${brenna.name}'s lantern, about 6 turns left`);
  });

  it("names a spell's light as magical light", () => {
    if (!brenna) throw new Error('The fixture has no party.');
    const light = partyLightFrom(
      [{ kind: 'light', character_id: brenna.id, remaining_rounds: 60, light_source: null }],
      party,
    );
    expect(light.text).toBe(`${brenna.name}'s magical light, about 1 turn left`);
  });

  it("leaves out a dead member's torch and darkness, as bxapi does for an act that needs light", () => {
    if (!brenna) throw new Error('The fixture has no party.');
    const fallen = party.map((member) =>
      member.id === brenna.id ? { ...member, conditions: ['dead'] } : member,
    );
    const other = fallen.find((member) => member.id !== brenna.id);
    if (!other) throw new Error('The fixture has one member.');
    const torch = { kind: 'light', character_id: brenna.id, remaining_rounds: 359, light_source: 'torch' };
    expect(partyLightFrom([torch], fallen)).toMatchObject({ lit: false, text: NO_LIGHT_TEXT, lights: [] });
    const both = partyLightFrom(
      [
        { kind: 'light', character_id: other.id, remaining_rounds: 60, light_source: 'torch' },
        { kind: 'darkness', character_id: brenna.id, remaining_rounds: 10 },
      ],
      fallen,
    );
    expect(both.lit).toBe(true);
  });

  it('lets magical darkness win over any light', () => {
    if (!brenna) throw new Error('The fixture has no party.');
    const light = partyLightFrom(
      [
        { kind: 'light', character_id: brenna.id, remaining_rounds: 60 },
        { kind: 'darkness', character_id: brenna.id, remaining_rounds: 10 },
      ],
      party,
    );
    expect(light.lit).toBe(false);
    expect(light.text).toBe('Magical darkness covers the party.');
  });
});

describe('daylight on a level', () => {
  it('lights a daylight level at every hour, and an open-sky level by day', () => {
    expect(isDaylit('daylight', false, [])).toBe(true);
    expect(isDaylit('open_sky', true, [])).toBe(true);
    expect(isDaylit('open_sky', false, [])).toBe(false);
    expect(isDaylit('open_sky', null, [])).toBe(false);
    expect(isDaylit('dark', true, [])).toBe(false);
  });

  it('leaves a level unlit while magical darkness is in the view', () => {
    expect(isDaylit('daylight', true, [{ kind: 'darkness' }])).toBe(false);
    expect(isDaylit('open_sky', true, [{ kind: 'continual_darkness' }])).toBe(false);
    expect(isDaylit('daylight', true, [{ kind: 'light' }])).toBe(true);
  });

  it('reads a light value it does not know, or none, as dark', () => {
    expect(levelLight('open_sky')).toBe('open_sky');
    expect(levelLight('starlight')).toBe('dark');
    expect(levelLight(undefined)).toBe('dark');
  });
});

describe('daylight on a hex', () => {
  const on = (fields: Partial<PlayerView>) => playerView({ location: { kind: 'wilderness' }, ...fields });

  it('lights the party by day and not by night', () => {
    expect(partyLevelDaylit(on({}), true)).toBe(true);
    expect(partyLevelDaylit(on({}), false)).toBe(false);
  });

  it('uses the reported light except when playback shows another time of day', () => {
    expect(partyLevelDaylit(on({ party_light: 'none', daytime: true }))).toBe(false);
    const dusk = on({ party_light: 'carried', daytime: false });
    expect(partyLevelDaylit(dusk)).toBe(false);
    expect(partyLevelDaylit(dusk, true)).toBe(true);
  });

  it('uses the time of day on a stored hex without the reported light', () => {
    const effects = [memberEffect({ character_id: brenna?.id ?? '', kind: 'darkness' })];
    expect(partyLevelDaylit(on({ effects, party }), true)).toBe(true);
  });
});
