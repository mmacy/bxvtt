import type { TacticalMagicOption } from '@bxvtt/shared/bxapi';
import type { CommandResult, GameState, TacticalAreaResult } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable, type FakeApi } from '@/app/testing/renderWithTable';
import { ActionBar } from '@/ui';
import { endsTurn } from './actions';
import { BattleTab } from './BattleTab';
import { ConfirmHost, NEW_WORDS_MS } from './ConfirmHost';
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
    puts_away: [],
    ...patch,
  } as TacticalMagicOption;
}

const BRENNA = 'character-0001';

/** Brenna's turn with the given preview fields, on the fixture's first round. */
function turnOf(
  patch: Record<string, unknown>,
  edit?: (snapshot: Snapshot) => void,
  api: FakeApi = createFakeApi(),
) {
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

/** Waits until a dialog answers for the words that took the place of others. */
const readNewWords = () => act(() => new Promise((resolve) => setTimeout(resolve, NEW_WORDS_MS + 20)));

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
    await screen.findByRole('alertdialog', { name: /^End the .* phases?\?$/ });
    await readNewWords();
    await confirmNext(user, /^End the .* phases?\?$/);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(sent(api)).toMatchObject({
      command_type: 'take_tactical_action',
      action: { character_id: BRENNA, action: 'turn_undead' },
    });
  });

  it('leaves the second unanswered by the second click of a double click', async () => {
    const { user, api } = turnOf({
      magic: [option({ action: 'turn_undead', accepted_untargeted: true })],
    });
    await user.click(screen.getByRole('button', { name: 'Turn undead' }));
    const first = await screen.findByRole('alertdialog', { name: 'Turn undead?' });
    await user.dblClick(within(first).getByRole('button', { name: 'Turn undead' }));
    expect(await screen.findByRole('alertdialog', { name: /^End the .* phases?\?$/ })).toBeInTheDocument();
    expect(api.sendCommand).not.toHaveBeenCalled();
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

describe('a launcher in hand', () => {
  it('says when there is nothing to shoot from it', async () => {
    const api = createFakeApi();
    api.fullCatalog.mockResolvedValue({
      catalog: 'equipment',
      items: [
        {
          item_type: 'ammunition',
          id: 'sling_stones',
          name: 'Sling stones',
          display_name: 'sling stone',
          display_name_plural: 'sling stones',
          cost_gp: 0,
          lot_size: 1,
          weight_coins: 0,
          material: 'standard',
          fired_by: ['sling'],
        },
      ],
    } as never);
    turnOf(
      {},
      (snapshot) => {
        const brenna = snapshot.game?.view.party.find((member) => member.id === BRENNA);
        if (!brenna) throw new Error('The fixture has no Brenna.');
        const template = { item_type: 'weapon', id: 'sling', name: 'Sling', qualities: ['missile'] };
        Object.assign(brenna, {
          inventory: { items: [], wielded: [{ instance_type: 'item', template }] },
        });
      },
      api,
    );
    expect(await screen.findByText('Brenna has nothing to shoot from the sling.')).toBeInTheDocument();
  });
});

describe('a question while the battle goes on', () => {
  const gift = option({ action: 'give_item', item_id: 'torch', targets: ['character-0002'] });

  /** Asks whether to give the torch, and returns what changes the battle under the question. */
  async function asked() {
    const view = turnOf({ magic: [gift] });
    await view.user.click(screen.getByRole('button', { name: /^Give an item/ }));
    await view.user.click(await screen.findByRole('menuitem', { name: /to Wren$/ }));
    const dialog = await screen.findByRole('alertdialog', { name: /^End the .* phases?\?$/ });
    const change = (edit: (turns: NonNullable<Snapshot['tactical']>['turns']) => void) => {
      const now = structuredClone(view.store.getState().tactical);
      if (!now) throw new Error('The fixture has no tactical state.');
      edit(now.turns);
      act(() => view.store.getState().receiveTactical(now));
    };
    return { ...view, dialog, change };
  }

  it('names only those who still lose something', async () => {
    const { dialog, change, snapshot } = await asked();
    const others = Object.keys(snapshot.tactical?.turns ?? {}).filter((id) => id !== BRENNA);
    const before = dialog.textContent;
    change((turns) => {
      const first = turns[others[0] ?? ''];
      if (first) Object.assign(first, { moves: [], attacks: [], magic: [], body_attacks: [] });
    });
    await waitFor(() => expect(dialog.textContent).not.toBe(before));
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
  });

  it('waits for a click that comes after its new words', async () => {
    const { api, user, dialog, change, snapshot } = await asked();
    const other = Object.keys(snapshot.tactical?.turns ?? {}).find((id) => id !== BRENNA) ?? '';
    const before = dialog.textContent;
    change((turns) => {
      Object.assign(turns[other] ?? {}, { moves: [], attacks: [], magic: [], body_attacks: [] });
    });
    expect(dialog.textContent).not.toBe(before);
    const give = within(dialog).getByRole('button', { name: 'Give' });
    await user.click(give);
    expect(api.sendCommand).not.toHaveBeenCalled();
    expect(give).toBeInTheDocument();
    await readNewWords();
    await user.click(give);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
  });

  it('takes no click while it closes', async () => {
    // Radix keeps a closing dialog on the page while an animation plays.
    const styleOf = window.getComputedStyle.bind(window);
    const styles = vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      const style = styleOf(element, pseudo);
      if (element.getAttribute('role') === 'alertdialog')
        Object.defineProperty(style, 'animationName', { get: () => element.getAttribute('data-state') });
      return style;
    });
    try {
      const { api, user, dialog, change } = await asked();
      const give = within(dialog).getByRole('button', { name: 'Give' });
      change((turns) => {
        Object.assign(turns[BRENNA] ?? {}, { magic: [] });
      });
      expect(dialog).toHaveAttribute('data-state', 'closed');
      expect(give).toBeInTheDocument();
      await user.click(give);
      expect(api.sendCommand).not.toHaveBeenCalled();
    } finally {
      styles.mockRestore();
    }
  });

  it('closes when its action is no longer offered, and sends nothing', async () => {
    const { api, change } = await asked();
    change((turns) => {
      const mine = turns[BRENNA];
      if (mine) Object.assign(mine, { magic: [] });
    });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(usePickState.getState().confirmation).toBeNull();
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('closes when the battle ends', async () => {
    const { store, snapshot } = await asked();
    const game = structuredClone(snapshot.game) as GameState;
    game.mode = 'exploring';
    game.view.encounter = null;
    game.revision += 1;
    act(() => store.getState().receiveGame(game));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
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

  it('says where to choose, first the start of the line and then a second square', async () => {
    await start(Promise.resolve(area()));
    expect(screen.getByRole('heading', { name: /^Aim / })).toBeInTheDocument();
    expect(screen.getByText('Choose the square where the line starts.')).toBeInTheDocument();
    act(() => usePickState.getState().setStart([16, 22]));
    expect(screen.queryByText('Choose the square where the line starts.')).not.toBeInTheDocument();
    expect(screen.getByText('Choose a second square to set which way it runs.')).toBeInTheDocument();
  });

  it('asks for one square for a cone', async () => {
    const view = turnOf({
      magic: [option({ spell_id: 'burning_hands', aim: { kind: 'direction', range_feet: 15 } })],
    });
    view.api.previewTacticalArea.mockResolvedValue(area());
    await view.user.click(screen.getByRole('button', { name: /^Cast / }));
    await confirmNext(view.user, /^End the .* phases?\?$/);
    expect(screen.getByText('Choose the square the cone points toward.')).toBeInTheDocument();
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
    const dialog = await screen.findByRole('alertdialog', { name: /^End the .* phases?\?$/ });
    expect(api.sendCommand).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Wake' }));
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
    const dialog = await screen.findByRole('alertdialog', { name: /^End the .* phases?\?$/ });
    expect(api.sendCommand).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Give' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(sent(api)).toMatchObject({
      action: { character_id: BRENNA, action: 'give_item', item_id: 'torch', targets: ['character-0002'] },
    });
  });

  it('has no menu to ready an item when the preview lists none', () => {
    turnOf({ magic: [option({ action: 'turn_undead', accepted_untargeted: true })] });
    expect(screen.queryByRole('button', { name: /^Ready an item/ })).not.toBeInTheDocument();
  });

  it('readies an item from the menu, with what each puts away and the reason first on a refused one, after asking to end a phase', async () => {
    const { user, api } = turnOf({
      magic: [
        option({
          action: 'ready_item',
          item_id: 'short_bow',
          accepted_untargeted: true,
          puts_away: ['shield'],
        }),
        option({
          action: 'ready_item',
          item_id: 'spear',
          puts_away: ['dagger'],
          rejection: {
            code: 'items.equip.weapon_not_allowed',
            params: { class: 'magic_user', item: 'spear' },
          },
        }),
      ],
    });
    // Readying isn't a magic button of its own.
    expect(screen.queryByRole('button', { name: /^Use / })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Ready an item/ }));
    const entries = await screen.findAllByRole('menuitem');
    expect(entries.map((entry) => entry.textContent)).toEqual([
      'Short bowPuts away the shield.',
      "SpearMagic-users can't wield a spear.Puts away the dagger.",
    ]);
    expect(entries[0]).toHaveAccessibleDescription('Puts away the shield.');
    expect(entries[1]).toHaveAccessibleDescription("Magic-users can't wield a spear. Puts away the dagger.");
    expect(entries[1]).toHaveAttribute('aria-disabled', 'true');
    await user.click(entries[0] as HTMLElement);
    const dialog = await screen.findByRole('alertdialog', { name: /^End the .* phases?\?$/ });
    await user.click(within(dialog).getByRole('button', { name: 'Ready' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(sent(api)).toMatchObject({
      command_type: 'take_tactical_action',
      action: { character_id: BRENNA, action: 'ready_item', item_id: 'short_bow' },
    });
  });

  describe('when the game refuses every item', () => {
    const refused = (item_id: string, code: string, params: Record<string, string>) =>
      option({ action: 'ready_item', item_id, rejection: { code, params } as never });
    const casting = { character: BRENNA };
    const button = () => screen.getByRole('button', { name: /^Ready an item/ });

    it('is off for one reason, which the panel says once', async () => {
      const { user } = turnOf({
        moves: [],
        move_rejection: { code: 'tactical.move.casting', params: casting },
        magic: ['torch', 'oil_flask'].map((id) => refused(id, 'tactical.action.casting', casting)),
      });
      const reason = 'Brenna is casting a spell this round.';
      expect(button()).toHaveAttribute('aria-disabled', 'true');
      expect(button()).toHaveAccessibleDescription(reason);
      await user.click(button());
      await user.hover(button());
      expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
      expect(screen.getAllByText(reason)).toHaveLength(1);
    });

    it('is off with the reason of its own when the panel says something else', () => {
      const spear = { class: 'magic_user', item: 'spear' };
      turnOf({ magic: [refused('spear', 'items.equip.weapon_not_allowed', spear)] });
      expect(button()).toHaveAttribute('aria-disabled', 'true');
      expect(button()).toHaveAccessibleDescription("Magic-users can't wield a spear.");
    });

    it('still opens for different reasons', async () => {
      const { user } = turnOf({
        magic: ['spear', 'sword'].map((item) =>
          refused(item, 'items.equip.weapon_not_allowed', { class: 'magic_user', item }),
        ),
      });
      await user.click(button());
      expect(await screen.findAllByRole('menuitem')).toHaveLength(2);
    });
  });

  it('readies an unidentified magic item by its masked name without asking first, since readying uses no magic', async () => {
    const { user, api } = turnOf(
      {
        magic: [option({ action: 'ready_item', item_id: 'magic-item-0009', accepted_untargeted: true })],
      },
      (snapshot) => {
        const view = (snapshot.game as GameState).view;
        const brenna = view.party.find((member) => member.id === BRENNA);
        const inventory = brenna?.inventory as { items: unknown[] } | undefined;
        inventory?.items.push({
          instance_type: 'magic_item',
          instance_id: 'magic-item-0009',
          template_id: 'sword_plus_1',
          name: 'Sword',
          identified: false,
          quantity: 1,
        });
        view.item_names = { ...view.item_names, 'magic-item-0009': 'Sword' };
      },
    );
    await user.click(screen.getByRole('button', { name: /^Ready an item/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Sword' }));
    // The only question is the phase one, never "Use sword?".
    await confirmNext(user, /^End the .* phases?\?$/);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(sent(api)).toMatchObject({
      action: { character_id: BRENNA, action: 'ready_item', item_id: 'magic-item-0009' },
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

  it('lists a blow at a body once for each kind of ammunition', async () => {
    const shot = { target_id: 'monster-0001', kind: 'missile' as const, weapon_id: 'short_bow' };
    const { user } = turnOf({
      body_attacks: [
        { ...shot, ammunition_id: 'arrows' },
        { ...shot, ammunition_id: 'silver_tipped_arrow' },
        { ...shot, ammunition_id: 'arrows' },
      ],
    });
    await user.click(screen.getByRole('button', { name: /^Strike a body/ }));
    const items = await screen.findAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual([
      "Short bow on Goblin 1's body, arrows",
      "Short bow on Goblin 1's body, silver tipped arrows",
    ]);
  });

  it('back-stabs when the attack the preview lists is a back-stab', async () => {
    const { user, api } = turnOf({
      attacks: [{ target_id: 'monster-0001', kind: 'melee', weapon_id: 'dagger', back_stab: 'hiding' }],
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

  describe('a spell that raises the dead', () => {
    // The living are among the targets of both usages, as bxapi lists them.
    const usage = (spell_mode: string, targets: string[]) =>
      option({ action: 'cast', spell_id: 'raise_dead', spell_mode, targets });
    const cleric = (options: unknown[], conditions: string[]) => {
      const api = createFakeApi();
      const mode = (key: string, kind: string) => ({ key, effect: { kind }, save: null });
      api.fullCatalog.mockResolvedValue({
        catalog: 'spells',
        total: 1,
        items: [
          {
            id: 'raise_dead',
            name: 'Raise Dead',
            modes: [mode('restore_life', 'restore_life'), mode('destroy_undead', 'kill')],
            reversed_form: null,
          },
        ],
      } as never);
      return turnOf(
        { magic: options },
        (snapshot) => {
          const wren = snapshot.game?.view.party.find((member) => member.id === 'character-0002');
          if (wren) wren.conditions = conditions;
        },
        api,
      );
    };
    const both = [
      usage('restore_life', [BRENNA, 'character-0002', 'monster-0001']),
      usage('destroy_undead', ['monster-0001']),
    ];

    it('offers the dead by name in a menu, and the monsters on the board', async () => {
      const { user, api } = cleric(both, ['dead']);
      await waitFor(() => expect(api.fullCatalog).toHaveBeenCalled());
      const button = screen.getByRole('button', { name: /^Cast Raise Dead/i });
      await user.click(button);
      const entries = (await screen.findAllByRole('menuitem')).map((entry) => entry.textContent);
      expect(entries).toEqual(['Wren', 'Destroy undead']);
      await user.click(screen.getByRole('menuitem', { name: 'Wren' }));
      await confirmNext(user, /^End the .* phases?\?$/);
      await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
      expect(sent(api)).toMatchObject({
        action: {
          character_id: BRENNA,
          action: 'cast',
          spell_id: 'raise_dead',
          spell_mode: 'restore_life',
          targets: ['character-0002'],
        },
      });
      expect(usePickState.getState().pick).toBeNull();
    });

    it('offers the same for an identified scroll, whose option names no spell, while the details load', async () => {
      const scroll = both.map((entry) => ({
        ...(entry as object),
        action: 'use_item',
        item_id: 'spell_scroll_1',
        spell_id: null,
      }));
      const { user } = turnOf({ magic: scroll }, (snapshot) => {
        const party = snapshot.game?.view.party ?? [];
        const wren = party.find((member) => member.id === 'character-0002');
        if (wren) wren.conditions = ['dead'];
        const brenna = party.find((member) => member.id === BRENNA);
        (brenna?.inventory.items as unknown[]).push({
          instance_type: 'magic_item',
          instance_id: 'spell_scroll_1',
          template_id: 'spell_scroll',
          name: 'scroll of raise dead',
          quantity: 1,
          spells: ['raise_dead'],
        });
      });
      await user.click(screen.getByRole('button', { name: /^Read / }));
      const entries = (await screen.findAllByRole('menuitem')).map((entry) => entry.textContent);
      expect(entries).toEqual(['Wren', 'Destroy undead']);
    });

    /** Gives a member conditions in the game, as when someone dies or another caster brings Wren back. */
    const change = (store: ReturnType<typeof cleric>['store'], id: string, conditions: string[]) =>
      act(() =>
        store.setState((was) => {
          const game = structuredClone(was.game);
          const member = game?.view.party.find((one) => one.id === id);
          if (member) member.conditions = conditions;
          return { game };
        }),
      );

    it('closes the menu when its choices change, and gives focus back to the button', async () => {
      const three = [usage('restore_life', ['character-0002', 'character-0003']), both[1]];
      const { user, store } = cleric(three, ['dead']);
      await user.click(screen.getByRole('button', { name: /^Cast Raise Dead/i }));
      expect(await screen.findAllByRole('menuitem')).toHaveLength(2);
      change(store, 'character-0003', ['dead']);
      await waitFor(() => expect(screen.queryByRole('menuitem')).not.toBeInTheDocument());
      const button = screen.getByRole('button', { name: /^Cast Raise Dead/i });
      await waitFor(() => expect(button).toHaveFocus());
      await user.click(button);
      expect(await screen.findAllByRole('menuitem')).toHaveLength(3);
    });

    it('sends nothing for a member who came back while the question about the phase waits', async () => {
      const { user, store, api } = cleric(both, ['dead']);
      await user.click(screen.getByRole('button', { name: /^Cast Raise Dead/i }));
      await user.click(await screen.findByRole('menuitem', { name: 'Wren' }));
      const dialog = await screen.findByRole('alertdialog', { name: /^End the .* phases?\?$/ });
      change(store, 'character-0002', []);
      await user.click(within(dialog).getByRole('button', { name: 'Cast' }));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(api.sendCommand).not.toHaveBeenCalled();
    });

    it('starts the pick on the board when nobody is dead', async () => {
      const { user, api } = cleric(both, []);
      await waitFor(() => expect(api.fullCatalog).toHaveBeenCalled());
      await user.click(screen.getByRole('button', { name: /^Cast Raise Dead/i }));
      expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
      await confirmNext(user, /^End the .* phases?\?$/);
      await waitFor(() => expect(usePickState.getState().pick?.candidates).toEqual(['monster-0001']));
    });
  });

  it('shows the spell disrupted badge and offers no cast', () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    const view = snapshot.game?.view.encounter?.tactical;
    if (!view) throw new Error('The fixture has no battle on the grid.');
    view.disrupted = [BRENNA];
    useTacticalUi.setState({ selected: BRENNA });
    renderWithTable(<BattleTab />, { snapshot });
    // The Party list's row carries the status, and the card above it carries none.
    expect(
      within(screen.getByRole('region', { name: 'Party' })).getByText('Spell disrupted'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: "Brenna's turn" })).queryByText('Spell disrupted'),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Cast / })).not.toBeInTheDocument();
  });

  it('shows the spell disrupted badge on the card once the caster takes a turn of their own', () => {
    const snapshot = fixtureSnapshot('tactical-round', 'player');
    const view = snapshot.game?.view.encounter?.tactical;
    if (!view || !snapshot.table) throw new Error('The fixture has no battle on the grid.');
    snapshot.table.settings.ruleset.individual_initiative = true;
    view.side_acting = null;
    view.phase = null;
    view.acting = [BRENNA];
    view.disrupted = [BRENNA];
    view.delayed = [BRENNA];
    useTacticalUi.setState({ selected: BRENNA });
    renderWithTable(<BattleTab />, { snapshot });
    const party = within(screen.getByRole('region', { name: 'Party' }));
    expect(party.getByText('Acting')).toBeInTheDocument();
    expect(party.queryByText('Spell disrupted')).not.toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: "Brenna's turn" })).getByText('Spell disrupted'),
    ).toBeInTheDocument();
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

describe('the attack buttons', () => {
  const sling = {
    target_id: 'monster-0001',
    kind: 'missile',
    weapon_id: 'sling',
    ammunition_id: 'stones',
    range_band: 'short',
    back_stab: null,
  };

  it('shows the weapon and the range band under one attack button, and in its name', () => {
    turnOf({ attacks: [sling] });
    const button = screen.getByRole('button', { name: /^Attack .+, Sling, short range$/ });
    expect(within(button).getByText('Sling, short range')).toBeVisible();
    expect(within(button).getByText(/^Attack /)).toBeInTheDocument();
  });

  it('keeps the verb Attack on a melee button and shows the weapon', () => {
    turnOf({ attacks: [{ target_id: 'monster-0001', kind: 'melee', weapon_id: 'sword', back_stab: null }] });
    const button = screen.getByRole('button', { name: /^Attack .+, Sword$/ });
    expect(within(button).getByText('Sword')).toBeVisible();
  });

  it('names the ammunition in the menu of a weapon that fires several kinds, and lists a repeat once', async () => {
    const bow = { ...sling, weapon_id: 'short_bow', range_band: 'long' };
    const { user } = turnOf({
      attacks: [
        { ...bow, ammunition_id: 'arrows' },
        { ...bow, ammunition_id: 'arrows' },
        { ...bow, ammunition_id: 'quarrels' },
      ],
    });
    await user.click(screen.getByRole('button', { name: /^Attack / }));
    const items = await screen.findAllByRole('menuitem');
    expect(items).toHaveLength(2);
    for (const item of items) expect(item.textContent).toMatch(/^Short bow, .+, long range$/);
    expect(items[0]?.textContent).not.toBe(items[1]?.textContent);
  });

  it('sends the verb of the option to the phase question, Throw for a missile with no ammunition', async () => {
    const { user } = turnOf({
      attacks: [{ ...sling, weapon_id: 'dagger', ammunition_id: null }],
    });
    await user.click(screen.getByRole('button', { name: /^Attack / }));
    const dialog = await screen.findByRole('alertdialog', { name: /^End the .* phases?\?$/ });
    expect(within(dialog).getByRole('button', { name: 'Throw' })).toBeInTheDocument();
  });
});

describe('what ends the turn', () => {
  const group = () => screen.queryByRole('group', { name: 'Ends the turn' });

  it('puts the attacks and the other actions in one labelled group, below the move hint', () => {
    turnOf({
      moves: [{ square: [1, 1], via: null, cost: 2, ends_move: false, hazards: [] }],
      attacks: [{ target_id: 'monster-0001', kind: 'melee', weapon_id: 'sword', back_stab: null }],
      magic: [option({ action: 'give_item', item_id: 'torch', targets: ['character-0002'] })],
    });
    const actions = within(group() as HTMLElement);
    expect(actions.getByRole('button', { name: /^Attack / })).toBeInTheDocument();
    expect(actions.getByRole('button', { name: 'Give an item' })).toBeInTheDocument();
    expect(actions.queryByText(/highlighted square/)).not.toBeInTheDocument();
    expect(screen.getByText(/highlighted square/)).toBeInTheDocument();
  });

  const move = { square: [1, 1], via: null, cost: 2, ends_move: false, hazards: [] };
  const north = { square: [1, 1], exit: '1,1:north', cost: 2 };

  it('is gone when only a move and an exit are left, because an unseen monster can stop the member short', () => {
    turnOf({ moves: [move], exits: [north] });
    expect(screen.getByRole('button', { name: 'Leave by the north exit' })).toBeInTheDocument();
    expect(group()).not.toBeInTheDocument();
    expect(screen.queryByText('Ends the turn')).not.toBeInTheDocument();
  });

  it('has the exits above it, below the move hint', () => {
    turnOf({
      moves: [move],
      exits: [north],
      attacks: [{ target_id: 'monster-0001', kind: 'melee', weapon_id: 'sword', back_stab: null }],
    });
    const exit = screen.getByRole('button', { name: 'Leave by the north exit' });
    expect(group()).not.toContainElement(exit);
    const follows = (a: Element, b: Element) =>
      (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(follows(screen.getByText(/highlighted square/), exit)).toBe(true);
    expect(follows(exit, group() as HTMLElement)).toBe(true);
  });

  it('is absent over a menu of refused items', () => {
    const spear = option({
      action: 'ready_item',
      item_id: 'spear',
      rejection: {
        code: 'items.equip.weapon_not_allowed',
        params: { class: 'magic_user', item: 'spear' },
      } as never,
    });
    const { unmount } = turnOf({ attacks: [], exits: [], doors: [], can_hide: false, magic: [spear] });
    expect(screen.queryByText('Ends the turn')).not.toBeInTheDocument();
    expect(group()).not.toBeInTheDocument();
    unmount();
    const torch = option({ action: 'ready_item', item_id: 'torch', accepted_untargeted: true });
    turnOf({ attacks: [], exits: [], doors: [], can_hide: false, magic: [spear, torch] });
    expect(group()).toBeInTheDocument();
  });

  it('is absent when the one action the preview lists is a readying that is free', () => {
    const turn = { magic: [option({ action: 'ready_item', item_id: 'short_bow' })] } as never;
    const preview = { attacks: [], body_attacks: [], doors: [], exits: [], can_hide: false, ...turn };
    expect(endsTurn(preview as never, false)).toBe(true);
    expect(endsTurn(preview as never, true)).toBe(false);
  });
});

describe('what makes a back-stab legal', () => {
  const stab = { target_id: 'monster-0001', kind: 'melee', weapon_id: 'dagger' };

  it.each([
    ['surprise', 'Dagger, by surprise'],
    ['hiding', 'Dagger, from hiding'],
    ['engaged', 'Dagger, from behind'],
  ])('follows the weapon, for %s', (reason, detail) => {
    turnOf({ attacks: [{ ...stab, back_stab: reason }] });
    const button = screen.getByRole('button', { name: new RegExp(`^Back-stab .+, ${detail}$`) });
    expect(within(button).getByText(detail)).toBeVisible();
  });

  it('is on each line of a menu', async () => {
    const { user } = turnOf({
      attacks: ['dagger', 'sword'].map((weapon_id) => ({ ...stab, weapon_id, back_stab: 'hiding' })),
    });
    await user.click(screen.getByRole('button', { name: /^Back-stab / }));
    expect((await screen.findAllByRole('menuitem')).map((line) => line.textContent)).toEqual([
      'Dagger, from hiding',
      'Sword, from hiding',
    ]);
  });

  it('is on the closed button when every weapon has the same one', () => {
    turnOf({
      attacks: ['dagger', 'sword'].map((weapon_id) => ({ ...stab, weapon_id, back_stab: 'hiding' })),
    });
    const button = screen.getByRole('button', { name: /^Back-stab .+, from hiding$/ });
    expect(within(button).getByText('From hiding')).toBeVisible();
  });

  it('is only on the lines of the menu when the weapons have different ones', () => {
    turnOf({
      attacks: [
        { ...stab, back_stab: 'hiding' },
        { ...stab, weapon_id: 'sword', back_stab: 'engaged' },
      ],
    });
    expect(screen.getByRole('button', { name: /^Back-stab / })).toHaveAccessibleName(/^Back-stab [^,]+$/);
  });
});

describe('the exit buttons', () => {
  const west = (y: number, cost: number) => ({
    exit: `0,${y}:west`,
    square: [0, y],
    cost,
    movement_left: 1,
  });

  it('names the end of the side for two doorways on one side, and nothing for one', () => {
    turnOf({ exits: [west(3, 4), west(9, 6)] });
    expect(screen.getByRole('button', { name: 'Leave by the west exit (north)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Leave by the west exit (south)' })).toBeInTheDocument();
  });

  it('names the middle doorway of three', () => {
    turnOf({ exits: [west(3, 4), west(6, 5), west(9, 6)] });
    expect(screen.getByRole('button', { name: 'Leave by the west exit (middle)' })).toBeInTheDocument();
  });

  it('leaves the side bare for one doorway, and highlights its square while a button has focus or the pointer', async () => {
    const { user } = turnOf({ exits: [west(3, 4)] });
    const button = screen.getByRole('button', { name: 'Leave by the west exit' });
    await user.hover(button);
    expect(useTacticalUi.getState().previewSquare).toEqual([0, 3]);
    await user.unhover(button);
    expect(useTacticalUi.getState().previewSquare).toBeNull();
    act(() => button.focus());
    expect(useTacticalUi.getState().previewSquare).toEqual([0, 3]);
    act(() => button.blur());
    expect(useTacticalUi.getState().previewSquare).toBeNull();
  });
});

describe('a refused command', () => {
  it('closes its banner with a button named Close', async () => {
    const { user } = turnOf({});
    act(() => useTacticalUi.getState().setRefusal('Wren is not in the front rank.'));
    expect(await screen.findByText('Wren is not in the front rank.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText('Wren is not in the front rank.')).not.toBeInTheDocument();
  });
});

describe("ending the party's turn beside a companion of the referee's", () => {
  const COMPANION = 'character-0099';

  it('sends one command for each member a player orders, and none for the companion', async () => {
    const { user, api, snapshot } = turnOf({}, (edited) => {
      const encounter = edited.game?.view.encounter;
      const tactical = encounter?.tactical;
      const brenna = tactical?.combatants.find((combatant) => combatant.id === BRENNA);
      if (!edited.game || !tactical || !brenna) throw new Error('The fixture has no battle.');
      tactical.acting = [...tactical.acting, COMPANION];
      tactical.combatants = [...tactical.combatants, { ...brenna, id: COMPANION }];
      edited.game.view.companions = [{ id: COMPANION, name: 'Mirel' } as never];
    });
    const acting = snapshot.game?.view.encounter?.tactical?.acting ?? [];
    expect(acting.length).toBeGreaterThan(2);
    await user.click(screen.getByRole('button', { name: /^End the party's turn/ }));
    const dialog = screen.queryByRole('alertdialog') ?? screen.queryByRole('dialog');
    if (dialog) await user.click(within(dialog).getByRole('button', { name: /^End/ }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(acting.length - 1));
    const named = api.sendCommand.mock.calls.map(([, command]) => command);
    expect(named).toEqual(
      acting
        .filter((id) => id !== COMPANION)
        .map((character_id) => ({ command_type: 'end_tactical_turn', character_id })),
    );
  });
});
