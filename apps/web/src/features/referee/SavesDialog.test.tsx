import { BxvttProblemError } from '@bxvtt/shared/client';
import type { SaveEntry } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useTableUi } from '@/app';
import { fixtureSnapshot, restored } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { saveTitle } from '@/features/saves';
import { exportFileName, saveCountText, SavesDialog } from './SavesDialog';
import { RefereeNotes } from './sections/RefereeNotes';

function saves(sessionId: string, refereeId: string): SaveEntry[] {
  return [
    {
      id: 'sav_named',
      session_id: sessionId,
      label: 'Before the bell pit',
      autosave: false,
      mode: 'exploring',
      clock: { rounds: 4320, turns: 72, days: 0 },
      adventure_name: 'The Drowned Bell',
      created_by: refereeId,
      created_at: new Date(Date.now() - 120_000).toISOString(),
    },
    {
      id: 'sav_auto',
      session_id: sessionId,
      label: 'Autosave: Entered the priory',
      autosave: true,
      mode: 'exploring',
      clock: { rounds: 180, turns: 3, days: 0 },
      adventure_name: 'The Drowned Bell',
      created_by: null,
      created_at: new Date(Date.now() - 3_600_000).toISOString(),
    },
  ];
}

describe('saveTitle and exportFileName', () => {
  it('drops the autosave prefix and names the file after the save', () => {
    const [named, auto] = saves('ses', 'usr');
    if (!named || !auto) throw new Error('missing fixture');
    expect(saveTitle(auto)).toBe('Entered the priory');
    expect(exportFileName(named)).toBe('before-the-bell-pit.bxsave.json');
    expect(saveCountText(2, 2)).toBe('2 autosaves');
    expect(saveCountText(5, 1)).toBe('5 saves (1 autosave)');
    expect(saveCountText(5, 2)).toBe('5 saves (2 autosaves)');
  });
});

describe('SavesDialog', () => {
  it('lists saves newest first, marks autosaves, and offers a player no restore', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const referee = snapshot.table.members.find((m) => m.role === 'referee');
    const api = createFakeApi();
    api.listSaves.mockResolvedValue({
      items: saves(snapshot.game?.session_id ?? '', referee?.user_id ?? ''),
    });
    renderWithTable(<SavesDialog open onOpenChange={() => {}} />, { snapshot, api });
    const list = await screen.findByRole('list', { name: 'Saved games' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Before the bell pit');
    expect(rows[1]).toHaveTextContent('Entered the priory');
    expect(within(rows[1] as HTMLElement).getByText('Autosave')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Restore/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Delete/ })).not.toBeInTheDocument();
    expect(screen.getByText('The game keeps its 10 newest autosaves.')).toBeInTheDocument();
  });

  it('reads a save made before the start hour as elapsed time, and a newer one as the time of day', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const api = createFakeApi();
    const [named, auto] = saves(snapshot.game?.session_id ?? '', '');
    if (!named || !auto) throw new Error('missing fixture');
    api.listSaves.mockResolvedValue({ items: [{ ...named, start_hour: 8 }, auto] });
    renderWithTable(<SavesDialog open onOpenChange={() => {}} />, { snapshot, api });
    const list = await screen.findByRole('list', { name: 'Saved games' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent('Day 1, 20:00');
    // Stored before the server recorded a start hour: no field, so the elapsed time, as before.
    expect(rows[1]).toHaveTextContent('30 minutes in');
  });

  it('makes a named save', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const api = createFakeApi();
    api.listSaves.mockResolvedValue({ items: [] });
    const [named] = saves(snapshot.game?.session_id ?? '', snapshot.user.id);
    if (!named) throw new Error('missing fixture');
    api.createSave.mockResolvedValue({ ...named, label: 'At the font' });
    const { user, store } = renderWithTable(<SavesDialog open onOpenChange={() => {}} />, { snapshot, api });
    await user.type(await screen.findByRole('textbox', { name: /Save label/ }), 'At the font');
    await user.click(screen.getByRole('button', { name: 'Save game' }));
    await waitFor(() => expect(api.createSave).toHaveBeenCalledWith(store.getState().tableId, 'At the font'));
    expect(await screen.findByText('At the font')).toBeInTheDocument();
  });

  it('saves the current game first, then restores, when a referee confirms', async () => {
    const snapshot = fixtureSnapshot('exploring', 'referee');
    const api = createFakeApi();
    const list = saves(snapshot.game?.session_id ?? '', snapshot.user.id);
    api.listSaves.mockResolvedValue({ items: list });
    api.createSave.mockResolvedValue({ ...(list[0] as SaveEntry), id: 'sav_before' });
    api.restoreSave.mockResolvedValue(snapshot.game as never);
    const { user, store } = renderWithTable(<SavesDialog open onOpenChange={() => {}} />, { snapshot, api });
    expect(await screen.findByRole('button', { name: 'Restore Entered the priory' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Restore Before the bell pit' }));
    const confirm = await screen.findByRole('alertdialog', { name: /Restore “Before the bell pit”/ });
    expect(within(confirm).getByRole('checkbox', { name: /Save current game first/ })).toBeChecked();
    await user.click(within(confirm).getByRole('button', { name: 'Restore' }));
    const tableId = store.getState().tableId;
    await waitFor(() => expect(api.restoreSave).toHaveBeenCalledWith(tableId, 'sav_named'));
    expect(api.createSave).toHaveBeenCalledWith(tableId, 'Before a restore');
  });
});

describe('SavesDialog when another save is restored', () => {
  it('asks again whether to save the game first, and drops the name for the last game', async () => {
    const snapshot = fixtureSnapshot('exploring', 'referee');
    const { game } = snapshot;
    if (game === null) throw new Error('missing fixture');
    const api = createFakeApi();
    api.listSaves.mockResolvedValue({ items: saves(game.session_id, snapshot.user.id) });
    const { user, store } = renderWithTable(<SavesDialog open onOpenChange={() => {}} />, { snapshot, api });
    const name = await screen.findByRole('textbox', { name: /Save label/ });
    await user.type(name, 'At the font');
    const ask = async () => {
      await user.click(screen.getByRole('button', { name: 'Restore Before the bell pit' }));
      const question = await screen.findByRole('alertdialog');
      return within(question).getByRole('checkbox', { name: /Save current game first/ });
    };
    const box = await ask();
    await user.click(box);
    expect(box).not.toBeChecked();
    act(() => store.setState({ game: restored(game) }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    // The list stays, and only what was chosen in it is gone.
    expect(name).toHaveValue('');
    expect(await ask()).toBeChecked();
  });
});

describe('a save the game service refuses', () => {
  it('shows a banner above the list with the full message, and no toast', async () => {
    const snapshot = fixtureSnapshot('exploring', 'referee');
    const api = createFakeApi();
    api.listSaves.mockResolvedValue({ items: saves(snapshot.game?.session_id ?? '', snapshot.user.id) });
    const sentence =
      "The game service can't load this save. Restore another, or ask the server host to update the game service.";
    const engine = 'save document failed validation: party.0.hp';
    api.restoreSave.mockRejectedValue(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Unprocessable Content',
        status: 422,
        code: 'content_invalid',
        detail: sentence,
        engine_detail: engine,
      }),
    );
    const { user } = renderWithTable(<SavesDialog open onOpenChange={() => {}} />, { snapshot, api });
    await user.click(await screen.findByRole('button', { name: 'Restore Before the bell pit' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('checkbox', { name: /Save current game first/ }));
    await user.click(within(confirm).getByRole('button', { name: 'Restore' }));
    const banner = (await screen.findByText(sentence)).closest('[role="alert"]');
    if (!(banner instanceof HTMLElement)) throw new Error('No banner holds the sentence.');
    expect(within(banner).getByText("Couldn't restore the save")).toBeInTheDocument();
    expect(banner).not.toHaveTextContent(engine);
    await user.click(within(banner).getByRole('button', { name: 'Full message' }));
    expect(banner).toHaveTextContent(engine);
    // The banner is the only place the sentence appears, so no toast repeats it.
    expect(screen.getAllByText(sentence)).toHaveLength(1);
    expect(banner.compareDocumentPosition(screen.getByRole('list', { name: 'Saved games' }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
});

describe('SavesDialog in the lobby', () => {
  it('marks no save as from an earlier game, and opens the table settings at the autosave switch', async () => {
    const snapshot = fixtureSnapshot('lobby', 'referee');
    const api = createFakeApi();
    api.listSaves.mockResolvedValue({ items: saves('ses_old', snapshot.user.id) });
    const { user } = renderWithTable(<SavesDialog open onOpenChange={() => {}} />, { snapshot, api });
    await screen.findByRole('list', { name: 'Saved games' });
    expect(screen.queryByText('Earlier game')).not.toBeInTheDocument();
    useTableUi.getState().setSettingsTab('play');
    await user.click(screen.getByRole('button', { name: 'Table settings' }));
    expect(useTableUi.getState()).toMatchObject({ settingsOpen: true, settingsTab: 'table' });
  });
});

describe('RefereeNotes', () => {
  it('saves after typing, and offers a choice when another referee saved first', async () => {
    const snapshot = fixtureSnapshot('exploring', 'referee');
    const api = createFakeApi();
    const other = snapshot.table.members.find((m) => m.user_id !== snapshot.user.id);
    api.updateNotes.mockImplementation((_t, kind, text, version) =>
      Promise.resolve({
        kind,
        text,
        version: version + 1,
        updated_by: snapshot.user.id,
        updated_at: new Date().toISOString(),
      }),
    );
    const { user, store } = renderWithTable(<RefereeNotes />, { snapshot, api });
    const box = screen.getByRole('textbox', { name: 'Private notes' });
    await user.type(box, 'Ippa');
    await waitFor(
      () => expect(api.updateNotes).toHaveBeenCalledWith(store.getState().tableId, 'referee', 'Ippa', 0),
      {
        timeout: 3000,
      },
    );
    act(() =>
      store.getState().receiveNotes({
        kind: 'referee',
        text: 'Ippa',
        version: 1,
        updated_by: snapshot.user.id,
        updated_at: null,
      }),
    );

    await user.type(box, ' wants the goblins gone');
    act(() =>
      store.getState().receiveNotes({
        kind: 'referee',
        text: 'Ippa\nTheir line.',
        version: 2,
        updated_by: other?.user_id ?? null,
        updated_at: new Date().toISOString(),
      }),
    );
    expect(await screen.findByText(/updated these notes while you were editing/)).toBeInTheDocument();
    expect(box).toHaveValue('Ippa wants the goblins gone');
    await user.click(screen.getByRole('button', { name: 'Keep mine' }));
    await waitFor(() =>
      expect(api.updateNotes).toHaveBeenLastCalledWith(
        expect.any(String),
        'referee',
        'Ippa wants the goblins gone',
        2,
      ),
    );
  });
});
