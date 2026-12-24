import { emptyContext } from '@bxvtt/shared/text';
import { screen, waitFor, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { describe, expect, it, vi } from 'vitest';
import type { AdventureKeyTarget } from '@/app';
import bell from '../../../../../../adventures/the-drowned-bell.json';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { asAdventure, type Adventure } from '../model/adventure';
import { levelNamesOf } from '../model/levelNames';
import type { RefereeData } from '../useReferee';
import { BookDrawer } from './BookDrawer';
import { BookReader } from './BookReader';
import { bookHost, BookSlot, useBookHostAttached } from './host';
import { buildBook, type Book } from './model';

const adventure = asAdventure(bell.payload as unknown as Record<string, unknown>) as Adventure;
const book = buildBook(adventure);
const drownedBellPlaces = adventure.town.offered_services.map(({ name }) => name);
const data: RefereeData = {
  state: null,
  adventure,
  adventureLoading: false,
  adventureError: null,
  ctx: emptyContext(),
  names: levelNamesOf(adventure),
  record: null,
  place: null,
  here: null,
};

/** The module as the play screen mounts it: a drawer with a slot, and the reader drawn into the module's element. */
function Module({
  open,
  onClose,
  shown,
  name,
  onShowInKey,
  readData = data,
}: {
  open: boolean;
  onClose: () => void;
  shown: Book | null;
  name: string;
  onShowInKey?: (target: AdventureKeyTarget) => void;
  readData?: RefereeData;
}) {
  const attached = useBookHostAttached();
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <BookDrawer open={open} onClose={onClose}>
        <BookSlot />
      </BookDrawer>
      {open &&
        attached &&
        createPortal(
          <BookReader
            book={shown}
            name={name}
            error={null}
            onRetry={() => undefined}
            data={readData}
            start={{ page: 'overview' }}
            focus="find"
            inputRef={inputRef}
            chrome={{ form: 'drawer' }}
            onShowInKey={onShowInKey}
          />,
          bookHost(),
        )}
    </>
  );
}

/** A button that opens the module, so the test can see where focus returns. */
function Harness({
  onShowInKey,
  shown = book,
  readData,
}: {
  onShowInKey?: (target: AdventureKeyTarget) => void;
  shown?: Book;
  readData?: RefereeData;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Read The Drowned Bell
      </button>
      <Module
        open={open}
        onClose={() => setOpen(false)}
        shown={shown}
        name={shown.name}
        onShowInKey={onShowInKey}
        readData={readData}
      />
    </>
  );
}

async function setup(
  onShowInKey?: (target: AdventureKeyTarget) => void,
  shown?: Book,
  readData?: RefereeData,
) {
  const view = renderWithTable(<Harness onShowInKey={onShowInKey} shown={shown} readData={readData} />, {
    snapshot: fixtureSnapshot('exploring', 'referee'),
  });
  await view.user.click(screen.getByRole('button', { name: 'Read The Drowned Bell' }));
  const dialog = await screen.findByRole('dialog', { name: 'Adventure module' });
  return { ...view, dialog };
}

const find = () => screen.getByRole('combobox', { name: 'Find in the adventure module' });
const pageTitle = () => {
  const title = document.querySelector<HTMLElement>('[data-page-title]');
  if (title === null) throw new Error('The module shows no page.');
  return title;
};

describe('the adventure module drawer', () => {
  it('opens at the overview with focus in the find, and Escape returns focus to the opener', async () => {
    const { user } = await setup();
    expect(find()).toHaveFocus();
    expect(pageTitle()).toHaveTextContent('The Drowned Bell');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Read The Drowned Bell' })).toHaveFocus());
  });

  it('turns pages from the contents and goes back and forward', async () => {
    const { user, dialog } = await setup();
    const back = within(dialog).getByRole('button', { name: 'Back' });
    expect(back).toHaveAttribute('aria-disabled', 'true');
    await user.click(within(dialog).getByRole('button', { name: 'Contents' }));
    const contents = within(dialog).getByRole('navigation', { name: 'Contents' });
    await user.click(within(contents).getByRole('link', { name: 'Hollin Ferry' }));
    expect(pageTitle()).toHaveTextContent('Hollin Ferry');
    expect(pageTitle()).toHaveFocus();
    // Choosing a page closes the sheet.
    expect(within(dialog).queryByRole('navigation', { name: 'Contents' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('link', { name: "Next The priory on Corvane's Holm" }));
    expect(pageTitle()).toHaveTextContent("The priory on Corvane's Holm");
    await user.click(back);
    expect(pageTitle()).toHaveTextContent('Hollin Ferry');
    await user.keyboard('{Alt>}{ArrowLeft}{/Alt}');
    expect(pageTitle()).toHaveTextContent('The Drowned Bell');
    await user.click(within(dialog).getByRole('button', { name: 'Forward' }));
    expect(pageTitle()).toHaveTextContent('Hollin Ferry');
  });

  it('lists results, opens one at its entry, and counts the matches on the page', async () => {
    const { user, dialog } = await setup();
    await user.type(find(), 'gashnak');
    const results = await within(dialog).findByRole('listbox', { name: 'Results' });
    const options = within(results).getAllByRole('option');
    expect(options[0]).toHaveTextContent('Gashnak One-Ear');
    expect(options[0]).toHaveTextContent('NPCs and factions');
    await user.keyboard('{Enter}');
    const heading = await screen.findByRole('heading', { name: 'Gashnak One-Ear' });
    expect(heading).toHaveFocus();
    // The notes of two other people name Gashnak first, so the result opens at the page's fourth match.
    expect(within(dialog).getByText('Match 4 of 6 on this page')).toBeInTheDocument();
    // The page draws one match as the current one: the first in the entry the result opened.
    const current = () => Array.from(dialog.querySelectorAll('mark[data-current]'));
    expect(current()).toHaveLength(1);
    expect(heading).toContainElement(current()[0] as HTMLElement);
    await user.click(within(dialog).getByRole('button', { name: 'Next match' }));
    expect(within(dialog).getByText('Match 5 of 6 on this page')).toBeInTheDocument();
    expect(current()).toHaveLength(1);
    expect(heading).not.toContainElement(current()[0] as HTMLElement);
    // Escape clears the find before it closes the module.
    find().focus();
    await user.keyboard('{Escape}');
    expect(find()).toHaveValue('');
    expect(screen.getByRole('dialog', { name: 'Adventure module' })).toBeInTheDocument();
    expect(within(dialog).queryByText(/on this page$/)).not.toBeInTheDocument();
  });

  it('offers "Show in adventure key" on a room only when play passes it', async () => {
    const show = vi.fn();
    const { user, dialog } = await setup(show);
    await user.type(find(), 'guardroom');
    await within(dialog).findByRole('listbox', { name: 'Results' });
    await user.keyboard('{Enter}');
    await user.click(
      await within(dialog).findByRole('button', { name: 'Show Guardroom in the adventure key' }),
    );
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ levelNumber: 1 }));
  });

  it('offers no "Show in adventure key" in the lobby', async () => {
    const { user, dialog } = await setup();
    await user.type(find(), 'guardroom');
    await within(dialog).findByRole('listbox', { name: 'Results' });
    await user.keyboard('{Enter}');
    await within(dialog).findByRole('heading', { name: /Guardroom/, level: 4 });
    expect(within(dialog).queryByRole('button', { name: /in the adventure key$/ })).not.toBeInTheDocument();
  });

  it('lists the companions and the people for hire, with what the author set and what bxapi rolls', async () => {
    const { user, dialog } = await setup();
    // The contents are a sheet that closes when the referee chooses a page.
    const contents = async () => {
      await user.click(within(dialog).getByRole('button', { name: 'Contents' }));
      return within(within(dialog).getByRole('navigation', { name: 'Contents' }));
    };
    await user.click((await contents()).getByRole('link', { name: /^Companions/ }));
    expect((await contents()).getByRole('link', { name: 'Osric Penn' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Contents' }));
    const osric = screen.getByRole('region', { name: 'Osric Penn' });
    expect(osric).toHaveTextContent('Class Normal humanGear NoneExperience NoneHit points 2Alignment Lawful');
    expect(osric).not.toHaveTextContent('Ability scores');
    // The author's notes about them are on the NPC's own entry.
    await user.click(within(osric).getByRole('button', { name: 'NPC entry for Osric Penn' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Osric Penn' })).toHaveFocus());
    expect(screen.getByRole('region', { name: 'Osric Penn' })).toHaveTextContent(
      'A pilgrim whom the Red Thumbs',
    );

    await user.type(find(), 'nell');
    const results = await within(dialog).findByRole('listbox', { name: 'Results' });
    expect(
      within(results)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toContainEqual(expect.stringContaining('Hollin Ferry'));
    await user.keyboard('{Escape}');
    await user.click((await contents()).getByRole('link', { name: 'Hollin Ferry' }));
    const nell = screen.getByRole('region', { name: 'Nell Tarrow' });
    expect(nell).toHaveTextContent(
      'Gear A dagger, 6 torches, a tinder box, and a large sackAsks Usual terms',
    );
    expect(screen.getByRole('region', { name: 'People for hire' })).toHaveTextContent(
      'Looking for retainers takes a day. It also finds 1d4−2 other people.',
    );
  });

  it('moves between the matches with Enter and Shift+Enter once a result is open', async () => {
    const { user, dialog } = await setup();
    await user.type(find(), 'gashnak');
    await within(dialog).findByRole('listbox', { name: 'Results' });
    await user.keyboard('{Enter}');
    expect(within(dialog).getByText('Match 4 of 6 on this page')).toBeInTheDocument();
    find().focus();
    await user.keyboard('{Enter}');
    expect(within(dialog).getByText('Match 5 of 6 on this page')).toBeInTheDocument();
    await user.keyboard('{Shift>}{Enter}{/Shift}{Shift>}{Enter}{/Shift}');
    expect(within(dialog).getByText('Match 3 of 6 on this page')).toBeInTheDocument();
  });

  it('puts focus in the find field when Escape or Clear clears it', async () => {
    const { user, dialog } = await setup();
    await user.type(find(), 'gashnak');
    await within(dialog).findByRole('listbox', { name: 'Results' });
    await user.keyboard('{Enter}');
    within(dialog).getByRole('button', { name: 'Next match' }).focus();
    await user.keyboard('{Escape}');
    expect(find()).toHaveValue('');
    expect(find()).toHaveFocus();
    await user.type(find(), 'gashnak');
    await user.click(within(dialog).getByRole('button', { name: 'Clear' }));
    expect(find()).toHaveValue('');
    expect(find()).toHaveFocus();
  });

  it('marks no match as current for a room found only by its ID', async () => {
    // The Guardroom's ID is "p7", and the Gatehouse stair's notes name it, so the page has a match elsewhere.
    const changed = structuredClone(adventure);
    const areas = changed.dungeons[0]?.levels[0]?.areas ?? [];
    const [stair, guardroom] = areas;
    if (stair === undefined || guardroom === undefined) throw new Error('The sample has no rooms.');
    guardroom.id = 'p7';
    stair.referee_notes = `${stair.referee_notes ?? ''} See P7.`;
    const { user, dialog } = await setup(undefined, buildBook(changed));
    await user.type(find(), 'p7');
    await within(dialog).findByRole('listbox', { name: 'Results' });
    await user.keyboard('{Enter}');
    await within(dialog).findByRole('heading', { name: /Guardroom/, level: 4 });
    expect(dialog.querySelectorAll('mark')).not.toHaveLength(0);
    expect(dialog.querySelectorAll('mark[data-current]')).toHaveLength(0);
  });

  it('shows the places and the people of the town, and marks and counts a match in each', async () => {
    const { user, dialog } = await setup();
    await user.type(find(), 'eel');
    const results = await within(dialog).findByRole('listbox', { name: 'Results' });
    await user.click(within(results).getByRole('option', { name: /^Hollin Ferry/ }));
    const services = await within(dialog).findByRole('region', { name: 'Services' });
    expect(
      within(services)
        .getAllByRole('heading', { level: 4 })
        .map((name) => name.textContent),
    ).toEqual(drownedBellPlaces);
    const place = within(services).getByRole('heading', { name: 'The Smoked Eel' });
    expect(place.querySelector('mark')).toHaveTextContent('Eel');
    expect(within(services).getByText('Hiring hall')).toBeInTheDocument();
    const people = within(dialog).getByRole('region', { name: 'People and places' });
    expect(people).toHaveTextContent('Wat Tarrow the eel-catcher');
    expect(people.querySelectorAll('mark')).not.toHaveLength(0);
    const marks = dialog.querySelectorAll('mark:not([data-continued])').length;
    expect(within(dialog).getByText(`Match 1 of ${marks} on this page`)).toBeInTheDocument();
  });

  it("marks and counts a match in a level's wandering table", async () => {
    const { user, dialog } = await setup();
    await user.type(find(), 'stirges');
    await within(dialog).findByRole('listbox', { name: 'Results' });
    await user.keyboard('{Enter}');
    expect(await within(dialog).findByText(/^Match 1 of \d+ on this page$/)).toBeInTheDocument();
    const table = within(dialog).getByRole('table');
    expect(table.querySelector('mark[data-current]')).toHaveTextContent(/stirges/i);
  });

  it('offers the contents as a secondary button that opens a list', async () => {
    const { dialog } = await setup();
    const button = within(dialog).getByRole('button', { name: 'Contents' });
    expect(button).toHaveAttribute('aria-haspopup', 'true');
    expect(button).toHaveAttribute('aria-expanded', 'false');
  });

  it('says when nothing matches', async () => {
    const { user, dialog } = await setup();
    await user.type(find(), 'xyzzy');
    expect(await within(dialog).findAllByText('No results')).not.toHaveLength(0);
  });
});

describe('the adventure module while its adventure loads', () => {
  it('shows its header with the find, Back, and Forward unavailable', async () => {
    renderWithTable(<Module open onClose={() => undefined} shown={null} name="The Drowned Bell" />, {
      snapshot: fixtureSnapshot('exploring', 'referee'),
    });
    const dialog = screen.getByRole('dialog', { name: 'Adventure module' });
    await within(dialog).findByRole('searchbox', { name: 'Find in the adventure module' });
    expect(within(dialog).getByRole('searchbox', { name: 'Find in the adventure module' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Back' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Forward' })).toBeDisabled();
    expect(within(dialog).getByRole('status', { name: 'Loading' })).toBeInTheDocument();
  });
});

describe('the hooks on the overview', () => {
  const playing = (inJournal: number[]): RefereeData => {
    const referee = fixtureSnapshot('exploring', 'referee').game?.referee;
    if (!referee) throw new Error('The snapshot has no referee state.');
    return { ...data, state: { ...referee, hooks_in_journal: inJournal } };
  };

  it('offers "Add to journal" for each hook during play, and "In journal" for one that is there', async () => {
    const { dialog } = await setup(undefined, undefined, playing([1]));
    const hooks = within(dialog).getByRole('region', { name: 'Hooks' });
    const items = within(hooks).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(within(items[0] as HTMLElement).getByRole('button', { name: 'Add to journal' })).toBeVisible();
    expect(within(items[1] as HTMLElement).queryByRole('button')).toBeNull();
    expect(within(items[1] as HTMLElement).getByText('In journal')).toBeVisible();
    expect(within(items[2] as HTMLElement).getByRole('button', { name: 'Add to journal' })).toBeVisible();
  });

  it('opens the entry form filled with the hook', async () => {
    const { user, dialog } = await setup(undefined, undefined, playing([]));
    const hooks = within(dialog).getByRole('region', { name: 'Hooks' });
    await user.click(within(hooks).getAllByRole('button', { name: 'Add to journal' })[0] as HTMLElement);
    const form = await screen.findByRole('dialog', { name: 'Add a journal entry' });
    expect(within(form).getByRole('textbox', { name: 'Entry' })).toHaveValue(
      (adventure.hooks[0] as string).trim(),
    );
  });

  it('offers no button before a game, in the lobby', async () => {
    const { dialog } = await setup();
    const hooks = within(dialog).getByRole('region', { name: 'Hooks' });
    expect(within(hooks).queryByRole('button')).toBeNull();
    expect(within(hooks).queryByText('In journal')).toBeNull();
  });
});
