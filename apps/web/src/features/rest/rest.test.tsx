/** The rest card: what it says of each length, what it sends, and where focus goes, in town and in a dungeon. */
import type { GameEvent, GameState } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ShortcutLayer, useTableUi } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { useMapFeedback } from '@/features/explore';
import { TownShortcuts } from '@/features/town/TownShortcuts';
import { accepted, makeCaster, refused } from '@/features/town/testKit';
import { TownActions } from '@/features/town';
import { ActionBar } from '@/ui';
import { previewRest, restKinds, restLabel } from './restPreview';
import { RestCard } from './RestCard';

type View = GameState['view'];

function gameOf(snapshot: Snapshot): GameState {
  if (!snapshot.game) throw new Error('No game.');
  return snapshot.game;
}

/** The view of a stage, with `rest` on top of each kind of rest. */
function viewOf(stage: 'town' | 'exploring', rest: Partial<View['rests'][number]> = {}): View {
  const { view } = gameOf(fixtureSnapshot(stage, 'player'));
  view.rests = view.rests.map((other) => ({ ...other, ...rest }));
  return view;
}

describe('what a rest will do', () => {
  it('ends a rest of several days 8,640 rounds later for each day after the first', () => {
    const view = viewOf('town');
    expect(previewRest(view, 'night', 1, false)?.endsClockRounds).toBe(2880);
    expect(previewRest(view, 'day', 1, false)?.endsClockRounds).toBe(8640);
    expect(previewRest(view, 'day', 28, false)?.endsClockRounds).toBe(8640 * 28);
    // Only a rest of days has a number of them.
    expect(previewRest(view, 'night', 28, false)?.endsClockRounds).toBe(2880);
  });

  it('names who heals, with the dice of one day alone', () => {
    const heals = ['character-0001', 'character-0002'];
    const two = viewOf('town', { heals, healing_dice: '1d3' });
    expect(previewRest(two, 'day', 1, false)?.heals).toBe('Brenna and Wren, 1d3 hit points each');
    expect(previewRest(two, 'day', 2, false)?.heals).toBe('Brenna and Wren');
    const one = viewOf('town', { heals: heals.slice(0, 1), healing_dice: '1d3' });
    expect(previewRest(one, 'day', 1, false)?.heals).toBe('Brenna, 1d3 hit points');
    expect(previewRest(viewOf('town'), 'day', 1, false)?.heals).toBeNull();
  });

  it('says what the rest lifts', () => {
    const lifts = (fields: Partial<View['rests'][number]>) =>
      previewRest(viewOf('exploring', fields), 'turn', 1, false)?.lifts;
    expect(lifts({})).toBeNull();
    expect(lifts({ clears_fatigue: true })).toBe('Fatigue');
    expect(lifts({ clears_exhaustion: true })).toBe('Exhaustion');
    expect(lifts({ clears_fatigue: true, clears_exhaustion: true })).toBe('Fatigue and exhaustion');
  });

  it('warns of food and water only where going short ends the rest or costs something', () => {
    const FOOD = "The party doesn't have enough rations for the whole rest.";
    const WATER = 'The party has no water.';
    const notes = (view: View, kind: 'turn' | 'day', days: number, hunger: boolean) =>
      previewRest(view, kind, days, hunger)?.notes.filter((note) => note === FOOD || note === WATER);
    const short = (stage: 'town' | 'exploring') => {
      const view = viewOf(stage);
      view.supplies = {
        light_burning_rounds: 0,
        light_permanent: false,
        light_reserve_rounds: 0,
        light_reserve_usable: false,
        torches: 0,
        oil_flasks: 0,
        lanterns: 0,
        rations: 8,
        rations_standard: 8,
        rations_iron: 0,
        food_days: 2,
        food_days_shared: 2,
        food_short_first_ids: [],
        waterskins: 0,
        water_short_ids: ['character-0001'],
      };
      return view;
    };
    expect(notes(short('exploring'), 'day', 3, false)).toEqual([FOOD, WATER]);
    expect(notes(short('exploring'), 'day', 2, false)).toEqual([WATER]);
    expect(notes(short('exploring'), 'day', 1, false)).toEqual([]);
    expect(notes(short('exploring'), 'day', 1, true)).toEqual([WATER]);
    // No meal comes during the turn.
    expect(notes(short('exploring'), 'turn', 1, true)).toEqual([]);
    expect(notes(short('town'), 'day', 28, true)).toEqual([]);
  });

  it('says in town that the party eats its rations while it has some', () => {
    const OWN = 'The party eats its own rations.';
    const notes = (stage: 'town' | 'exploring', food_days: number, kind: 'night' | 'day', feedings = 1) => {
      const view = viewOf(stage, { feedings });
      view.supplies = { food_days, water_short_ids: [] } as unknown as View['supplies'];
      return previewRest(view, kind, 1, false)?.notes;
    };
    expect(notes('town', 2, 'day')).toContain(OWN);
    expect(notes('town', 0, 'day')).not.toContain(OWN);
    expect(notes('exploring', 2, 'day')).not.toContain(OWN);
    // No meal comes during the night.
    expect(notes('town', 2, 'night', 0)).not.toContain(OWN);
  });

  it('names each rest by its kind and its length in the view', () => {
    const label = (rounds: number) => restLabel([{ kind: 'night', rounds }], 'night');
    expect(label(2880)).toBe('Night · 8 hours');
    expect(label(2820)).toBe('Night · 7 hours 50 minutes');
    expect(restLabel([{ kind: 'day', rounds: 8640 }], 'day')).toBe('Full day · 24 hours');
    expect(restLabel([{ kind: 'turn', rounds: 60 }], 'turn')).toBe('Turn · 10 minutes');
  });

  it('offers one turn only away from town', () => {
    expect(restKinds(viewOf('town'))).toEqual(['night', 'day']);
    expect(restKinds(viewOf('exploring'))).toEqual(['turn', 'night', 'day']);
  });
});

/** The schema of the days field. `null` is a schema that never comes. */
function setup(
  change: (snapshot: Snapshot) => void = () => undefined,
  days: { maximum?: number } | null = { maximum: 28 },
) {
  const snapshot = fixtureSnapshot('town', 'player');
  snapshot.table = {
    ...snapshot.table,
    kind: 'no_referee',
    members: snapshot.table.members.map((member) => ({ ...member, role: 'player' as const })),
    settings: { ...snapshot.table.settings, party_control: 'anyone', caller_user_id: null },
  };
  const game = gameOf(snapshot);
  game.start_hour = 8;
  change(snapshot);
  const api = createFakeApi();
  if (days === null) api.rules.mockReturnValue(new Promise(() => undefined));
  else api.rules.mockResolvedValue({ json_schema: { properties: { days } } } as never);
  const rendered = renderWithTable(
    <>
      <ShortcutLayer />
      <TownShortcuts />
      <RestCard />
      <ActionBar aria-label="Party actions">
        <TownActions />
      </ActionBar>
    </>,
    { snapshot, api },
  );
  const bar = () => within(screen.getByRole('toolbar', { name: 'Party actions' }));
  const card = () => within(screen.getByRole('region', { name: 'Rest' }));
  return { ...rendered, api, game, bar, card };
}

afterEach(() => {
  useMapFeedback.setState({ message: null });
});

describe('the rest card in town', () => {
  it('rests for a night in two keys, says when it ends first, and gives the focus back', async () => {
    const { api, user, game, bar } = setup();
    api.sendCommand.mockResolvedValue(
      accepted(game, [
        { event_type: 'rested', code: 'exploration.rest.rested', kind: 'night', visibility: 'player' },
      ] as unknown as GameEvent[]),
    );
    await user.keyboard('{Shift>}r{/Shift}');
    const card = screen.getByRole('region', { name: 'Rest' });
    const button = within(card).getByRole('button', { name: 'Rest' });
    expect(button).toHaveFocus();
    expect(button).toHaveAccessibleDescription(/Day 1, 16:00/);
    expect(within(card).getByRole('radio', { name: 'Night · 8 hours' })).toBeChecked();
    expect(within(card).queryByRole('radio', { name: /^Turn/ })).not.toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(api.sendCommand).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      { command_type: 'rest', kind: 'night' },
      game.revision,
    );
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Rest' })).not.toBeInTheDocument());
    await waitFor(() => expect(bar().getByRole('button', { name: 'Rest' })).toHaveFocus());
    // The story is out of sight here, so the line beside the actions says it.
    await waitFor(() => expect(useMapFeedback.getState().message?.text).toMatch(/^The party rests/));
  });

  it('says when a rest of days ends as the number is typed, and sends the days', async () => {
    const { api, user, game, bar, card } = setup();
    api.sendCommand.mockResolvedValue(accepted(game));
    await user.click(bar().getByRole('button', { name: 'Rest' }));
    await user.click(card().getByRole('radio', { name: /^Full day/ }));
    expect(card().getByText('Day 2, 08:00')).toBeInTheDocument();
    const days = card().getByRole('spinbutton', { name: 'Days' });
    await user.clear(days);
    await user.type(days, '7');
    expect(card().getByText('Day 8, 08:00')).toBeInTheDocument();
    // The field takes no more than the game does.
    await user.clear(days);
    await user.type(days, '99');
    expect(card().getByText('Day 29, 08:00')).toBeInTheDocument();
    await user.click(card().getByRole('button', { name: 'Rest' }));
    expect(api.sendCommand).toHaveBeenCalledWith(
      expect.any(String),
      { command_type: 'rest', kind: 'day', days: 28 },
      game.revision,
    );
  });

  it('counts with the number that the field settles on, and rests from the field with Enter', async () => {
    const { api, user, game, bar, card } = setup();
    api.sendCommand.mockResolvedValue(accepted(game));
    await user.click(bar().getByRole('button', { name: 'Rest' }));
    await user.click(card().getByRole('radio', { name: /^Full day/ }));
    const days = card().getByRole('spinbutton', { name: 'Days' });
    const type = async (text: string) => {
      await user.clear(days);
      await user.type(days, text);
    };
    await type('7');
    // The field turns 0 into 1 when it is left, so the card says one day.
    await type('0');
    expect(card().getByText('Day 2, 08:00')).toBeInTheDocument();
    await type('7');
    for (const pasted of ['x', '1e1', '0x10', ' 9']) {
      await user.clear(days);
      await user.type(days, '7');
      await user.tripleClick(days);
      await user.paste(pasted);
      expect(days).toHaveValue('7');
      expect(card().getByText('Day 8, 08:00')).toBeInTheDocument();
    }
    await user.clear(days);
    await user.keyboard('{Enter}');
    expect(api.sendCommand).not.toHaveBeenCalled();
    await type('5');
    await user.keyboard('{Enter}');
    expect(api.sendCommand).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      { command_type: 'rest', kind: 'day', days: 5 },
      game.revision,
    );
  });

  it('sends one day without a number of days', async () => {
    const { api, user, game, bar, card } = setup();
    api.sendCommand.mockResolvedValue(accepted(game));
    await user.click(bar().getByRole('button', { name: 'Rest' }));
    await user.click(card().getByRole('radio', { name: /^Full day/ }));
    await user.click(card().getByRole('button', { name: 'Rest' }));
    expect(api.sendCommand).toHaveBeenCalledWith(
      expect.any(String),
      { command_type: 'rest', kind: 'day' },
      game.revision,
    );
  });

  it.each([
    ['before the schema loads', null],
    ['with an older schema that states no limit', {}],
  ])('takes no more than one day %s', async (_when, schema) => {
    const { user, bar, card } = setup(undefined, schema);
    await user.click(bar().getByRole('button', { name: 'Rest' }));
    await user.click(card().getByRole('radio', { name: /^Full day/ }));
    const days = card().getByRole('spinbutton', { name: 'Days' });
    await user.clear(days);
    await user.type(days, '29');
    expect(card().getByText('Day 2, 08:00')).toBeInTheDocument();
  });

  it('closes on its own key and on Escape from the days field, and from outside the card', async () => {
    const { user, bar } = setup();
    const closed = () => expect(screen.queryByRole('region', { name: 'Rest' })).not.toBeInTheDocument();
    const openDays = async () => {
      await user.keyboard('{Shift>}r{/Shift}');
      const card = within(screen.getByRole('region', { name: 'Rest' }));
      await user.click(card.getByRole('radio', { name: /^Full day/ }));
      await user.click(card.getByRole('spinbutton', { name: 'Days' }));
    };
    await openDays();
    await user.keyboard('{Shift>}r{/Shift}');
    closed();
    await openDays();
    await user.keyboard('{Escape}');
    closed();
    await user.keyboard('{Shift>}r{/Shift}');
    act(() => bar().getByRole('button', { name: 'Rest' }).focus());
    await user.keyboard('{Escape}');
    closed();
    await user.keyboard('{Shift>}r{/Shift}');
    act(() => bar().getByRole('button', { name: 'Rest' }).focus());
    await user.keyboard('{Shift>}r{/Shift}');
    closed();
  });

  it('closes on Escape after a click on its text', async () => {
    const { user, bar, card } = setup();
    await user.click(bar().getByRole('button', { name: 'Rest' }));
    await user.click(card().getByText('Ends'));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Rest' })).not.toBeInTheDocument();
    await waitFor(() => expect(bar().getByRole('button', { name: 'Rest' })).toHaveFocus());
  });

  it("stays open with the game's reason when it refuses the rest", async () => {
    const { api, user, game, bar, card } = setup();
    api.sendCommand.mockResolvedValue(refused(game, 'session.command.wrong_mode', { mode: 'encounter' }));
    await user.click(bar().getByRole('button', { name: 'Rest' }));
    await user.click(card().getByRole('button', { name: 'Rest' }));
    await waitFor(() => expect(card().getByRole('alert')).toBeInTheDocument());
    expect(card().getByRole('button', { name: 'Rest' })).toHaveFocus();
  });

  it('closes on Escape, and when the party leaves town', async () => {
    const { user, bar, store } = setup();
    await user.click(bar().getByRole('button', { name: 'Rest' }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Rest' })).not.toBeInTheDocument();
    await waitFor(() => expect(bar().getByRole('button', { name: 'Rest' })).toHaveFocus());
    await user.keyboard('{Enter}');
    expect(screen.getByRole('region', { name: 'Rest' })).toBeInTheDocument();
    act(() => {
      const game = store.getState().game;
      const next = gameOf(fixtureSnapshot('exploring', 'player'));
      if (game) store.getState().receiveGame({ ...next, session_id: game.session_id, revision: 99 });
    });
    expect(screen.queryByRole('region', { name: 'Rest' })).not.toBeInTheDocument();
  });

  it('closes when someone restores a save', async () => {
    const { user, bar, store } = setup();
    await user.click(bar().getByRole('button', { name: 'Rest' }));
    act(() => {
      const { game } = store.getState();
      if (game) store.setState({ game: { ...game, session_id: 'restored' } });
    });
    expect(screen.queryByRole('region', { name: 'Rest' })).not.toBeInTheDocument();
  });

  it('says why a person may not rest the party, to one who opens it by key', async () => {
    const { user, card, bar } = setup((snapshot) => {
      const caller = snapshot.table.members.find((member) => member.user_id !== snapshot.user.id);
      if (!caller) throw new Error('No other member.');
      snapshot.table = fixtureSnapshot('town', 'player').table;
      snapshot.table.settings.caller_user_id = caller.user_id;
      gameOf(snapshot).caller_user_id = caller.user_id;
    });
    expect(bar().getByRole('button', { name: 'Rest' })).toHaveAttribute('aria-disabled', 'true');
    await user.keyboard('{Shift>}r{/Shift}');
    expect(card().getByRole('button', { name: 'Rest' })).toHaveAttribute('aria-disabled', 'true');
    // The way to the spells stays.
    expect(card().getByRole('button', { name: 'Spells and gear' })).toBeEnabled();
  });
});

describe('spells and gear', () => {
  const open = async (change?: (snapshot: Snapshot) => void) => {
    const rendered = setup(change);
    await rendered.user.keyboard('{Shift>}r{/Shift}');
    await rendered.user.click(rendered.card().getByRole('button', { name: 'Spells and gear' }));
    expect(screen.queryByRole('region', { name: 'Rest' })).not.toBeInTheDocument();
    return { ...rendered, gear: within(screen.getByRole('region', { name: 'Spells and gear' })) };
  };

  it('is a card of its own that the rest card opens, with focus on its title', async () => {
    const { gear, user, bar } = await open();
    expect(gear.getByRole('heading', { name: 'Spells and gear' })).toHaveFocus();
    await user.click(gear.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(bar().getByRole('button', { name: 'Rest' })).toHaveFocus());
  });

  it('offers no spells to a 1st-level cleric, whose spell levels have no slots yet', async () => {
    const { gear } = await open();
    expect(gear.getByRole('button', { name: 'Open sheet for Osric' })).toBeInTheDocument();
    expect(gear.queryByText(/none memorized/)).not.toBeInTheDocument();
    expect(gear.queryByRole('button', { name: /^Open spells/ })).not.toBeInTheDocument();
  });

  it("writes a caster's level, class, and spells, and opens their spells", async () => {
    const { gear, user } = await open((snapshot) =>
      makeCaster(snapshot, 'Tamsin', 'magic_user', { book: 1, className: 'Magic-User' }),
    );
    expect(gear.getByText('Level 1 Magic-User, 1 in spell book, none memorized')).toBeInTheDocument();
    await user.click(gear.getByRole('button', { name: 'Open spells for Tamsin' }));
    expect(useTableUi.getState().sheetTab).toBe('spells');
    await user.click(gear.getByRole('button', { name: 'Open sheet for Wren' }));
    expect(useTableUi.getState().sheetMemberId).toBe('character-0002');
  });
});
