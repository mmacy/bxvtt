import type { ReadyItemOption } from '@bxvtt/shared/bxapi';
import type { CommandResult, DeclarationsState, GameState } from '@bxvtt/shared/protocol';
import { contextFromPlayerView } from '@bxvtt/shared/text';
import { screen, waitFor, within } from '@testing-library/react';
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
import { describeDeclaration, memberGear } from './model';
import { resetQuickActions } from './quick';
import { resetCombatUi } from './state';

const BRENNA = 'character-0001';
const WREN = 'character-0002';
const TAMSIN = 'character-0004';

beforeEach(() => {
  resetCombatMemory();
  resetCombatUi();
  resetJudgements();
  resetQuickActions();
  resetCatalogCache();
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
const torch: ReadyItemOption = { item_id: 'torch', rejections: [], puts_away: [] };

/** A fixture with bxapi's `ready_items`, and `ready_item` among the commands bxapi lists as legal now. */
function withReadying(kind: 'battle' | 'encounter', readyItems: Record<string, ReadyItemOption[]>): Snapshot {
  const snapshot = fixtureSnapshot(kind, 'player');
  const game = snapshot.game as GameState;
  const encounter = game.view.encounter;
  if (!encounter) throw new Error('The fixture has no encounter.');
  encounter.ready_items = readyItems;
  if (kind === 'encounter')
    game.commands = [
      ...game.commands,
      { command_type: 'ready_item', kind: 'play', class: 'member', member_field: 'character_id' },
    ];
  return snapshot;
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

describe('the Ready tab in a battle', () => {
  it('is missing for a member bxapi lists nothing to ready for', async () => {
    const api = createFakeApi();
    stubRules(api);
    const { user } = renderWithTable(<BattleBoard />, {
      snapshot: withReadying('battle', { [WREN]: [] }),
      api,
    });
    const composer = await openComposer(user, 'Wren');
    expect(within(composer).queryByRole('radio', { name: 'Ready' })).not.toBeInTheDocument();
  });

  it('shows one tile for each item bxapi lists, after the Item tab, and declares an open one', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withReadying('battle', { [WREN]: [bow, spear, torch] });
    api.declare.mockResolvedValue(snapshot.declarations as DeclarationsState);
    const { user, store } = renderWithTable(<BattleBoard />, { snapshot, api });
    const composer = await openComposer(user, 'Wren');
    const tabs = within(composer)
      .getAllByRole('radio')
      .map((tab) => tab.textContent);
    expect(tabs.indexOf('Ready')).toBe(tabs.indexOf('Move') + 1);
    await user.click(within(composer).getByRole('radio', { name: 'Ready' }));

    const tiles = within(composer).getAllByRole('button', { name: /^Ready / });
    expect(tiles.map((tile) => tile.getAttribute('aria-label'))).toEqual([
      'Ready a short bow',
      'Ready a spear',
      'Ready a torch',
    ]);
    const [bowTile, spearTile] = tiles;
    if (!bowTile || !spearTile) throw new Error('No tiles.');
    expect(bowTile).toHaveTextContent('Short bow');
    expect(bowTile).toHaveAccessibleDescription('Puts away the shield.');
    // A refused tile shows bxapi's reason, stays focusable, and declares nothing.
    expect(spearTile).toHaveAttribute('aria-disabled', 'true');
    expect(spearTile).toHaveAccessibleDescription("Thieves can't wield a spear.");
    await user.click(spearTile);
    expect(api.declare).not.toHaveBeenCalled();

    await user.click(bowTile);
    expect(api.declare).toHaveBeenCalledWith(
      store.getState().tableId,
      WREN,
      {
        action: 'ready_item',
        item_id: 'short_bow',
      },
      expect.any(Number),
    );
  });

  it('leaves out what a readying puts away when a curse holds it, since the reason names the item', async () => {
    const api = createFakeApi();
    stubRules(api);
    const stuck: ReadyItemOption = {
      item_id: 'long_bow',
      rejections: [{ code: 'items.curse.stuck', params: { item: 'shield' } }],
      puts_away: ['shield'],
    };
    const { user } = renderWithTable(<BattleBoard />, {
      snapshot: withReadying('battle', { [WREN]: [stuck] }),
      api,
    });
    const composer = await openComposer(user, 'Wren');
    await user.click(within(composer).getByRole('radio', { name: 'Ready' }));
    expect(within(composer).getByRole('button', { name: 'Ready a long bow' })).toHaveAccessibleDescription(
      'Until the curse is lifted, no one can remove the shield.',
    );
    expect(within(composer).queryByText('Puts away the shield.')).not.toBeInTheDocument();
  });

  it('opens on the Ready tab with the saved tile selected', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withReadying('battle', { [WREN]: [bow, torch] });
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.declarations[WREN] = {
      character_id: WREN,
      action: 'ready_item',
      item_id: 'short_bow',
    } as never;
    declarations.declared = [...declarations.declared, WREN];
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    expect(within(row('Wren')).getByText('Ready a short bow')).toBeInTheDocument();
    const composer = await openComposer(user, 'Wren');
    expect(within(composer).getByRole('radio', { name: 'Ready' })).toBeChecked();
    expect(within(composer).getByRole('button', { name: 'Ready a short bow' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(composer).getByRole('button', { name: 'Ready a torch' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });
  it('declares a readying with no move for a member who had a withdrawal saved', async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withReadying('battle', { [WREN]: [bow] });
    const declarations = snapshot.declarations as DeclarationsState;
    declarations.declarations[WREN] = {
      character_id: WREN,
      action: 'move',
      move: 'fighting_withdrawal',
    } as never;
    declarations.declared = [...declarations.declared, WREN];
    api.declare.mockResolvedValue(declarations);
    const { user, store } = renderWithTable(<BattleBoard />, { snapshot, api });
    const composer = await openComposer(user, 'Wren');
    expect(within(composer).getByRole('radio', { name: 'Move' })).toBeChecked();
    await user.click(within(composer).getByRole('radio', { name: 'Ready' }));
    await user.click(within(composer).getByRole('button', { name: 'Ready a short bow' }));
    // bxapi refuses a readying that carries a move, so the withdrawal doesn't come along.
    expect(api.declare).toHaveBeenCalledWith(
      store.getState().tableId,
      WREN,
      {
        action: 'ready_item',
        item_id: 'short_bow',
      },
      expect.any(Number),
    );
  });
});

describe("a readying's words", () => {
  it('reads "Ready a short bow" in the round list', () => {
    const snapshot = fixtureSnapshot('battle', 'player');
    const view = snapshot.game?.view;
    const wren = view?.party.find((m) => m.id === WREN);
    if (!view || !wren) throw new Error('No Wren.');
    const ctx = contextFromPlayerView(view);
    expect(
      describeDeclaration({ action: 'ready_item', item_id: 'short_bow' }, ctx, memberGear(wren, ctx)),
    ).toBe('Ready a short bow');
  });
});

describe('Ready an item in an encounter', () => {
  function sent(api: FakeApi) {
    return api.sendCommand.mock.calls.at(-1)?.[1];
  }

  it('has no button when nobody the viewer can act for has something to ready', () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withReadying('encounter', { [BRENNA]: [], [WREN]: [], [TAMSIN]: [bow] });
    renderWithTable(<ItemBar />, { snapshot, api });
    expect(screen.queryByRole('button', { name: 'Ready an item' })).not.toBeInTheDocument();
  });

  it("lists in Who only the viewer's members with something to ready, and sends the item chosen", async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withReadying('encounter', { [BRENNA]: [torch], [WREN]: [bow, spear], [TAMSIN]: [bow] });
    const game = snapshot.game as GameState;
    api.sendCommand.mockResolvedValue({
      accepted: true,
      rejections: [],
      events: [],
      messages: [],
      mode: game.mode,
      ended: false,
      revision: game.revision,
      game,
    } satisfies CommandResult);
    const { user } = renderWithTable(<ItemBar />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Ready an item' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ready an item' });
    await user.click(within(dialog).getByRole('combobox', { name: 'Who' }));
    const members = await screen.findAllByRole('option', { name: /^(Brenna|Wren|Osric|Tamsin)$/ });
    expect(members.map((option) => option.textContent)).toEqual(['Brenna', 'Wren']);
    await user.click(screen.getByRole('option', { name: 'Wren' }));

    const list = within(dialog).getByRole('listbox', { name: 'Items to ready' });
    const items = within(list).getAllByRole('option');
    expect(items.map((item) => item.textContent)).toEqual([
      'Short bowPuts away the shield.',
      "SpearThieves can't wield a spear.",
    ]);
    expect(
      within(dialog).getByText('Readying takes a round, enough time for monsters to act.'),
    ).toBeInTheDocument();
    await user.click(items[1] as HTMLElement);
    expect(api.sendCommand).not.toHaveBeenCalled();
    await user.click(items[0] as HTMLElement);
    await waitFor(() =>
      expect(sent(api)).toEqual({ command_type: 'ready_item', character_id: WREN, item_id: 'short_bow' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Ready an item' })).not.toBeInTheDocument(),
    );
  });

  it("shows bxapi's refusal in the popover, which stays open", async () => {
    const api = createFakeApi();
    stubRules(api);
    const snapshot = withReadying('encounter', { [WREN]: [bow] });
    const game = snapshot.game as GameState;
    api.sendCommand.mockResolvedValue({
      accepted: false,
      rejections: [{ code: 'session.command.member_afraid', params: { character: WREN } }],
      events: [],
      messages: [],
      mode: game.mode,
      ended: false,
      revision: game.revision,
      game,
    } as CommandResult);
    const { user } = renderWithTable(<ItemBar />, { snapshot, api });
    await user.click(screen.getByRole('button', { name: 'Ready an item' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ready an item' });
    await user.click(within(dialog).getByRole('option', { name: /^Short bow/ }));
    expect(await within(dialog).findByText('Wren is afraid.')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Ready an item' })).toBeInTheDocument();
  });
});
