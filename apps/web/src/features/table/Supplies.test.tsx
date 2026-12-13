import type { SuppliesView } from '@bxvtt/shared/bxapi';
import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useCombatStage } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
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
    expect(lightTime(359)).toBe('5 turns');
    expect(lightTime(60)).toBe('1 turn');
    expect(lightTime(59)).toBe('59 rounds');
    expect(lightTime(0)).toBe('none');
  });

  it("warns when the party can't light its spare torches, and leaves them out of the total", () => {
    expect(lightBadge(supplies())).toEqual({
      text: 'No light',
      tone: 'danger',
      tooltip: 'Burning now: none. No one can light the spare torches and oil now.',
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
      tooltip: 'Burning now: none. Spare torches and oil: 6 hours.',
    });
    const low = supplies({ light_reserve_usable: true, light_reserve_rounds: 0, light_burning_rounds: 90 });
    expect(lightBadge(low)).toMatchObject({ text: '1 turn', tone: 'warning' });
    expect(lightBadge(supplies({ light_permanent: true }))).toEqual({
      text: 'Permanent',
      tone: 'neutral',
      tooltip: "A light that doesn't burn out is lit.",
    });
  });
});

describe('light left on a level lit by daylight', () => {
  it('never warns of no light: the time shows in the neutral tone, and no badge shows with none', () => {
    expect(lightBadge(supplies(), true)).toBeNull();
    expect(lightBadge(supplies({ light_burning_rounds: 90 }), true)).toMatchObject({
      text: '1 turn',
      tone: 'neutral',
    });
    expect(lightBadge(supplies({ light_reserve_usable: true }), true)).toMatchObject({
      text: '6 hours',
      tone: 'neutral',
    });
  });
});

describe('food left', () => {
  it('says when no one carries rations', () => {
    expect(foodBadge(supplies(), party)).toEqual({
      text: 'No food',
      tone: 'danger',
      tooltip: 'No one in the party carries rations.',
    });
  });

  it('is Short in amber when the rations are too few for everyone to eat, and says when', () => {
    const none = supplies({
      rations: 2,
      food_days: 0,
      food_days_shared: 0,
      food_short_first_ids: ['character-0001', 'character-0003'],
    });
    expect(foodBadge(none, party)).toEqual({
      text: 'Short',
      tone: 'warning',
      tooltip:
        'The party carries too few rations for everyone to eat tomorrow. Flarg and Clarence carry none.',
    });
    expect(foodBadge(none, party, true).tooltip).toContain('eat on the first day out of town.');
    const one = supplies({ rations: 2, food_days_shared: 0, food_short_first_ids: ['character-0002'] });
    expect(foodBadge(one, party).tooltip).toMatch(/Tinks carries none\.$/);
  });

  it('is neutral when every pack lasts as long as the shared days, and amber at one day', () => {
    const even = supplies({
      rations: 9,
      food_days: 3,
      food_days_shared: 3,
      food_short_first_ids: ['character-0001', 'character-0002', 'character-0003'],
    });
    expect(foodBadge(even, party)).toEqual({
      text: '3 days',
      tone: 'neutral',
      tooltip: "The party's rations last 3 days.",
    });
    const day = supplies({ rations: 3, food_days: 1, food_days_shared: 1 });
    expect(foodBadge(day, party)).toEqual({
      text: '1 day',
      tone: 'warning',
      tooltip: "The party's rations last 1 day.",
    });
  });

  it('is amber when a pack is empty, and says who goes hungry and when', () => {
    const empty = supplies({
      rations: 7,
      food_days: 0,
      food_days_shared: 2,
      food_short_first_ids: ['character-0001', 'character-0003'],
    });
    expect(foodBadge(empty, party)).toEqual({
      text: '2 days',
      tone: 'warning',
      tooltip:
        "Shared out, the party's rations last 2 days. Flarg and Clarence carry none and go hungry tomorrow unless someone shares.",
    });
    expect(foodBadge(empty, party, true).tooltip).toContain('go hungry on the first day out of town unless');
    const one = supplies({ rations: 7, food_days_shared: 2, food_short_first_ids: ['character-0003'] });
    expect(foodBadge(one, party).tooltip).toContain('Clarence carries none and goes hungry tomorrow');
  });

  it('is amber when a pack runs out before the shared days, and says after how many', () => {
    const uneven = supplies({
      rations: 7,
      food_days: 1,
      food_days_shared: 2,
      food_short_first_ids: ['character-0002'],
    });
    expect(foodBadge(uneven, party)).toEqual({
      text: '2 days',
      tone: 'warning',
      tooltip:
        "Shared out, the party's rations last 2 days. Tinks carries enough for 1 day and goes hungry after that unless someone shares.",
    });
    const two = supplies({
      rations: 9,
      food_days: 2,
      food_days_shared: 3,
      food_short_first_ids: ['character-0001', 'character-0002'],
    });
    expect(foodBadge(two, party).tooltip).toContain('Flarg and Tinks carry enough for 2 days and go hungry');
  });
});

describe('food left with the hunger rule off', () => {
  it('counts the shared days in the neutral tone, and names no one', () => {
    const empty = supplies({
      rations: 7,
      food_days: 0,
      food_days_shared: 2,
      food_short_first_ids: ['character-0001', 'character-0003'],
    });
    expect(foodBadge(empty, party, false, false)).toEqual({
      text: '2 days',
      tone: 'neutral',
      tooltip: "The party's rations last 2 days.",
    });
    const day = supplies({ rations: 3, food_days: 1, food_days_shared: 1 });
    expect(foodBadge(day, party, false, false)).toMatchObject({ text: '1 day', tone: 'neutral' });
  });

  it('says the rations are too few for everyone to eat, in the neutral tone, when they last less than a day', () => {
    const few = supplies({
      rations: 1,
      food_days: 0,
      food_days_shared: 0,
      food_short_first_ids: ['character-0003'],
    });
    expect(foodBadge(few, party, false, false)).toEqual({
      text: '0 days',
      tone: 'neutral',
      tooltip: 'The party carries too few rations for everyone to eat tomorrow.',
    });
    expect(foodBadge(few, party, true, false).tooltip).toBe(
      'The party carries too few rations for everyone to eat on the first day out of town.',
    );
  });

  it('says no food in the neutral tone when no one carries rations', () => {
    expect(foodBadge(supplies(), party, false, false)).toEqual({
      text: 'No food',
      tone: 'neutral',
      tooltip: 'No one in the party carries rations.',
    });
  });
});

describe('water', () => {
  it('shows no badge while the hunger rule is off', () => {
    const none = supplies({ waterskins: 0, water_short_ids: party.map((member) => member.id) });
    expect(waterBadge(none, party, false, false)).toBeNull();
    expect(waterBadge(none, party, true, false)).toBeNull();
  });

  it('shows no badge when every living member carries a waterskin, or a stored view lists no one', () => {
    expect(waterBadge(supplies({ waterskins: 3 }), party)).toBeNull();
  });

  it('shows no badge when a stored view lacks both water fields', () => {
    const stored: Partial<SuppliesView> = supplies();
    delete stored.waterskins;
    delete stored.water_short_ids;
    expect('waterskins' in stored || 'water_short_ids' in stored).toBe(false);
    expect(waterBadge(stored as SuppliesView, party)).toBeNull();
  });

  it('is red only when no one carries a waterskin', () => {
    const none = supplies({ waterskins: 0, water_short_ids: party.map((member) => member.id) });
    expect(waterBadge(none, party)).toEqual({
      text: 'No water',
      tone: 'danger',
      tooltip: 'No one in the party carries a waterskin.',
    });
  });

  it('is amber when some members carry one, and names who goes thirsty and when', () => {
    const one = supplies({ waterskins: 1, water_short_ids: ['character-0003'] });
    expect(waterBadge(one, party)).toEqual({
      text: 'Short',
      tone: 'warning',
      tooltip: 'Clarence carries no waterskin and goes thirsty tomorrow.',
    });
    const two = supplies({ waterskins: 1, water_short_ids: ['character-0001', 'character-0003'] });
    expect(waterBadge(two, party, true)?.tooltip).toBe(
      'Flarg and Clarence carry no waterskin and go thirsty on the first day out of town.',
    );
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

  it('adds a water badge after the food badge only while someone carries no waterskin', () => {
    render(supplies({ waterskins: 1, water_short_ids: ['character-0002'] }));
    expect(screen.getAllByText('Water:')[0]?.parentElement).toHaveTextContent('Water: Short');
  });

  it('words the day as the first day out of town while the party is in town', async () => {
    const { user } = render(
      supplies({ waterskins: 1, water_short_ids: ['character-0002'], rations: 3, food_days_shared: 1 }),
      'town',
    );
    await user.hover(screen.getAllByText('Short')[0] as HTMLElement);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Wren carries no waterskin and goes thirsty on the first day out of town.',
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
    const { user } = render(supplies({ waterskins: 1, water_short_ids: ['character-0002'] }));
    const badge = screen.getByRole('button', { name: 'Water: Short' });
    await user.click(badge);
    expect(await screen.findByRole('dialog', { name: 'Water' })).toHaveTextContent(
      'Wren carries no waterskin and goes thirsty tomorrow.',
    );
  });

  it('leaves the water badge out when every member carries a waterskin', () => {
    render(supplies({ waterskins: 3 }));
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

  it('shows nothing for a stored view without supplies', () => {
    render(null);
    expect(screen.queryByText('Light left:')).toBeNull();
    expect(screen.queryByText('Supplies')).toBeNull();
  });

  it('shows nothing once the game has ended', () => {
    render(supplies(), 'victory');
    expect(screen.queryByText('Food left:')).toBeNull();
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
