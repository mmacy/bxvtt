import type { Stocking, StockingRoom } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { act, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps, ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import bell from '../../../../../../adventures/the-drowned-bell.json';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable, type FakeApi } from '@/app/testing/renderWithTable';
import { asAdventure, findArea, playRecord, type Adventure, type AreaSpec } from '../model/adventure';
import { commandResult, refereeApi, withCommands } from '../testing/helpers';
import { AreaDetails, DoorRow } from './AreaDetails';

const adventure = asAdventure(bell.payload as unknown as Record<string, unknown>) as Adventure;

let stockingGames = 0;

/** The last area key that `renderArea` drew, so a test can draw it again as a new component. */
const lastArea: { current: ReactElement | null } = { current: null };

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
    /** Changes a copy of the area before the render, such as its texts. */
    edit?: (area: AreaSpec) => void;
    surface?: 'now' | 'key';
    highlight?: readonly string[];
  } = {},
) {
  const source = options.edit ? structuredClone(adventure) : adventure;
  const found = findArea(source, areaId);
  if (found && options.edit) options.edit(found.area);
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
  lastArea.current = (
    <AreaDetails
      adventure={source}
      dungeonId={found.dungeon.id}
      level={found.level}
      area={found.area}
      record={playRecord(referee)}
      ctx={emptyContext()}
      surface={options.surface}
      highlight={options.highlight}
    />
  );
  return renderWithTable(lastArea.current, { snapshot, api });
}

describe('a feature in the area key', () => {
  it('heads the feature with its label, then the players’ text on parchment, then the referee notes', () => {
    renderArea('chapel');
    const altar = screen.getByRole('heading', { level: 3, name: 'Treasure' }).closest('li');
    if (!altar) throw new Error('No feature block for the altar.');
    const slip = within(altar).getByRole('group', { name: 'Players read' });
    expect(slip).toHaveTextContent(/Two silver candlesticks stand on the al/);
    // The slip has no visible label: the parchment marks the players' text.
    expect(within(altar).queryByText('Players read')).toBeNull();
    const notes = within(altar).getByRole('group', { name: 'Referee notes' });
    // Inside a feature "Referee notes" is a label on the group, not a heading.
    expect(within(notes).getByText('Referee notes').tagName).toBe('P');
    expect(within(altar).queryByRole('heading', { name: 'Referee notes' })).toBeNull();
    const written = findArea(adventure, 'chapel')?.area.features.find((f) => f.id === 'chapel_altar');
    expect(written?.referee_notes).not.toBe('');
    expect(notes).toHaveTextContent(written?.referee_notes ?? '');
    expect(within(altar).getByText('Still here')).toBeInTheDocument();
  });

  it('shows no referee notes block for a feature without notes', () => {
    renderArea('gatehouse_stair');
    expect(screen.getByText(/The statue is Saint Corvane/)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Referee notes' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Referee notes' })).toBeNull();
  });

  it('shows no slip for a feature whose text is only whitespace', () => {
    renderArea('chapel', {
      edit: (area) => {
        for (const feature of area.features) feature.description = ' \n\t ';
      },
    });
    const altar = screen.getByRole('heading', { level: 3, name: 'Treasure' }).closest('li');
    if (!altar) throw new Error('No feature block for the altar.');
    expect(within(altar).queryByRole('group', { name: 'Players read' })).toBeNull();
    expect(within(altar).getByRole('group', { name: 'Referee notes' })).toBeInTheDocument();
  });
});

describe('a room’s text and notes', () => {
  const TEXT = 'A narrow room with a cold hearth.';
  const NOTES = 'The hearth hides a loose stone with 20 gp behind it.';
  /** The chapel with these texts and no features, so only the room's own texts show. */
  const chapel = (description: string, notes: string) => (area: AreaSpec) => {
    area.description = description;
    area.referee_notes = notes;
    area.features = [];
  };

  it('puts the text the players read on parchment and nothing else, when the room has no notes', () => {
    renderArea('chapel', { edit: chapel(TEXT, '') });
    expect(screen.getByRole('group', { name: 'Players read' })).toHaveTextContent(TEXT);
    expect(screen.queryByText('Players read')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Referee notes' })).toBeNull();
  });

  it('shows the notes under a "Referee notes" heading and no slip, when the room has no text for the players', () => {
    renderArea('chapel', { edit: chapel('', NOTES) });
    const notes = screen.getByRole('region', { name: 'Referee notes' });
    expect(within(notes).getByRole('heading', { level: 3, name: 'Referee notes' })).toBeInTheDocument();
    expect(notes).toHaveTextContent(NOTES);
    expect(screen.queryByRole('group', { name: 'Players read' })).toBeNull();
  });

  it('shows the players’ text first and the notes right after it', () => {
    renderArea('chapel', { edit: chapel(TEXT, NOTES) });
    const slip = screen.getByRole('group', { name: 'Players read' });
    const notes = screen.getByRole('region', { name: 'Referee notes' });
    expect(slip).toHaveTextContent(TEXT);
    expect(slip).not.toHaveTextContent(NOTES);
    expect(notes).toHaveTextContent(NOTES);
    expect(notes).not.toHaveTextContent(TEXT);
    expect(slip.compareDocumentPosition(notes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    ['empty', ''],
    ['whitespace-only', '  \n\n \t'],
  ])('shows neither slip nor notes when both texts are %s', (_, blank) => {
    renderArea('chapel', { edit: chapel(blank, blank) });
    expect(screen.queryByRole('group', { name: 'Players read' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Referee notes' })).toBeNull();
    expect(screen.queryByText('Referee notes')).toBeNull();
  });

  it('shows no notes for a room from a save that has none', () => {
    renderArea('chapel', {
      edit: (area) => {
        area.description = TEXT;
        area.features = [];
        Reflect.deleteProperty(area, 'referee_notes');
      },
    });
    expect(screen.getByRole('group', { name: 'Players read' })).toHaveTextContent(TEXT);
    expect(screen.queryByText('Referee notes')).toBeNull();
  });

  it('sets the headings one level under the room’s heading in the Key', () => {
    renderArea('chapel', {
      surface: 'key',
      edit: (area) => {
        area.referee_notes = NOTES;
      },
    });
    expect(screen.getByRole('heading', { level: 4, name: 'Referee notes' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 4, name: 'Treasure' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull();
  });

  it('marks each term of a find wherever it matches, ignoring case and accents', () => {
    renderArea('chapel', {
      surface: 'key',
      highlight: ['HEARTH édouard'],
      edit: (area) => {
        area.description = TEXT;
        area.referee_notes = 'Brother Edouard sleeps by the hearth.';
        for (const feature of area.features) feature.referee_notes = 'Édouard hid the flasks.';
      },
    });
    const marks = (element: HTMLElement) =>
      Array.from(element.querySelectorAll('mark')).map((mark) => mark.textContent);
    // The room's slip comes first, then the altar's, which has no match.
    const [room, altar] = screen.getAllByRole('group', { name: 'Players read' });
    if (!room || !altar) throw new Error('The chapel has lost its altar.');
    expect(marks(room)).toEqual(['hearth']);
    expect(marks(altar)).toEqual([]);
    expect(marks(screen.getByRole('region', { name: 'Referee notes' }))).toEqual(['Edouard', 'hearth']);
    expect(marks(screen.getByRole('group', { name: 'Referee notes' }))).toEqual(['Édouard']);
  });
});

/**
 * jsdom lays nothing out, so each line of an author's text gets its own 20 px line, and paragraphs sit 12 px apart,
 * as in the kit's own tests of the clamp.
 */
describe('the eight-line clamp on the players’ text', () => {
  const LINE = 20;
  const GAP = 12;

  function fakeLayout(range: Range): DOMRect[] {
    const node = range.startContainer;
    const root = node.parentElement?.closest('[data-variant]');
    if (!root) return [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let top = 0;
    let paragraph: Element | null = null;
    for (let current = walker.nextNode(); current !== null; current = walker.nextNode()) {
      const p = current.parentElement?.closest('p') ?? null;
      if (paragraph !== null) top += p === paragraph ? LINE : LINE + GAP;
      paragraph = p;
      if (current === node) return [new DOMRect(0, top + 2, 100, LINE - 4)];
    }
    return [];
  }

  beforeEach(() => {
    Range.prototype.getClientRects = function (this: Range) {
      const rects = fakeLayout(this);
      return Object.assign(rects, {
        item: (index: number) => rects[index] ?? null,
      }) as unknown as DOMRectList;
    };
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
      const style = real(element);
      return element instanceof HTMLElement && element.dataset.variant !== undefined
        ? ({ ...style, lineHeight: `${LINE}px`, fontSize: '14px' } as CSSStyleDeclaration)
        : style;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(Range.prototype, 'getClientRects');
  });

  /** A text of `count` lines, one sentence a line. */
  const lines = (count: number) =>
    Array.from({ length: count }, (_, index) => `Line ${index + 1} of the room.`).join('\n');
  const withText = (text: string) => (area: AreaSpec) => {
    area.description = text;
    area.referee_notes = lines(12);
    area.features = [];
  };

  it('clamps a text of ten lines on Now, and "Show more" opens it', async () => {
    const { user } = renderArea('chapel', { edit: withText(lines(10)) });
    const slip = screen.getByRole('group', { name: 'Players read' });
    expect(slip.querySelector('[data-clamped="true"]')).not.toBeNull();
    const more = within(slip).getByRole('button', { name: 'Show more' });
    await user.click(more);
    expect(within(slip).getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
    expect(slip.querySelector('[data-clamped]')).toBeNull();
    // Room notes are never clamped.
    const notes = screen.getByRole('region', { name: 'Referee notes' });
    expect(within(notes).queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('shows a text whole when it is at most one line longer than the clamp', () => {
    renderArea('chapel', { edit: withText(lines(9)) });
    const slip = screen.getByRole('group', { name: 'Players read' });
    expect(slip.querySelector('[data-clamped]')).toBeNull();
    expect(within(slip).queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('keeps an opened text open while the referee leaves the tab and comes back', async () => {
    const { user, rerender } = renderArea('chapel', { edit: withText(lines(10)) });
    await user.click(screen.getByRole('button', { name: 'Show more' }));
    // Another tab replaces Now, and Now comes back as a new component.
    rerender(<p>Another tab</p>);
    expect(screen.queryByRole('group', { name: 'Players read' })).toBeNull();
    rerender(<div key="again">{lastArea.current}</div>);
    const slip = screen.getByRole('group', { name: 'Players read' });
    expect(within(slip).getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('closes an opened text again when the party moves to another place', async () => {
    const { user, store } = renderArea('chapel', { edit: withText(lines(10)) });
    await user.click(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByRole('button', { name: 'Show less' })).toBeInTheDocument();
    act(() => {
      store.setState((state) => {
        const game = state.game;
        if (!game) return {};
        const location = { ...game.view.location, position: [40, 40] as [number, number] };
        return { game: { ...game, view: { ...game.view, location } } };
      });
    });
    const slip = screen.getByRole('group', { name: 'Players read' });
    expect(within(slip).getByRole('button', { name: 'Show more' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows every text whole in the Key', () => {
    renderArea('chapel', { surface: 'key', edit: withText(lines(20)) });
    expect(screen.getByRole('group', { name: 'Players read' }).querySelector('[data-clamped]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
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

  it('names each treasure trap by its treasure’s place when the room lists two or more treasures', () => {
    renderArea('wardens_cell', {
      edit: (area) => {
        const [chest] = area.features;
        if (!chest) throw new Error('The cell lacks its chest.');
        // An untrapped treasure first, so the chest's trap is on the second treasure.
        area.features.unshift({ ...chest, id: 'loose_coins', trap: null });
        area.features.push({ ...chest, id: 'second_chest' });
      },
    });
    expect(screen.queryByRole('radiogroup', { name: 'Trap state: Treasure trap' })).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: 'Trap state: Trap on treasure 1' })).toBeNull();
    expect(screen.getByRole('radiogroup', { name: 'Trap state: Trap on treasure 2' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'The party sees it: Trap on treasure 3' })).toBeChecked();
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

  it('marks a find’s match in the example’s name in the Key', async () => {
    renderArea('scriptorium', {
      surface: 'key',
      highlight: ['block'],
      stocking: stockingWith(scriptoriumRoom({ id: 'falling_block', name: 'Falling block' })),
    });
    const line = await screen.findByText(/^Example trap:/);
    expect(line.querySelector('mark')).toHaveTextContent('block');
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

describe('a stuck door in the area key', () => {
  function renderDoor(unstuck: boolean) {
    const spec = adventure.dungeons[0]?.levels[0]?.edges['20,4:west']?.door;
    if (!spec) throw new Error('No door at 20,4:west.');
    const door = { x: 20, y: 4, direction: 'west', spec, state: { unstuck } } as unknown as ComponentProps<
      typeof DoorRow
    >['door'];
    const snapshot = withCommands(fixtureSnapshot('exploring', 'referee'), 'set_door_state');
    const api = refereeApi();
    api.sendCommand.mockResolvedValue(commandResult(snapshot));
    const row = (
      <ul>
        <DoorRow door={door} dungeonId="priory" levelNumber={1} ctx={emptyContext()} />
      </ul>
    );
    return { ...renderWithTable(row, { snapshot, api }), api };
  }

  it('frees a stuck door, and keeps focus on the button', async () => {
    const { user, api } = renderDoor(false);
    expect(screen.getByText('Stuck')).toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'Unstick' });
    await user.click(button);
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ command_type: 'set_door_state', x: 20, y: 4, unstuck: true }),
        expect.any(Number),
      ),
    );
    expect(button).toHaveFocus();
    // The badge says what changed.
    await waitFor(() => expect(button).not.toHaveAttribute('aria-busy', 'true'));
    expect(screen.queryByRole('button', { name: 'Dismiss the result' })).toBeNull();
  });

  it('says why a stuck door didn’t change', async () => {
    const { user, api } = renderDoor(false);
    api.sendCommand.mockResolvedValue(
      commandResult(fixtureSnapshot('exploring', 'referee'), {
        accepted: false,
        rejections: [
          { code: 'session.command.wrong_mode', params: { command: 'set_door_state', mode: 'battle' } },
        ],
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Unstick' }));
    expect(await screen.findByText('Action not allowed')).toBeVisible();
  });

  it('makes a door that was freed stick again', async () => {
    const { user, api } = renderDoor(true);
    expect(screen.getByText('Unstuck')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Make it stick' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ unstuck: false }),
        expect.any(Number),
      ),
    );
  });
});
