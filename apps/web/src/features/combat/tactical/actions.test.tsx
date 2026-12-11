import type { TacticalMagicOption } from '@bxvtt/shared/bxapi';
import type { CommandResult, GameState, TacticalAreaResult } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable, type FakeApi } from '@/app/testing/renderWithTable';
import { ActionBar } from '@/ui';
import { BattleTab } from './BattleTab';
import { ConfirmHost } from './ConfirmHost';
import { usePickState, resetPickState } from './pick';
import { PickKeys } from './PickKeys';
import { resetTacticalUi, useTacticalUi } from './state';
import { TacticalActions } from './TacticalActions';

function accepted(game: GameState): CommandResult {
  return {
    accepted: true,
    rejections: [],
    events: [],
    messages: [],
    mode: game.mode,
    ended: false,
    revision: game.revision,
    game,
  };
}

function option(patch: Partial<TacticalMagicOption>): TacticalMagicOption {
  return {
    action: 'cast',
    spell_id: null,
    spell_mode: null,
    reversed: false,
    item_id: null,
    accepted_untargeted: false,
    targets: [],
    aim: null,
    rejection: null,
    ...patch,
  } as TacticalMagicOption;
}

const BRENNA = 'character-0001';

/** Brenna's turn with the given preview fields, on the fixture's first round. */
function turnOf(patch: Record<string, unknown>, edit?: (snapshot: Snapshot) => void) {
  const api = createFakeApi();
  const snapshot: Snapshot = fixtureSnapshot('tactical-round', 'player');
  const turn = snapshot.tactical?.turns[BRENNA];
  if (!turn) throw new Error('The fixture has no turn for Brenna.');
  Object.assign(turn, { magic: [], ...patch });
  edit?.(snapshot);
  api.sendCommand.mockResolvedValue(accepted(snapshot.game as GameState));
  useTacticalUi.setState({ selected: BRENNA });
  const view = renderWithTable(
    <>
      <BattleTab />
      <ConfirmHost />
      <PickKeys />
      <ActionBar aria-label="Party actions">
        <TacticalActions />
      </ActionBar>
    </>,
    { snapshot, api },
  );
  return { ...view, api, snapshot };
}

const area = (patch: Partial<TacticalAreaResult> = {}): TacticalAreaResult => ({
  revision: 1,
  rejections: [],
  squares: [[16, 20]],
  affected: ['monster-0001'],
  unavailable: false,
  ...patch,
});

const off = (element: HTMLElement) =>
  element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true';

/** Answers the confirmation that waits, with its confirm button. */
async function confirmNext(
  user: ReturnType<typeof renderWithTable>['user'],
  name: RegExp | string,
): Promise<void> {
  const dialog = await screen.findByRole('alertdialog', { name });
  const buttons = within(dialog).getAllByRole('button');
  await user.click(buttons[buttons.length - 1] as HTMLElement);
}

function sent(api: FakeApi, at = 0) {
  return api.sendCommand.mock.calls[at]?.[1];
}

beforeEach(() => {
  resetTacticalUi();
  resetPickState();
});

describe('a confirmation that leads to another', () => {
  it('sends the action once both are confirmed, because closing the first does not clear the second', async () => {
    const { user, api } = turnOf({
      magic: [option({ action: 'turn_undead', accepted_untargeted: true })],
    });
    await user.click(screen.getByRole('button', { name: 'Turn undead' }));
    await confirmNext(user, 'Turn undead?');
    await confirmNext(user, /^End the .* phases?\?$/);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(sent(api)).toMatchObject({
      command_type: 'take_tactical_action',
      action: { character_id: BRENNA, action: 'turn_undead' },
    });
  });

  it('sends nothing when the second is cancelled', async () => {
    const { user, api } = turnOf({
      magic: [option({ action: 'turn_undead', accepted_untargeted: true })],
    });
    await user.click(screen.getByRole('button', { name: 'Turn undead' }));
    await confirmNext(user, 'Turn undead?');
    const second = await screen.findByRole('alertdialog', { name: /^End the .* phases?\?$/ });
    await user.click(within(second).getByRole('button', { name: 'Cancel' }));
    expect(api.sendCommand).not.toHaveBeenCalled();
    await waitFor(() => expect(usePickState.getState().confirmation).toBeNull());
  });
});

describe('a spell that needs several targets', () => {
  const missile = option({
    spell_id: 'magic_missile',
    rejection: { code: 'magic.cast.target_count', params: { expected: 2 } },
  } as Partial<TacticalMagicOption>);

  async function start() {
    const view = turnOf({ magic: [missile] });
    view.api.previewTacticalArea.mockResolvedValue(area({ affected: ['monster-0001', 'monster-0002'] }));
    await view.user.click(screen.getByRole('button', { name: /^Cast / }));
    await confirmNext(view.user, /^End the .* phases?\?$/);
    return view;
  }

  it('offers every monster in the battle, since bxapi lists none, and sends the chosen ones', async () => {
    const { user, api } = await start();
    expect(screen.getByRole('region', { name: /^Choose 2 targets for/ })).toBeInTheDocument();
    expect(usePickState.getState().pick?.candidates).toEqual(['monster-0001', 'monster-0002']);
    act(() => usePickState.getState().setPicks(['monster-0001', 'monster-0002']));
    const cast = await screen.findByRole('button', { name: /^Cast/ });
    await waitFor(() => expect(off(cast)).toBe(false));
    await user.click(cast);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(sent(api)).toMatchObject({
      command_type: 'take_tactical_action',
      action: {
        character_id: BRENNA,
        action: 'cast',
        spell_id: 'magic_missile',
        targets: ['monster-0001', 'monster-0002'],
      },
    });
  });

  it('ends the pick when a newer state no longer offers the spell', async () => {
    const { store, snapshot } = await start();
    expect(usePickState.getState().pick).not.toBeNull();
    const tactical = snapshot.tactical;
    if (!tactical) throw new Error('The fixture has no tactical state.');
    act(() =>
      store.getState().receiveTactical({
        ...tactical,
        revision: tactical.revision + 1,
        turns: { ...tactical.turns, [BRENNA]: { ...tactical.turns[BRENNA], magic: [] } },
      } as never),
    );
    await waitFor(() => expect(usePickState.getState().pick).toBeNull());
  });
});

describe('an area aimed on the board', () => {
  const bolt = option({ spell_id: 'lightning_bolt', aim: { kind: 'line', range_feet: 60 } });

  async function start(answer: Promise<TacticalAreaResult> | (() => Promise<TacticalAreaResult>)) {
    const view = turnOf({ magic: [bolt] });
    view.api.previewTacticalArea.mockImplementation(() => (typeof answer === 'function' ? answer() : answer));
    await view.user.click(screen.getByRole('button', { name: /^Cast / }));
    await confirmNext(view.user, /^End the .* phases?\?$/);
    return view;
  }

  it('keeps Cast off until the answer for this aim is in, then sends the line from its start toward the aim', async () => {
    let resolve: (result: TacticalAreaResult) => void = () => undefined;
    const pending = new Promise<TacticalAreaResult>((done) => (resolve = done));
    const { user, api } = await start(pending);
    act(() => {
      usePickState.getState().setStart([16, 22]);
      usePickState.getState().setAim([16, 20]);
    });
    const cast = screen.getByRole('button', { name: /^Cast/ });
    await waitFor(() => expect(api.previewTacticalArea).toHaveBeenCalled());
    expect(off(cast)).toBe(true);
    await user.click(cast);
    expect(api.sendCommand).not.toHaveBeenCalled();
    resolve(area());
    await waitFor(() => expect(off(screen.getByRole('button', { name: /^Cast/ }))).toBe(false));
    await user.click(screen.getByRole('button', { name: /^Cast/ }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(sent(api)).toMatchObject({
      action: { action: 'cast', spell_id: 'lightning_bolt', aim: [16, 22], toward: [16, 20] },
    });
  });

  it('asks again when the state changes under the aim, and drops the old catch', async () => {
    const answers = [area({ affected: ['monster-0001'] }), area({ affected: [] })];
    const { api, store, snapshot } = await start(() => Promise.resolve(answers.shift() ?? area()));
    act(() => {
      usePickState.getState().setStart([16, 22]);
      usePickState.getState().setAim([16, 20]);
    });
    await screen.findByText(/^Catches .*\.$/);
    expect(api.previewTacticalArea).toHaveBeenCalledTimes(1);
    const tactical = snapshot.tactical;
    if (!tactical) throw new Error('The fixture has no tactical state.');
    act(() => store.getState().receiveTactical({ ...tactical, revision: tactical.revision + 1 } as never));
    await screen.findByText('Catches no one.');
    expect(api.previewTacticalArea).toHaveBeenCalledTimes(2);
  });

  it("says the choices didn't load, and keeps Cast off, when the preview fails", async () => {
    const { api } = await start(() => Promise.reject(new Error('down')));
    act(() => {
      usePickState.getState().setStart([16, 22]);
      usePickState.getState().setAim([16, 20]);
    });
    await screen.findByText("This turn's choices didn't load. Trying again.");
    expect(off(screen.getByRole('button', { name: /^Cast/ }))).toBe(true);
    expect(api.sendCommand).not.toHaveBeenCalled();
  });
});

describe('the other actions', () => {
  it('wakes a sleeper', async () => {
    const { user, api } = turnOf({
      magic: [option({ action: 'wake', targets: ['character-0002'] })],
    });
    await user.click(screen.getByRole('button', { name: 'Wake Wren' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(sent(api)).toMatchObject({
      action: { character_id: BRENNA, action: 'wake', targets: ['character-0002'] },
    });
  });

  it('gives an item to a member', async () => {
    const { user, api } = turnOf({
      magic: [option({ action: 'give_item', item_id: 'torch', targets: ['character-0002'] })],
    });
    await user.click(screen.getByRole('button', { name: /^Give an item/ }));
    await user.click(await screen.findByRole('menuitem', { name: /to Wren$/ }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(sent(api)).toMatchObject({
      action: { character_id: BRENNA, action: 'give_item', item_id: 'torch', targets: ['character-0002'] },
    });
  });

  it('strikes a body with the weapon the preview lists', async () => {
    const { user, api } = turnOf({
      body_attacks: [{ target_id: 'monster-0001', kind: 'melee', weapon_id: 'sword', ammunition_id: null }],
    });
    await user.click(screen.getByRole('button', { name: /^Strike a body/ }));
    await user.click(await screen.findByRole('menuitem'));
    await confirmNext(user, /^End the .* phases?\?$/);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(sent(api)).toMatchObject({
      action: { character_id: BRENNA, action: 'attack', targets: ['monster-0001'], weapon_id: 'sword' },
    });
  });

  it('back-stabs when the attack the preview lists is a back-stab', async () => {
    const { user, api } = turnOf({
      attacks: [{ target_id: 'monster-0001', kind: 'melee', weapon_id: 'dagger', back_stab: 'x2' }],
    });
    await user.click(screen.getByRole('button', { name: /^Back-stab / }));
    await confirmNext(user, /^End the .* phases?\?$/);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(sent(api)).toMatchObject({
      action: { action: 'attack', targets: ['monster-0001'], weapon_id: 'dagger', back_stab: true },
    });
  });

  it('sends a scroll read with the scroll and the spell', async () => {
    const { user, api } = turnOf({
      magic: [
        option({
          action: 'use_item',
          spell_id: 'sleep',
          item_id: 'spell_scroll_1',
          accepted_untargeted: true,
        }),
      ],
    });
    await user.click(screen.getByRole('button', { name: /^Read / }));
    await confirmNext(user, /^End the .* phases?\?$/);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(sent(api)).toMatchObject({
      action: { character_id: BRENNA, action: 'use_item', spell_id: 'sleep', item_id: 'spell_scroll_1' },
    });
  });

  it('drinks a potion, and gives one to another member to drink', async () => {
    const potion = option({
      action: 'use_item',
      item_id: 'magic-item-0002',
      accepted_untargeted: true,
      targets: ['character-0002'],
    });
    const { user, api } = turnOf({ magic: [potion] }, (snapshot) => {
      const brenna = snapshot.game?.view.party.find((member) => member.id === BRENNA);
      (brenna?.inventory.items as unknown[]).push({
        instance_type: 'magic_item',
        instance_id: 'magic-item-0002',
        template_id: 'potion_of_healing',
        name: 'potion of healing',
        quantity: 1,
      });
    });
    await user.click(screen.getByRole('button', { name: /^Give .* to drink/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Wren' }));
    await confirmNext(user, /^End the .* phases?\?$/);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(sent(api)).toMatchObject({
      action: { action: 'use_item', item_id: 'magic-item-0002', targets: ['character-0002'] },
    });
  });

  it('shows the spell disrupted badge and offers no cast', () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    const view = snapshot.game?.view.encounter?.tactical;
    if (!view) throw new Error('The fixture has no battle on the grid.');
    view.disrupted = [BRENNA];
    useTacticalUi.setState({ selected: BRENNA });
    renderWithTable(<BattleTab />, { snapshot });
    expect(
      within(screen.getByRole('region', { name: "Brenna's turn" })).getByText('Spell disrupted'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Cast / })).not.toBeInTheDocument();
  });
});

describe('choices older than the game', () => {
  it('waits on every new button, with no reason text and no move hint', () => {
    const { snapshot } = (() => {
      const snapshot: Snapshot = fixtureSnapshot('tactical-round', 'player');
      const turn = snapshot.tactical?.turns[BRENNA];
      if (!turn || !snapshot.tactical || !snapshot.game) throw new Error('The fixture has no turn.');
      Object.assign(turn, {
        magic: [
          option({ action: 'turn_undead', accepted_untargeted: true }),
          option({ action: 'wake', targets: ['character-0002'] }),
        ],
        can_hide: true,
      });
      snapshot.tactical.revision = snapshot.game.revision - 1;
      return { snapshot };
    })();
    useTacticalUi.setState({ selected: BRENNA });
    renderWithTable(<BattleTab />, { snapshot });
    for (const name of ['Turn undead', 'Wake Wren', 'Hide in shadows'])
      expect(off(screen.getByRole('button', { name }))).toBe(true);
    expect(screen.queryByText(/highlighted square/)).not.toBeInTheDocument();
  });
});
