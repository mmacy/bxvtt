import { BxvttProblemError } from '@bxvtt/shared/client';
import type { Member, TableDetail, TableSummary, User } from '@bxvtt/shared/protocol';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setApi, STORAGE_KEYS, useIdentity } from '@/app';
import { createFakeApi, resetAppState, type FakeApi } from '@/app/testing/renderWithTable';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { keepHostKey, readHostKey } from '@/features/adventures/hostKey';
import { gameSummary, person } from '@/features/games/testing';
import { KitProvider } from '@/ui';
import { ProfileMenu } from './ProfileMenu';

const SECRET = `bxr_${'s'.repeat(43)}`;

const sam: User = {
  id: 'usr_bbbbbbbbbbbbbbbbbbbbbb',
  name: 'Sam',
  color: '#3fa7d6',
  created_at: '2026-11-22T05:00:00Z',
};

function summary(name: string, fields: Partial<TableSummary>): TableSummary {
  return {
    id: `tbl_${name.padEnd(22, 'x').slice(0, 22)}`,
    name,
    role: 'player',
    phase: 'lobby',
    member_count: 3,
    game: null,
    created_at: '2026-11-22T05:00:00Z',
    ...fields,
  };
}

/** A table's description with Sam and the members given. */
function detail(table: TableSummary, others: Member[]): TableDetail {
  const base = fixtureSnapshot('lobby', 'referee').table;
  const me: Member = { user_id: sam.id, name: sam.name, color: sam.color, role: table.role, joined_at: '' };
  return { ...base, id: table.id, name: table.name, members: [me, ...others] };
}

function member(name: string, role: Member['role']): Member {
  return { user_id: `usr_${name.padEnd(22, 'y').slice(0, 22)}`, name, color: '#e76742', role, joined_at: '' };
}

function problem(code: string, detailText: string): BxvttProblemError {
  return new BxvttProblemError({
    type: 'about:blank',
    title: 'Conflict',
    status: 409,
    code,
    detail: detailText,
  });
}

function renderMenu(api: FakeApi) {
  setApi(api);
  return render(
    <KitProvider>
      <MemoryRouter initialEntries={['/tables/tbl_somewhere']}>
        <Routes>
          <Route path="/" element={<p>Home page</p>} />
          <Route path="/tables/:tableId" element={<ProfileMenu />} />
        </Routes>
      </MemoryRouter>
    </KitProvider>,
  );
}

const user = () => userEvent.setup();

async function openMenuItem(name: string): Promise<void> {
  await userEvent.click(screen.getByRole('button', { name: 'Sam, your profile' }));
  await userEvent.click(await screen.findByRole('button', { name }));
}

describe('ProfileMenu', () => {
  let api: FakeApi;
  beforeEach(() => {
    resetAppState();
    localStorage.clear();
    localStorage.setItem(STORAGE_KEYS.identity, JSON.stringify({ token: 'bxt_sam', user: sam }));
    api = createFakeApi();
    api.setToken('bxt_sam');
    useIdentity.setState({ status: 'ready', user: sam, token: 'bxt_sam', notice: null, lastName: 'Sam' });
  });

  it('opens the sound and motion settings from the profile, before Sign out', async () => {
    api.listTables.mockResolvedValue({ items: [] });
    renderMenu(api);
    await userEvent.click(screen.getByRole('button', { name: 'Sam, your profile' }));
    const popover = await screen.findByRole('dialog', { name: 'Profile' });
    const buttons = within(popover)
      .getAllByRole('button')
      .map((button) => button.textContent);
    expect(buttons.indexOf('Sound and motion')).toBe(buttons.indexOf('Sign out') - 1);
    await userEvent.click(within(popover).getByRole('button', { name: 'Sound and motion' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sound and motion' });
    expect(within(dialog).getByRole('switch', { name: 'Play sounds' })).not.toBeChecked();
    expect(screen.queryByRole('dialog', { name: 'Profile' })).toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Sam, your profile' })).toHaveFocus();
  });

  describe('sign out', () => {
    it('signs Sam out, forgets the host key, and goes home', async () => {
      api.listTables.mockResolvedValue({ items: [gameSummary()] });
      api.signOut.mockResolvedValue(undefined);
      keepHostKey('sesame');
      renderMenu(api);
      await openMenuItem('Sign out');
      const dialog = await screen.findByRole('alertdialog', { name: 'Sign out of this browser?' });
      expect(within(dialog).getByText('To sign in again, you need a return link.')).toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Sign out' }));
      expect(await screen.findByText('Home page')).toBeInTheDocument();
      expect(api.signOut).toHaveBeenCalledTimes(1);
      expect(useIdentity.getState()).toMatchObject({ status: 'anonymous', notice: null, lastName: null });
      expect(localStorage.getItem(STORAGE_KEYS.identity)).toBeNull();
      expect(readHostKey()).toBeNull();
    });

    it('works from the keyboard', async () => {
      api.listTables.mockResolvedValue({ items: [summary('Moor', {})] });
      renderMenu(api);
      const keys = user();
      await keys.tab();
      await keys.keyboard('{Enter}');
      await screen.findByRole('dialog', { name: 'Profile' });
      screen.getByRole('button', { name: 'Sign out' }).focus();
      await keys.keyboard('{Enter}');
      const dialog = await screen.findByRole('alertdialog', { name: 'Sign out of this browser?' });
      // Focus starts on Cancel, so Enter there keeps Sam signed in.
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
      await keys.keyboard('{Enter}');
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(useIdentity.getState().status).toBe('ready');
      expect(api.signOut).not.toHaveBeenCalled();
    });

    it('copies one return link, and shows it in a field when the browser refuses to copy', async () => {
      api.listTables.mockResolvedValue({ items: [] });
      api.createReturnLink.mockResolvedValue({ secret: SECRET });
      const keys = user();
      const write = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'));
      renderMenu(api);
      await openMenuItem('Sign out');
      const dialog = await screen.findByRole('alertdialog', { name: 'Sign out of this browser?' });
      await keys.click(within(dialog).getByRole('button', { name: 'Copy link' }));
      const field = await within(dialog).findByRole('textbox', { name: 'Return link' });
      expect(field).toHaveValue(`${window.location.origin}/return#${SECRET}`);
      expect(field).toHaveFocus();
      await keys.click(within(dialog).getByRole('button', { name: 'Copy link' }));
      expect(await screen.findAllByText('Return link copied')).not.toHaveLength(0);
      expect(write).toHaveBeenCalledTimes(2);
      expect(api.createReturnLink).toHaveBeenCalledTimes(1);
    });
  });

  describe('the return link', () => {
    it('makes a link, replaces it, and signs out the other browsers', async () => {
      const secrets = ['a', 'b', 'c'].map((letter) => `bxr_${letter.repeat(43)}`);
      for (const secret of secrets) api.createReturnLink.mockResolvedValueOnce({ secret });
      api.turnOffReturnLinks.mockResolvedValue(undefined);
      api.revokeReturnLinks.mockResolvedValue({ signed_out: 1 });
      renderMenu(api);
      await openMenuItem('Return link');
      const dialog = await screen.findByRole('dialog', { name: 'Return link' });
      // Opening the dialog makes no link, because each one can end an older one.
      expect(within(dialog).queryByRole('textbox')).toBeNull();
      expect(api.createReturnLink).not.toHaveBeenCalled();
      const field = () => within(dialog).findByRole('textbox', { name: 'Return link' });
      const holds = (secret: string | undefined) =>
        waitFor(async () => expect(await field()).toHaveValue(`${window.location.origin}/return#${secret}`));
      await userEvent.click(within(dialog).getByRole('button', { name: 'Copy link' }));
      await holds(secrets[0]);
      expect(await field()).toHaveFocus();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Copy link' }));
      expect(api.createReturnLink).toHaveBeenCalledTimes(1);

      await userEvent.click(within(dialog).getByRole('button', { name: 'Replace link' }));
      const replace = await screen.findByRole('alertdialog', { name: 'Replace your return link?' });
      await userEvent.click(within(replace).getByRole('button', { name: 'Replace link' }));
      await holds(secrets[1]);
      expect(api.turnOffReturnLinks).toHaveBeenCalledTimes(1);

      await userEvent.click(within(dialog).getByRole('button', { name: 'Sign out other browsers' }));
      const others = await screen.findByRole('alertdialog', { name: 'Sign out other browsers?' });
      await userEvent.click(within(others).getByRole('button', { name: 'Sign out other browsers' }));
      expect(await screen.findAllByText('1 other browser signed out')).not.toHaveLength(0);
      await holds(secrets[2]);
    });
  });

  describe('delete profile', () => {
    it('names the tables that are deleted and left, then deletes the profile and goes home', async () => {
      const solitaire = summary('Solitaire', { role: 'referee', member_count: 1 });
      const moor = summary('Moor', { phase: 'playing' });
      api.listTables.mockResolvedValue({ items: [solitaire, moor] });
      api.deleteMe.mockResolvedValue(undefined);
      renderMenu(api);
      await openMenuItem('Delete profile');

      const dialog = await screen.findByRole('alertdialog', { name: 'Delete your profile?' });
      expect(within(dialog).getByText(/This deletes Sam and every character you made/)).toBeInTheDocument();
      const deleted = await within(dialog).findByRole('list', { name: 'Tables that are deleted' });
      expect(within(deleted).getByText('Solitaire')).toBeInTheDocument();
      const left = within(dialog).getByRole('list', { name: 'Tables you leave' });
      expect(within(left).getByText('Moor')).toBeInTheDocument();
      expect(within(dialog).getByText(/stays in that game, and the referee controls it/)).toBeInTheDocument();

      await userEvent.click(within(dialog).getByRole('button', { name: 'Delete profile' }));
      expect(await screen.findByText('Home page')).toBeInTheDocument();
      expect(api.deleteMe).toHaveBeenCalledTimes(1);
      expect(useIdentity.getState()).toMatchObject({ status: 'anonymous', notice: null, lastName: null });
    });

    it('tells a person with games what happens to each, and forgets the host key', async () => {
      const alone = gameSummary({ id: 'tbl_1', name: 'The Mill' });
      const shared = gameSummary({ id: 'tbl_2', name: 'The Weir', people: [person('Ana'), person('Sam')] });
      api.listTables.mockResolvedValue({ items: [alone, shared] });
      api.deleteMe.mockResolvedValue(undefined);
      keepHostKey('sesame');
      renderMenu(api);
      await openMenuItem('Delete profile');
      const dialog = await screen.findByRole('alertdialog', { name: 'Delete your profile?' });
      const deleted = await within(dialog).findByRole('list', { name: /^Only you play these games/ });
      expect(within(deleted).getByText('The Mill')).toBeInTheDocument();
      const left = within(dialog).getByRole('list', { name: 'You leave these games:' });
      expect(within(left).getByText('The Weir')).toBeInTheDocument();
      expect(within(dialog).getByText(/takes you out of every game/)).toBeInTheDocument();
      expect(within(dialog).queryByText(/referee/)).toBeNull();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Delete profile' }));
      expect(await screen.findByText('Home page')).toBeInTheDocument();
      expect(readHostKey()).toBeNull();
    });

    it('explains why the only referee of a table with players has to wait, with no delete button', async () => {
      const ford = summary('Ford', { role: 'referee', member_count: 2 });
      api.listTables.mockResolvedValue({ items: [ford] });
      api.getTable.mockResolvedValue(detail(ford, [member('Pip', 'player')]));
      renderMenu(api);
      await openMenuItem('Delete profile');

      const dialog = await screen.findByRole('dialog', { name: "You can't delete your profile yet" });
      const tables = within(dialog).getByRole('list', { name: "Tables where you're the only referee" });
      expect(within(tables).getByText('Ford')).toBeInTheDocument();
      expect(
        within(dialog).getByText(/make another member a referee or delete the table/),
      ).toBeInTheDocument();
      expect(within(dialog).queryByRole('button', { name: 'Delete profile' })).not.toBeInTheDocument();
      await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
      expect(
        screen.queryByRole('dialog', { name: "You can't delete your profile yet" }),
      ).not.toBeInTheDocument();
      expect(api.deleteMe).not.toHaveBeenCalled();
    });

    it('keeps Sam signed in and shows the reason when the server refuses', async () => {
      // A co-referee stepped down after the dialog opened.
      const ford = summary('Ford', { role: 'referee', member_count: 2 });
      api.listTables.mockResolvedValue({ items: [ford] });
      api.getTable.mockResolvedValue(detail(ford, [member('Pip', 'referee')]));
      api.deleteMe.mockRejectedValue(
        problem(
          'last_referee',
          'You are the only referee of Ford. Make another member a referee there first.',
        ),
      );
      renderMenu(api);
      await openMenuItem('Delete profile');
      const dialog = await screen.findByRole('alertdialog', { name: 'Delete your profile?' });
      await within(dialog).findByRole('list', { name: 'Tables you leave' });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Delete profile' }));
      expect(await screen.findAllByText("You can't delete your profile yet")).not.toHaveLength(0);
      expect(screen.getAllByText(/You are the only referee of Ford/)).not.toHaveLength(0);
      expect(useIdentity.getState().status).toBe('ready');
      expect(screen.queryByText('Home page')).not.toBeInTheDocument();
    });
  });
});

it('has its label as the tooltip where the button shows the avatar alone', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(max-width: 480px)',
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  try {
    renderMenu(createFakeApi());
    await user().hover(screen.getByRole('button', { name: 'Sam, your profile' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Profile');
  } finally {
    vi.unstubAllGlobals();
  }
});
