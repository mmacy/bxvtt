/**
 * Walks. A small map stands in for the game: `sendCommand` moves the party over it and answers
 * as the server does.
 */
import type { MapTarget } from '@/map';
import type { ExploredLevelView } from '@bxvtt/shared/bxapi';
import { BxvttProblemError } from '@bxvtt/shared/client';
import type { CommandResult, DoorMark, GameEvent, GameState } from '@bxvtt/shared/protocol';
import { contextFromPlayerView } from '@bxvtt/shared/text';
import { act, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  COMMANDS_PER_SECOND,
  ShortcutLayer,
  placeText,
  useActionLine,
  usePlaceNews,
  useSendCommand,
} from '@/app';
import { takeSendSlot } from '@/app/commands';
import { announceNotice } from '@/app/table/session';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { playerView } from '@/app/testing/views';
import { StoryProvider } from '@/features/feed';
import { RestCard } from '@/features/rest';
import { ShellActionBar } from '@/features/table/ShellActionBar';
import { aimAt, aimHint } from './aim';
import { contextAfter, outcomeText, useExploreSend } from './useExploreSend';
import { knownDoors } from './doorMarks';
import { useMapFeedback } from './feedback';
import { useLoreStore } from './lore';
import { isPlainStep } from './plainStep';
import { findRoute, placeAt, placesToGo, walkHint, type Place, type Square } from './route';
import { useWalk } from './useWalk';

/**
 * A hall of six squares from west to east, a door between the third and the fourth, and a cell at each end: the cellar is
 * the first two squares, and the store the last two. The way back to town is the first square.
 */
const HALL: Square[] = [0, 1, 2, 3, 4, 5].map((x) => [x, 0]);

function hall(
  options: { at?: number; open?: boolean; store?: boolean; line?: string } = {},
): GameState['view'] {
  const door = {
    kind: 'door' as const,
    door_open: options.open ?? false,
    door_wedged: false,
    trap_state: null,
    listen_rejections: {},
    pick_lock_rejections: {},
  };
  const open = { ...door, kind: 'open' as const, door_open: null };
  const area = (id: string, name: string, cells: Square[]) => ({
    id,
    name,
    description: `The text of ${name}.`,
    cells: cells.map(([x, y]) => [x, y]),
    trap_state: null,
    groups:
      id === 'store' && options.line !== undefined
        ? [{ label: 'keeper', label_plural: 'keepers', count: 2, stance: 'indifferent' }]
        : [],
    groups_description: options.line ?? '',
  });
  const level = {
    dungeon_id: 'pit',
    level_number: 1,
    name: 'The Pit',
    description: '',
    cells: HALL.map(([x, y]) => [x, y]),
    edges: {
      '1,0:west': open,
      '2,0:west': open,
      '3,0:west': door,
      '4,0:west': open,
      '5,0:west': open,
    },
    areas: [
      area('cellar', '1. Old cellar', [
        [0, 0],
        [1, 0],
      ]),
      ...(options.store === false
        ? []
        : [
            area('store', '2. Dry store', [
              [4, 0],
              [5, 0],
            ]),
          ]),
    ],
    features: [],
    transitions: [{ position: [5, 0], kind: 'stairs_down', side: null }],
    entrance: [0, 0],
  } as unknown as ExploredLevelView;
  return playerView({
    location: {
      kind: 'dungeon',
      dungeon_id: 'pit',
      level_number: 1,
      position: [options.at ?? 0, 0],
      facing: 'east',
    },
    explored: [level],
    mode: 'exploring',
  });
}

const stairs: Place = {
  to: { kind: 'transition', x: 5, y: 0 },
  goals: [[5, 0]],
  name: 'the stairs down',
};

describe('the way', () => {
  it('goes through squares and doors that the party knows, and says which shut door it has been through', () => {
    const route = findRoute(hall(), [[5, 0]]);
    expect(route?.map((step) => step.to[0])).toEqual([1, 2, 3, 4, 5]);
    // The store's squares are listed after the door's, and the party walked the store, so it walked them too.
    expect(route?.[2]?.door?.beenThrough).toBe(true);
    expect(findRoute(hall({ store: false }), [[5, 0]])?.[2]?.door?.beenThrough).toBe(false);
  });

  it('has none through a wall, a passage off the level, or an unknown square', () => {
    const view = hall();
    const level = view.explored[0];
    if (level === undefined) throw new Error('No level.');
    expect(findRoute(view, [[9, 9]])).toBeNull();
    level.transitions.push({ position: [3, 0], kind: 'passage', side: 'east' } as never);
    expect(findRoute(view, [[5, 0]])).toBeNull();
    level.transitions.pop();
    delete level.edges['4,0:west'];
    expect(findRoute(view, [[5, 0]])).toBeNull();
  });

  it('goes through a door only when the party has certainly been through it', () => {
    // A side passage joins the squares on both sides of the door, and the party walked it to the store.
    const view = hall();
    const level = view.explored[0];
    if (level === undefined) throw new Error('No level.');
    const open = level.edges['1,0:west'];
    if (open === undefined) throw new Error('No edge.');
    level.cells.splice(3, 0, [2, 1], [3, 1]);
    Object.assign(level.edges, { '2,1:north': open, '3,1:west': open, '3,1:north': open });
    expect(findRoute(view, [[5, 0]])?.map((step) => step.to.join())).toEqual([
      '1,0',
      '2,0',
      '2,1',
      '3,1',
      '3,0',
      '4,0',
      '5,0',
    ]);
    // With the passage gone from the map, the door is the one way left, and the party may never have opened it.
    delete level.edges['3,1:west'];
    level.edges['3,1:east'] = open;
    expect(findRoute(view, [[5, 0]])?.[2]?.door?.beenThrough).toBe(false);
    // This browser saw the party step through.
    const at = (x: number) => ({ ...view.location, position: [x, 0] as [number, number] });
    expect(findRoute(view, [[5, 0]], { history: [at(2), at(3)] })?.[2]?.door?.beenThrough).toBe(true);
  });

  it('goes around a door with a mark while another way is known', () => {
    const view = hall();
    const level = view.explored[0];
    if (level === undefined) throw new Error('No level.');
    for (const x of [2, 3]) {
      level.cells.push([x, 1]);
      level.edges[`${x},1:north`] = { ...level.edges['1,0:west'] } as never;
    }
    level.edges['3,1:west'] = { ...level.edges['1,0:west'] } as never;
    const stuck = (edge: string) => (edge === '3,0:west' ? { stuck: true } : undefined);
    expect(findRoute(view, [[5, 0]])).toHaveLength(5);
    expect(findRoute(view, [[5, 0]], { doors: stuck })).toHaveLength(7);
  });

  it('lists the rooms, the stairs, and the way back to town, without the room the party is in', () => {
    expect(placesToGo(hall({ at: 2 })).map((place) => place.label)).toEqual([
      'The old cellar',
      'The dry store',
      'The stairs down',
      'The way back to town',
    ]);
    expect(placesToGo(hall()).map((place) => place.label)).toEqual(['The dry store', 'The stairs down']);
  });

  it('names where a click walks', () => {
    const view = hall();
    expect(walkHint(placeAt(view, [4, 0]))).toBe('Walk to the dry store.');
    expect(walkHint(placeAt(view, [5, 0]))).toBe('Walk to the stairs down.');
    expect(walkHint(placeAt(view, [3, 0]))).toBe('Walk here.');
  });
});

describe('a click on the map', () => {
  const cell = (x: number) =>
    ({ kind: 'cell' as const, x, y: 0, floor: true, direction: null, area: null }) as unknown as MapTarget;
  it('steps to the next square, opens a shut door, steps through an open one, and walks to the rest', () => {
    expect(aimHint(aimAt(hall(), cell(1)))).toBe('Step east.');
    expect(aimHint(aimAt(hall({ at: 2 }), cell(3)))).toBe('Open the door.');
    expect(aimHint(aimAt(hall({ at: 2, open: true }), cell(3)))).toBe('Step through.');
    expect(aimHint(aimAt(hall(), cell(5)))).toBe('Walk to the stairs down.');
    expect(aimHint(aimAt(hall(), cell(5)), true)).toBe('Tap again to walk to the stairs down.');
    // In front of a door the party hasn't been through, a click past it opens it.
    expect(aimHint(aimAt(hall({ at: 2, store: false }), cell(5)))).toBe('Open the door.');
    expect(aimAt(hall(), cell(0))).toBeNull();
    // The square past a shut door is one that the party may never have seen.
    const past = { ...cell(3), floor: false, direction: 'east' } as unknown as MapTarget;
    expect(aimHint(aimAt(hall({ at: 2 }), past))).toBe('Open the door.');
  });

  it('walks to a door from a click past it', () => {
    const unseen = { ...cell(3), floor: false } as unknown as MapTarget;
    const view = hall({ store: false });
    const level = view.explored[0];
    if (level === undefined) throw new Error('No level.');
    level.cells = level.cells.filter(([x]) => (x ?? 0) < 3);
    const aim = aimAt(view, unseen);
    expect(aim?.kind === 'walk' && aim.route.map((step) => step.to[0])).toEqual([1, 2]);
    expect(aimAt(view, { ...unseen, x: 9 } as MapTarget)).toBeNull();
  });
});

describe('what an act did, for the line beside the actions', () => {
  const party = fixtureSnapshot('exploring', 'player').game?.view.party ?? [];
  const ctx = contextFromPlayerView(playerView());
  const event = (event_type: string, code: string, fields: object = {}) =>
    ({ event_type, code, visibility: 'player', ...fields }) as unknown as GameEvent;
  const moved = event('party_moved', 'exploration.party.moved', { x: 1, y: 0, facing: 'east' });
  const out = event('light', 'exploration.light.expired', { source: 'torch' });

  it('has nothing for a plain step, and what interrupted any other', () => {
    expect(outcomeText([moved], [], ctx, true)).toBeNull();
    expect(outcomeText([moved, out], [], ctx, true)).toBe('The torch burns out.');
  });

  it('has what a use did, and what the party paid only when the use has no text', () => {
    const paid = event('items_removed', 'session.items.removed', {
      character_id: party[0]?.id,
      item_ids: ['torch'],
      coins_gp_value: 0,
    });
    const used = (narrative: string) =>
      event('feature_used', 'exploration.feature.used', { label: 'Light the lamp', narrative });
    expect(outcomeText([paid, used('The lamp burns.')], [], ctx, false)).toBe('The lamp burns.');
    expect(outcomeText([paid, used('')], [], ctx, false)).toMatch(/torch/);
    expect(outcomeText([used('The lamp burns.'), paid], [], ctx, false)).toMatch(/^The lamp burns\. .*torch/);
  });

  it('keeps each event with its own message, for one that the text has no words for', () => {
    const paid = event('items_removed', 'session.items.removed', { item_ids: ['torch'], coins_gp_value: 0 });
    const used = event('feature_used', 'exploration.feature.used', { label: 'Ring', narrative: 'It rings.' });
    const newer = event('echo_heard', 'exploration.echo.heard');
    const messages = ['The party paid.', 'The bell was used.', 'An echo answers.'];
    expect(outcomeText([paid, used, newer], messages, ctx, false)).toBe('It rings. An echo answers.');
  });

  it('leaves the arrival to its own announcement, unless the act did nothing else', () => {
    const sprung = event('trap', 'exploration.trap.sprung', { narrative: 'The floor tips.' });
    const arrived = event('location_entered', 'exploration.location.entered', {
      location_kind: 'level',
      location_id: 'priory',
      display_name: 'the Priory',
      level_number: 2,
      via: 'trap',
    });
    expect(outcomeText([sprung, arrived], [], ctx, false)).toBe('The floor tips.');
    expect(outcomeText([arrived], [], ctx, false)).toMatch(/^A trap sends the party to /);
  });

  it('has as many results as the line holds', () => {
    expect(outcomeText([out, out], [], ctx, false)).toBe('The torch burns out. The torch burns out.');
    expect(outcomeText(Array(20).fill(out) as GameEvent[], [], ctx, false)?.length).toBeLessThanOrEqual(110);
    expect(
      outcomeText([out, out, out, out, out, out], [], ctx, false, true)?.match(/burns out/g),
    ).toHaveLength(6);
  });
});

describe('the context for what an act did', () => {
  it('names the creatures of the answer, and never those of the encounter before it', () => {
    const met = fixtureSnapshot('encounter', 'player').game;
    if (!met?.view.encounter) throw new Error('The fixture has no encounter.');
    const group = met.view.encounter.groups[0];
    if (group === undefined) throw new Error('The encounter has no group.');
    // The party beat goblins here, and the screen still knows them when the answer to a rest brings stirges.
    const known = contextFromPlayerView(met.view);
    const stirges = { ...group, id: 'group-0009', label: 'stirge', label_plural: 'stirges', count: 4 };
    const next = {
      ...met,
      view: { ...met.view, encounter: { ...met.view.encounter, groups: [stirges] } },
    } as typeof met;
    const hostile = {
      event_type: 'stance_changed',
      code: 'encounter.stance.changed',
      visibility: 'player',
      stance: 'hostile',
    } as unknown as GameEvent;
    expect(outcomeText([hostile], [], known, false)).toBe('The goblins are hostile.');
    expect(outcomeText([hostile], [], contextAfter(known, next, 'rest'), false)).toBe(
      'The stirges are hostile.',
    );
  });

  it('says when a rest ended, as the story does', () => {
    const { game } = fixtureSnapshot('exploring', 'player');
    if (!game) throw new Error('The fixture has no game.');
    const after = { ...game, view: { ...game.view, start_hour: 8, clock_rounds: 60 * 6 } } as typeof game;
    const rested = {
      event_type: 'rested',
      code: 'exploration.rest.completed',
      visibility: 'player',
      kind: 'turn',
    } as unknown as GameEvent;
    const ctx = contextFromPlayerView(after.view);
    expect(outcomeText([rested], [], contextAfter(ctx, after, 'rest'), false)).toBe(
      'The party rests until Day 1, 09:00.',
    );
  });
});

describe('the line for an act at a table with a referee', () => {
  it('reads from the game in the answer, as the story does', async () => {
    const snapshot = fixtureSnapshot('encounter', 'player');
    const { game } = snapshot;
    const group = game?.view.encounter?.groups[0];
    if (!game?.view.encounter || group === undefined) throw new Error('The fixture has no encounter.');
    const stirges = { ...group, id: 'group-0009', label: 'stirge', label_plural: 'stirges', count: 4 };
    const next = {
      ...game,
      revision: game.revision + 1,
      view: {
        ...game.view,
        start_hour: 8,
        clock_rounds: 60 * 6,
        encounter: { ...game.view.encounter, groups: [stirges] },
      },
    } as typeof game;
    const api = createFakeApi();
    const answers = (event: Record<string, unknown>) =>
      api.sendCommand.mockResolvedValueOnce({
        accepted: true,
        rejections: [],
        events: [{ visibility: 'player', ...event }] as unknown as GameEvent[],
        messages: [''],
        mode: next.mode,
        ended: false,
        revision: next.revision,
        game: next,
      });
    function Doer() {
      const { send } = useExploreSend();
      return (
        <button type="button" onClick={() => void send({ command_type: 'rest', kind: 'turn' })}>
          Do
        </button>
      );
    }
    const { user } = renderWithTable(<Doer />, { snapshot, api });
    const said = async () => {
      useMapFeedback.setState({ message: null });
      await user.click(screen.getByRole('button', { name: 'Do' }));
      await waitFor(() => expect(useMapFeedback.getState().message).not.toBeNull());
      return useMapFeedback.getState().message?.text;
    };
    answers({ event_type: 'stance_changed', code: 'encounter.stance.changed', stance: 'hostile' });
    expect(await said()).toBe('The stirges are hostile.');
    answers({ event_type: 'rested', code: 'exploration.rest.completed', kind: 'turn' });
    expect(await said()).toBe('The party rests until Day 1, 09:00.');
  });
});

describe('the marks on doors', () => {
  const mark = (kind: DoorMark['mark']): DoorMark => ({
    dungeon_id: 'pit',
    level_number: 1,
    edge: '3,0:west',
    mark: kind,
  });
  it('shows both obstacles after a reload at a table with a referee', () => {
    const { explored } = hall();
    const door = explored[0]?.edges['3,0:west'];
    if (!door) throw new Error('Missing door');
    door.door_locked = true;
    door.door_stuck = true;
    expect(knownDoors({}, undefined, explored)).toEqual({ 'pit:1:3,0:west': { stuck: true, locked: true } });
    door.door_locked = false;
    expect(knownDoors({}, undefined, explored)).toEqual({ 'pit:1:3,0:west': { stuck: true } });
  });

  it('take the place of what this browser remembers, in a game with no referee only', () => {
    const lore = { 'pit:1:9,9:west': { stuck: true, heard: 'noise' as const } };
    expect(knownDoors(lore, undefined)).toBe(lore);
    expect(knownDoors(lore, [mark('locked')])).toEqual({
      'pit:1:9,9:west': { heard: 'noise' },
      'pit:1:3,0:west': { locked: true },
    });
  });
});

describe('a plain step', () => {
  const event = (event_type: string, code: string, fields: object = {}) =>
    ({ event_type, code, visibility: 'player', ...fields }) as unknown as GameEvent;
  const moved = event('party_moved', 'exploration.party.moved');
  const known = (id: string) => id === 'cellar';
  it.each([
    ['a move', [moved], true],
    ['a door that opens', [event('door', 'exploration.door.opened')], true],
    ['a door that swings shut behind', [moved, event('door', 'exploration.door.swung_shut')], true],
    ['a door that sticks', [event('door', 'exploration.door.stuck')], false],
    [
      'a known room',
      [moved, event('location_entered', 'x.y', { location_kind: 'area', location_id: 'cellar' })],
      true,
    ],
    [
      'a new room',
      [moved, event('location_entered', 'x.y', { location_kind: 'area', location_id: 'store' })],
      false,
    ],
    [
      'the adventure’s words',
      [event('party_moved', 'exploration.party.moved', { narrative: 'Dust.' })],
      false,
    ],
    ['a light that goes out', [moved, event('light', 'exploration.light.expired')], false],
  ])('%s', (_name, events, plain) => {
    expect(isPlainStep(events, known)).toBe(plain);
  });
});

describe('a walk', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    useLoreStore.setState({ byTable: {} });
    useActionLine.setState({ notice: null, hint: null });
    useMapFeedback.setState({ message: null });
    usePlaceNews.getState().clear();
  });

  function Walker({ to }: { to: Place }) {
    const { walkTo } = useWalk();
    return (
      <button type="button" onClick={() => walkTo(to)}>
        Walk
      </button>
    );
  }

  function Stepper() {
    const { send } = useSendCommand();
    return (
      <button type="button" onClick={() => void send({ command_type: 'move_party', direction: 'east' })}>
        Step
      </button>
    );
  }

  /** The game over the hall, and what the server answers to each command. */
  function setup(options: Parameters<typeof hall>[0] = {}, place = stairs, refereed = false) {
    const snapshot: Snapshot = fixtureSnapshot('exploring', 'player');
    snapshot.table = {
      ...snapshot.table,
      kind: refereed ? 'refereed' : 'no_referee',
      settings: { ...snapshot.table.settings, party_control: 'anyone', caller_user_id: null },
    };
    const first = snapshot.game;
    if (first === null) throw new Error('The fixture has no game.');
    if (!refereed) first.door_marks = [];
    const { rests } = first.view;
    first.view = { ...hall(options), party: first.view.party, rests };
    let game = first;
    const sent: Array<{ type: string; id: string | undefined }> = [];
    const api = createFakeApi();
    /** What the answer to a command waits for, by its number from 1. */
    const gates = new Map<number, Promise<void>>();
    /** Changes the answer to a command, by its number from 1. */
    const change: { on: number; answer: (result: CommandResult) => CommandResult }[] = [];
    api.sendCommand.mockImplementation(async (_table, command, _revision, walk) => {
      sent.push({ type: String(command.command_type), id: walk?.id });
      await gates.get(sent.length);
      const x = game.view.location.position?.[0] ?? 0;
      const opens = command.command_type === 'open_door';
      const to = opens ? x : x + (command['direction'] === 'east' ? 1 : -1);
      const party = game.view.party;
      const open = opens || game.view.explored[0]?.edges['3,0:west']?.door_open === true;
      game = {
        ...game,
        revision: game.revision + 1,
        view: { ...hall({ ...options, at: to, open }), party, rests },
      };
      const result: CommandResult = {
        accepted: true,
        rejections: [],
        events: [
          opens
            ? { event_type: 'door', code: 'exploration.door.opened', visibility: 'player' }
            : {
                event_type: 'party_moved',
                code: 'exploration.party.moved',
                visibility: 'player',
                x: to,
                y: 0,
                facing: 'east',
              },
        ] as unknown as GameEvent[],
        messages: [],
        mode: 'exploring',
        ended: false,
        revision: game.revision,
        game,
      };
      const changed = change.find((entry) => entry.on === sent.length)?.answer(result) ?? result;
      game = changed.game;
      return changed;
    });
    const rendered = renderWithTable(
      <StoryProvider visible={false}>
        <ShortcutLayer />
        <Walker to={place} />
        <Stepper />
        <RestCard />
        <ShellActionBar />
      </StoryProvider>,
      { snapshot, api },
    );
    const at = () => rendered.store.getState().game?.view.location.position?.[0];
    const walk = () => rendered.user.click(screen.getByRole('button', { name: 'Walk' }));
    const over = () => waitFor(() => expect(rendered.store.getState().walk).toBeNull(), { timeout: 4000 });
    return { ...rendered, sent, gates, change, at, walk, over };
  }

  it('sends one ID with each step, opens the door the party has been through, and ends at its place', async () => {
    const { sent, at, walk, over } = setup();
    await walk();
    expect(screen.getByText('Walking to the stairs down.')).toBeInTheDocument();
    await over();
    expect(at()).toBe(5);
    expect(sent.map((step) => step.type)).toEqual([
      'move_party',
      'move_party',
      'open_door',
      'move_party',
      'move_party',
      'move_party',
    ]);
    expect(new Set(sent.map((step) => step.id)).size).toBe(1);
    expect(sent[0]?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(screen.queryByText('Walking to the stairs down.')).toBeNull();
  });

  it('stops in front of a door that the party has never been through', async () => {
    const { sent, at, walk, over } = setup({ store: false });
    await walk();
    await over();
    expect(at()).toBe(2);
    expect(useMapFeedback.getState().message?.text).toBe('A closed door bars the way.');
    expect(sent.map((step) => step.type)).toEqual(['move_party', 'move_party']);
  });

  it.each([
    ['Stop', (user: UserEvent) => user.click(screen.getByRole('button', { name: 'Stop' }))],
    ['Esc', (user: UserEvent) => user.keyboard('{Escape}')],
  ])('sends no step after %s, and the next walk has another ID', async (_name, stop) => {
    const { sent, walk, over, user, at, gates } = setup();
    let answer: () => void = () => {};
    gates.set(1, new Promise<void>((resolve) => (answer = resolve)));
    await walk();
    await waitFor(() => expect(sent).toHaveLength(1));
    await stop(user);
    await act(async () => {
      answer();
      await new Promise((resolve) => setTimeout(resolve, 600));
    });
    expect(sent).toHaveLength(1);
    expect(at()).toBe(1);
    await walk();
    await over();
    expect(at()).toBe(5);
    expect(new Set(sent.map((step) => step.id)).size).toBe(2);
  });

  it('says a refusal in the line and stops', async () => {
    const { sent, change, walk, over } = setup();
    change.push({
      on: 1,
      answer: (result) => ({
        ...result,
        accepted: false,
        events: [],
        rejections: [{ code: 'exploration.move.blocked', params: { direction: 'east' } }],
      }),
    });
    await walk();
    await over();
    expect(sent).toHaveLength(1);
    expect(useMapFeedback.getState().message?.tone).toBe('refused');
  });

  it('stops when a step does more than move the party, and says what, until the next input', async () => {
    const { change, walk, over, at, store, user } = setup();
    const holder = store.getState().game?.view.party[0];
    if (!holder) throw new Error('No party.');
    change.push({
      on: 1,
      answer: (result) => ({
        ...result,
        events: [
          ...result.events,
          {
            event_type: 'light',
            code: 'exploration.light.expired',
            visibility: 'player',
            character_id: holder.id,
            source: 'torch',
          } as never,
        ],
      }),
    });
    await walk();
    await over();
    expect(at()).toBe(1);
    const line = `The torch that ${holder.name} carries burns out.`;
    expect(await screen.findByText(line)).toBeInTheDocument();
    // Moving focus isn't an act, and pressing anything else is.
    await user.keyboard('{Tab}');
    expect(screen.getByText(line)).toBeInTheDocument();
    await user.keyboard('x');
    expect(screen.queryByText(line)).not.toBeInTheDocument();
  });

  it('stops when the text of the room changes', async () => {
    const { change, walk, over, at } = setup();
    change.push({
      on: 1,
      answer: (result) => {
        const game = structuredClone(result.game);
        const area = game.view.explored[0]?.areas[0];
        if (area) area.description = 'Water covers the floor.';
        return { ...result, game };
      },
    });
    await walk();
    await over();
    expect(at()).toBe(1);
  });

  it.each([
    ['walks on past a calm group that the party has left', 'Two keepers play dice.', 5],
    ['stops in the room when the group reads differently', 'The keepers listen at the window.', 4],
  ])('%s', async (_name, left, end) => {
    const { store, walk, over, at } = setup({ line: 'Two keepers play dice.' });
    const session = store.getState().game?.session_id ?? '';
    const last = placeText(hall({ at: 4, line: left }));
    act(() => usePlaceNews.getState().observe(store.getState().tableId, session, last));
    await walk();
    await over();
    expect(at()).toBe(end);
  });

  it('names who stopped it or acted first, and says nothing of a walk that is over', async () => {
    const { change, walk, over, store, snapshot, api } = setup();
    const friend = snapshot.table.members.find((member) => member.user_id !== snapshot.user.id);
    const refuse =
      (fields: object, code = 'walk_stopped') =>
      () => {
        throw new BxvttProblemError({
          type: 'about:blank',
          title: 'x',
          detail: 'x',
          status: 409,
          code,
          ...fields,
        } as never);
      };
    change.push({ on: 1, answer: refuse({ stopped_by: friend?.user_id }) });
    change.push({ on: 2, answer: refuse({ acted_first: { user_id: friend?.user_id, seq: 1 } }) });
    change.push({
      on: 3,
      answer: refuse({ acted_first: { user_id: friend?.user_id, seq: 1 } }, 'revision_conflict'),
    });
    change.push({ on: 4, answer: refuse({}, 'revision_conflict') });
    change.push({ on: 5, answer: refuse({}) });
    store.setState({ feed: [] });
    await walk();
    await over();
    expect(useActionLine.getState().notice).toBe(`${friend?.name} stopped the walk.`);
    await walk();
    await over();
    expect(useActionLine.getState().notice).toBe(`${friend?.name} acted first.`);
    // The server's notice that names nobody comes beside this refusal, and the walk's own sentence stands.
    announceNotice('table_changed', { noReferee: true, hold: true });
    await walk();
    await over();
    await new Promise((resolve) => setTimeout(resolve, 1600));
    expect(useActionLine.getState().notice).toBe(`${friend?.name} acted first.`);
    await walk();
    await over();
    expect(useActionLine.getState().notice).toBe('The game changed before you acted.');
    let answer: () => void = () => {};
    const refused = api.sendCommand.getMockImplementation();
    api.sendCommand.mockImplementationOnce(async (...step) => {
      await new Promise<void>((resolve) => {
        answer = resolve;
      });
      if (refused === undefined) throw new Error('No answer.');
      return refused(...step);
    });
    await walk();
    act(() => store.getState().endWalk());
    await act(async () => answer());
    expect(useActionLine.getState().notice).toBeNull();
  });

  it('keeps a step that waits from going out once the walk ends', async () => {
    const { sent, walk, store, user, at } = setup();
    // The client has just sent as many commands as it may in a second, so the first step waits.
    for (let i = 0; i < COMMANDS_PER_SECOND; i += 1) takeSendSlot(store);
    await walk();
    await waitFor(() => expect(store.getState().queuedCommands).toEqual(['move_party']));
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1300));
    });
    expect(sent).toEqual([]);
    expect(at()).toBe(0);
  });

  it('starts from where the step on its way leaves the party', async () => {
    const { store, gates, sent, user, over, at } = setup({}, stairs);
    let answer: () => void = () => {};
    gates.set(1, new Promise<void>((resolve) => (answer = resolve)));
    await user.click(screen.getByRole('button', { name: 'Step' }));
    await user.click(screen.getByRole('button', { name: 'Walk' }));
    expect(sent).toHaveLength(1);
    await act(async () => answer());
    expect(store.getState().walk).not.toBeNull();
    await over();
    expect(at()).toBe(5);
  });

  it('goes on at a table with a referee, and ends when someone else acts there', async () => {
    const { sent, walk, over, store, at } = setup({}, stairs, true);
    await walk();
    expect(screen.getByText('Walking to the stairs down.')).toBeInTheDocument();
    await waitFor(() => expect(at()).toBe(1));
    // The server refuses no step there because of what the referee did, so the browser reads the new revision.
    act(() => {
      const { game } = store.getState();
      if (game) store.getState().receiveGame({ ...game, revision: game.revision + 1 });
    });
    const steps = sent.length;
    await over();
    expect(sent.length).toBe(steps);
    expect(at()).toBe(1);
    expect(screen.getByText('The game changed before you acted.')).toBeInTheDocument();
  });

  it('ends when the person does anything else', async () => {
    const { walk, store, user, sent } = setup();
    await walk();
    await user.keyboard('z');
    await user.click(
      within(screen.getByRole('region', { name: 'Rest' })).getByRole('button', { name: 'Rest' }),
    );
    expect(store.getState().walk).toBeNull();
    expect(sent.filter((step) => step.id === undefined).length).toBeLessThanOrEqual(1);
  });
});
