import type { SuppliesView } from '@bxvtt/shared/bxapi';
import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { isUnlit, useCombatStage } from '@/app';
import { useMapFeedback } from '@/features/explore';
import { shortTimeLeft } from '@/features/explore/party';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { onHex } from '@/app/testing/views';
import { osrlibDefaultRuleset } from '@bxvtt/shared/protocol';
import { recordDaytime, resetDaytimes } from './clock';
import { PartySupplies, TopBarSupplies, foodBadge, lightBadge, lightTime, waterBadge } from './Supplies';

/** A new party's supplies in the priory: six torches, no tinder box, and no rations. */
function supplies(fields: Partial<SuppliesView> = {}): SuppliesView {
  return {
    light_burning_rounds: 0,
    light_permanent: false,
    light_reserve_rounds: 2160,
    light_reserve_usable: false,
    torches: 6,
    oil_flasks: 0,
    lanterns: 0,
    rations: 0,
    rations_standard: 0,
    rations_iron: 0,
    food_days: 0,
    food_days_shared: 0,
    food_short_first_ids: [],
    waterskins: 0,
    water_short_ids: [],
    ...fields,
  };
}

const party = [
  { id: 'character-0001', name: 'Flarg', conditions: [] },
  { id: 'character-0002', name: 'Tinks', conditions: [] },
  { id: 'character-0003', name: 'Clarence', conditions: [] },
];

describe('light left', () => {
  it('reads in hours from one hour, turns from one turn, and rounds below that', () => {
    expect(lightTime(2160)).toBe('6 hours');
    expect(lightTime(400)).toBe('1 hour');
    // The map's chip says the same.
    expect(lightTime(359)).toBe('6 turns');
    expect(shortTimeLeft(359)).toBe('6 turns');
    expect(lightTime(60)).toBe('1 turn');
    expect(lightTime(59)).toBe('59 rounds');
    expect(lightTime(0)).toBe('none');
  });

  it("warns when the party can't light its spare torches, and leaves them out of the total", () => {
    expect(lightBadge(supplies())).toEqual({
      text: 'No light',
      tone: 'danger',
      tooltip: 'No one can light the spare torches or oil.',
    });
    expect(lightBadge(supplies({ light_burning_rounds: 360 }))).toMatchObject({
      text: '1 hour',
      tone: 'warning',
    });
  });

  it('adds the reserve the party can light, and grows urgent as the total falls', () => {
    expect(lightBadge(supplies({ light_reserve_usable: true }))).toEqual({
      text: '6 hours',
      tone: 'neutral',
      tooltip: 'Spare · 6 hours.',
    });
    const low = supplies({ light_reserve_usable: true, light_reserve_rounds: 0, light_burning_rounds: 80 });
    expect(lightBadge(low)).toMatchObject({ text: '1 turn', tone: 'warning' });
    expect(lightBadge(supplies({ light_permanent: true }))).toEqual({
      text: 'Permanent',
      tone: 'neutral',
    });
  });
});

describe('light left on a level lit by daylight', () => {
  it('never warns of no light: the time shows in the neutral tone, and no badge shows with none', () => {
    expect(lightBadge(supplies(), true)).toBeNull();
    expect(lightBadge(supplies({ light_burning_rounds: 80 }), true)).toMatchObject({
      text: '1 turn',
      tone: 'neutral',
    });
    expect(lightBadge(supplies({ light_reserve_usable: true }), true)).toMatchObject({
      text: '6 hours',
      tone: 'neutral',
    });
  });
});

describe('light left while nothing burns', () => {
  it('is what the party has to spare in the dark, and keeps its words where daylight lights the way', () => {
    const spare = supplies({ light_reserve_usable: true });
    expect(lightBadge(spare, false, true)).toMatchObject({ text: '6 hours spare', tone: 'neutral' });
    // Torches that nobody can light are still spare, and the tone and the tooltip warn of them.
    expect(lightBadge(supplies(), false, true)).toEqual({
      text: '6 hours spare',
      tone: 'warning',
      tooltip: 'No one can light the spare torches or oil.',
    });
    const none = supplies({ light_reserve_rounds: 0 });
    expect(lightBadge(none, false, true)).toMatchObject({ text: 'No light', tone: 'danger' });
    expect(isUnlit({ lights: [], darkness: false }, false)).toBe(true);
    expect(isUnlit({ lights: [], darkness: false }, true)).toBe(false);
    expect(isUnlit({ lights: [], darkness: true }, false)).toBe(false);
  });
});

describe('food left', () => {
  it('says when no one carries rations', () => {
    expect(foodBadge(supplies(), party)).toEqual({
      text: 'No food',
      tone: 'danger',
    });
  });

  it('is Short in amber when the rations are too few for everyone to eat, and says who goes hungry when', () => {
    const two = supplies({
      rations: 2,
      food_days: 0,
      food_days_shared: 0,
      food_short_first_ids: ['character-0001', 'character-0003'],
    });
    expect(foodBadge(two, party)).toEqual({
      text: 'Short',
      tone: 'warning',
      tooltip: 'Flarg and Clarence go hungry tomorrow.',
    });
    expect(foodBadge(two, party, true).tooltip).toBe(
      'Flarg and Clarence go hungry on the first day out of town.',
    );
    const one = supplies({ rations: 2, food_short_first_ids: ['character-0002'] });
    expect(foodBadge(one, party).tooltip).toBe('Tinks goes hungry tomorrow.');
  });

  it("counts the party's rations shared out, in amber at one day and neutral from two", () => {
    const three = supplies({
      rations: 9,
      food_days: 3,
      food_days_shared: 3,
      food_short_first_ids: ['character-0001', 'character-0002', 'character-0003'],
    });
    expect(foodBadge(three, party)).toEqual({
      text: '3 days',
      tone: 'neutral',
    });
    const day = supplies({ rations: 3, food_days: 1, food_days_shared: 1 });
    expect(foodBadge(day, party)).toEqual({
      text: '1 day',
      tone: 'warning',
    });
  });
});

describe('food left with the hunger rule off', () => {
  it('counts the days in the neutral tone', () => {
    const day = supplies({ rations: 3, food_days: 1, food_days_shared: 1 });
    expect(foodBadge(day, party, false, false)).toEqual({
      text: '1 day',
      tone: 'neutral',
    });
  });

  it('counts no days, with nothing more to say, when the rations last less than a day', () => {
    const few = supplies({
      rations: 1,
      food_days: 0,
      food_days_shared: 0,
      food_short_first_ids: ['character-0002', 'character-0003'],
    });
    expect(foodBadge(few, party, false, false)).toEqual({
      text: '0 days',
      tone: 'neutral',
    });
    expect(foodBadge(few, party, true, false).tooltip).toBeUndefined();
  });

  it('says no food in the neutral tone when no one carries rations', () => {
    expect(foodBadge(supplies(), party, false, false)).toEqual({
      text: 'No food',
      tone: 'neutral',
    });
  });
});

describe('food left on the way', () => {
  it('counts the days and names nobody', () => {
    const few = supplies({ rations: 2, food_days: 0, food_short_first_ids: ['character-0001'] });
    expect(foodBadge(few, party, false, true, true)).toEqual({
      text: 'Short',
      tone: 'warning',
      tooltip: '0 days of food',
    });
    expect(foodBadge(few, party, false, false, true)).toEqual({ text: '0 days', tone: 'neutral' });
  });
});

describe('water', () => {
  it('shows no badge while the hunger rule is off', () => {
    const none = supplies({ waterskins: 0, water_short_ids: party.map((member) => member.id) });
    expect(waterBadge(none, false)).toBeNull();
  });

  it('shows no badge when anyone carries a waterskin', () => {
    expect(waterBadge(supplies({ waterskins: 1 }))).toBeNull();
  });

  it('shows no badge when a stored view lacks both water fields', () => {
    const stored: Partial<SuppliesView> = supplies();
    delete stored.waterskins;
    delete stored.water_short_ids;
    expect('waterskins' in stored || 'water_short_ids' in stored).toBe(false);
    expect(waterBadge(stored as SuppliesView)).toBeNull();
  });

  it('is red when no one carries a waterskin', () => {
    const none = supplies({ waterskins: 0, water_short_ids: party.map((member) => member.id) });
    expect(waterBadge(none)).toEqual({
      text: 'No water',
      tone: 'danger',
    });
  });
});

describe('the supply badges', () => {
  function render(value: SuppliesView | null, mode = 'exploring', hunger: boolean | null = null) {
    const snapshot = fixtureSnapshot('exploring', 'player');
    if (snapshot.game === null) throw new Error('The fixture has no game.');
    snapshot.game.view = { ...snapshot.game.view, supplies: value, mode } as typeof snapshot.game.view;
    if (hunger !== null) snapshot.game.ruleset = { ...osrlibDefaultRuleset(), deprivation_penalties: hunger };
    return renderWithTable(
      <>
        <TopBarSupplies />
        <PartySupplies />
      </>,
      { snapshot },
    );
  }

  it('names each badge for a screen reader', () => {
    render(supplies({ light_reserve_usable: true }));
    expect(screen.getAllByText('Light left:')[0]?.parentElement).toHaveTextContent('Light left: 6 hours');
    expect(screen.getAllByText('Food left:')[0]?.parentElement).toHaveTextContent('Food left: No food');
  });

  it('adds a water badge after the food badge only while no one carries a waterskin', () => {
    render(supplies({ waterskins: 0, water_short_ids: ['character-0001', 'character-0002'] }));
    expect(screen.getAllByText('Water:')[0]?.parentElement).toHaveTextContent('Water: No water');
  });

  it('words the day as the first day out of town while the party is in town', async () => {
    const { user } = render(
      supplies({ rations: 1, food_days: 0, food_short_first_ids: ['character-0002'] }),
      'town',
    );
    await user.hover(screen.getAllByText('Short')[0] as HTMLElement);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Wren goes hungry on the first day out of town.',
    );
  });

  it("follows the game's hunger rule, and reads it as on when the game states no ruleset", () => {
    const short = supplies({
      rations: 2,
      food_days: 0,
      food_days_shared: 0,
      food_short_first_ids: ['character-0001'],
      waterskins: 0,
      water_short_ids: ['character-0001', 'character-0002'],
    });
    const off = render(short, 'exploring', false);
    expect(screen.getAllByText('Food left:')[0]?.parentElement).toHaveTextContent('Food left: 0 days');
    expect(screen.queryByText('Water:')).toBeNull();
    off.unmount();
    const on = render(short, 'exploring', true);
    expect(screen.getAllByText('Food left:')[0]?.parentElement).toHaveTextContent('Food left: Short');
    expect(screen.getAllByText('Water:')[0]?.parentElement).toHaveTextContent('Water: No water');
    on.unmount();
    render(short);
    expect(screen.getAllByText('Water:')[0]?.parentElement).toHaveTextContent('Water: No water');
  });

  it('opens the sentence in a popover from the party panel, where a tap opens no tooltip', async () => {
    const { user } = render(supplies({ rations: 1, food_days: 0, food_short_first_ids: ['character-0002'] }));
    await user.click(screen.getByRole('button', { name: 'Food left: Short' }));
    expect(await screen.findByRole('dialog', { name: 'Food left' })).toHaveTextContent(
      'Wren goes hungry tomorrow.',
    );
  });

  it('makes no button and no tab stop of a badge that says it all', () => {
    render(supplies({ waterskins: 0, water_short_ids: ['character-0001', 'character-0002'] }));
    expect(screen.queryByRole('button', { name: /^(Food left|Water): / })).toBeNull();
    for (const badge of screen.getAllByText('No water')) expect(badge.closest('[tabindex]')).toBeNull();
  });

  it('leaves the water badge out when anyone carries a waterskin', () => {
    render(supplies({ waterskins: 1 }));
    expect(screen.queryByText('Water:')).toBeNull();
  });

  it('leaves the water badge out and keeps the others when the view lacks the water fields', () => {
    const stored: Partial<SuppliesView> = supplies({ light_reserve_usable: true });
    delete stored.waterskins;
    delete stored.water_short_ids;
    render(stored as SuppliesView);
    expect(screen.queryByText('Water:')).toBeNull();
    expect(screen.getAllByText('Light left:')[0]?.parentElement).toHaveTextContent('Light left: 6 hours');
  });

  it('leaves "No light" to the map while its chip is in sight, and says it while nothing else does', () => {
    render(supplies({ light_reserve_rounds: 0 }));
    // One is in the top bar and the other in the party panel, which covers the map on a phone.
    expect(screen.getAllByText('No light')).toHaveLength(2);
    act(() => useMapFeedback.getState().setNoLightOnMap(true));
    expect(screen.getAllByText('No light')).toHaveLength(1);
    act(() => useMapFeedback.getState().setNoLightOnMap(false));
    expect(screen.getAllByText('No light')).toHaveLength(2);
  });

  it('shows nothing for a stored view without supplies', () => {
    render(null);
    expect(screen.queryByText('Light left:')).toBeNull();
    expect(screen.queryByText('Supplies')).toBeNull();
  });

  it('stays until the board has played the round that ends the game', () => {
    const { store } = render(supplies());
    act(() => useCombatStage.getState().setPlaying(true));
    act(() =>
      store.setState((state) => ({
        game: state.game && { ...state.game, view: { ...state.game.view, mode: 'game_over' } },
      })),
    );
    expect(screen.getAllByText('Food left:').length).toBeGreaterThan(0);
    act(() => useCombatStage.getState().setPlaying(false));
    expect(screen.queryByText('Food left:')).toBeNull();
  });

  it('shows nothing once the game has ended', () => {
    render(supplies(), 'victory');
    expect(screen.queryByText('Food left:')).toBeNull();
  });
});

describe('the light badge on a hex', () => {
  function render(daytime: boolean, value: SuppliesView, party_light: 'campfire' | null = null) {
    const snapshot = onHex(fixtureSnapshot('exploring', 'player'), '0404');
    if (snapshot.game === null) throw new Error('The fixture has no game.');
    snapshot.game.view = { ...snapshot.game.view, supplies: value, daytime, party_light, effects: [] };
    return renderWithTable(<TopBarSupplies />, { snapshot });
  }

  it('leaves out the warning while a campfire lights the party', () => {
    render(false, supplies({ light_reserve_rounds: 0 }), 'campfire');
    expect(screen.queryByText('No light')).toBeNull();
  });

  it('warns of no light by night and not by day', () => {
    const none = supplies({ light_reserve_rounds: 0 });
    const noon = render(true, none);
    expect(screen.queryByText('Light left:')).toBeNull();
    noon.unmount();
    render(false, none);
    expect(screen.getByText('No light')).toBeInTheDocument();
  });

  it('is what the party has to spare in the dark', () => {
    render(false, supplies({ light_reserve_usable: true }));
    expect(screen.getByText('6 hours spare')).toBeInTheDocument();
  });
});

describe('the light warning during a battle playback', () => {
  afterEach(() => {
    resetDaytimes();
    useCombatStage.getState().reset();
  });

  it('follows the moment on the board, so no light shows only once the playback reaches dusk', () => {
    // The party stands under the open sky with no light. Dusk came at 18:00 with the round, and the view before it
    // said 17:00 was day.
    recordDaytime('session', { hour: 17, daytime: true });
    const snapshot = fixtureSnapshot('exploring', 'player');
    if (snapshot.game === null) throw new Error('The fixture has no game.');
    snapshot.game.session_id = 'session';
    snapshot.game.start_hour = 17;
    snapshot.game.view = {
      ...snapshot.game.view,
      supplies: supplies(),
      clock_rounds: 360,
      hour: 18,
      daytime: false,
      explored: snapshot.game.view.explored.map((level) => ({ ...level, light: 'open_sky' })),
    };
    renderWithTable(<TopBarSupplies />, { snapshot });
    expect(screen.getByText('Light left:')).toBeInTheDocument();
    act(() => {
      useCombatStage.getState().setPlaying(true);
      useCombatStage.getState().setMoment({ round: 1, clockRounds: 359 });
    });
    expect(screen.queryByText('Light left:')).toBeNull();
    act(() => useCombatStage.getState().setPlaying(false));
    expect(screen.getByText('Light left:')).toBeInTheDocument();
  });
});
