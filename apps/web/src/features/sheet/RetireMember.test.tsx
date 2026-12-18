import { BxvttProblemError } from '@bxvtt/shared/client';
import type { CommandResult } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useTableUi } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { CharacterSheet } from './CharacterSheet';
import { PartyPanel } from './PartyPanel';
import { removalUnavailable } from './RetireMember';

afterEach(() => useTableUi.getState().reset());

/** A fixture in a mode, with the named members dead. Sam plays Brenna and Wren, and Ruth plays Osric and Tamsin. */
function scene(role: 'player' | 'referee', mode = 'town', dead: string[] = []): Snapshot {
  const snapshot = fixtureSnapshot('town', role);
  const game = snapshot.game;
  if (!game) throw new Error('The fixture has no game.');
  game.mode = mode;
  game.view.party = game.view.party.map((member) =>
    dead.includes(member.name) ? { ...member, current_hp: 0, conditions: ['dead'] } : member,
  );
  return snapshot;
}

const idOf = (snapshot: Snapshot, name: string) =>
  snapshot.game?.view.party.find((member) => member.name === name)?.id ?? '';

/** The sheet the table shell would show, opened and closed through the shell's state. */
function SheetFromUi() {
  const memberId = useTableUi((s) => s.sheetMemberId);
  const close = useTableUi((s) => s.closeCharacterSheet);
  return <CharacterSheet memberId={memberId} onClose={close} />;
}

/** Opens a member's sheet, with the party panel beside it so focus has somewhere to go. */
function openSheet(snapshot: Snapshot, name: string, api = createFakeApi()) {
  const rendered = renderWithTable(
    <>
      <PartyPanel />
      <SheetFromUi />
    </>,
    { snapshot, api },
  );
  act(() => useTableUi.getState().openCharacterSheet(idOf(snapshot, name)));
  return rendered;
}

/** bxapi's answer to a removal: accepted without the member, or refused with the game unchanged. */
function result(snapshot: Snapshot, accepted: boolean, memberId: string): CommandResult {
  const game = snapshot.game;
  if (!game) throw new Error('The fixture has no game.');
  return {
    accepted,
    rejections: accepted ? [] : [{ code: 'party.remove.last_standing', params: { character: memberId } }],
    events: [],
    messages: [],
    game: accepted
      ? { ...game, view: { ...game.view, party: game.view.party.filter((member) => member.id !== memberId) } }
      : game,
  } as unknown as CommandResult;
}

describe('removalUnavailable', () => {
  it('lets a player retire only in town and remove the dead while exploring, and a referee do both there', () => {
    expect(removalUnavailable(false, false, 'town')).toBeUndefined();
    expect(removalUnavailable(false, false, 'exploring')).toBe('You can retire a character only in town.');
    expect(removalUnavailable(false, true, 'exploring')).toBeUndefined();
    expect(removalUnavailable(false, true, 'battle')).toBe(
      "You can't remove a party member during a battle.",
    );
    expect(removalUnavailable(true, false, 'exploring')).toBeUndefined();
    expect(removalUnavailable(true, false, 'encounter')).toBe(
      "You can't remove a party member during an encounter.",
    );
    expect(removalUnavailable(true, true, 'tactical')).toBe(
      "You can't remove a party member during a battle on the grid.",
    );
  });
});

describe('Retire on the character sheet', () => {
  it("shows to the member's player and not to another player", () => {
    const player = scene('player');
    const { unmount } = openSheet(player, 'Osric');
    expect(screen.queryByRole('button', { name: 'Retire' })).not.toBeInTheDocument();
    unmount();
    openSheet(player, 'Brenna');
    expect(screen.getByRole('button', { name: 'Retire' })).toBeEnabled();
  });

  it('shows to a referee for any member, and says Remove from party for a dead one', () => {
    openSheet(scene('referee', 'exploring', ['Brenna']), 'Brenna');
    expect(screen.getByRole('button', { name: 'Remove from party' })).toBeEnabled();
  });

  it('is disabled with the reason for a player outside town', () => {
    openSheet(scene('player', 'exploring'), 'Brenna');
    expect(screen.getByRole('button', { name: 'Retire' })).toHaveAccessibleDescription(
      'You can retire a character only in town.',
    );
  });

  it('retires a living member, who keeps their belongings by default, and closes the sheet', async () => {
    const snapshot = scene('player');
    const api = createFakeApi();
    api.removeGameMember.mockResolvedValue(result(snapshot, true, idOf(snapshot, 'Brenna')));
    const { user, store } = openSheet(snapshot, 'Brenna', api);
    await user.click(screen.getByRole('button', { name: 'Retire' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Retire Brenna?' });
    expect(dialog).toHaveAccessibleDescription(
      'Brenna leaves the party. If Brenna joins again later, they return as you first created them.',
    );
    expect(within(dialog).getByRole('combobox', { name: "Give Brenna's belongings to" })).toHaveTextContent(
      'No one',
    );
    expect(within(dialog).getByText('Brenna takes everything they carry.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Retire Brenna' }));
    expect(api.removeGameMember).toHaveBeenCalledWith(
      store.getState().tableId,
      idOf(snapshot, 'Brenna'),
      null,
      snapshot.game?.revision,
    );
    await waitFor(() => expect(useTableUi.getState().sheetMemberId).toBeNull());
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Marching order' })).toHaveFocus());
  });

  it("gives a dead member's belongings to the first living member, and says what the temple can do", async () => {
    const snapshot = scene('player', 'town', ['Brenna']);
    const game = snapshot.game;
    if (!game) throw new Error('No game.');
    game.view.town_healing_rejections = { [idOf(snapshot, 'Brenna')]: { raise_dead: [] } };
    const { user } = openSheet(snapshot, 'Brenna');
    await user.click(screen.getByRole('button', { name: 'Remove from party' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove Brenna from the party?' });
    expect(dialog).toHaveAccessibleDescription('Brenna leaves the party for good.');
    expect(within(dialog).getByText('The temple can raise Brenna from the dead.')).toBeInTheDocument();
    expect(within(dialog).getByRole('combobox')).toHaveTextContent('Wren');
    expect(within(dialog).getByText('Wren takes everything Brenna carries.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Remove Brenna' })).toBeInTheDocument();
  });

  it("keeps the dialog and the sheet open with bxapi's refusal in a banner", async () => {
    const snapshot = scene('player', 'exploring', ['Brenna']);
    const api = createFakeApi();
    api.removeGameMember.mockResolvedValue(result(snapshot, false, idOf(snapshot, 'Brenna')));
    const { user } = openSheet(snapshot, 'Brenna', api);
    await user.click(screen.getByRole('button', { name: 'Remove from party' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove Brenna from the party?' });
    await user.click(within(dialog).getByRole('button', { name: 'Remove Brenna' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent("Couldn't remove Brenna");
    expect(screen.getByRole('alertdialog', { name: 'Remove Brenna from the party?' })).toBeInTheDocument();
    expect(useTableUi.getState().sheetMemberId).toBe(idOf(snapshot, 'Brenna'));
  });

  it("shows the server's sentence when it refuses a player", async () => {
    const snapshot = scene('player');
    const api = createFakeApi();
    const sentence = 'You can retire a character only in town.';
    api.removeGameMember.mockRejectedValue(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Forbidden',
        status: 403,
        code: 'forbidden',
        detail: sentence,
      }),
    );
    const { user } = openSheet(snapshot, 'Brenna', api);
    await user.click(screen.getByRole('button', { name: 'Retire' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Retire Brenna?' });
    await user.click(within(dialog).getByRole('button', { name: 'Retire Brenna' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(sentence);
  });
});
