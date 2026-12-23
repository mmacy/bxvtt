import { BxvttProblemError } from '@bxvtt/shared/client';
import type { CommandResult, RosterEntry } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resetMyCharacters, useCombatStage, useStoryHold } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { hasNoLivingCharacter, waitingEntries } from './joinGame';
import { PartyPanel } from './PartyPanel';

beforeEach(() => resetMyCharacters());

/** A roster entry for a character that waits for the referee, owned by the user with `ownerId`. */
function waitingEntry(snapshot: Snapshot, ownerId: string, name = 'Tinks'): RosterEntry {
  const [template] = snapshot.table.roster;
  if (!template) throw new Error('The fixture has no roster.');
  return {
    ...template,
    id: `ros_${name}`,
    character_id: `chr_${name}`,
    owner_user_id: ownerId,
    name,
    class_id: 'elf',
    level: 1,
    member_id: null,
  };
}

/** Ruth's browser, with Sam's elf Tinks waiting. */
function refereeSnapshot(stage: 'town' | 'battle' = 'town'): Snapshot {
  const snapshot = fixtureSnapshot(stage, 'referee');
  const sam = snapshot.table.members.find((m) => m.name === 'Sam');
  if (!sam) throw new Error('The fixture has no Sam.');
  snapshot.table.roster.push(waitingEntry(snapshot, sam.user_id));
  return snapshot;
}

/** Sam's browser, with Sam holding no seat, in town or, with `mode`, in another mode. */
function seatlessPlayer(mode = 'town'): Snapshot {
  const snapshot = fixtureSnapshot('town', 'player');
  const game = snapshot.game;
  if (!game || !snapshot.user) throw new Error('The fixture has no game.');
  game.mode = mode;
  const me = snapshot.user.id;
  game.seats = game.seats.map((seat) => (seat.user_id === me ? { ...seat, user_id: null } : seat));
  return snapshot;
}

function problem(code: string, status: number, detail = 'Server text.'): BxvttProblemError {
  return new BxvttProblemError({ type: 'about:blank', title: code, status, code, detail });
}

function accepted(snapshot: Snapshot): CommandResult {
  if (!snapshot.game) throw new Error('The fixture has no game.');
  return {
    accepted: true,
    rejections: [],
    events: [],
    messages: [],
    game: snapshot.game,
  } as unknown as CommandResult;
}

function refused(snapshot: Snapshot, code: string, params: Record<string, unknown>): CommandResult {
  if (!snapshot.game) throw new Error('The fixture has no game.');
  return {
    accepted: false,
    rejections: [{ code, params }],
    events: [],
    messages: [],
    game: snapshot.game,
  } as unknown as CommandResult;
}

describe('waitingEntries and hasNoLivingCharacter', () => {
  it('lists only an entry whose member_id is null', () => {
    const snapshot = refereeSnapshot();
    expect(waitingEntries(snapshot.table.roster).map((e) => e.name)).toEqual(['Tinks']);
  });

  it('is true with no seat, and with every seated member dead', () => {
    const party = [
      { id: 'character-0001', conditions: ['dead'] },
      { id: 'character-0002', conditions: [] },
    ];
    expect(hasNoLivingCharacter([], party)).toBe(true);
    expect(hasNoLivingCharacter(['character-0001'], party)).toBe(true);
    expect(hasNoLivingCharacter(['character-0001', 'character-0002'], party)).toBe(false);
  });
});

describe('Waiting to join, for a player', () => {
  it('shows nothing to a player with a living character when nobody waits, and the add under the marching order', () => {
    renderWithTable(<PartyPanel />, { snapshot: fixtureSnapshot('town', 'player') });
    expect(screen.queryByText('Waiting to join')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add a character' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Offer a character' })).not.toBeInTheDocument();
  });

  it('offers a character outside town, to a player with a living character too', () => {
    const snapshot = fixtureSnapshot('town', 'player');
    if (snapshot.game) snapshot.game.mode = 'exploring';
    renderWithTable(<PartyPanel />, { snapshot });
    expect(screen.getByRole('button', { name: 'Offer a character' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Add a character' })).not.toBeInTheDocument();
  });

  it('adds a character at once in town, says so to a player with no seat, and focuses the new member', async () => {
    const snapshot = seatlessPlayer();
    const api = createFakeApi();
    api.listCharacters.mockResolvedValue({
      items: [{ id: 'chr_Tinks', name: 'Tinks', class_id: 'elf', level: 1 }],
    } as never);
    const game = snapshot.game;
    if (!game) throw new Error('The fixture has no game.');
    const [first] = game.view.party;
    if (!first) throw new Error('The fixture has no party.');
    const tinks = { ...first, id: 'character-0099', name: 'Tinks', conditions: [] };
    api.addGameMember.mockResolvedValue({
      ...accepted(snapshot),
      events: [{ event_type: 'member_added', character_id: 'character-0099', name: 'Tinks' }],
      game: { ...game, view: { ...game.view, party: [...game.view.party, tinks] } },
    } as unknown as CommandResult);
    const { user, store } = renderWithTable(<PartyPanel />, { snapshot, api });
    expect(screen.getByText('You have no living character in this game.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add a character' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a character' });
    await user.click(await within(dialog).findByRole('radio', { name: /Tinks/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Add to party' }));
    expect(api.addGameMember).toHaveBeenCalledWith(store.getState().tableId, 'chr_Tinks', game.revision);
    expect(api.addToRoster).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a character' })).toBeNull());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Tinks' })).toHaveFocus());
  });

  it("keeps the add dialog open with bxapi's refusal in a banner", async () => {
    const snapshot = seatlessPlayer();
    const api = createFakeApi();
    api.listCharacters.mockResolvedValue({
      items: [{ id: 'chr_Tinks', name: 'Tinks', class_id: 'elf', level: 1 }],
    } as never);
    api.addGameMember.mockResolvedValue(refused(snapshot, 'party.add.under_effects', { name: 'Tinks' }));
    const { user } = renderWithTable(<PartyPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Add a character' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a character' });
    await user.click(await within(dialog).findByRole('radio', { name: /Tinks/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Add to party' }));
    const banner = await within(dialog).findByRole('alert');
    expect(banner).toHaveTextContent("Couldn't add Tinks");
    expect(banner).toHaveTextContent(
      "Tinks is under an active spell or condition and can't join the party until it ends.",
    );
  });

  it('offers a character to a player with no seat outside town, and lists it with Withdraw', async () => {
    const snapshot = seatlessPlayer('exploring');
    const api = createFakeApi();
    api.listCharacters.mockResolvedValue({
      items: [{ id: 'chr_Tinks', name: 'Tinks', class_id: 'elf', level: 1 }],
    } as never);
    const { user, store } = renderWithTable(<PartyPanel />, { snapshot, api });
    expect(
      screen.getByText('You have no living character in this game. Offer one and the referee can add it.'),
    ).toBeInTheDocument();
    api.addToRoster.mockImplementation(() => {
      const table = {
        ...snapshot.table,
        roster: [...snapshot.table.roster, waitingEntry(snapshot, snapshot.user?.id ?? '')],
      };
      return Promise.resolve(table);
    });
    await user.click(screen.getByRole('button', { name: 'Offer a character' }));
    const dialog = await screen.findByRole('dialog', { name: 'Offer a character' });
    expect(within(dialog).getByText('Level 1 Elf')).toBeInTheDocument();
    // A player who has stored characters can still create a new one from the dialog.
    expect(within(dialog).getByRole('button', { name: 'Create a character' })).toBeInTheDocument();
    const offer = within(dialog).getByRole('button', { name: 'Offer' });
    expect(offer).toHaveAttribute('aria-disabled', 'true');
    await user.click(within(dialog).getByRole('radio', { name: /Tinks/ }));
    await user.click(offer);
    expect(api.addToRoster).toHaveBeenCalledWith(store.getState().tableId, 'chr_Tinks');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Offer a character' })).toBeNull());
    expect(await screen.findByRole('button', { name: 'Withdraw Tinks' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add to party for Tinks' })).not.toBeInTheDocument();
  });

  it('says the player has no other characters, and offers to create one', async () => {
    const api = createFakeApi();
    api.listCharacters.mockResolvedValue({ items: [] });
    const { user } = renderWithTable(<PartyPanel />, { snapshot: seatlessPlayer(), api });
    await user.click(screen.getByRole('button', { name: 'Add a character' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a character' });
    expect(await within(dialog).findByText('You have no other characters')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Create a character' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Add to party' })).not.toBeInTheDocument();
  });

  it('hides the whole section after the game ends when nobody waits, and disables the offer', () => {
    const snapshot = seatlessPlayer('game_over');
    renderWithTable(<PartyPanel />, { snapshot });
    // Nobody can add a character to a game that has ended, so the heading goes with the sentence.
    expect(screen.queryByText('Waiting to join')).not.toBeInTheDocument();
    expect(screen.queryByText(/You have no living character/)).not.toBeInTheDocument();
    const offer = screen.getByRole('button', { name: 'Offer a character' });
    expect(offer).toHaveAttribute('aria-disabled', 'true');
    expect(offer).toHaveAccessibleDescription('The game has ended.');
  });

  it('keeps the section after the game ends to list a character already waiting, with the offer disabled', () => {
    const snapshot = seatlessPlayer();
    if (!snapshot.game || !snapshot.user) throw new Error('The fixture has no game.');
    snapshot.game.mode = 'game_over';
    snapshot.table.roster.push(waitingEntry(snapshot, snapshot.user.id));
    renderWithTable(<PartyPanel />, { snapshot });
    expect(screen.getByRole('list', { name: 'Waiting to join' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Offer a character' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it("gives Withdraw to the owner alone, and no button to another player's offer", async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    const ruth = snapshot.table.members.find((m) => m.name === 'Ruth');
    const sam = snapshot.user;
    if (!ruth || !sam) throw new Error('The fixture needs Ruth and Sam.');
    snapshot.table.roster.push(
      waitingEntry(snapshot, sam.id, 'Tinks'),
      waitingEntry(snapshot, ruth.user_id, 'Pip'),
    );
    const api = createFakeApi();
    api.removeFromRoster.mockResolvedValue({ ...snapshot.table, roster: snapshot.table.roster.slice(0, -2) });
    const { user, store } = renderWithTable(<PartyPanel />, { snapshot, api });
    expect(screen.getByText('Pip')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Withdraw Pip' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Withdraw Tinks' }));
    expect(api.removeFromRoster).toHaveBeenCalledWith(store.getState().tableId, 'ros_Tinks');
    await waitFor(() => expect(screen.queryByText('Tinks')).not.toBeInTheDocument());
  });
});

describe('Waiting to join, while a battle plays back', () => {
  afterEach(() => useStoryHold.setState({ hold: null }));

  /** Sam's browser in a battle, then a push that kills every member in Sam's seats. */
  function killSamsMembers(): ReturnType<typeof renderWithTable> {
    const rendered = renderWithTable(<PartyPanel />, { snapshot: fixtureSnapshot('battle', 'player') });
    const game = rendered.store.getState().game;
    if (!game) throw new Error('The fixture has no game.');
    const mine = new Set(
      game.seats.filter((seat) => seat.user_id === rendered.snapshot.user?.id).map((s) => s.member_id),
    );
    // The board on screen has told the start of the battle already.
    const done = rendered.snapshot.feed.entries.at(-1)?.seq ?? 0;
    act(() => useStoryHold.getState().setHold({ plays: () => true, done, partial: null }));
    act(() => useCombatStage.getState().setPlaying(true));
    act(() =>
      rendered.store.getState().receiveGame({
        ...game,
        view: {
          ...game.view,
          party: game.view.party.map((m) => (mine.has(m.id) ? { ...m, conditions: ['dead'] } : m)),
        },
      }),
    );
    return rendered;
  }

  it('says nothing of a player whose last member dies until the round that kills them plays back', () => {
    killSamsMembers();
    expect(screen.queryByText(/You have no living character in this game/)).not.toBeInTheDocument();
    act(() => useCombatStage.getState().setPlaying(false));
    expect(
      screen.getByText('You have no living character in this game. Offer one and the referee can add it.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Offer a character' })).toBeEnabled();
  });

  it('keeps Add to party disabled for the referee until the mode that the board shows allows it', async () => {
    const snapshot = refereeSnapshot('battle');
    const rendered = renderWithTable(<PartyPanel />, { snapshot });
    const game = rendered.store.getState().game;
    if (!game) throw new Error('The fixture has no game.');
    act(() => useCombatStage.getState().setPlaying(true));
    act(() => rendered.store.getState().receiveGame({ ...game, mode: 'exploring' }));
    expect(screen.getByRole('button', { name: 'Add to party for Tinks' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });
});

describe('Waiting to join, for the referee', () => {
  it('lists the waiting character with its owner, and adds it to the party', async () => {
    const snapshot = refereeSnapshot();
    const api = createFakeApi();
    api.addGameMember.mockResolvedValue(accepted(snapshot));
    const { user, store } = renderWithTable(<PartyPanel />, { snapshot, api });
    const row = screen.getByText('Tinks').closest('li');
    if (!row) throw new Error('No row.');
    expect(within(row).getByText('Level 1 Elf')).toBeInTheDocument();
    expect(within(row).getByText('Sam')).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Add to party for Tinks' }));
    expect(api.addGameMember).toHaveBeenCalledWith(
      store.getState().tableId,
      'chr_Tinks',
      snapshot.game?.revision,
    );
    expect(screen.queryByText("Couldn't add Tinks")).not.toBeInTheDocument();
  });

  it('declines the character', async () => {
    const snapshot = refereeSnapshot();
    const api = createFakeApi();
    api.removeFromRoster.mockResolvedValue({ ...snapshot.table, roster: snapshot.table.roster.slice(0, -1) });
    const { user, store } = renderWithTable(<PartyPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Decline Tinks' }));
    expect(api.removeFromRoster).toHaveBeenCalledWith(store.getState().tableId, 'ros_Tinks');
    await waitFor(() => expect(screen.queryByText('Tinks')).not.toBeInTheDocument());
  });

  it("shows bxapi's refusal in a banner above the row, and keeps the row", async () => {
    const snapshot = refereeSnapshot();
    const api = createFakeApi();
    api.addGameMember.mockResolvedValue(refused(snapshot, 'party.add.under_effects', { name: 'Tinks' }));
    const { user } = renderWithTable(<PartyPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Add to party for Tinks' }));
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent("Couldn't add Tinks");
    expect(banner).toHaveTextContent(
      "Tinks is under an active spell or condition and can't join the party until it ends.",
    );
    expect(screen.getByRole('button', { name: 'Add to party for Tinks' })).toBeInTheDocument();
    await user.click(within(banner).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each([
    [
      'party_invalid',
      422,
      "The party is full, so Tinks can't join. A member who died stays in the party until someone removes them.",
    ],
    ['duplicate_character', 409, 'Tinks is already in the party.'],
    ['game_active', 409, 'Tinks is in the party. Retire Tinks first.'],
  ])(
    "shows the server's sentence for the %s refusal, and nothing of its own",
    async (code, status, sentence) => {
      const snapshot = refereeSnapshot();
      const api = createFakeApi();
      api.addGameMember.mockRejectedValue(problem(code, status, sentence));
      const { user } = renderWithTable(<PartyPanel />, { snapshot, api });
      await user.click(screen.getByRole('button', { name: 'Add to party for Tinks' }));
      const banner = await screen.findByRole('alert');
      expect(banner).toHaveTextContent("Couldn't add Tinks");
      expect(banner.textContent).toContain(sentence);
      expect(banner.textContent).not.toMatch(/That didn't work|These characters/);
    },
  );

  it('words a revision conflict, and reads the game again', async () => {
    const snapshot = refereeSnapshot();
    const api = createFakeApi();
    api.addGameMember.mockRejectedValue(problem('revision_conflict', 409));
    api.getGame.mockResolvedValue(snapshot.game as never);
    const { user } = renderWithTable(<PartyPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Add to party for Tinks' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The game changed. Try again.');
    expect(api.getGame).toHaveBeenCalled();
  });

  it('says the character is no longer waiting when its owner withdrew it first', async () => {
    const snapshot = refereeSnapshot();
    const api = createFakeApi();
    api.addGameMember.mockRejectedValue(problem('not_found', 404));
    const { user } = renderWithTable(<PartyPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Add to party for Tinks' }));
    const banner = await screen.findByRole('alert');
    expect(banner).toHaveTextContent('Tinks is no longer waiting.');
    expect(banner.textContent).not.toMatch(/Reload/);
  });

  it("shows the limiter's sentence when an offer or a withdrawal is refused for coming too fast", async () => {
    const snapshot = refereeSnapshot();
    const api = createFakeApi();
    const sentence = 'You are offering and withdrawing characters too quickly. Wait a moment and try again.';
    api.removeFromRoster.mockRejectedValue(problem('rate_limited', 429, sentence));
    const { user } = renderWithTable(<PartyPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Decline Tinks' }));
    expect(await screen.findByText(sentence)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Decline Tinks' })).toBeInTheDocument();
  });

  it('shows a toast, and keeps the row, when a decline fails', async () => {
    const snapshot = refereeSnapshot();
    const api = createFakeApi();
    api.removeFromRoster.mockRejectedValue(problem('game_active', 409, 'Tinks is in the party.'));
    const { user } = renderWithTable(<PartyPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Decline Tinks' }));
    expect(await screen.findByText('Tinks is in the party.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Decline Tinks' })).toBeInTheDocument();
  });

  it('disables Add to party during a battle, with the reason', async () => {
    const snapshot = refereeSnapshot('battle');
    const { user, api } = renderWithTable(<PartyPanel />, { snapshot });
    const add = screen.getByRole('button', { name: 'Add to party for Tinks' });
    expect(add).toHaveAttribute('aria-disabled', 'true');
    expect(add).toHaveAccessibleDescription("You can't add a party member during a battle.");
    // The add under the marching order says the same.
    expect(screen.getByRole('button', { name: 'Add a character' })).toHaveAccessibleDescription(
      "You can't add a party member during a battle.",
    );
    await act(async () => {
      await user.click(add);
    });
    expect(api.addGameMember).not.toHaveBeenCalled();
  });
});

/** A roster entry for a character whose member a referee removed from the game. */
function leftEntry(snapshot: Snapshot, ownerId: string, name = 'Clarence'): RosterEntry {
  return { ...waitingEntry(snapshot, ownerId, name), left_game: true };
}

describe('Left the party', () => {
  it('lists a character that left apart from the ones that wait, for every viewer, with no button for a stranger', () => {
    const snapshot = fixtureSnapshot('town', 'player');
    const ruth = snapshot.table.members.find((m) => m.name === 'Ruth');
    if (!ruth) throw new Error('The fixture needs Ruth.');
    snapshot.table.roster.push(leftEntry(snapshot, ruth.user_id));
    renderWithTable(<PartyPanel />, { snapshot });
    expect(screen.getByRole('heading', { name: 'Left the party' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Waiting to join' })).not.toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Left the party' });
    expect(within(list).getByText('Clarence')).toBeInTheDocument();
    expect(within(list).queryByRole('button')).not.toBeInTheDocument();
  });

  it('gives the referee Add back and Remove, and the entry goes when it is removed', async () => {
    const snapshot = refereeSnapshot();
    const sam = snapshot.table.members.find((m) => m.name === 'Sam');
    if (!sam) throw new Error('The fixture needs Sam.');
    snapshot.table.roster.push(leftEntry(snapshot, sam.user_id));
    const api = createFakeApi();
    api.addGameMember.mockResolvedValue(accepted(snapshot));
    api.removeFromRoster.mockResolvedValue({ ...snapshot.table, roster: snapshot.table.roster.slice(0, -1) });
    const { user, store } = renderWithTable(<PartyPanel />, { snapshot, api });
    const list = screen.getByRole('list', { name: 'Left the party' });
    expect(screen.getByRole('list', { name: 'Waiting to join' })).not.toHaveTextContent('Clarence');
    await user.click(within(list).getByRole('button', { name: 'Add back for Clarence' }));
    expect(api.addGameMember).toHaveBeenCalledWith(
      store.getState().tableId,
      'chr_Clarence',
      snapshot.game?.revision,
    );
    await user.click(within(list).getByRole('button', { name: 'Remove Clarence' }));
    expect(api.removeFromRoster).toHaveBeenCalledWith(store.getState().tableId, 'ros_Clarence');
  });

  it("gives the owner Withdraw, and says nothing of 'no character' when the owner has a row in this list", () => {
    const snapshot = seatlessPlayer('exploring');
    snapshot.table.roster.push(leftEntry(snapshot, snapshot.user?.id ?? ''));
    renderWithTable(<PartyPanel />, { snapshot });
    expect(screen.getByRole('button', { name: 'Withdraw Clarence' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add back for Clarence' })).not.toBeInTheDocument();
    expect(screen.queryByText(/You have no living character in this game/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Offer a character' })).toBeInTheDocument();
  });

  it('gives the owner Add back beside Withdraw in town, which adds the character at once', async () => {
    const snapshot = seatlessPlayer();
    snapshot.table.roster.push(leftEntry(snapshot, snapshot.user?.id ?? ''));
    const api = createFakeApi();
    api.addGameMember.mockResolvedValue(accepted(snapshot));
    const { user, store } = renderWithTable(<PartyPanel />, { snapshot, api });
    const list = screen.getByRole('list', { name: 'Left the party' });
    expect(within(list).getByRole('button', { name: 'Withdraw Clarence' })).toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: 'Add back for Clarence' }));
    expect(api.addGameMember).toHaveBeenCalledWith(
      store.getState().tableId,
      'chr_Clarence',
      snapshot.game?.revision,
    );
  });

  it('says there is no character when only strangers have rows', () => {
    const snapshot = seatlessPlayer();
    const ruth = snapshot.table.members.find((m) => m.name === 'Ruth');
    if (!ruth) throw new Error('The fixture needs Ruth.');
    snapshot.table.roster.push(waitingEntry(snapshot, ruth.user_id, 'Pip'));
    renderWithTable(<PartyPanel />, { snapshot });
    expect(screen.getByText(/You have no living character in this game/)).toBeInTheDocument();
  });

  it('disables Add back in a battle with the reason', () => {
    const snapshot = refereeSnapshot('battle');
    const sam = snapshot.table.members.find((m) => m.name === 'Sam');
    if (!sam) throw new Error('The fixture needs Sam.');
    snapshot.table.roster.length = snapshot.table.roster.length - 1;
    snapshot.table.roster.push(leftEntry(snapshot, sam.user_id));
    renderWithTable(<PartyPanel />, { snapshot });
    const add = screen.getByRole('button', { name: 'Add back for Clarence' });
    expect(add).toHaveAttribute('aria-disabled', 'true');
    expect(add).toHaveAccessibleDescription("You can't add a party member during a battle.");
  });

  it('shows the refusal for Add back in a banner when nothing else waits', async () => {
    const snapshot = fixtureSnapshot('town', 'referee');
    const sam = snapshot.table.members.find((m) => m.name === 'Sam');
    if (!sam) throw new Error('The fixture needs Sam.');
    snapshot.table.roster.push(leftEntry(snapshot, sam.user_id));
    const api = createFakeApi();
    api.addGameMember.mockResolvedValue(refused(snapshot, 'party.add.under_effects', { name: 'Clarence' }));
    const { user } = renderWithTable(<PartyPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Add back for Clarence' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't add Clarence");
  });
});

describe('The add dialog when the list does not load', () => {
  it('says so, and offers Try again', async () => {
    const api = createFakeApi();
    api.listCharacters.mockRejectedValueOnce(problem('server_unavailable', 502));
    api.listCharacters.mockResolvedValue({
      items: [{ id: 'chr_Tinks', name: 'Tinks', class_id: 'elf', level: 1 }],
    } as never);
    const { user } = renderWithTable(<PartyPanel />, { snapshot: seatlessPlayer(), api });
    await user.click(screen.getByRole('button', { name: 'Add a character' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a character' });
    expect(await within(dialog).findByText("Couldn't load your characters")).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Try again' }));
    expect(await within(dialog).findByRole('radio', { name: /Tinks/ })).toBeInTheDocument();
  });
});

describe('Focus after a row goes', () => {
  it('moves to the next row, then the one before it, then the heading', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    const sam = snapshot.user;
    if (!sam) throw new Error('The fixture needs Sam.');
    const entries = ['Tinks', 'Pip', 'Wren'].map((name) => waitingEntry(snapshot, sam.id, name));
    snapshot.table.roster.push(...entries);
    const api = createFakeApi();
    api.removeFromRoster.mockImplementation((_table: string, entryId: string) => {
      const gone = store.getState().table?.roster.filter((entry) => entry.id !== entryId) ?? [];
      return Promise.resolve({ ...snapshot.table, roster: gone });
    });
    const { user, store } = renderWithTable(<PartyPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Withdraw Pip' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Withdraw Wren' })).toHaveFocus());
    await user.click(screen.getByRole('button', { name: 'Withdraw Wren' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Withdraw Tinks' })).toHaveFocus());
    await user.click(screen.getByRole('button', { name: 'Withdraw Tinks' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Marching order' })).toHaveFocus());
  });

  it('moves to the first control of the section after Close', async () => {
    const snapshot = refereeSnapshot();
    const api = createFakeApi();
    api.addGameMember.mockResolvedValue(refused(snapshot, 'party.add.under_effects', { name: 'Tinks' }));
    const { user } = renderWithTable(<PartyPanel />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Add to party for Tinks' }));
    const banner = await screen.findByRole('alert');
    await user.click(within(banner).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add to party for Tinks' })).toHaveFocus());
  });
});

describe('A full party', () => {
  const FULL = 'The party is full.';
  function fill(snapshot: Snapshot): Snapshot {
    if (!snapshot.game) throw new Error('The fixture has no game.');
    // The fixture predates the marching order.
    const { view } = snapshot.game;
    view.marching_order = view.party.map((member) => member.id);
    snapshot.game.max_party_size = view.party.length;
    return snapshot;
  }

  it('stops the referee from adding a character, with the reason, and leaves Decline', () => {
    renderWithTable(<PartyPanel />, { snapshot: fill(refereeSnapshot()) });
    for (const name of ['Add to party for Tinks', /^Add a character/]) {
      const add = screen.getByRole('button', { name });
      expect(add).toHaveAttribute('aria-disabled', 'true');
      expect(add).toHaveAccessibleDescription(FULL);
    }
    expect(screen.getByRole('button', { name: 'Decline Tinks' })).toBeEnabled();
  });

  it('gives the battle as the reason during one', () => {
    renderWithTable(<PartyPanel />, { snapshot: fill(refereeSnapshot('battle')) });
    expect(screen.getByRole('button', { name: 'Add to party for Tinks' })).toHaveAccessibleDescription(
      "You can't add a party member during a battle.",
    );
  });

  it('stops a player from adding a character back in town', () => {
    const snapshot = fill(seatlessPlayer());
    snapshot.table.roster.push(leftEntry(snapshot, snapshot.user?.id ?? ''));
    renderWithTable(<PartyPanel />, { snapshot });
    const add = screen.getByRole('button', { name: 'Add back for Clarence' });
    expect(add).toHaveAttribute('aria-disabled', 'true');
    expect(add).toHaveAccessibleDescription(FULL);
  });

  it('still lets a player offer a character outside town, which adds nobody', () => {
    renderWithTable(<PartyPanel />, { snapshot: fill(seatlessPlayer('exploring')) });
    expect(screen.getByRole('button', { name: 'Offer a character' })).toBeEnabled();
  });
});
