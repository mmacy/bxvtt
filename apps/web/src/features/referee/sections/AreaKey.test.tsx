import { within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import bell from '../../../../../../adventures/the-drowned-bell.json';
import { useTableUi } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { fromRefereeView } from '@/map/model';
import type { Adventure, AreaSpec } from '../model/adventure';
import { refereeApi } from '../testing/helpers';
import { SectionAlone } from '../testing/SectionAlone';
import { AreaKey } from './AreaKey';

/** The Drowned Bell, with changes to the areas of its first level. */
function bellWith(edit: (areas: AreaSpec[]) => void = () => {}): Adventure {
  const document = structuredClone(bell.payload) as unknown as Adventure;
  const areas = document.dungeons[0]?.levels[0]?.areas;
  if (!areas) throw new Error('The sample has no first level.');
  edit(areas);
  return document;
}

function area(areas: AreaSpec[], id: string): AreaSpec {
  const found = areas.find((a) => a.id === id);
  if (!found) throw new Error(`The sample has no area ${id}.`);
  return found;
}

/** The panel loads an adventure once per game, so each render plays a game of its own. */
let games = 0;

async function renderKey(
  adventure: Adventure,
  edit: (game: NonNullable<Snapshot['game']>) => void = () => {},
) {
  const api = refereeApi();
  api.getAdventureDocument.mockResolvedValue(adventure as unknown as Record<string, unknown>);
  const snapshot = fixtureSnapshot('exploring', 'referee');
  if (snapshot.game) edit(snapshot.game);
  if (snapshot.game) snapshot.game.session_id = `key-${(games += 1)}`;
  const rendered = renderWithTable(<SectionAlone section={AreaKey} />, { snapshot, api });
  const view = within(rendered.container);
  const field = await view.findByRole('searchbox', { name: 'Find in the adventure key' });
  return { ...rendered, view, field };
}

type View = ReturnType<typeof within>;

/** The headings of the rooms the Key lists: each room's heading holds the button that opens it. */
function roomHeadings(view: View): HTMLElement[] {
  const headings: HTMLElement[] = view.queryAllByRole('heading', { level: 3 });
  return headings.filter((heading) => heading.querySelector('button') !== null);
}

/** The heading of the listed room whose text starts with this key label and name. */
function room(view: View, labelAndName: string): HTMLElement {
  const found = roomHeadings(view).find((heading) =>
    (heading.textContent ?? '').replace(/\u00a0/g, ' ').startsWith(labelAndName),
  );
  if (!found) throw new Error(`The Key doesn't list ${labelAndName}.`);
  return found;
}

function isOpen(heading: HTMLElement): boolean {
  return heading.querySelector('button')?.getAttribute('aria-expanded') === 'true';
}

/** The room's whole item: its heading and, when open, its key. */
function itemOf(heading: HTMLElement): HTMLElement {
  const item = heading.parentElement;
  if (!item) throw new Error('A room heading has no item.');
  return item;
}

beforeEach(() => useTableUi.getState().reset());

describe('the Key’s rooms', () => {
  it('prints each room’s key label, the map’s own label, before its name', async () => {
    const adventure = bellWith();
    const { view, snapshot } = await renderKey(adventure);
    const level = adventure.dungeons[0]?.levels[0];
    const state = snapshot.game?.referee?.dungeon_state;
    if (!level || !state) throw new Error('The fixture lacks the level or the referee state.');
    const map = fromRefereeView(level, state, { dungeonId: adventure.dungeons[0]?.id ?? '' });
    const headings = roomHeadings(view).slice(0, level.areas.length);
    expect(headings.map((heading) => heading.textContent?.split('\u00a0')[0])).toEqual(
      map.areas.map((mapArea) => mapArea.label),
    );
    // A no-break space joins the label to the name's first word.
    expect(room(view, '4 Chapel of Saint Corvane').textContent).toMatch(/^4\u00a0Chapel /);
  });

  it('keeps a room’s key label when a find lists it alone', async () => {
    const { user, field, view } = await renderKey(bellWith());
    await user.type(field, 'chapel of saint');
    const [only, ...rest] = roomHeadings(view);
    expect(rest).toEqual([]);
    expect(only?.textContent).toMatch(/^4\u00a0Chapel of Saint Corvane/);
    expect(Array.from(only?.querySelectorAll('mark') ?? []).map((mark) => mark.textContent)).toEqual([
      'Chapel',
      'of',
      'Saint',
    ]);
  });
});

describe('a level’s section in the Key', () => {
  it('is named by its heading and its muted line, with the line’s "Level" in lower case after the comma', async () => {
    const { view } = await renderKey(bellWith());
    const section = view.getByRole('region', { name: 'The Undercroft, level 1' });
    expect(within(section).getByRole('heading', { level: 3, name: 'The Undercroft' })).toBeInTheDocument();
    // The visible line keeps its capital.
    expect(within(section).getByText(/^Level 1/)).toBeInTheDocument();
  });
});

describe('the Key tab’s find', () => {
  it('is labelled Find, with a clear button named Clear', async () => {
    const { user, field, view } = await renderKey(bellWith());
    expect(field).toHaveAttribute('placeholder', 'Find in the key');
    await user.type(field, 'chapel');
    expect(view.getByRole('button', { name: 'Clear' })).toBeInTheDocument();
  });

  it('opens a room whose notes match, ignoring case and accents, on the marked words', async () => {
    const adventure = bellWith((areas) => {
      area(areas, 'kitchen').referee_notes = 'Brother Édouard hid the larder key under the hearth.';
    });
    const { user, field, view } = await renderKey(adventure);
    await user.type(field, 'EDOUARD larder');
    const [kitchen, ...rest] = roomHeadings(view);
    expect(rest).toEqual([]);
    expect(kitchen?.textContent).toMatch(/^6\u00a0Kitchen/);
    expect(kitchen && isOpen(kitchen)).toBe(true);
    const notes = view.getByRole('region', { name: 'Referee notes' });
    expect(Array.from(notes.querySelectorAll('mark')).map((mark) => mark.textContent)).toEqual([
      'Édouard',
      'larder',
    ]);
  });

  it('finds a room by the text its players read, and not by a text that no longer holds', async () => {
    const { user, field, view } = await renderKey(bellWith(), (game) => {
      const stair = game.view.explored[0]?.areas.find((a) => a.id === 'gatehouse_stair');
      if (!stair) throw new Error('The fixture lacks the stair.');
      stair.description = 'Brass lamps burn on the clear steps.';
    });
    await user.type(field, 'brass lamps');
    expect(roomHeadings(view)).toHaveLength(1);
    expect(view.getByText(/burn on the clear steps/)).toBeVisible();
    await user.clear(field);
    await user.type(field, 'roofless');
    expect(roomHeadings(view)).toEqual([]);
  });

  it('matches a straight apostrophe to a curly one', async () => {
    const adventure = bellWith((areas) => {
      area(areas, 'kitchen').referee_notes = 'The cook’s ladle hangs by the door.';
    });
    const { user, field, view } = await renderKey(adventure);
    await user.type(field, "cook's");
    expect(roomHeadings(view).map((heading) => heading.textContent)).toEqual([
      expect.stringMatching(/^6\u00a0Kitchen/),
    ]);
    expect(view.getByRole('region', { name: 'Referee notes' }).querySelector('mark')).toHaveTextContent(
      'cook’s',
    );
  });

  it('leaves a room that matches only by its name as it was', async () => {
    const adventure = bellWith((areas) => {
      area(areas, 'kitchen').name = 'Quillon kitchen';
    });
    const { user, field, view } = await renderKey(adventure);
    await user.type(field, 'quillon');
    const kitchen = room(view, '6 Quillon kitchen');
    expect(roomHeadings(view)).toHaveLength(1);
    expect(isOpen(kitchen)).toBe(false);
    expect(kitchen.querySelector('mark')).toHaveTextContent('Quillon');
  });

  it('keeps the referee’s own opening and closing until the terms change, and clearing restores the rooms', async () => {
    const adventure = bellWith((areas) => {
      area(areas, 'kitchen').referee_notes = 'The larder is bare.';
    });
    const { user, field, view } = await renderKey(adventure);
    // Before the find, the referee opens the gatehouse stair.
    await user.click(within(room(view, '1 Gatehouse stair')).getByRole('button'));
    expect(isOpen(room(view, '1 Gatehouse stair'))).toBe(true);

    await user.type(field, 'larder');
    const kitchen = () => room(view, '6 Kitchen');
    expect(isOpen(kitchen())).toBe(true);
    // The referee closes it, and it stays closed while the terms stay the same.
    await user.click(within(kitchen()).getByRole('button'));
    expect(isOpen(kitchen())).toBe(false);
    await user.type(field, ' ');
    expect(isOpen(kitchen())).toBe(false);
    // New terms open it again.
    await user.type(field, '{Backspace}{Backspace}');
    expect(isOpen(kitchen())).toBe(true);

    // Clearing the find restores the rooms that were open before it.
    await user.click(view.getByRole('button', { name: 'Clear' }));
    expect(isOpen(room(view, '1 Gatehouse stair'))).toBe(true);
    expect(isOpen(room(view, '6 Kitchen'))).toBe(false);
  });

  it('keeps a room open before the find open while the find lists it by its name or a badge', async () => {
    const { user, field, view } = await renderKey(bellWith());
    await user.click(within(room(view, '1 Gatehouse stair')).getByRole('button'));
    await user.click(within(room(view, '2 Guardroom')).getByRole('button'));

    await user.type(field, 'guardroom');
    expect(isOpen(room(view, '2 Guardroom'))).toBe(true);

    await user.clear(field);
    await user.type(field, 'monsters');
    expect(isOpen(room(view, '2 Guardroom'))).toBe(true);

    // Clearing puts the rooms back as they were before the find.
    await user.click(view.getByRole('button', { name: 'Clear' }));
    expect(isOpen(room(view, '1 Gatehouse stair'))).toBe(true);
    expect(isOpen(room(view, '2 Guardroom'))).toBe(true);
  });

  /** The first level with a made-up word in the notes of its first `count` rooms. */
  const notesInRooms = (count: number) =>
    bellWith((areas) => {
      for (const room of areas.slice(0, count))
        room.referee_notes = `${room.referee_notes ?? ''} Quillwort grows here.`;
    });

  it('opens every room it lists for its body when it lists 12', async () => {
    const { user, field, view } = await renderKey(notesInRooms(12));
    await user.type(field, 'quillwort');
    const listed = roomHeadings(view);
    expect(listed).toHaveLength(12);
    expect(listed.every(isOpen)).toBe(true);
  });

  it('opens none of the rooms itself when it lists more than 12, and keeps the rooms open before it', async () => {
    const { user, field, view } = await renderKey(notesInRooms(13));
    await user.click(within(room(view, '3 Chapter house')).getByRole('button'));
    await user.type(field, 'quillwort');
    const listed = roomHeadings(view);
    expect(listed).toHaveLength(13);
    expect(listed.filter(isOpen).map((heading) => heading.textContent?.split('\u00a0')[0])).toEqual(['3']);
    // The referee can still open a room during the find.
    await user.click(within(room(view, '5 Refectory')).getByRole('button'));
    expect(isOpen(room(view, '5 Refectory'))).toBe(true);
  });

  it('lists a room by a badge its row prints, with the badge as the reason', async () => {
    const { user, field, view } = await renderKey(bellWith());
    await user.type(field, 'treasure');
    const listed = roomHeadings(view);
    expect(listed.length).toBeGreaterThan(0);
    for (const heading of listed) {
      const item = itemOf(heading);
      const reason = (heading.textContent ?? '').includes('Treasure') || item.querySelector('mark') !== null;
      expect(reason, heading.textContent ?? '').toBe(true);
    }
    expect(listed.some((heading) => (heading.textContent ?? '').includes('Treasure'))).toBe(true);
  });

  it('shows a mark or a badge in every room it lists, even for a term inside a word', async () => {
    const { user, field, view } = await renderKey(bellWith());
    // "ward" is inside "toward", "Warden", and "warded": the list and the marks follow one rule.
    await user.type(field, 'ward');
    const listed = roomHeadings(view);
    expect(listed.length).toBeGreaterThan(1);
    for (const heading of listed) {
      expect(itemOf(heading).querySelectorAll('mark').length, heading.textContent ?? '').toBeGreaterThan(0);
    }
  });

  it('says so when no room matches', async () => {
    const { user, field, view } = await renderKey(bellWith());
    await user.type(field, 'zzyzx');
    expect(view.getByText('No matching areas.')).toBeInTheDocument();
    expect(roomHeadings(view)).toEqual([]);
  });
});
