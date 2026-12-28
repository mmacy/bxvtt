/** Whatever is open over the stage has the keys, so none of the stage's own acts happen behind it. */
import type { TravelView } from '@bxvtt/shared/bxapi';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ShortcutLayer, useCombatStage, useTableUi } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { renderWithTable, type FakeApi } from '@/app/testing/renderWithTable';
import { travelView } from '@/app/testing/views';
import { useRestUi } from '@/features/rest';
import { PlayShell } from '@/features/table/PlayShell';
import { installCanvas, TRAVEL } from '@/hexmap/testSupport';
import { useDirectionChoice } from './direction';
import { travel } from './testSupport';

let canvas: ReturnType<typeof installCanvas>;

beforeEach(() => {
  canvas = installCanvas();
  useDirectionChoice.setState({ key: null, direction: null });
});

afterEach(() => {
  canvas.restore();
  useRestUi.getState().close();
  useCombatStage.setState({ aftermath: null });
  for (const element of document.querySelectorAll('[data-made]')) element.remove();
});

const sent = (api: FakeApi) => api.sendCommand.mock.calls.map(([, command]) => command.command_type);
const chosen = () => screen.getByTestId('chosen').textContent;
/** A hex with a town and one entrance, so every key of travel has something to do. */
const HEX: TravelView = { ...TRAVEL.barrow, at: '0404', town_id: 'mill', enter_town_rejections: [] };
const tool = () =>
  screen
    .getAllByRole('button', { pressed: true, hidden: true })
    .map((button) => button.getAttribute('aria-label') ?? button.textContent ?? '')
    .filter((label) => /^(Select|Pan)/.test(label));

function make(parent: Element | null, attributes: Record<string, string>) {
  const element = document.createElement('div');
  element.dataset['made'] = '';
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  if (parent === null) throw new Error('The page has no such part.');
  parent.append(element);
}

const OPEN: Array<[string, () => void]> = [
  ['the card about resting', () => useRestUi.getState().show('rest')],
  ['the summary of a fight', () => useCombatStage.setState({ aftermath: <p>The fight is over.</p> })],
  ['the list of keys', () => useTableUi.getState().setShortcutsOpen(true)],
  ['the command palette', () => useTableUi.getState().setPaletteOpen(true)],
  ['the rules reference', () => useTableUi.getState().openCompendium()],
  // Neither of these exists in the app. Whatever comes to the stage or over the page later has the front too.
  ['a new layer of the stage', () => make(document.querySelector('[data-stage-layers]'), {})],
  ['a new window of the kit', () => make(document.body, { 'data-state': 'open' })],
];

describe('the keys of the map and of travel', () => {
  it.each(OPEN)('wait behind %s', async (_name, open) => {
    const { user, api } = await travel(HEX);
    api.sendCommand.mockReturnValue(new Promise(() => undefined) as never);
    await user.keyboard('9');
    expect(chosen()).toBe('northeast');
    const before = tool();
    act(open);
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    for (const key of ['2', 'g', 'u', '{Shift>}R{/Shift}', 't', 'm', 'h']) await user.keyboard(key);
    expect(sent(api)).toEqual([]);
    expect(chosen()).toBe('northeast');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(tool()).toEqual(before);
  });

  it('go on beside a notice', async () => {
    const { user, api } = await travel(HEX);
    api.sendCommand.mockReturnValue(new Promise(() => undefined) as never);
    act(() => make(document.querySelector('[data-stage-layers] [data-beside]'), {}));
    await user.keyboard('9');
    await user.keyboard('g');
    expect(sent(api)).toEqual(['travel']);
  });
});

/** The play screen of a game with a map, away from the map: at the exit of a dungeon, or in town. */
function indoors(mode: 'exploring' | 'town', change: (snapshot: Snapshot) => void = () => undefined) {
  // The fake canvas is for the hexes alone. The map of a dungeon draws nothing without one.
  canvas.restore();
  const snapshot = fixtureSnapshot(mode, 'player');
  const { game } = snapshot;
  if (game === null) throw new Error('The fixture has no game.');
  game.view.can_travel_to_town = false;
  game.view.travel = travelView('0404', mode === 'town' ? { town_id: 'mill' } : {});
  for (const command_type of ['leave_dungeon', 'set_out', 'rest'])
    if (!game.commands.some((command) => command.command_type === command_type))
      game.commands.push({ command_type, kind: 'play', class: 'party', member_field: null });
  const entrance = game.view.explored[0]?.entrance;
  if (mode === 'exploring' && entrance) game.view.location.position = entrance;
  snapshot.table.settings.party_control = 'anyone';
  change(snapshot);
  const table = renderWithTable(
    <>
      <PlayShell />
      <ShortcutLayer />
    </>,
    { snapshot },
  );
  table.api.sendCommand.mockReturnValue(new Promise(() => undefined) as never);
  return table;
}

describe('the key of the exit', () => {
  it('leaves the dungeon with nothing open', async () => {
    const { user, api } = indoors('exploring');
    await user.keyboard('{Shift>}R{/Shift}');
    expect(sent(api)).toEqual(['leave_dungeon']);
  });

  it.each(OPEN)('waits behind %s, as do the stairs and the tools of the map', async (_name, open) => {
    const { user, api } = indoors('exploring');
    const before = tool();
    act(open);
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    for (const key of ['{Shift>}R{/Shift}', 'u', 'h']) await user.keyboard(key);
    expect(sent(api)).toEqual([]);
    expect(tool()).toEqual(before);
  });

  it("is off for a person who isn't the caller, with the reason in the room, the palette, and the list of keys", async () => {
    const { user, api } = indoors('exploring', (snapshot) => {
      snapshot.table.settings.party_control = 'caller';
      snapshot.table.settings.caller_user_id = null;
    });
    const reason = 'The party has no caller.';
    expect(screen.getByRole('button', { name: 'Leave dungeon' })).toHaveAccessibleDescription(reason);
    await user.keyboard('{Shift>}R{/Shift}');
    expect(sent(api)).toEqual([]);
    await user.keyboard('{Control>}k{/Control}');
    const option = within(await screen.findByRole('dialog', { name: 'Command palette' })).getByRole(
      'option',
      { name: /^Leave dungeon/ },
    );
    expect(document.getElementById(option.getAttribute('aria-describedby') ?? '')).toHaveTextContent(reason);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await user.keyboard('?');
    const list = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(within(list).getByText('Leave dungeon')).toHaveTextContent(reason);
  });
});

describe('the map in town', () => {
  it('has the keys while it is open', async () => {
    const { user, api } = indoors('town');
    await user.click(screen.getByRole('button', { name: 'Map' }));
    await screen.findByRole('dialog', { name: 'The marsh' });
    for (const key of ['g', '2', 'u', '{Shift>}R{/Shift}']) await user.keyboard(key);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(sent(api)).toEqual([]);
    expect(useRestUi.getState().card).toBeNull();
  });
});
