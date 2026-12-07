import { emptyContext } from '@bxvtt/shared/text';
import { screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { AdventureKeyTarget } from '@/app';
import bell from '../../../../../../adventures/the-drowned-bell.json';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { asAdventure, type Adventure } from '../model/adventure';
import { levelNamesOf } from '../model/levelNames';
import type { RefereeData } from '../useReferee';
import { BookDrawer } from './BookDrawer';
import { buildBook, type Book } from './model';

const adventure = asAdventure(bell.payload as unknown as Record<string, unknown>) as Adventure;
const book = buildBook(adventure);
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

/** A button that opens the module, so the test can see where focus returns. */
function Harness({
  onShowInKey,
  shown = book,
}: {
  onShowInKey?: (target: AdventureKeyTarget) => void;
  shown?: Book;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Read The Drowned Bell
      </button>
      <BookDrawer
        open={open}
        onClose={() => setOpen(false)}
        book={shown}
        name={shown.name}
        error={null}
        onRetry={() => undefined}
        data={data}
        start={{ page: 'overview' }}
        focus="find"
        onShowInKey={onShowInKey}
      />
    </>
  );
}

async function setup(onShowInKey?: (target: AdventureKeyTarget) => void, shown?: Book) {
  const view = renderWithTable(<Harness onShowInKey={onShowInKey} shown={shown} />, {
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
    await user.click(within(dialog).getByRole('link', { name: "Next page: The priory on Corvane's Holm" }));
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
    // Another NPC's notes name Gashnak first, so the result opens at the page's second match.
    expect(within(dialog).getByText('Match 2 of 4 on this page')).toBeInTheDocument();
    // The page draws one match as the current one: the first in the entry the result opened.
    const current = () => Array.from(dialog.querySelectorAll('mark[data-current]'));
    expect(current()).toHaveLength(1);
    expect(heading).toContainElement(current()[0] as HTMLElement);
    await user.click(within(dialog).getByRole('button', { name: 'Next match' }));
    expect(within(dialog).getByText('Match 3 of 4 on this page')).toBeInTheDocument();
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

  it('moves between the matches with Enter and Shift+Enter once a result is open', async () => {
    const { user, dialog } = await setup();
    await user.type(find(), 'gashnak');
    await within(dialog).findByRole('listbox', { name: 'Results' });
    await user.keyboard('{Enter}');
    expect(within(dialog).getByText('Match 2 of 4 on this page')).toBeInTheDocument();
    find().focus();
    await user.keyboard('{Enter}');
    expect(within(dialog).getByText('Match 3 of 4 on this page')).toBeInTheDocument();
    await user.keyboard('{Shift>}{Enter}{/Shift}{Shift>}{Enter}{/Shift}');
    expect(within(dialog).getByText('Match 1 of 4 on this page')).toBeInTheDocument();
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
    expect(await within(dialog).findAllByText('No results for “xyzzy”')).not.toHaveLength(0);
  });
});

describe('the adventure module while its adventure loads', () => {
  it('shows its header with the find, Back, and Forward unavailable', () => {
    renderWithTable(
      <BookDrawer
        open
        onClose={() => undefined}
        book={null}
        name="The Drowned Bell"
        error={null}
        onRetry={() => undefined}
        data={data}
        start={{ page: 'overview' }}
        focus="find"
      />,
      { snapshot: fixtureSnapshot('exploring', 'referee') },
    );
    const dialog = screen.getByRole('dialog', { name: 'Adventure module' });
    expect(within(dialog).getByRole('searchbox', { name: 'Find in the adventure module' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Back' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Forward' })).toBeDisabled();
    expect(within(dialog).getByRole('status', { name: 'Loading the adventure module' })).toBeInTheDocument();
  });
});
