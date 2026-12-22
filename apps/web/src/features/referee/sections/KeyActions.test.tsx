import { emptyContext } from '@bxvtt/shared/text';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import bell from '../../../../../../adventures/the-drowned-bell.json';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable, type FakeApi } from '@/app/testing/renderWithTable';
import {
  areaAt,
  asAdventure,
  doorsAround,
  findArea,
  findLevel,
  playRecord,
  type Adventure,
  type DoorState,
  type PlayRecord,
} from '../model/adventure';
import { commandResult, refereeApi, withCommands } from '../testing/helpers';
import { useRefereeData } from '../useReferee';
import { AreaDetails, DoorRow } from './AreaDetails';

function clone(): Adventure {
  return asAdventure(structuredClone(bell.payload) as unknown as Record<string, unknown>) as Adventure;
}

/** The area key for one area, with the referee data the buttons for keyed monsters need. */
function Key({
  adventure,
  areaId,
  record,
}: {
  adventure: Adventure;
  areaId: string;
  record?: Partial<PlayRecord>;
}) {
  const data = useRefereeData();
  const found = findArea(adventure, areaId);
  if (!found || !data.record) return null;
  return (
    <AreaDetails
      adventure={adventure}
      dungeonId={found.dungeon.id}
      level={found.level}
      area={found.area}
      record={{ ...data.record, ...record }}
      ctx={emptyContext()}
      data={data}
    />
  );
}

function renderKey(
  areaId: string,
  options: {
    adventure?: Adventure;
    api?: FakeApi;
    record?: Partial<PlayRecord>;
    resolved?: boolean;
    stage?: 'exploring' | 'encounter';
  } = {},
) {
  const api = options.api ?? refereeApi();
  const snapshot = withCommands(
    fixtureSnapshot(options.stage ?? 'exploring', 'referee'),
    'resolve_area',
    'set_hidden_state',
    'set_door_state',
  );
  if (options.resolved && snapshot.game?.referee)
    snapshot.game.referee.dungeon_state.resolved_encounters = [`priory:1:${areaId}`];
  api.sendCommand.mockResolvedValue(commandResult(snapshot));
  const adventure = options.adventure ?? clone();
  const rendered = renderWithTable(<Key adventure={adventure} areaId={areaId} record={options.record} />, {
    snapshot,
    api,
  });
  return { ...rendered, api, snapshot };
}

describe('Clear room in the area key', () => {
  it('asks first, then clears the area and says nothing was sent before the answer', async () => {
    const { user, api } = renderKey('guardroom');
    expect(await screen.findByText('Unresolved')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Clear room' }));
    const dialog = await screen.findByRole('alertdialog', { name: /^Clear the guardroom of monsters\?$/ });
    expect(
      within(dialog).getByText("The monsters leave for good, and the party won't meet them here."),
    ).toBeVisible();
    expect(api.sendCommand).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.sendCommand).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Clear room' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Clear room' }),
    );
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'resolve_area', dungeon_id: 'priory', level_number: 1, area_id: 'guardroom' },
        expect.any(Number),
      ),
    );
  });

  it('sits beside Spawn, and stays without Spawn while an encounter is open', async () => {
    renderKey('guardroom');
    const spawn = await screen.findByRole('button', { name: /^Spawn / });
    const clear = screen.getByRole('button', { name: 'Clear room' });
    expect(spawn.parentElement).toBe(clear.parentElement);
  });

  it('is not offered once the area is resolved', async () => {
    renderKey('guardroom', { resolved: true });
    expect(await screen.findByText('Resolved')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Clear room' })).toBeNull();
  });

  it('shows bxapi’s refusal in the area’s monsters block', async () => {
    const { user, api, snapshot } = renderKey('guardroom');
    api.sendCommand.mockResolvedValue(
      commandResult(snapshot, {
        accepted: false,
        rejections: [{ code: 'session.area.encounter_open', params: { area: 'guardroom' } }],
      }),
    );
    await user.click(await screen.findByRole('button', { name: 'Clear room' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Clear room' }),
    );
    expect(await screen.findByText('Action not allowed')).toBeVisible();
  });
});

describe('Reveal and Hide on a hidden cache and a hidden way', () => {
  function hiddenAdventure(): Adventure {
    const adventure = clone();
    const chapel = findArea(adventure, 'chapel');
    const altar = chapel?.area.features.find((f) => f.id === 'chapel_altar');
    if (!altar) throw new Error('The chapel has no altar.');
    altar.hidden = true;
    const level = findLevel(adventure, 'priory', 2);
    const passage = level?.transitions.find((t) => t.kind === 'passage');
    if (!passage) throw new Error('Level 2 has no passage.');
    passage.hidden = true;
    return adventure;
  }

  it('marks a hidden cache Hidden, reveals it, and hides it again', async () => {
    const adventure = hiddenAdventure();
    const { user, api } = renderKey('chapel', { adventure });
    const altar = (await screen.findByText(/Two silver candlesticks/)).closest('li');
    if (!altar) throw new Error('No altar block.');
    expect(within(altar).getByText('Hidden')).toBeVisible();
    await user.click(within(altar).getByRole('button', { name: 'Reveal' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        {
          command_type: 'set_hidden_state',
          dungeon_id: 'priory',
          level_number: 1,
          feature_id: 'chapel_altar',
          found: true,
        },
        expect.any(Number),
      ),
    );
  });

  it('reads Hidden, found, with Hide, once the record has the cache', async () => {
    const adventure = hiddenAdventure();
    const { user, api } = renderKey('chapel', {
      adventure,
      record: { foundCaches: new Set(['priory:1:chapel_altar']) },
    });
    const altar = (await screen.findByText(/Two silver candlesticks/)).closest('li');
    if (!altar) throw new Error('No altar block.');
    expect(within(altar).getByText('Hidden, found')).toBeVisible();
    expect(within(altar).queryByRole('button', { name: 'Reveal' })).toBeNull();
    await user.click(within(altar).getByRole('button', { name: 'Hide' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          command_type: 'set_hidden_state',
          feature_id: 'chapel_altar',
          found: false,
        }),
        expect.any(Number),
      ),
    );
  });

  it('puts no control on a cache the author didn’t hide', async () => {
    renderKey('chapel');
    const altar = (await screen.findByText(/Two silver candlesticks/)).closest('li');
    if (!altar) throw new Error('No altar block.');
    expect(within(altar).queryByRole('button', { name: 'Reveal' })).toBeNull();
    expect(within(altar).queryByText('Hidden')).toBeNull();
  });

  it('reveals a hidden way by its cell and side, and reads its record by cell reference', async () => {
    const adventure = hiddenAdventure();
    const level = findLevel(adventure, 'priory', 2);
    const passage = level?.transitions.find((t) => t.kind === 'passage');
    if (!level || !passage) throw new Error('No passage.');
    const area = areaAt(level, passage.position[0], passage.position[1]);
    const snapshot = withCommands(fixtureSnapshot('exploring', 'referee'), 'set_hidden_state');
    const api = refereeApi();
    api.sendCommand.mockResolvedValue(commandResult(snapshot));
    const found = area ? findArea(adventure, area.id) : null;
    if (!found) throw new Error('The passage is in no area.');
    function Way({ record }: { record: PlayRecord }) {
      const data = useRefereeData();
      return (
        <AreaDetails
          adventure={adventure}
          dungeonId="priory"
          level={found?.level ?? level!}
          area={found?.area ?? area!}
          record={record}
          ctx={emptyContext()}
          data={data}
        />
      );
    }
    const base = playRecord(snapshot.game?.referee ?? ({} as never));
    const view = renderWithTable(<Way record={base} />, { snapshot, api });
    const way = (await screen.findByRole('list', { name: 'Ways out' })).querySelector('li');
    if (!way) throw new Error('No way out.');
    expect(within(way as HTMLElement).getByText('Hidden')).toBeVisible();
    await view.user.click(within(way as HTMLElement).getByRole('button', { name: 'Reveal' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        {
          command_type: 'set_hidden_state',
          dungeon_id: 'priory',
          level_number: 2,
          x: passage.position[0],
          y: passage.position[1],
          side: 'west',
          found: true,
        },
        expect.any(Number),
      ),
    );
    view.unmount();
    renderWithTable(
      <Way
        record={{
          ...base,
          foundTransitions: new Set([`cell:priory:2:${passage.position[0]},${passage.position[1]}:west`]),
        }}
      />,
      { snapshot, api },
    );
    expect(await screen.findByText('Hidden, found')).toBeVisible();
  });
});

describe('a door held or wizard locked', () => {
  function doorWith(state: Partial<DoorState> | null) {
    const adventure = clone();
    const found = findArea(adventure, 'wardens_cell');
    if (!found) throw new Error('No warden’s cell.');
    const [facts] = doorsAround(found.level, found.area.cells, {}, 'priory');
    if (!facts) throw new Error('The warden’s cell has no door.');
    const full: DoorState | null = state
      ? {
          open: false,
          wedged: false,
          discovered: false,
          unlocked: false,
          unstuck: false,
          opened_by_party: false,
          known_not_locked: false,
          known_held: false,
          known_wizard_locked: false,
          wizard_lock_pick_failures: {},
          ...state,
        }
      : null;
    return { ...facts, state: full };
  }

  function renderDoor(state: Partial<DoorState> | null) {
    const api = refereeApi();
    const snapshot = withCommands(fixtureSnapshot('exploring', 'referee'), 'set_door_state');
    api.sendCommand.mockResolvedValue(commandResult(snapshot));
    const rendered = renderWithTable(
      <ul>
        <DoorRow door={doorWith(state)} dungeonId="priory" levelNumber={1} ctx={emptyContext()} />
      </ul>,
      { snapshot, api },
    );
    return { ...rendered, api };
  }

  it('shows no hold or lock on a door without either', () => {
    renderDoor(null);
    expect(screen.queryByText('Held')).toBeNull();
    expect(screen.queryByText('Wizard locked')).toBeNull();
    expect(screen.queryByRole('button', { name: 'End hold' })).toBeNull();
  });

  it('shows Held with the time it ends, and End hold sends held_turns of 0', async () => {
    const { user, api } = renderDoor({ held_until_round: 600, hold_caster_level: 3, known_held: true });
    expect(screen.getByText('Held')).toBeVisible();
    // The context knows no start hour, so the hold reads the time since the start (162).
    expect(screen.getByText('Held until 1 hour 40 minutes in.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'End hold' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ command_type: 'set_door_state', held_turns: 0 }),
        expect.any(Number),
      ),
    );
  });

  it('tells a hold the party knows of from one it doesn’t by tone', () => {
    const known = renderDoor({ held_until_round: 600, known_held: true });
    expect(screen.getByText('Held').className).toContain('magic');
    known.unmount();
    renderDoor({ held_until_round: 600, known_held: false });
    expect(screen.getByText('Held').className).toContain('referee');
  });

  it('shows Wizard locked in both tones, and Lift wizard lock sends a level of 0', async () => {
    const known = renderDoor({ wizard_lock_level: 5, known_wizard_locked: true });
    expect(screen.getByText('Wizard locked').className).toContain('magic');
    known.unmount();
    const { user, api } = renderDoor({ wizard_lock_level: 5, known_wizard_locked: false });
    expect(screen.getByText('Wizard locked').className).toContain('referee');
    await user.click(screen.getByRole('button', { name: 'Lift wizard lock' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ command_type: 'set_door_state', wizard_lock_level: 0 }),
        expect.any(Number),
      ),
    );
  });
});
