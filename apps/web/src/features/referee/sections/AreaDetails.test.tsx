import type { Stocking, StockingRoom } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import bell from '../../../../../../adventures/the-drowned-bell.json';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable, type FakeApi } from '@/app/testing/renderWithTable';
import { asAdventure, findArea, playRecord, type Adventure } from '../model/adventure';
import { commandResult, refereeApi } from '../testing/helpers';
import { AreaDetails } from './AreaDetails';

const adventure = asAdventure(bell.payload as unknown as Record<string, unknown>) as Adventure;

let stockingGames = 0;

/** The area key for one area of The Drowned Bell, as the referee reads it at the start of the game. */
function renderArea(
  areaId: string,
  options: {
    api?: FakeApi;
    traps?: Partial<Record<'found' | 'sprung' | 'removed' | 'unnoticed', string[]>>;
    /** What the party last learned of a trap that an unwitnessed ruling has changed, by trap reference. */
    beliefs?: Record<string, 'found' | 'sprung' | 'removed'>;
    /** What the game's stocking answers, for a rolled dungeon. Leave it out for an adventure that wasn't rolled. */
    stocking?: Stocking | null;
  } = {},
) {
  const found = findArea(adventure, areaId);
  const snapshot = fixtureSnapshot('exploring', 'referee');
  const referee = snapshot.game?.referee;
  // The fixture predates the command, which the engine offers a referee in every mode.
  if (!snapshot.game?.commands.some((c) => c.command_type === 'set_trap_state'))
    snapshot.game?.commands.push({
      command_type: 'set_trap_state',
      kind: 'referee',
      class: 'referee',
      member_field: null,
    });
  if (!found || !referee) throw new Error('The fixture lacks the area or the referee state.');
  const { found: foundTraps, sprung, removed, unnoticed } = options.traps ?? {};
  referee.dungeon_state.found_traps = foundTraps ?? [];
  referee.dungeon_state.sprung_traps = sprung ?? [];
  referee.dungeon_state.removed_traps = removed ?? [];
  referee.dungeon_state.unnoticed_traps = unnoticed ?? [];
  referee.dungeon_state.trap_beliefs = options.beliefs ?? {};
  const api = options.api ?? createFakeApi();
  if (options.stocking !== undefined) {
    // The hook shares one answer per game, so each render is a game of its own.
    if (snapshot.game) snapshot.game.session_id = `stocking-${(stockingGames += 1)}`;
    api.getGameStocking.mockResolvedValue({ stocking: options.stocking });
  }
  return renderWithTable(
    <AreaDetails
      adventure={adventure}
      dungeonId={found.dungeon.id}
      level={found.level}
      area={found.area}
      record={playRecord(referee)}
      ctx={emptyContext()}
    />,
    { snapshot, api },
  );
}

describe('a feature in the area key', () => {
  it('shows what the players read on parchment and the referee notes in their own block', () => {
    renderArea('chapel');
    const altar = screen.getByText(/Two silver candlesticks stand on the al/).closest('li');
    if (!altar) throw new Error('No feature block for the altar.');
    expect(within(altar).getByText('Players read')).toBeInTheDocument();
    const notes = within(altar).getByRole('region', { name: 'Referee notes' });
    expect(within(notes).getByText('Referee notes')).toBeInTheDocument();
    const written = findArea(adventure, 'chapel')?.area.features.find((f) => f.id === 'chapel_altar');
    expect(written?.referee_notes).not.toBe('');
    expect(within(notes).getByText(written?.referee_notes ?? '')).toBeInTheDocument();
    expect(within(altar).getByText('Still here')).toBeInTheDocument();
  });

  it('shows no referee notes block for a feature without notes', () => {
    renderArea('gatehouse_stair');
    expect(screen.getByText(/The statue is Saint Corvane/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Referee notes' })).toBeNull();
  });
});

describe('the referee’s control for a trap’s state', () => {
  const scriptorium = 'priory:1:scriptorium';

  it('sends the state the referee chooses for a room trap, and shows what the engine did', async () => {
    const api = refereeApi();
    const snapshot = fixtureSnapshot('exploring', 'referee');
    api.sendCommand.mockResolvedValue(
      commandResult(snapshot, {
        events: [
          {
            event_type: 'trap_state_set',
            visibility: 'referee',
            trap_ref: scriptorium,
            kind: 'room',
            state: 'disarmed',
            previous_state: 'armed',
          } as never,
        ],
      }),
    );
    const { user } = renderArea('scriptorium', { api });
    const control = screen.getByRole('radiogroup', { name: 'Trap state: Room trap' });
    expect(within(control).getByRole('radio', { name: 'Armed' })).toBeChecked();
    await user.click(within(control).getByRole('radio', { name: 'Disarmed' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalled());
    expect(api.sendCommand).toHaveBeenCalledWith(
      expect.any(String),
      {
        command_type: 'set_trap_state',
        dungeon_id: 'priory',
        level_number: 1,
        area_id: 'scriptorium',
        state: 'disarmed',
        witnessed: true,
      },
      expect.any(Number),
    );
    expect(await screen.findByText(/The referee disarms the trap/)).toBeInTheDocument();
  });

  it('names a treasure trap by its cache', async () => {
    const api = refereeApi();
    api.sendCommand.mockResolvedValue(commandResult(fixtureSnapshot('exploring', 'referee')));
    const { user } = renderArea('wardens_cell', { api });
    const control = screen.getByRole('radiogroup', { name: 'Trap state: Treasure trap' });
    expect(screen.getByRole('checkbox', { name: 'The party sees it: Treasure trap' })).toBeChecked();
    await user.click(within(control).getByRole('radio', { name: 'Sprung' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalled());
    expect(api.sendCommand).toHaveBeenCalledWith(
      expect.any(String),
      {
        command_type: 'set_trap_state',
        dungeon_id: 'priory',
        level_number: 1,
        feature_id: 'iron_chest',
        state: 'sprung',
        witnessed: true,
      },
      expect.any(Number),
    );
  });

  it('shows bxapi’s refusal in the trap’s block', async () => {
    const api = refereeApi();
    api.sendCommand.mockResolvedValue(
      commandResult(fixtureSnapshot('exploring', 'referee'), {
        accepted: false,
        rejections: [{ code: 'session.command.no_trap', params: {} }],
      }),
    );
    const { user } = renderArea('scriptorium', { api });
    await user.click(screen.getByRole('radio', { name: 'Sprung' }));
    expect(await screen.findByText('That has no trap to change.')).toBeInTheDocument();
  });

  it('reads the engine’s record, and warns that arming makes the party forget a trap they know', () => {
    renderArea('scriptorium', { traps: { found: [scriptorium], removed: [scriptorium] } });
    const control = screen.getByRole('radiogroup', { name: 'Trap state: Room trap' });
    expect(within(control).getByRole('radio', { name: 'Disarmed' })).toBeChecked();
    expect(
      within(screen.getByRole('radiogroup', { name: 'Trap state: Room trap' })).getAllByRole('radio'),
    ).toHaveLength(3);
    expect(screen.getByText('Arming it again makes the party forget they found it.')).toBeInTheDocument();
  });

  it('says Not found and skips the warning for a trap the party never met', () => {
    renderArea('scriptorium', { traps: { removed: [scriptorium], unnoticed: [scriptorium] } });
    const control = screen.getByRole('radiogroup', { name: 'Trap state: Room trap' });
    expect(within(control).getByRole('radio', { name: 'Disarmed' })).toBeChecked();
    expect(screen.getByText('Not found')).toBeInTheDocument();
    expect(screen.queryByText(/forget they found it/)).toBeNull();
  });

  it('sends the ruling unseen when the party sees it is cleared, and checks the box again after', async () => {
    const api = refereeApi();
    api.sendCommand.mockResolvedValue(commandResult(fixtureSnapshot('exploring', 'referee')));
    const { user } = renderArea('scriptorium', { api, traps: { found: [scriptorium] } });
    const sees = screen.getByRole('checkbox', { name: 'The party sees it: Room trap' });
    expect(sees).toBeChecked();
    await user.click(sees);
    await user.click(screen.getByRole('radio', { name: 'Disarmed' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(api.sendCommand).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({ command_type: 'set_trap_state', state: 'disarmed', witnessed: false }),
      expect.any(Number),
    );
    await waitFor(() =>
      expect(screen.getByRole('checkbox', { name: 'The party sees it: Room trap' })).toBeChecked(),
    );
  });

  it('says what the party last saw while it differs from the trap, and says nothing otherwise', () => {
    const { unmount } = renderArea('scriptorium', {
      traps: { found: [scriptorium], removed: [scriptorium] },
      beliefs: { [scriptorium]: 'found' },
    });
    expect(screen.getByText('The party last saw it armed.')).toBeInTheDocument();
    unmount();
    renderArea('scriptorium', { traps: { found: [scriptorium], removed: [scriptorium] } });
    expect(screen.queryByText(/The party last saw it/)).toBeNull();
  });

  it('hides the warning while the party sees it is cleared, and shows it again when it is checked', async () => {
    const { user } = renderArea('scriptorium', { traps: { found: [scriptorium], removed: [scriptorium] } });
    expect(screen.getByText(/forget they found it/)).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'The party sees it: Room trap' }));
    expect(screen.queryByText(/forget they found it/)).toBeNull();
    await user.click(screen.getByRole('checkbox', { name: 'The party sees it: Room trap' }));
    expect(screen.getByText(/forget they found it/)).toBeInTheDocument();
  });

  it('shows no warning while the trap is armed', () => {
    renderArea('scriptorium', { traps: { found: [scriptorium] } });
    expect(screen.getByText('Found')).toBeInTheDocument();
    expect(screen.queryByText(/forget they found it/)).toBeNull();
  });
});

describe('the example trap of a rolled trap room', () => {
  const scriptoriumRoom = (trapExample: StockingRoom['trap_example']): StockingRoom => ({
    area_id: 'scriptorium',
    name: '1-4',
    contents: 'trap',
    monsters: [],
    npc_party: false,
    treasure: false,
    trap_example: trapExample,
    hidden: false,
  });
  const stockingWith = (room: StockingRoom): Stocking => ({
    setting: { id: 'temple', name: 'Temple' },
    dungeon_id: 'priory',
    levels: [{ number: 1, rooms: [room] }],
  });

  it('names the example under the trap when the stocking has one', async () => {
    renderArea('scriptorium', {
      stocking: stockingWith(scriptoriumRoom({ id: 'falling_block', name: 'Falling block' })),
    });
    expect(await screen.findByText('Example trap: Falling block')).toBeInTheDocument();
  });

  it('shows no line for a trap room without an example', async () => {
    const { api } = renderArea('scriptorium', { stocking: stockingWith(scriptoriumRoom(null)) });
    await waitFor(() => expect(api.getGameStocking).toHaveBeenCalled());
    await screen.findByRole('radiogroup', { name: 'Trap state: Room trap' });
    expect(screen.queryByText(/Example trap/)).toBeNull();
  });

  it('shows no line when the game has no stocking', async () => {
    const { api } = renderArea('scriptorium', { stocking: null });
    await waitFor(() => expect(api.getGameStocking).toHaveBeenCalled());
    await screen.findByRole('radiogroup', { name: 'Trap state: Room trap' });
    expect(screen.queryByText(/Example trap/)).toBeNull();
  });
});
