import type { ReadyItemOption, TacticalMagicOption } from '@bxvtt/shared/bxapi';
import type { CommandResult, GameState } from '@bxvtt/shared/protocol';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetCatalogCache } from '@/app/rules';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable, type FakeApi } from '@/app/testing/renderWithTable';
import { BattleBoard } from './BattleBoard';
import { ActionBar } from '@/ui';
import { CombatActions } from './CombatActions';
import { acceptAll } from './judge.fixtures';
import { resetJudgements } from './judge';
import { resetCombatMemory } from './memory';
import { resetQuickActions } from './quick';
import { resetCombatUi } from './state';
import { BattleTab } from './tactical/BattleTab';
import { resetPickState } from './tactical/pick';
import { resetTacticalUi, useTacticalUi } from './tactical/state';

const BRENNA = 'character-0001';
const WREN = 'character-0002';

beforeEach(() => {
  resetCombatMemory();
  resetCombatUi();
  resetJudgements();
  resetQuickActions();
  resetCatalogCache();
  resetTacticalUi();
  resetPickState();
});

function stubRules(api: FakeApi) {
  api.previewCandidates.mockImplementation(async (_tableId, candidates) => acceptAll(candidates));
  api.checkDeclaration.mockResolvedValue({ revision: 0, accepted: true, unavailable: false });
  api.rules.mockImplementation(async (path: string) => ({ id: path, abilities: [] }) as never);
}

const bow: ReadyItemOption = { item_id: 'short_bow', rejections: [], puts_away: ['shield'] };
const spear: ReadyItemOption = {
  item_id: 'spear',
  rejections: [{ code: 'items.equip.weapon_not_allowed', params: { class: 'thief', item: 'spear' } }],
  puts_away: [],
};

/** The rejection of a free readying for a confused member, as bxapi states it. */
function confused(memberId: string): ReadyItemOption['rejections'][number] {
  return { code: 'session.command.member_confused', params: { character: memberId } };
}

/**
 * A fixture whose game has readying free or not, with bxapi's `ready_items`, and `ready_item` among the commands
 * bxapi lists as legal now.
 */
function withReadying(
  kind: 'battle' | 'encounter' | 'tactical-round',
  free: boolean,
  readyItems: Record<string, ReadyItemOption[]>,
): Snapshot {
  const snapshot = fixtureSnapshot(kind, 'player');
  const game = snapshot.game as GameState;
  const encounter = game.view.encounter;
  if (!encounter) throw new Error('The fixture has no encounter.');
  encounter.ready_items = readyItems;
  encounter.readying_takes_action = !free;
  if (free || kind === 'encounter')
    game.commands = [
      ...game.commands,
      { command_type: 'ready_item', kind: 'play', class: 'member', member_field: 'character_id' },
    ];
  return snapshot;
}

/** bxapi's answer to an accepted free readying of a short bow that puts the shield away. */
function readiedBow(game: GameState, memberId: string): CommandResult {
  return {
    accepted: true,
    rejections: [],
    events: [
      {
        event_type: 'item_readied',
        character_id: memberId,
        item_id: 'short_bow',
        put_away_ids: ['shield'],
        item_names: { short_bow: 'Short bow', shield: 'Shield' },
        item_names_plural: { short_bow: 'Short bows', shield: 'Shields' },
      } as never,
    ],
    messages: [],
    mode: game.mode,
    ended: false,
    revision: game.revision,
    game,
  };
}

function row(name: string): HTMLElement {
  const found = screen.getAllByRole('listitem').find((li) => within(li).queryByText(name, { exact: true }));
  if (!found) throw new Error(`No row for ${name}.`);
  return found;
}

async function openComposer(user: ReturnType<typeof renderWithTable>['user'], name: string) {
  await user.click(within(row(name)).getByRole('button', { name: /^(Actions for|Change) / }));
  return screen.findByRole('region', { name: `Declare for ${name}` });
}

/** The action bar, which has the item actions of an encounter. */
function ItemBar() {
  return (
    <ActionBar aria-label="Party actions">
      <CombatActions />
    </ActionBar>
  );
}

describe('Ready an item in the battle composer, where readying is free', () => {
  it('sits between the tabs and Close, with no Ready tab, and says that readying takes no time', async () => {
    const api = createFakeApi();
    stubRules(api);
    const { user } = renderWithTable(<BattleBoard />, {
      snapshot: withReadying('battle', true, { [WREN]: [bow, spear] }),
      api,
    });
    const composer = await openComposer(user, 'Wren');
    expect(within(composer).queryByRole('radio', { name: 'Ready' })).not.toBeInTheDocument();
    expect(within(composer).queryByRole('button', { name: /^Ready a / })).not.toBeInTheDocument();
    const trigger = within(composer).getByRole('button', { name: 'Ready an item' });
    expect(trigger).toHaveAccessibleDescription('Readying takes no time.');
    // Tab order: the tab strip, Ready an item, then Close.
    const close = within(composer).getByRole('button', { name: "Close Wren's actions" });
    const tabs = within(composer).getAllByRole('radio');
    expect(tabs.at(-1)?.compareDocumentPosition(trigger)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(trigger.compareDocumentPosition(close)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('sends the readying at once, stays open on its tab, and announces the feed sentence', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withReadying('battle', true, { [WREN]: [bow, spear] });
    api.sendCommand.mockResolvedValue(readiedBow(snapshot.game as GameState, WREN));
    const { user, store } = renderWithTable(<BattleBoard />, { snapshot, api });
    const composer = await openComposer(user, 'Wren');
    const selected = within(composer).getByRole('radio', { checked: true });
    await user.click(within(composer).getByRole('button', { name: 'Ready an item' }));
    const entries = await screen.findAllByRole('menuitem');
    expect(entries.map((entry) => entry.textContent)).toEqual([
      'Short bowPuts away the shield.',
      "SpearThieves can't wield a spear.",
    ]);
    expect(entries[1]).toHaveAttribute('aria-disabled', 'true');
    await user.click(entries[0] as HTMLElement);
    await waitFor(() =>
      expect(api.sendCommand.mock.calls[0]?.slice(0, 2)).toEqual([
        store.getState().tableId,
        { command_type: 'ready_item', character_id: WREN, item_id: 'short_bow' },
      ]),
    );
    expect(api.declare).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(composer.querySelector('[aria-live="polite"]')).toHaveTextContent(
        'Wren readies a short bow and puts away the shield.',
      ),
    );
    expect(screen.getByRole('region', { name: 'Declare for Wren' })).toBeInTheDocument();
    expect(within(composer).getByRole('radio', { checked: true })).toBe(selected);
  });

  it("shows bxapi's refusal in the composer's banner", async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withReadying('battle', true, { [WREN]: [bow] });
    const game = snapshot.game as GameState;
    api.sendCommand.mockResolvedValue({
      ...readiedBow(game, WREN),
      accepted: false,
      events: [],
      rejections: [{ code: 'session.command.member_confused', params: { character: WREN } }],
    });
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    const composer = await openComposer(user, 'Wren');
    await user.click(within(composer).getByRole('button', { name: 'Ready an item' }));
    await user.click(await screen.findByRole('menuitem', { name: /^Short bow/ }));
    expect(await within(composer).findByText('Wren is confused.')).toBeInTheDocument();
  });

  it('is unavailable with the reason when bxapi refuses every item for the same reason', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withReadying('battle', true, {
      [WREN]: [
        { ...bow, rejections: [confused(WREN)] },
        { ...spear, rejections: [confused(WREN)] },
      ],
    });
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    const composer = await openComposer(user, 'Wren');
    const trigger = within(composer).getByRole('button', { name: 'Ready an item' });
    expect(trigger).toHaveAttribute('aria-disabled', 'true');
    expect(trigger).toHaveAccessibleDescription('Wren is confused.');
    await user.click(trigger);
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
  });

  it('keeps the Ready tab and offers no trigger where readying takes the action', async () => {
    const api = createFakeApi();
    stubRules(api);
    const { user } = renderWithTable(<BattleBoard />, {
      snapshot: withReadying('battle', false, { [WREN]: [bow] }),
      api,
    });
    const composer = await openComposer(user, 'Wren');
    expect(within(composer).getByRole('radio', { name: 'Ready' })).toBeInTheDocument();
    expect(within(composer).queryByRole('button', { name: 'Ready an item' })).not.toBeInTheDocument();
  });
});

describe('the encounter popover, where readying is free', () => {
  it('says that readying takes no time', async () => {
    const api = createFakeApi();
    stubRules(api);
    const { user } = renderWithTable(<ItemBar />, {
      snapshot: withReadying('encounter', true, { [WREN]: [bow] }),
      api,
    });
    await user.click(screen.getByRole('button', { name: 'Ready an item' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ready an item' });
    expect(within(dialog).getByText('Readying takes no time.')).toBeInTheDocument();
    expect(within(dialog).queryByText(/takes one round/)).not.toBeInTheDocument();
  });
});

/** A magic option of a turn preview. */
function magic(patch: Partial<TacticalMagicOption>): TacticalMagicOption {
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

/** Brenna's turn on the grid's first round, with readying free or not, and a readying in her turn's preview. */
function brennasTurn(
  free: boolean,
  readyItems: Record<string, ReadyItemOption[]>,
  patch: Record<string, unknown> = {},
) {
  const api = createFakeApi();
  const snapshot = withReadying('tactical-round', free, readyItems);
  const turn = snapshot.tactical?.turns[BRENNA];
  if (!turn) throw new Error('The fixture has no turn for Brenna.');
  // The preview still lists the readying that takes the action.
  turn.magic = [magic({ action: 'ready_item', item_id: 'short_bow', accepted_untargeted: true })];
  Object.assign(turn, patch);
  api.sendCommand.mockResolvedValue(readiedBow(snapshot.game as GameState, BRENNA));
  useTacticalUi.setState({ selected: BRENNA });
  const view = renderWithTable(<BattleTab />, { snapshot, api });
  return { ...view, api };
}

describe("Ready an item on the grid's turn card, where readying is free", () => {
  it('sits in the card, with nothing to ready under the other actions', () => {
    brennasTurn(true, { [BRENNA]: [bow] });
    const panel = screen.getByRole('region', { name: "Brenna's turn" });
    const triggers = within(panel).getAllByRole('button', { name: /^Ready an item/ });
    expect(triggers).toHaveLength(1);
    expect(triggers[0]).toHaveAccessibleDescription('Readying takes no time.');
    expect(triggers[0]?.closest('[data-turn-card]')).not.toBeNull();
  });

  it('readies at once, keeps Brenna selected, and announces the feed sentence', async () => {
    const { user, api, store } = brennasTurn(true, { [BRENNA]: [bow] });
    const panel = screen.getByRole('region', { name: "Brenna's turn" });
    await user.click(within(panel).getByRole('button', { name: 'Ready an item' }));
    await user.click(await screen.findByRole('menuitem', { name: /^Short bow/ }));
    // A free readying ends no phase, so nothing asks first.
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(api.sendCommand.mock.calls[0]?.slice(0, 2)).toEqual([
        store.getState().tableId,
        { command_type: 'ready_item', character_id: BRENNA, item_id: 'short_bow' },
      ]),
    );
    await waitFor(() =>
      expect(useTacticalUi.getState().announcement?.text).toBe(
        'Brenna readies a short bow and puts away the shield.',
      ),
    );
    expect(useTacticalUi.getState().selected).toBe(BRENNA);
  });

  it('puts focus back on the trigger once the next turn state arrives', async () => {
    const { user, api, store } = brennasTurn(true, { [BRENNA]: [bow] });
    // bxapi's answer moves the game on, and the turn state for that revision comes after it, as on a server.
    const game = store.getState().game as GameState;
    const tactical = store.getState().tactical;
    if (tactical === null) throw new Error('The fixture has no tactical state.');
    api.sendCommand.mockResolvedValue(readiedBow({ ...game, revision: game.revision + 1 }, BRENNA));
    const trigger = screen.getByRole('button', { name: 'Ready an item' });
    await user.click(trigger);
    await user.click(await screen.findByRole('menuitem', { name: /^Short bow/ }));
    await waitFor(() => expect(store.getState().game?.revision).toBe(game.revision + 1));
    // While the turn's choices are older than the game, the trigger waits.
    expect(screen.getByRole('button', { name: 'Ready an item' })).toBeDisabled();
    act(() => store.getState().receiveTactical({ ...tactical, revision: game.revision + 1 }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ready an item' })).toHaveFocus());
  });

  it('moves focus to the first enabled button below the card when nothing is left to ready', async () => {
    const { user, api, store } = brennasTurn(true, { [BRENNA]: [bow] }, { can_hide: true });
    const game = store.getState().game as GameState;
    const tactical = store.getState().tactical;
    if (tactical === null) throw new Error('The fixture has no tactical state.');
    const after = structuredClone({ ...game, revision: game.revision + 1 });
    if (after.view.encounter) after.view.encounter.ready_items = { [BRENNA]: [] };
    api.sendCommand.mockResolvedValue(readiedBow(after, BRENNA));
    await user.click(screen.getByRole('button', { name: 'Ready an item' }));
    await user.click(await screen.findByRole('menuitem', { name: /^Short bow/ }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Ready an item' })).not.toBeInTheDocument(),
    );
    act(() => store.getState().receiveTactical({ ...tactical, revision: game.revision + 1 }));
    const panel = screen.getByRole('region', { name: "Brenna's turn" });
    const card = panel.querySelector('[data-turn-card]');
    const first = within(panel)
      .getAllByRole('button')
      .find(
        (button) =>
          card !== null &&
          !card.contains(button) &&
          (card.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
          !button.hasAttribute('disabled') &&
          button.getAttribute('aria-disabled') !== 'true',
      );
    if (!first) throw new Error('No enabled button below the card.');
    expect(first).toHaveAccessibleName('Hide in shadows');
    await waitFor(() => expect(first).toHaveFocus());
  });

  it('is unavailable with the reason for a confused member', () => {
    brennasTurn(true, { [BRENNA]: [{ ...bow, rejections: [confused(BRENNA)] }] });
    const trigger = screen.getByRole('button', { name: 'Ready an item' });
    expect(trigger).toHaveAttribute('aria-disabled', 'true');
    expect(trigger).toHaveAccessibleDescription('Brenna is confused.');
  });

  it('keeps the menu under the other actions, and none in the card, where readying takes the action', () => {
    brennasTurn(false, {});
    const trigger = screen.getByRole('button', { name: /^Ready an item/ });
    expect(trigger.closest('[data-turn-card]')).toBeNull();
  });
});
