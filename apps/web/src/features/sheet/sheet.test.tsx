import type { SpellModeView } from '@bxvtt/shared/bxapi';
import { BxvttProblemError } from '@bxvtt/shared/client';
import type { CommandResult, GameState, StoredCharacter } from '@bxvtt/shared/protocol';
import { emptyContext } from '@bxvtt/shared/text';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetMyCharacters } from '@/app';
import { useCombatStage, useTableUi } from '@/app';
import stored from '../wizard/__fixtures__/stored.json';
import { StoredCharacterCard } from './StoredCharacterCard';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { memberEffect, pileView } from '@/app/testing/views';
import { CharacterSheet } from './CharacterSheet';
import { entryRule } from './InventoryTab';
import { effectLabel } from './actions';
import { effectsBesideConditions, readInventory } from './model';
import { PartyPanel, moveTo } from './PartyPanel';
import { spellDuration, withoutPointers } from './spellText';

function accepted(snapshot: ReturnType<typeof fixtureSnapshot>): CommandResult {
  const game = snapshot.game;
  if (!game) throw new Error('The fixture has no game.');
  return { accepted: true, rejections: [], events: [], messages: [], game } as unknown as CommandResult;
}

beforeEach(() => resetMyCharacters());

describe('withoutPointers', () => {
  it('drops references to rulebook text the card does not show', () => {
    expect(withoutPointers('A single creature with 4+1 Hit Dice (see Hit point modifiers).')).toBe(
      'A single creature with 4+1 Hit Dice.',
    );
    expect(spellDuration('4d4 turns (see below)')).toBe('4d4 turns');
    expect(withoutPointers('Lasts 1 turn per level (See Light), then ends')).toBe(
      'Lasts 1 turn per level, then ends',
    );
    expect(withoutPointers('Up to 2d8 Hit Dice (creatures of 4 Hit Dice or fewer).')).toBe(
      'Up to 2d8 Hit Dice (creatures of 4 Hit Dice or fewer).',
    );
  });

  it('keeps the lines of the prose apart', () => {
    expect(withoutPointers('Roll on the table.\n(see below) for more\nTornado\n, then').split('\n')).toEqual([
      'Roll on the table.',
      ' for more',
      'Tornado',
      ', then',
    ]);
  });
});

describe('readInventory', () => {
  it('keeps masked names and the IDs commands take', () => {
    const inventory = readInventory({
      items: [
        {
          instance_type: 'magic_item',
          instance_id: 'magic-item-0001',
          display: 'a potion',
          quantity: 1,
          identified: false,
        },
        {
          instance_type: 'item',
          template: { id: 'torch', name: 'Torches (6)', item_type: 'gear' },
          quantity: 6,
        },
      ],
      wielded: [
        { instance_type: 'item', template: { id: 'sword', name: 'Sword', item_type: 'weapon' }, quantity: 1 },
      ],
      valuables: [
        { instance_type: 'valuable', instance_id: 'valuable-0001', kind: 'gem', name: '', value_gp: 50 },
      ],
      purse: { gp: 12 },
    });
    expect(inventory.pack.map((e) => [e.name, e.commandId, e.identified])).toEqual([
      ['Potion', 'magic-item-0001', false],
      ['6 torches', 'torch', true],
    ]);
    expect(inventory.wielded[0]).toMatchObject({ name: 'Sword', commandId: 'sword' });
    expect(inventory.valuables[0]).toMatchObject({ name: 'Gem', valueGp: 50, commandId: 'valuable-0001' });
    expect(inventory.purse).toEqual({ pp: 0, gp: 12, ep: 0, sp: 0, cp: 0 });
  });

  it('merges the stacks of one mundane item into one row with the total, in the place of the first', () => {
    const torch = { id: 'torch', name: 'Torches (6)', item_type: 'gear' };
    const inventory = readInventory({
      items: [
        { instance_type: 'item', template: torch, quantity: 6 },
        {
          instance_type: 'magic_item',
          instance_id: 'magic-item-0001',
          display: 'a potion',
          identified: false,
        },
        { instance_type: 'item', template: torch, quantity: 6 },
        { instance_type: 'item', template: torch, quantity: 6 },
        {
          instance_type: 'magic_item',
          instance_id: 'magic-item-0002',
          display: 'a potion',
          identified: false,
        },
      ],
    });
    expect(inventory.pack.map((e) => [e.key, e.name, e.quantity])).toEqual([
      ['pack:torch', '18 torches', 18],
      ['pack:magic-item-0001', 'Potion', 1],
      ['pack:magic-item-0002', 'Potion', 1],
    ]);
  });

  it('keeps two stacks of one item apart when the view tells them apart', () => {
    const inventory = readInventory({
      items: [
        { instance_type: 'item', template: { id: 'torch', item_type: 'gear' }, quantity: 6 },
        { instance_type: 'item', template: { id: 'torch', item_type: 'gear', burnt: true }, quantity: 2 },
      ],
    });
    expect(inventory.pack.map((e) => e.quantity)).toEqual([6, 2]);
    expect(new Set(inventory.pack.map((e) => e.key)).size).toBe(2);
  });

  it("reads an identified scroll's spells, and none for a scroll without the key", () => {
    const { pack } = readInventory({
      items: [
        {
          instance_type: 'magic_item',
          instance_id: 'magic-item-0001',
          template_id: 'spell_scroll_2',
          name: 'Spell Scroll (2 spells)',
          identified: true,
          spells: ['sleep', 'sleep'],
        },
        {
          instance_type: 'magic_item',
          instance_id: 'magic-item-0002',
          template_id: 'cursed_scroll',
          identified: true,
        },
      ],
    });
    expect(pack.map((e) => e.spells)).toEqual([['sleep', 'sleep'], null]);
  });

  it('tells a cursed item from one whose curse holds its bearer now', () => {
    const shield = (id: string, stuck: boolean) => ({
      instance_type: 'magic_item',
      instance_id: id,
      template_id: 'shield_minus_2',
      name: 'Shield -2, cursed',
      identified: true,
      cursed: true,
      stuck,
    });
    const { pack } = readInventory({
      items: [shield('magic-item-0001', true), shield('magic-item-0002', false)],
    });
    expect(pack.map((e) => [e.cursed, e.stuck])).toEqual([
      [true, true],
      [true, false],
    ]);
  });

  it('shows a valuable by its name as written, and a piece with no name by its kind', () => {
    const { valuables } = readInventory({
      valuables: [
        {
          instance_type: 'valuable',
          instance_id: 'valuable-0001',
          kind: 'jewellery',
          name: 'A unicorn-horn cup',
        },
        { instance_type: 'valuable', instance_id: 'valuable-0002', kind: 'gem', name: "ossor's Eye" },
        { instance_type: 'valuable', instance_id: 'valuable-0003', kind: 'jewellery', name: '' },
      ],
    });
    expect(valuables.map((entry) => entry.name)).toEqual(['A unicorn-horn cup', "ossor's Eye", 'Jewellery']);
  });
});

describe('effectsBesideConditions', () => {
  const bare = { kind: 'asleep', remaining_rounds: null };
  const timed = { kind: 'asleep', remaining_rounds: 30 };
  const spell = { kind: 'sleep', remaining_rounds: 239 };

  it('leaves out an effect that is a condition the member shows and has no end', () => {
    expect(effectsBesideConditions([bare, spell], ['asleep'])).toEqual([spell]);
  });

  it('keeps a timed effect named for a condition, because it is the only place that says how long it lasts', () => {
    expect(effectsBesideConditions([timed], ['asleep'])).toEqual([timed]);
  });

  it("leaves out a trap's effect and a monster's disease beside the condition that each one gave", () => {
    const effects = [
      { kind: 'trap_diseased', remaining_rounds: null },
      { kind: 'disease', remaining_rounds: null },
    ];
    expect(effectsBesideConditions(effects, ['diseased'])).toEqual([]);
  });

  it("names a trap's timed effect for its condition", () => {
    const timedTrap = { kind: 'trap_paralysed', remaining_rounds: 30 };
    expect(effectsBesideConditions([timedTrap], ['paralysed'])).toEqual([timedTrap]);
    expect(effectLabel('trap_paralysed')).toBe('Paralysed');
  });

  it('keeps an effect when the member shows no such condition', () => {
    expect(effectsBesideConditions([bare], [])).toEqual([bare]);
  });
});

describe('moveTo', () => {
  it('moves one member and keeps the rest in order', () => {
    expect(moveTo(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveTo(['a', 'b'], 0, 3)).toEqual(['a', 'b']);
  });
});

describe('PartyPanel', () => {
  it('lists the party in marching order and opens a sheet', async () => {
    const { user, snapshot } = renderWithTable(<PartyPanel />);
    const party = snapshot.game?.view.party ?? [];
    const rows = screen.getAllByRole('button', { description: /Opens the character sheet/ });
    expect(rows).toHaveLength(party.length);
    // Each row's button shows only the name, so its accessible name is exactly its visible text (axe's
    // label-in-name check), and everything else the row shows goes in the description.
    party.forEach((member, index) => {
      const row = rows[index] as HTMLElement;
      expect(row).toHaveAccessibleName(member.name);
      expect(row.textContent).toBe(member.name);
    });
    expect(rows[0]).toHaveAccessibleDescription(
      /^(yours|.+), level \d+ .+, \d+ of \d+ hit points, armour class/,
    );
    await user.click(rows[1] as HTMLElement);
    expect(useTableUi.getState().sheetMemberId).toBe(party[1]?.id);
  });

  it("marks the viewer's members with the Yours badge and others with the player's name", () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const game = snapshot.game;
    const mine = game?.seats.find((seat) => seat.user_id === snapshot.user?.id);
    const theirs = game?.seats.find((seat) => seat.user_id !== null && seat.user_id !== snapshot.user?.id);
    if (!mine || !theirs)
      throw new Error('The fixture needs a seat for the viewer and one for another player.');
    renderWithTable(<PartyPanel />, { snapshot });
    const row = (name: string) =>
      screen.getByRole('button', { name, description: /Opens the character sheet/ });
    expect(row(mine.name)).toHaveAccessibleDescription(/^yours, level/);
    expect(row(theirs.name)).not.toHaveAccessibleDescription(/^yours/);
    const order = screen.getByRole('list', { name: 'Marching order' });
    expect(within(order).getAllByText('Yours')).toHaveLength(
      game?.seats.filter((seat) => seat.user_id === snapshot.user?.id).length ?? 0,
    );
    expect(within(order).queryByText('You')).not.toBeInTheDocument();
  });

  it('names each row with only the text its button shows, whatever state the member is in', () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const game = snapshot.game;
    if (!game) throw new Error('fixture has no game');
    const [brenna, wren, osric] = game.view.party;
    if (!brenna || !wren || !osric) throw new Error('fixture party is too small');
    Object.assign(brenna, { current_hp: 0, conditions: ['dead'] });
    Object.assign(wren, { current_hp: 0, conditions: ['unconscious'] });
    Object.assign(osric, { conditions: ['paralyzed'] });
    game.seats = game.seats.map((seat) => (seat.member_id === osric.id ? { ...seat, user_id: null } : seat));
    renderWithTable(<PartyPanel />, { snapshot });
    const rows = screen.getAllByRole('button', { description: /Opens the character sheet/ });
    // The dead come last.
    const listed = [...game.view.party.filter((member) => member !== brenna), brenna];
    listed.forEach((member, index) => {
      expect(rows[index]).toHaveAccessibleName(member.name);
      expect(rows[index]?.textContent).toBe(member.name);
    });
    expect(rows[listed.length - 1]).toHaveAccessibleDescription(
      /0 of \d+ hit points, armour class -?\d+, dead\./,
    );
    expect(rows[0]).toHaveAccessibleDescription(/unconscious/);
    expect(rows[1]).toHaveAccessibleDescription(/^empty seat, .*paralysed/);
  });

  it('says once that the party is fatigued, and shows a dead character as dead alone', () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const view = snapshot.game?.view;
    const [first, second] = view?.party ?? [];
    if (!view || !first || !second) throw new Error('The fixture has no party.');
    view.fatigued = true;
    Object.assign(first, { current_hp: 0, conditions: ['dead', 'poisoned'] });
    for (const member of view.party)
      view.effects.push(memberEffect({ character_id: member.id, kind: 'fatigue' }));
    renderWithTable(<PartyPanel />, { snapshot });
    expect(screen.getAllByText(/^Fatigued?$/)).toHaveLength(1);
    expect(screen.getByText('Dead')).toBeInTheDocument();
    expect(screen.queryByText('Poisoned')).toBeNull();
  });

  it('says who is fatigued when someone in the party is not, and shows both states of the party', () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const view = snapshot.game?.view;
    const tired = view?.party[1];
    if (!view || !tired) throw new Error('The fixture has no party.');
    Object.assign(view, { fatigued: true, exhausted: true });
    view.effects.push(memberEffect({ character_id: tired.id, kind: 'fatigue' }));
    for (const member of view.party)
      view.effects.push(memberEffect({ character_id: member.id, kind: 'exhausted' }));
    renderWithTable(<PartyPanel />, { snapshot });
    const head = screen.getByRole('region', { name: 'Party conditions' });
    expect(within(head).getByText('Fatigued')).toBeInTheDocument();
    expect(screen.getAllByText('Exhausted')).toHaveLength(1);
    const rows = within(screen.getByRole('list', { name: 'Marching order' })).getAllByRole('listitem');
    expect(rows.map((row) => within(row).queryAllByText('Fatigue').length)).toEqual(
      view.party.map((member) => (member === tired ? 1 : 0)),
    );
  });

  it('shows a condition once when the view lists it for two causes', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const snapshot = fixtureSnapshot('exploring', 'player');
    const member = snapshot.game?.view.party[0];
    if (!member) throw new Error('fixture has no party');
    Object.assign(member, { conditions: ['asleep', 'asleep'] });
    snapshot.game?.view.effects.push(
      memberEffect({
        character_id: member.id,
        kind: 'asleep',
        remaining_rounds: null,
        light_source: null,
        in_hand: false,
      }),
    );
    renderWithTable(<PartyPanel />, { snapshot });
    const row = screen.getAllByRole('listitem')[0] as HTMLElement;
    expect(within(row).getAllByText('Asleep')).toHaveLength(1);
    expect(screen.getByRole('button', { name: member.name })).toHaveAccessibleDescription(
      /asleep(?!.*asleep)/,
    );
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('lets the caller move a member back with the keyboard', async () => {
    const api = createFakeApi();
    const snapshot = fixtureSnapshot('exploring', 'player');
    api.sendCommand.mockResolvedValue(accepted(snapshot));
    const { user, store } = renderWithTable(<PartyPanel />, { api, snapshot });
    const ids = (snapshot.game?.view.party ?? []).map((m) => m.id);
    await user.click(screen.getByRole('button', { name: 'Change order' }));
    const handle = screen.getByRole('button', { name: /place 1 of/ });
    handle.focus();
    await user.keyboard('{ArrowDown}');
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalled());
    expect(api.sendCommand).toHaveBeenCalledWith(
      store.getState().tableId,
      { command_type: 'reorder_party', order: [ids[1], ids[0], ...ids.slice(2)] },
      snapshot.game?.revision,
    );
  });
});

describe('the dead in the marching order', () => {
  /** The exploring fixture with its first two members dead, as bxapi leaves them: still first in the party. */
  function withDead() {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const party = snapshot.game?.view.party ?? [];
    const [first, second, third, fourth] = party;
    if (!first || !second || !third || !fourth || party.length !== 4) throw new Error('The party changed.');
    for (const member of [first, second]) Object.assign(member, { current_hp: 0, conditions: ['dead'] });
    return { snapshot, first, second, third, fourth };
  }
  const rows = () =>
    within(screen.getByRole('list', { name: 'Marching order' }))
      .getAllByRole('listitem')
      .map(
        (row) => within(row).getByRole('button', { description: /Opens the character sheet/ }).textContent,
      );

  it('lists the living with their places, and then the dead with none', () => {
    const { snapshot, first, second, third, fourth } = withDead();
    renderWithTable(<PartyPanel />, { snapshot });
    expect(rows()).toEqual([third.name, fourth.name, first.name, second.name]);
    const places = screen.getByRole('list', { name: 'Marching order' }).querySelectorAll('[class*="rank"]');
    expect([...places].map((place) => place.textContent)).toEqual(['1', '2', '', '']);
  });

  it('counts places among the living, gives the dead no controls, and sends the dead last', async () => {
    const api = createFakeApi();
    const { snapshot, first, second, third, fourth } = withDead();
    api.sendCommand.mockResolvedValue(accepted(snapshot));
    const { user } = renderWithTable(<PartyPanel />, { api, snapshot });
    await user.click(screen.getByRole('button', { name: 'Change order' }));
    expect(screen.getAllByRole('button', { name: /place \d of/ })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: `Move ${first.name} back` })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Move ${fourth.name} back` })).toHaveAccessibleDescription(
      `${fourth.name} is already last in the marching order.`,
    );
    screen.getByRole('button', { name: new RegExp(`^${third.name}, place 1 of 2`) }).focus();
    await user.keyboard('{End}');
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalled());
    expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({
      command_type: 'reorder_party',
      order: [fourth.id, third.id, first.id, second.id],
    });
  });

  it('ends the drag of a member who dies on the way, so they take no place', async () => {
    const api = createFakeApi();
    const { snapshot, third, fourth } = withDead();
    const { user, store } = renderWithTable(<PartyPanel />, { api, snapshot });
    await user.click(screen.getByRole('button', { name: 'Change order' }));
    const rowOf = (name: string) => screen.getByRole('button', { name }).closest('li') as HTMLElement;
    const dataTransfer = { setData: () => {}, effectAllowed: '' };
    fireEvent.dragStart(rowOf(fourth.name), { dataTransfer });
    fireEvent.dragOver(rowOf(third.name), { dataTransfer });
    const after = structuredClone(snapshot.game);
    const fallen = after?.view.party.find((member) => member.id === fourth.id);
    if (fallen) Object.assign(fallen, { current_hp: 0, conditions: ['dead'] });
    act(() => store.setState({ game: after }));
    fireEvent.drop(rowOf(third.name), { dataTransfer });
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it("announces a place once the server accepts it, and nothing when someone else's order came first", async () => {
    const api = createFakeApi();
    const snapshot = fixtureSnapshot('exploring', 'player');
    const [first, second, third, fourth] = snapshot.game?.view.party ?? [];
    if (!first || !second || !third || !fourth) throw new Error('The party is too small.');
    // Someone else has put the second member ahead of the first.
    const other = structuredClone(snapshot.game as GameState);
    other.revision += 1;
    other.view.party = [second, first, third, fourth];
    api.sendCommand.mockRejectedValueOnce(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Conflict',
        status: 409,
        code: 'revision_conflict',
        detail: 'The game moved on.',
        revision: other.revision,
      }),
    );
    api.getGame.mockResolvedValue(other);
    const { user } = renderWithTable(<PartyPanel />, { api, snapshot });
    await user.click(screen.getByRole('button', { name: 'Change order' }));
    const grip = () => screen.getByRole('button', { name: new RegExp(`^${fourth.name}, place 4 of 4`) });
    grip().focus();
    await user.keyboard('{Home}');
    await waitFor(() => expect(rows()).toEqual([second.name, first.name, third.name, fourth.name]));
    expect(api.getGame).toHaveBeenCalled();
    expect(screen.queryByText(/moves to place/)).not.toBeInTheDocument();

    api.sendCommand.mockResolvedValue({ ...accepted(snapshot), game: other, revision: other.revision });
    grip().focus();
    await user.keyboard('{Home}');
    expect(
      await screen.findByText(`${fourth.name} moves to place 1 in the marching order.`),
    ).toBeInTheDocument();
  });

  it('says that everyone is dead when nobody has a place', () => {
    const { snapshot, third, fourth } = withDead();
    for (const member of [third, fourth]) Object.assign(member, { current_hp: 0, conditions: ['dead'] });
    renderWithTable(<PartyPanel />, { snapshot });
    expect(screen.getByRole('button', { name: 'Change order' })).toHaveAccessibleDescription(
      'Everyone in the party is dead.',
    );
  });

  it('offers no dead member as the recipient of a gift, and disables Give when everyone else is dead', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const [giver, ...others] = snapshot.game?.view.party ?? [];
    const last = others.pop();
    if (!giver || !last || others.length === 0) throw new Error('The party is too small.');
    for (const member of others) Object.assign(member, { current_hp: 0, conditions: ['dead'] });
    const sheet = <CharacterSheet memberId={giver.id} onClose={() => {}} />;
    const { user, unmount } = renderWithTable(sheet, { snapshot });
    await user.click(await screen.findByRole('tab', { name: 'Inventory' }));
    await user.click(screen.getByRole('button', { name: 'Give' }));
    const dialog = await screen.findByRole('dialog', { name: /Give from/ });
    await user.click(within(dialog).getByRole('combobox'));
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([last.name]);
    unmount();

    last.conditions = ['dead'];
    const alone = renderWithTable(sheet, { snapshot });
    await alone.user.click(await screen.findByRole('tab', { name: 'Inventory' }));
    expect(screen.getByRole('button', { name: 'Give' })).toHaveAccessibleDescription(
      'Nobody else in the party can take it.',
    );
  });
});

describe('marching order reasons', () => {
  it('disables Change order with a reason when one member is in the marching order', async () => {
    const snapshot = fixtureSnapshot('exploring', 'referee');
    const view = snapshot.game?.view;
    const first = view?.party[0];
    if (!view || !first) throw new Error('No party.');
    view.party = [first];
    renderWithTable(<PartyPanel />, { snapshot });
    const change = screen.getByRole('button', { name: 'Change order' });
    expect(change).toHaveAttribute('aria-disabled', 'true');
    expect(change).toHaveAccessibleDescription(`${first.name} is the only one in the marching order.`);
  });

  it('says why the first member cannot move forward and the last cannot move back', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const party = snapshot.game?.view.party ?? [];
    const first = party[0];
    const last = party[party.length - 1];
    const { user } = renderWithTable(<PartyPanel />, { snapshot });
    await user.click(screen.getByRole('button', { name: 'Change order' }));
    const forward = screen.getByRole('button', { name: `Move ${first?.name} forward` });
    expect(forward).toHaveAttribute('aria-disabled', 'true');
    expect(forward).toHaveAccessibleDescription(`${first?.name} is already first in the marching order.`);
    const back = screen.getByRole('button', { name: `Move ${last?.name} back` });
    expect(back).toHaveAttribute('aria-disabled', 'true');
    expect(back).toHaveAccessibleDescription(`${last?.name} is already last in the marching order.`);
    expect(screen.getByRole('button', { name: `Move ${party[1]?.name} forward` })).toBeEnabled();
  });
});

describe('CharacterSheet', () => {
  it("shows the member's numbers from the view", async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const brenna = snapshot.game?.view.party[0];
    renderWithTable(<CharacterSheet memberId={brenna?.id ?? null} onClose={() => {}} />, { snapshot });
    expect((await screen.findAllByRole('heading', { name: brenna?.name })).length).toBeGreaterThan(0);
    expect(screen.getByRole('img', { name: `Armour class ${brenna?.armour_class}` })).toBeInTheDocument();
    expect(
      screen.getByRole('group', { name: new RegExp(`^Strength ${brenna?.scores.str}`) }),
    ).toBeInTheDocument();
    expect(screen.getByText('Yours')).toBeInTheDocument();
    expect(screen.queryByText('You play this character')).not.toBeInTheDocument();
  });

  it('lists a lasting effect under its own name, with what it changes', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const brenna = snapshot.game?.view.party[0];
    if (snapshot.game == null || brenna === undefined) throw new Error('The fixture has no party.');
    const change = (kind: string, value: number, more: object = {}) => ({
      kind,
      value,
      versus_other_alignment: false,
      save_categories: [],
      melee_only: false,
      from_item: false,
      ...more,
    });
    snapshot.game.view.effects = [
      memberEffect({
        character_id: brenna.id,
        kind: 'lasting_modifier',
        modifier_handle: 'modifier:0f3a',
        label: "The idol's curse",
        modifiers: [
          change('attack_bonus', -2),
          change('damage_bonus', 1),
          change('save_bonus', -1),
          change('save_bonus', 2, { save_categories: ['breath', 'wands'] }),
          change('save_bonus', 2, { element: 'fire' }),
          change('ac_bonus', -2),
          change('ac_bonus', 1),
          change('strength_set', 3),
        ] as never,
      }),
    ];
    renderWithTable(<CharacterSheet memberId={brenna.id} onClose={() => {}} />, { snapshot });
    const effects = await screen.findByRole('list', { name: 'Active effects' });
    expect(within(effects).getByText("The idol's curse")).toBeInTheDocument();
    const parts = within(within(effects).getByRole('list')).getAllByRole('listitem');
    expect(parts.map((part) => part.textContent)).toEqual([
      '−2 to hit',
      '+1 to damage',
      '−1 to saving throws',
      '+2 to saving throws against dragon breath and magic wands',
      '+2 to saving throws against fire',
      'Armour class worse by 2',
      'Armour class better by 1',
      'Strength 3',
    ]);
  });

  it('unequips a worn item for a member in the player’s seat', async () => {
    const api = createFakeApi();
    const snapshot = fixtureSnapshot('exploring', 'player');
    api.sendCommand.mockResolvedValue(accepted(snapshot));
    const brenna = snapshot.game?.view.party[0];
    const { user, store } = renderWithTable(
      <CharacterSheet memberId={brenna?.id ?? null} onClose={() => {}} />,
      { api, snapshot },
    );
    await user.click(await screen.findByRole('tab', { name: 'Inventory' }));
    const armour = screen.getByText('Armour').closest('div') as HTMLElement;
    await user.click(within(armour).getByRole('button', { name: 'Unequip' }));
    expect(api.sendCommand).toHaveBeenCalledWith(
      store.getState().tableId,
      { command_type: 'unequip_item', character_id: brenna?.id, item_id: 'leather' },
      snapshot.game?.revision,
    );
  });

  it("disables actions for a member in another player's seat and says why", async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const osric = snapshot.game?.view.party.find((m) => m.name === 'Osric');
    const { user } = renderWithTable(<CharacterSheet memberId={osric?.id ?? null} onClose={() => {}} />, {
      snapshot,
    });
    await user.click(await screen.findByRole('tab', { name: 'Inventory' }));
    expect(screen.getByText('Ruth plays Osric.', { ignore: '[hidden]' })).toBeInTheDocument();
    const buttons = screen.getAllByRole('button', { name: 'Unequip' });
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).toHaveAccessibleDescription('Ruth plays Osric.');
    }
  });

  it('says what to choose while nothing is chosen to give or drop', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const brenna = snapshot.game?.view.party[0];
    const { user } = renderWithTable(<CharacterSheet memberId={brenna?.id ?? null} onClose={() => {}} />, {
      snapshot,
    });
    await user.click(await screen.findByRole('tab', { name: 'Inventory' }));
    await user.click(screen.getByRole('button', { name: 'Drop' }));
    const dialog = await screen.findByRole('dialog', { name: /Drop from/ });
    const submit = within(dialog).getByRole('button', { name: 'Drop' });
    expect(submit).toHaveAttribute('aria-disabled', 'true');
    expect(submit).toHaveAccessibleDescription('Nothing is chosen.');
    await user.click(within(dialog).getByRole('button', { name: 'More torches' }));
    expect(within(dialog).getByRole('button', { name: 'Drop' })).not.toHaveAttribute('aria-disabled');
  });

  it('disables Give with a reason when no one else is in the party, and Give and Drop when nothing is carried', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const view = snapshot.game?.view;
    if (!view) throw new Error('No view.');
    const brenna = view.party[0];
    if (!brenna) throw new Error('No Brenna.');
    view.party = [brenna];
    const { user, unmount } = renderWithTable(<CharacterSheet memberId={brenna.id} onClose={() => {}} />, {
      snapshot,
    });
    await user.click(await screen.findByRole('tab', { name: 'Inventory' }));
    const give = screen.getByRole('button', { name: 'Give' });
    expect(give).toHaveAttribute('aria-disabled', 'true');
    expect(give).toHaveAccessibleDescription('Nobody else in the party can take it.');
    expect(screen.getByRole('button', { name: 'Drop' })).not.toHaveAttribute('aria-disabled');
    unmount();

    const empty = fixtureSnapshot('exploring', 'player');
    const bare = empty.game?.view.party[0];
    if (!bare) throw new Error('No member.');
    (bare as { inventory: unknown }).inventory = {
      items: [],
      wielded: [],
      valuables: [],
      purse: { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 },
    };
    const second = renderWithTable(<CharacterSheet memberId={bare.id} onClose={() => {}} />, {
      snapshot: empty,
    });
    await second.user.click(await screen.findByRole('tab', { name: 'Inventory' }));
    for (const name of ['Give', 'Drop']) {
      const button = screen.getByRole('button', { name });
      expect(button).toHaveAttribute('aria-disabled', 'true');
      expect(button).toHaveAccessibleDescription(`${bare.name} isn't carrying anything.`);
    }
    second.unmount();

    // An equipped magic item can be handed over, so a member who carries only that can still give and drop.
    const ringed = fixtureSnapshot('exploring', 'player');
    const wearer = ringed.game?.view.party[0];
    if (!wearer) throw new Error('No member.');
    (wearer as { inventory: unknown }).inventory = {
      items: [],
      wielded: [],
      valuables: [],
      rings: [
        {
          instance_type: 'magic_item',
          instance_id: 'magic-item-0009',
          template_id: 'ring_of_protection_1',
          name: 'Ring of protection +1',
        },
      ],
      purse: { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 },
    };
    const third = renderWithTable(<CharacterSheet memberId={wearer.id} onClose={() => {}} />, {
      snapshot: ringed,
    });
    await third.user.click(await screen.findByRole('tab', { name: 'Inventory' }));
    for (const name of ['Give', 'Drop'])
      expect(screen.getByRole('button', { name })).not.toHaveAttribute('aria-disabled');
  });

  it('offers Light dropped oil only when the pile on the party’s cell holds a flask of oil', async () => {
    const light = async (contents: Array<{ item_id: string; quantity: number }>) => {
      const snapshot = fixtureSnapshot('exploring', 'player');
      const view = snapshot.game?.view;
      const brenna = view?.party[0];
      if (!view || !brenna) throw new Error('No view.');
      view.piles = { 'cell:priory:1:14,22': pileView({ contents }) };
      const { user, unmount } = renderWithTable(<CharacterSheet memberId={brenna.id} onClose={() => {}} />, {
        snapshot,
      });
      await user.click(await screen.findByRole('tab', { name: 'Inventory' }));
      const offered = screen.queryByRole('button', { name: 'Light dropped oil' }) !== null;
      unmount();
      return offered;
    };
    expect(await light([{ item_id: 'rope', quantity: 1 }])).toBe(false);
    expect(await light([{ item_id: 'oil_flask', quantity: 2 }])).toBe(true);
  });

  it.each(['dies', 'leaves the party'])('asks for another recipient when the chosen one %s', async (how) => {
    const api = createFakeApi();
    const snapshot = fixtureSnapshot('exploring', 'player');
    api.sendCommand.mockResolvedValue(accepted(snapshot));
    const [brenna, wren, osric] = snapshot.game?.view.party ?? [];
    if (!brenna || !wren || !osric || !snapshot.game) throw new Error('The fixture party changed.');
    const { user, store } = renderWithTable(<CharacterSheet memberId={brenna.id} onClose={() => {}} />, {
      api,
      snapshot,
    });
    await user.click(await screen.findByRole('tab', { name: 'Inventory' }));
    await user.click(screen.getByRole('button', { name: 'Give' }));
    const dialog = await screen.findByRole('dialog', { name: /Give from/ });
    await user.click(within(dialog).getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: osric.name }));
    await user.click(within(dialog).getByRole('button', { name: 'More torches' }));
    const give = within(dialog).getByRole('button', { name: 'Give' });
    expect(give).toBeEnabled();

    const game = structuredClone(snapshot.game);
    game.revision += 1;
    game.view.party = game.view.party.flatMap((member) =>
      member.id !== osric.id
        ? [member]
        : how === 'dies'
          ? [{ ...member, current_hp: 0, conditions: ['dead'] }]
          : [],
    );
    act(() => store.getState().receiveGame(game));
    const to = within(dialog).getByRole('combobox');
    expect(to).toHaveTextContent('Choose a party member');
    expect(give).toHaveAttribute('aria-disabled', 'true');
    expect(give).toHaveAccessibleDescription('Choose a party member.');
    await user.click(give);
    expect(api.sendCommand).not.toHaveBeenCalled();

    await user.click(to);
    await user.click(await screen.findByRole('option', { name: wren.name }));
    await user.click(give);
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalled());
    expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({
      command_type: 'give_items',
      recipient_id: wren.id,
    });
  });

  it('gives items one unit per entry with the coins', async () => {
    const api = createFakeApi();
    const snapshot = fixtureSnapshot('exploring', 'player');
    api.sendCommand.mockResolvedValue(accepted(snapshot));
    const [brenna, wren] = snapshot.game?.view.party ?? [];
    const { user, store } = renderWithTable(
      <CharacterSheet memberId={brenna?.id ?? null} onClose={() => {}} />,
      { api, snapshot },
    );
    await user.click(await screen.findByRole('tab', { name: 'Inventory' }));
    await user.click(screen.getByRole('button', { name: 'Give' }));
    const dialog = await screen.findByRole('dialog', { name: /Give from/ });
    await user.click(within(dialog).getByRole('button', { name: 'More torches' }));
    await user.click(within(dialog).getByRole('button', { name: 'More torches' }));
    await user.click(within(dialog).getByRole('button', { name: 'More gold pieces' }));
    await user.click(within(dialog).getByRole('button', { name: 'Give' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalled());
    const command = api.sendCommand.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(store.getState().tableId).toBe(api.sendCommand.mock.calls[0]?.[0]);
    expect(command).toMatchObject({
      command_type: 'give_items',
      character_id: brenna?.id,
      recipient_id: wren?.id,
      item_ids: ['torch', 'torch'],
      coins: { gp: 1 },
    });
  });
});

describe('StoredCharacterCard', () => {
  it('opens the stored sheet and lets the owner delete the character after confirming', async () => {
    const api = createFakeApi();
    const character = stored as unknown as StoredCharacter;
    api.listCharacters.mockResolvedValue({
      items: [
        { id: character.id, name: character.name, class_id: 'fighter', level: 1, max_hp: 6, created_at: '' },
      ],
    });
    api.getCharacter.mockResolvedValue(character);
    api.deleteCharacter.mockResolvedValue(undefined);
    const { user } = renderWithTable(
      <StoredCharacterCard
        characterId={character.id}
        summary={{ name: character.name, class_id: 'fighter', level: 1 }}
      />,
      { api, snapshot: fixtureSnapshot('lobby', 'player') },
    );
    await user.click(screen.getByRole('button', { name: character.name }));
    expect(await screen.findByRole('group', { name: /^Strength 15/ })).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Delete character' }));
    const confirm = await screen.findByRole('alertdialog');
    expect(api.deleteCharacter).not.toHaveBeenCalled();
    await user.click(within(confirm).getByRole('button', { name: 'Delete character' }));
    await waitFor(() => expect(api.deleteCharacter).toHaveBeenCalledWith(character.id));
  });
});

describe('rules links', () => {
  it('opens the compendium from the class name', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const brenna = snapshot.game?.view.party[0];
    const { user } = renderWithTable(<CharacterSheet memberId={brenna?.id ?? null} onClose={() => {}} />, {
      snapshot,
    });
    await user.click(await screen.findByRole('button', { name: 'Fighter' }));
    expect(useTableUi.getState().compendiumEntry).toEqual({ kind: 'classes', id: 'fighter' });
  });

  it('never links a masked magic item', () => {
    const [entry] = readInventory({
      items: [
        {
          instance_type: 'magic_item',
          instance_id: 'magic-item-0001',
          display: 'a potion',
          identified: false,
        },
      ],
    }).pack;
    expect(entry && entryRule(entry)).toBeNull();
  });
});

describe('party light', () => {
  it("leaves the party light to the map and shows each lit member's light on their row", () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const game = snapshot.game;
    const brenna = game?.view.party[0];
    if (!game || !brenna) throw new Error('no game');
    game.view.effects = [
      memberEffect({
        character_id: brenna.id,
        kind: 'light',
        remaining_rounds: 359,
        light_source: 'torch',
        in_hand: false,
      }),
    ];
    renderWithTable(<PartyPanel />, { snapshot });
    expect(screen.queryByText('The party has no light.')).toBeNull();
    expect(screen.getByText('Torch, about 6 turns left')).toBeInTheDocument();
  });
});

describe('combat playback', () => {
  it('keeps the hit points from before the round while the round plays back', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const { store } = renderWithTable(<PartyPanel />, { snapshot });
    const game = store.getState().game;
    if (!game) throw new Error('no game');
    const first = game.view.party[0];
    if (!first) throw new Error('no member');
    useCombatStage.getState().setPlaying(true);
    const hurt = {
      ...game,
      revision: game.revision + 1,
      view: {
        ...game.view,
        party: [{ ...first, current_hp: 0, conditions: ['dead'] }, ...game.view.party.slice(1)],
      },
    };
    act(() => store.getState().receiveGame(hurt));
    expect(screen.queryByText('Dead')).toBeNull();
    act(() => useCombatStage.getState().setPlaying(false));
    expect(await screen.findByText('Dead')).toBeInTheDocument();
  });

  it('offers to wake nobody while the round that puts them to sleep plays back', async () => {
    const { store } = renderWithTable(<PartyPanel />, { snapshot: fixtureSnapshot('exploring', 'player') });
    const game = store.getState().game;
    if (!game) throw new Error('no game');
    const [sleeper] = game.view.party;
    if (!sleeper) throw new Error('no member');
    act(() => useCombatStage.getState().setPlaying(true));
    act(() =>
      store.getState().receiveGame({
        ...game,
        revision: game.revision + 1,
        commands: [
          ...game.commands,
          { command_type: 'wake_member', kind: 'play', class: 'member', member_field: 'character_id' },
        ],
        view: { ...game.view, wake_member_rejections: { [sleeper.id]: { 'character-0002': [] } } },
      }),
    );
    expect(screen.queryByRole('button', { name: `Wake ${sleeper.name}` })).toBeNull();
    act(() => useCombatStage.getState().setPlaying(false));
    expect(await screen.findByRole('button', { name: `Wake ${sleeper.name}` })).toBeInTheDocument();
  });
});

/** The parts of a spell template the spells tab reads. */
function spellTemplate(
  id: string,
  name: string,
  extra: {
    range?: string;
    feet?: number;
    duration?: string;
    reversed?: { name: string; mode: string };
    modes?: Array<{ key: string; display_name: string; prose: string; targeting?: { mode: string } }>;
    intro?: string;
  } = {},
) {
  return {
    id,
    name,
    spell_list: 'magic_user',
    level: 1,
    range: extra.range ?? '60 feet',
    range_spec:
      extra.feet === undefined ? { kind: 'special', feet: null } : { kind: 'feet', feet: extra.feet },
    duration: extra.duration ?? 'Instant',
    intro: extra.intro ?? `${name} does something.`,
    modes: extra.modes ?? [
      { key: id, display_name: name, prose: `${name} does something.`, targeting: { mode: 'single' } },
    ],
    reversed_form: extra.reversed
      ? {
          name: extra.reversed.name,
          prose: '',
          modes: [
            {
              key: extra.reversed.mode,
              display_name: extra.reversed.name,
              prose: '',
              targeting: { mode: 'single' },
            },
          ],
        }
      : null,
  };
}

/** An API whose rules catalog has Sleep and Light, and neither of the adventure's bundled spells. */
function spellApi() {
  const api = createFakeApi();
  api.fullCatalog.mockImplementation(async (name) =>
    name === 'spells'
      ? ({
          catalog: name,
          total: 2,
          items: [
            spellTemplate('sleep', 'Sleep', { range: '240’', duration: '4d4 turns' }),
            spellTemplate('light_mu', 'Light', { reversed: { name: 'Darkness', mode: 'darkness' } }),
          ],
        } as never)
      : ({ catalog: name, total: 0, items: [] } as never),
  );
  return api;
}

type ViewMember = NonNullable<ReturnType<typeof fixtureSnapshot>['game']>['view']['party'][number];

/** One usage as the view's `spell_modes` states it: a single-target usage unless the overrides say otherwise. */
function modeView(key: string, displayName: string, overrides: Partial<SpellModeView> = {}): SpellModeView {
  return {
    key,
    display_name: displayName,
    manual: false,
    targeting: 'single',
    min_targets: 1,
    max_targets: 1,
    one_target_per_missile: false,
    scroll_missile_count: null,
    accepts_cells: false,
    accepts_doors: false,
    target_group: 'none',
    ...overrides,
  };
}

/**
 * The town snapshot with one member changed into a caster, and the view's spell maps set. The fixture's Osric is a
 * 1st-level cleric with five empty slots, and Wren is a thief.
 */
function casterSnapshot(
  index: number,
  member: Partial<ViewMember>,
  spells: {
    names?: Record<string, string>;
    levels?: Record<string, number>;
    reversed?: Record<string, string>;
    modes?: Record<string, SpellModeView[]>;
    reversedModes?: Record<string, SpellModeView[]>;
  },
) {
  const snapshot = fixtureSnapshot('town', 'player');
  const view = snapshot.game?.view;
  const base = view?.party[index];
  if (!view || !base) throw new Error('no member');
  const caster = {
    ...base,
    memorized_spells: [],
    learnable_spells: [],
    missile_counts: {},
    reversed_missile_counts: {},
    mode_missile_counts: {},
    reversed_mode_missile_counts: {},
    ...member,
  };
  view.party[index] = caster;
  view.spell_names = { ...view.spell_names, ...spells.names };
  view.spell_levels = { ...view.spell_levels, ...spells.levels };
  view.reversed_spell_names = { ...view.reversed_spell_names, ...spells.reversed };
  view.spell_modes = { ...view.spell_modes, ...spells.modes };
  view.reversed_spell_modes = { ...view.reversed_spell_modes, ...spells.reversedModes };
  return { snapshot, caster };
}

/** A level 2 magic-user with Sleep and Light in the book, as Wren, who is played by the viewer's user. */
function mageSnapshot(member: Partial<ViewMember> = {}) {
  return casterSnapshot(
    1,
    {
      class_id: 'magic_user',
      class_name: 'Magic-user',
      level: 2,
      reverses_at: 'memorize',
      spell_slots: [2, 0, 0, 0, 0, 0],
      spell_book: ['sleep', 'light_mu'],
      preparable_spells: ['sleep', 'light_mu'],
      ...member,
    },
    {
      names: { sleep: 'Sleep', light_mu: 'Light' },
      levels: { sleep: 1, light_mu: 1 },
      reversed: { light_mu: 'Darkness' },
      modes: {
        sleep: [modeView('cast', 'Cast', { targeting: 'hd_budget', max_targets: null })],
        light_mu: [
          modeView('conjure', 'Conjure light', { accepts_cells: true }),
          modeView('blind', 'Blind a creature'),
          modeView('cancel', 'Cancel darkness', { accepts_cells: true }),
        ],
      },
      reversedModes: { light_mu: [modeView('darkness', 'Darkness', { accepts_cells: true })] },
    },
  );
}

async function openSpells(user: ReturnType<typeof renderWithTable>['user']) {
  await user.click(await screen.findByRole('tab', { name: 'Spells' }));
}

describe('the spells tab, from the view', () => {
  it("lists a cleric's bundled spell by level with the level's count, and no reversed row", async () => {
    const { snapshot, caster } = casterSnapshot(
      1,
      {
        class_id: 'cleric',
        class_name: 'Cleric',
        level: 2,
        reverses_at: 'cast',
        spell_book: [],
        spell_slots: [1, 0, 0, 0, 0],
        preparable_spells: ['cure_light_wounds', 'lantern_ward'],
      },
      {
        names: { cure_light_wounds: 'Cure Light Wounds', lantern_ward: 'Lantern Ward' },
        levels: { cure_light_wounds: 1, lantern_ward: 1 },
        reversed: { lantern_ward: 'Lantern Snuff' },
      },
    );
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api: spellApi(),
    });
    await openSpells(user);
    // With nothing memorized, the one Prepare button is the empty state's.
    expect(screen.getByText('No spells memorized')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Prepare spells' }));
    const dialog = await screen.findByRole('dialog', { name: "Prepare Wren's spells" });
    expect(dialog).not.toHaveAccessibleDescription(/replace/);
    const level = within(dialog).getByRole('region', { name: '1st-level spells' });
    expect(level).toHaveTextContent('0 of 1 slots chosen');
    expect(within(level).getByText('Lantern Ward')).toBeInTheDocument();
    expect(within(level).getByRole('spinbutton', { name: 'Copies of Lantern Ward' })).toBeInTheDocument();
    // A cleric reverses a spell as it's cast, so the dialog has no row for Lantern Snuff.
    expect(within(dialog).queryByText('Lantern Snuff')).toBeNull();
    expect(within(dialog).queryByText('Reversed')).toBeNull();
    const prepare = within(dialog).getByRole('button', { name: 'Prepare spells' });
    expect(prepare).toHaveAttribute('aria-disabled', 'true');
    expect(prepare).toHaveAccessibleDescription('Choose a spell to prepare.');
    await user.click(within(level).getByRole('button', { name: 'More copies of Lantern Ward' }));
    expect(level).toHaveTextContent('1 of 1 slots chosen');
    expect(
      within(level).getByRole('spinbutton', { name: 'Copies of Cure Light Wounds' }),
    ).toHaveAccessibleDescription('No 1st-level slots left.');
  });

  it('gives a book spell with a reverse its own row, and sends the reversed copies', async () => {
    const { snapshot, caster } = mageSnapshot();
    const api = spellApi();
    const game = snapshot.game;
    if (!game) throw new Error('no game');
    api.sendCommand.mockResolvedValue(accepted(snapshot));
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api,
    });
    await openSpells(user);
    await user.click(screen.getByRole('button', { name: 'Prepare spells' }));
    const dialog = await screen.findByRole('dialog', { name: "Prepare Wren's spells" });
    // The first choice is one copy of each book spell, which fills both slots.
    expect(within(dialog).getByRole('region', { name: '1st-level spells' })).toHaveTextContent(
      '2 of 2 slots chosen',
    );
    expect(within(dialog).getByText('Reversed')).toBeInTheDocument();
    const darkness = within(dialog).getByRole('spinbutton', { name: 'Copies of Darkness' });
    expect(darkness).toHaveValue('0');
    await user.click(within(dialog).getByRole('button', { name: 'Fewer copies of Light' }));
    await user.click(within(dialog).getByRole('button', { name: 'More copies of Darkness' }));
    await user.click(within(dialog).getByRole('button', { name: 'Prepare spells' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalled());
    expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({
      command_type: 'prepare_spells',
      character_id: caster.id,
      selections: [{ spell_id: 'sleep' }, { spell_id: 'light_mu', reversed: true }],
    });
  });

  it("keeps a refusal in the prepare dialog, as the refusal's sentence alone", async () => {
    const { snapshot, caster } = mageSnapshot();
    const api = spellApi();
    const game = snapshot.game;
    if (!game) throw new Error('no game');
    api.sendCommand.mockResolvedValue({
      accepted: false,
      rejections: [{ code: 'magic.memorize.needs_sleep', params: { character: caster.id } }],
      events: [],
      messages: [],
      game,
    } as unknown as CommandResult);
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api,
    });
    await openSpells(user);
    await user.click(screen.getByRole('button', { name: 'Prepare spells' }));
    const dialog = await screen.findByRole('dialog', { name: /Prepare/ });
    await user.click(within(dialog).getByRole('button', { name: 'Prepare spells' }));
    expect(await within(dialog).findByText(/rest/i)).toBeInTheDocument();
    expect(within(dialog).queryByText("Couldn't prepare spells")).toBeNull();
  });

  it("shows a custom caster's slots from the view, without the class catalog", async () => {
    const { snapshot, caster } = casterSnapshot(
      1,
      {
        class_id: 'hedge_mage',
        class_name: 'Hedge Mage',
        level: 2,
        spell_slots: [2, 0, 0, 0, 0, 0],
        spell_book: ['sleep'],
        preparable_spells: ['sleep'],
        memorized_spells: [{ spell_id: 'sleep' }],
      },
      { names: { sleep: 'Sleep' }, levels: { sleep: 1 } },
    );
    const api = spellApi();
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api,
    });
    await openSpells(user);
    const slots = screen.getByLabelText('Spell slots');
    expect(slots).toHaveTextContent('1st level1 of 2 memorized');
    expect(slots).not.toHaveTextContent('2nd level');
    expect((await screen.findAllByText('1st level · Range: 240’ · 4d4 turns')).length).toBeGreaterThan(0);
    expect(api.fullCatalog).not.toHaveBeenCalledWith('classes');
  });

  it('says a 1st-level cleric has no spell slots, and offers nothing to prepare', async () => {
    const snapshot = fixtureSnapshot('town', 'player');
    const osric = snapshot.game?.view.party[2];
    if (!osric) throw new Error('no Osric');
    expect(osric.spell_slots).toEqual([0, 0, 0, 0, 0]);
    const { user } = renderWithTable(<CharacterSheet memberId={osric.id} onClose={() => {}} />, {
      snapshot,
      api: spellApi(),
    });
    await openSpells(user);
    expect(screen.getByText('No spell slots')).toBeInTheDocument();
    expect(screen.queryByLabelText('Spell slots')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Prepare spells' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Spell book' })).toBeNull();
  });

  it('learns a bundled spell from the list bxapi gives', async () => {
    const { snapshot, caster } = mageSnapshot({ learnable_spells: ['ember_dart'] });
    if (snapshot.game) {
      snapshot.game.view.spell_names.ember_dart = 'Ember Dart';
      snapshot.game.view.spell_levels.ember_dart = 1;
    }
    const api = spellApi();
    api.getSessionSpell.mockResolvedValue(spellTemplate('ember_dart', 'Ember Dart') as never);
    api.sendCommand.mockResolvedValue(accepted(snapshot));
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api,
    });
    await openSpells(user);
    await user.click(screen.getByRole('button', { name: 'Learn a spell' }));
    const dialog = await screen.findByRole('dialog', { name: 'Learn a spell' });
    // With one spell to learn, it is already chosen.
    const learn = within(dialog).getByRole('button', { name: 'Learn Ember Dart' });
    expect(learn).not.toHaveAttribute('aria-disabled');
    await user.click(within(dialog).getByRole('combobox', { name: 'Spell' }));
    const option = await screen.findByRole('option', { name: /Ember Dart/ });
    // Every spell on the list is 1st level, so no option repeats it.
    expect(option).not.toHaveTextContent('1st level');
    await user.click(option);
    await user.click(within(dialog).getByRole('button', { name: 'Learn Ember Dart' }));
    await waitFor(() =>
      expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({
        command_type: 'learn_spell',
        character_id: caster.id,
        spell_id: 'ember_dart',
      }),
    );
  });

  it('disables Learn a spell with a reason when bxapi lists nothing to learn', async () => {
    const { snapshot, caster } = mageSnapshot({ learnable_spells: [] });
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api: spellApi(),
    });
    await openSpells(user);
    const learn = screen.getByRole('button', { name: 'Learn a spell' });
    expect(learn).toHaveAttribute('aria-disabled', 'true');
    expect(learn).toHaveAccessibleDescription("Wren can't learn a new spell now.");
  });

  it("loads a bundled spell's details from the game, and names it without a rules link", async () => {
    const { snapshot, caster } = mageSnapshot({
      spell_book: ['ember_dart'],
      preparable_spells: ['ember_dart'],
      memorized_spells: [{ spell_id: 'ember_dart' }],
    });
    if (snapshot.game) {
      snapshot.game.view.spell_names.ember_dart = 'Ember Dart';
      snapshot.game.view.spell_levels.ember_dart = 1;
    }
    const api = spellApi();
    api.getSessionSpell.mockResolvedValue(spellTemplate('ember_dart', 'Ember Dart') as never);
    const { user, store } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api,
    });
    await openSpells(user);
    const memorized = screen.getByRole('heading', { name: 'Memorized spells' }).closest('section');
    if (!memorized) throw new Error('no section');
    expect(await within(memorized).findByText('1st level · Range: 60 feet · Instant')).toBeInTheDocument();
    expect(api.getSessionSpell).toHaveBeenCalledWith(store.getState().tableId, 'ember_dart');
    expect(within(memorized).queryByRole('button', { name: 'Ember Dart' })).toBeNull();
    expect(within(memorized).getByText('Ember Dart')).toBeInTheDocument();
  });

  it("says when a bundled spell's details didn't load, and keeps its level", async () => {
    const { snapshot, caster } = mageSnapshot({
      spell_book: ['ember_dart'],
      preparable_spells: ['ember_dart'],
      memorized_spells: [{ spell_id: 'ember_dart' }],
    });
    if (snapshot.game) {
      snapshot.game.view.spell_names.ember_dart = 'Ember Dart';
      snapshot.game.view.spell_levels.ember_dart = 1;
    }
    const api = spellApi();
    api.getSessionSpell.mockRejectedValue(new Error('offline'));
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api,
    });
    await openSpells(user);
    const memorized = screen.getByRole('heading', { name: 'Memorized spells' }).closest('section');
    if (!memorized) throw new Error('no section');
    await waitFor(() => expect(api.getSessionSpell).toHaveBeenCalled());
    // The card's meta line keeps the level from the view, beside the slot display's own "1st level".
    await waitFor(() => expect(within(memorized).getAllByText('1st level')).toHaveLength(2));
    expect(within(memorized).queryByText(/Range:/)).toBeNull();
    await user.click(within(memorized).getByRole('button', { name: 'About Ember Dart' }));
    expect(await screen.findByText("This spell's details didn't load.")).toBeInTheDocument();
  });

  it("casts a cleric's spell in reverse with the reversed form's own mode", async () => {
    const { snapshot, caster } = casterSnapshot(
      1,
      {
        class_id: 'cleric',
        class_name: 'Cleric',
        level: 2,
        reverses_at: 'cast',
        spell_book: [],
        spell_slots: [1, 0, 0, 0, 0],
        preparable_spells: ['lantern_ward'],
        memorized_spells: [{ spell_id: 'lantern_ward' }],
      },
      {
        names: { lantern_ward: 'Lantern Ward' },
        levels: { lantern_ward: 1 },
        reversed: { lantern_ward: 'Lantern Snuff' },
        modes: { lantern_ward: [modeView('cast', 'Cast')] },
        reversedModes: { lantern_ward: [modeView('snuff', 'Snuff')] },
      },
    );
    const api = spellApi();
    api.getSessionSpell.mockResolvedValue(
      spellTemplate('lantern_ward', 'Lantern Ward', {
        reversed: { name: 'Lantern Snuff', mode: 'snuff' },
      }) as never,
    );
    api.sendCommand.mockResolvedValue(accepted(snapshot));
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api,
    });
    await openSpells(user);
    await user.click(screen.getByRole('button', { name: 'Cast' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cast Lantern Ward' });
    expect(dialog).not.toHaveAccessibleDescription(/round/);
    const cast = within(dialog).getByRole('button', { name: 'Cast' });
    expect(cast).toHaveAccessibleDescription('Choose a target first.');
    // With one way to cast and one target, focus starts on Target.
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: 'Target' })).toHaveFocus());
    await user.click(await within(dialog).findByRole('checkbox', { name: 'Cast Lantern Snuff instead' }));
    // The title names the form the checkbox chose.
    expect(screen.getByRole('dialog', { name: 'Cast Lantern Snuff' })).toBe(dialog);
    await user.click(within(dialog).getByRole('checkbox', { name: 'Cast Lantern Snuff instead' }));
    expect(screen.getByRole('dialog', { name: 'Cast Lantern Ward' })).toBe(dialog);
    await user.click(within(dialog).getByRole('checkbox', { name: 'Cast Lantern Snuff instead' }));
    await user.click(within(dialog).getByRole('combobox', { name: 'Target' }));
    await user.click(await screen.findByRole('option', { name: 'Brenna' }));
    await user.click(within(dialog).getByRole('button', { name: 'Cast' }));
    await waitFor(() =>
      expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({
        command_type: 'cast_spell',
        character_id: caster.id,
        spell_id: 'lantern_ward',
        mode: 'snuff',
        reversed: true,
        targets: ['character-0001'],
      }),
    );
  });

  describe('a door spell', () => {
    function holdPortal(doors: Array<{ ref: string; direction: string; door_open: boolean }> | undefined) {
      const { snapshot, caster } = casterSnapshot(
        1,
        {
          class_id: 'magic_user',
          class_name: 'Magic-user',
          level: 1,
          spell_slots: [1, 0, 0, 0, 0, 0],
          spell_book: ['hold_portal'],
          preparable_spells: ['hold_portal'],
          memorized_spells: [{ spell_id: 'hold_portal' }],
        },
        {
          names: { hold_portal: 'Hold Portal' },
          levels: { hold_portal: 1 },
          modes: { hold_portal: [modeView('cast', 'Cast', { accepts_doors: true })] },
        },
      );
      const view = snapshot.game?.view;
      if (!view) throw new Error('no view');
      if (doors === undefined) delete (view as Partial<typeof view>).door_targets;
      else view.door_targets = doors;
      const api = spellApi();
      api.getSessionSpell.mockResolvedValue(spellTemplate('hold_portal', 'Hold Portal') as never);
      api.sendCommand.mockResolvedValue(accepted(snapshot));
      return { snapshot, caster, api };
    }

    async function openCast(setup: ReturnType<typeof holdPortal>) {
      const { user } = renderWithTable(<CharacterSheet memberId={setup.caster.id} onClose={() => {}} />, {
        snapshot: setup.snapshot,
        api: setup.api,
      });
      await openSpells(user);
      await user.click(screen.getByRole('button', { name: 'Cast' }));
      const dialog = await screen.findByRole('dialog', { name: 'Cast Hold Portal' });
      return { user, dialog };
    }

    it('chooses the only closed door and sends its reference as given', async () => {
      const setup = holdPortal([
        { ref: 'door:priory:1:2,20:north', direction: 'north', door_open: false },
        { ref: 'door:priory:1:3,19:west', direction: 'east', door_open: true },
      ]);
      const { user, dialog } = await openCast(setup);
      const door = within(dialog).getByRole('combobox', { name: 'Door' });
      expect(door).toHaveTextContent('The door to the north');
      expect(within(dialog).queryByRole('combobox', { name: 'Target' })).toBeNull();
      await user.click(within(dialog).getByRole('button', { name: 'Cast' }));
      await waitFor(() =>
        expect(setup.api.sendCommand.mock.calls[0]?.[1]).toEqual({
          command_type: 'cast_spell',
          character_id: setup.caster.id,
          spell_id: 'hold_portal',
          mode: 'cast',
          reversed: false,
          targets: ['door:priory:1:2,20:north'],
        }),
      );
    });

    it('asks for a door when two are closed', async () => {
      const setup = holdPortal([
        { ref: 'door:priory:1:2,19:north', direction: 'north', door_open: false },
        { ref: 'door:priory:1:2,20:north', direction: 'south', door_open: false },
      ]);
      const { user, dialog } = await openCast(setup);
      const cast = within(dialog).getByRole('button', { name: 'Cast' });
      expect(cast).toHaveAccessibleDescription('Choose a door.');
      expect(within(dialog).getByRole('combobox', { name: 'Door' })).toHaveTextContent('Choose a door');
      await user.click(within(dialog).getByRole('combobox', { name: 'Door' }));
      await user.click(await screen.findByRole('option', { name: 'The door to the south' }));
      expect(cast).not.toHaveAccessibleDescription('Choose a door.');
      await user.click(cast);
      await waitFor(() =>
        expect(setup.api.sendCommand.mock.calls[0]?.[1]).toMatchObject({
          targets: ['door:priory:1:2,20:north'],
        }),
      );
    });

    it.each([
      [
        'no door beside the party is closed',
        [{ ref: 'door:priory:1:2,19:north', direction: 'north', door_open: true }],
      ],
      ['the view has no doors', undefined],
    ])('says why it can go nowhere when %s', async (_case, doors) => {
      const { dialog } = await openCast(holdPortal(doors));
      const select = within(dialog).getByRole('combobox', { name: 'Door' });
      expect(select).toHaveAttribute('aria-disabled', 'true');
      expect(select).toHaveAccessibleDescription("There's no closed door beside the party.");
      expect(within(dialog).getByRole('button', { name: 'Cast' })).toHaveAccessibleDescription(
        "There's no closed door beside the party.",
      );
    });
  });

  it('leaves out a memorized copy of a spell bxapi no longer lists as preparable', async () => {
    const { snapshot, caster } = casterSnapshot(
      1,
      {
        class_id: 'magic_user',
        class_name: 'Magic-user',
        level: 1,
        spell_slots: [1, 0, 0, 0, 0, 0],
        spell_book: ['sleep'],
        preparable_spells: ['sleep'],
        memorized_spells: [{ spell_id: 'foreign_spell' }],
      },
      { names: { sleep: 'Sleep' }, levels: { sleep: 1 } },
    );
    const api = spellApi();
    api.sendCommand.mockResolvedValue(accepted(snapshot));
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api,
    });
    await openSpells(user);
    await user.click(screen.getByRole('button', { name: 'Prepare spells' }));
    const dialog = await screen.findByRole('dialog', { name: "Prepare Wren's spells" });
    expect(within(dialog).getByRole('region', { name: '1st-level spells' })).toHaveTextContent(
      '0 of 1 slots chosen',
    );
    expect(within(dialog).getByRole('button', { name: 'Prepare spells' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await user.click(within(dialog).getByRole('button', { name: 'More copies of Sleep' }));
    await user.click(within(dialog).getByRole('button', { name: 'Prepare spells' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalled());
    expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({
      command_type: 'prepare_spells',
      character_id: caster.id,
      selections: [{ spell_id: 'sleep' }],
    });
  });

  it('sends only the spells the prepare dialog still shows after the view changes under it', async () => {
    const { snapshot, caster } = casterSnapshot(
      1,
      {
        class_id: 'magic_user',
        class_name: 'Magic-user',
        level: 3,
        spell_slots: [1, 1, 0, 0, 0, 0],
        spell_book: ['sleep', 'web'],
        preparable_spells: ['sleep', 'web'],
        memorized_spells: [{ spell_id: 'sleep' }, { spell_id: 'web' }],
      },
      { names: { sleep: 'Sleep', web: 'Web' }, levels: { sleep: 1, web: 2 } },
    );
    const api = spellApi();
    api.getSessionSpell.mockResolvedValue(spellTemplate('web', 'Web') as never);
    api.sendCommand.mockResolvedValue(accepted(snapshot));
    const { user, store } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api,
    });
    await openSpells(user);
    await user.click(screen.getByRole('button', { name: 'Prepare spells' }));
    const dialog = await screen.findByRole('dialog', { name: "Prepare Wren's spells" });
    expect(within(dialog).getByRole('region', { name: '2nd-level spells' })).toBeInTheDocument();
    const game = store.getState().game;
    if (!game) throw new Error('no game');
    const changed = {
      ...game,
      revision: game.revision + 1,
      view: {
        ...game.view,
        party: game.view.party.map((m) =>
          m.id === caster.id ? { ...m, spell_slots: [1, 0, 0, 0, 0, 0], preparable_spells: ['sleep'] } : m,
        ),
      },
    };
    act(() => store.getState().receiveGame(changed));
    expect(within(dialog).queryByRole('region', { name: '2nd-level spells' })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Prepare spells' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalled());
    expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({
      command_type: 'prepare_spells',
      character_id: caster.id,
      selections: [{ spell_id: 'sleep' }],
    });
  });

  it('moves focus to the memorized spells heading when the first preparation removes its button', async () => {
    const { snapshot, caster } = mageSnapshot();
    const api = spellApi();
    const game = snapshot.game;
    if (!game) throw new Error('no game');
    const prepared = {
      ...game,
      revision: game.revision + 1,
      view: {
        ...game.view,
        party: game.view.party.map((m) =>
          m.id === caster.id
            ? { ...m, memorized_spells: [{ spell_id: 'sleep' }, { spell_id: 'light_mu' }] }
            : m,
        ),
      },
    };
    api.sendCommand.mockResolvedValue({
      accepted: true,
      rejections: [],
      events: [],
      messages: [],
      game: prepared,
    } as unknown as CommandResult);
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api,
    });
    await openSpells(user);
    const opener = screen.getByRole('button', { name: 'Prepare spells' });
    await user.click(opener);
    const dialog = await screen.findByRole('dialog', { name: "Prepare Wren's spells" });
    await user.click(within(dialog).getByRole('button', { name: 'Prepare spells' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: "Prepare Wren's spells" })).toBeNull());
    expect(opener).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Memorized spells' })).toHaveFocus());
  });

  it('offers a magic-user no reversed form as a book spell is cast, since it was chosen when memorized', async () => {
    const { snapshot, caster } = mageSnapshot({ memorized_spells: [{ spell_id: 'light_mu' }] });
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api: spellApi(),
    });
    await openSpells(user);
    await user.click(screen.getByRole('button', { name: 'Cast' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cast Light' });
    await within(dialog).findByRole('radiogroup', { name: 'How to cast' });
    expect(within(dialog).queryByRole('checkbox', { name: /instead/ })).toBeNull();
  });

  it("follows the view's reverses_at for a custom class, whatever its spell book holds", async () => {
    // A custom class that keeps a spell book but chooses the form when casting.
    const { snapshot, caster } = mageSnapshot({
      class_id: 'hedge_priest',
      class_name: 'Hedge priest',
      reverses_at: 'cast',
    });
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api: spellApi(),
    });
    await openSpells(user);
    await user.click(screen.getByRole('button', { name: 'Prepare spells' }));
    const prepare = await screen.findByRole('dialog', { name: "Prepare Wren's spells" });
    expect(within(prepare).queryByText('Reversed')).toBeNull();
    expect(within(prepare).queryByText('Darkness')).toBeNull();
  });

  it('offers a custom class that chooses the form when casting the reverse of a copy in its book', async () => {
    const { snapshot, caster } = mageSnapshot({
      class_id: 'hedge_priest',
      class_name: 'Hedge priest',
      reverses_at: 'cast',
      memorized_spells: [{ spell_id: 'light_mu' }],
    });
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api: spellApi(),
    });
    await openSpells(user);
    await user.click(screen.getByRole('button', { name: 'Cast' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cast Light' });
    expect(
      await within(dialog).findByRole('checkbox', { name: 'Cast Darkness instead' }),
    ).toBeInTheDocument();
  });

  it("names the ways to cast a spell by osrlib's labels", async () => {
    const { snapshot, caster } = mageSnapshot({ memorized_spells: [{ spell_id: 'light_mu' }] });
    const api = createFakeApi();
    api.fullCatalog.mockResolvedValue({
      catalog: 'spells',
      total: 1,
      items: [
        spellTemplate('light_mu', 'Light', {
          modes: [
            {
              key: 'conjure',
              display_name: 'Conjure light',
              prose: 'Conjuring light: In a 15’ radius.',
              targeting: { mode: 'single' },
            },
            {
              key: 'blind',
              display_name: 'Blind a creature',
              prose: 'Blinding a creature: By casting the spell upon its eyes.',
              targeting: { mode: 'single' },
            },
            {
              key: 'cancel',
              display_name: 'Cancel darkness',
              prose: 'Cancelling darkness: Light may cancel a darkness spell.',
              targeting: { mode: 'single' },
            },
          ],
        }),
      ],
    } as never);
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api,
    });
    await openSpells(user);
    await user.click(await screen.findByRole('button', { name: 'Cast' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cast Light' });
    const group = within(dialog).getByRole('radiogroup', { name: 'How to cast' });
    for (const label of ['Conjure light', 'Blind a creature', 'Cancel darkness'])
      expect(within(group).getByRole('radio', { name: label })).toBeInTheDocument();
    expect(within(group).getAllByRole('radio')).toHaveLength(3);
    // Focus starts on the chosen way to cast.
    await waitFor(() => expect(within(group).getByRole('radio', { name: 'Conjure light' })).toHaveFocus());
  });

  it('opens the prepare dialog on its first count, and the learn dialog on the spell field', async () => {
    const { snapshot, caster } = mageSnapshot({ learnable_spells: ['ember_dart'] });
    if (snapshot.game) {
      snapshot.game.view.spell_names.ember_dart = 'Ember Dart';
      snapshot.game.view.spell_levels.ember_dart = 1;
    }
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api: spellApi(),
    });
    await openSpells(user);
    await user.click(screen.getByRole('button', { name: 'Prepare spells' }));
    const prepare = await screen.findByRole('dialog', { name: "Prepare Wren's spells" });
    await waitFor(() =>
      expect(within(prepare).getByRole('spinbutton', { name: 'Copies of Sleep' })).toHaveFocus(),
    );
    await user.click(within(prepare).getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Learn a spell' }));
    const learn = await screen.findByRole('dialog', { name: 'Learn a spell' });
    await waitFor(() => expect(within(learn).getByRole('combobox', { name: 'Spell' })).toHaveFocus());
  });

  it('names each option’s level in the learn dialog only when the list spans levels', async () => {
    const { snapshot, caster } = mageSnapshot({ learnable_spells: ['ember_dart', 'web'] });
    if (snapshot.game) {
      Object.assign(snapshot.game.view.spell_names, { ember_dart: 'Ember Dart', web: 'Web' });
      Object.assign(snapshot.game.view.spell_levels, { ember_dart: 1, web: 2 });
    }
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api: spellApi(),
    });
    await openSpells(user);
    await user.click(screen.getByRole('button', { name: 'Learn a spell' }));
    const dialog = await screen.findByRole('dialog', { name: 'Learn a spell' });
    // With two spells to learn and none chosen, the button says what is missing.
    const learn = within(dialog).getByRole('button', { name: 'Learn' });
    expect(learn).toHaveAttribute('aria-disabled', 'true');
    expect(learn).toHaveAccessibleDescription('Choose a spell to learn.');
    await user.click(within(dialog).getByRole('combobox', { name: 'Spell' }));
    expect(await screen.findByRole('option', { name: /Ember Dart/ })).toHaveTextContent('1st level');
    expect(screen.getByRole('option', { name: /Web/ })).toHaveTextContent('2nd level');
    await user.click(screen.getByRole('option', { name: /Web/ }));
    expect(within(dialog).getByRole('button', { name: 'Learn Web' })).not.toHaveAttribute('aria-disabled');
  });

  it('prints a bundled spell’s range as the catalog does, and leaves out a summary the text repeats', async () => {
    const { snapshot, caster } = mageSnapshot({
      spell_book: ['ember_dart'],
      preparable_spells: ['ember_dart'],
    });
    if (snapshot.game) {
      snapshot.game.view.spell_names.ember_dart = 'Ember Dart';
      snapshot.game.view.spell_levels.ember_dart = 1;
    }
    const api = spellApi();
    api.getSessionSpell.mockResolvedValue(
      spellTemplate('ember_dart', 'Ember Dart', {
        range: '60 feet',
        feet: 60,
        intro: 'A spark of glowing ember strikes one visible creature within range.',
        modes: [
          {
            key: 'dart',
            display_name: 'Dart',
            prose:
              'A spark of glowing ember strikes one visible creature within range for 1d4 hit points of damage.',
          },
        ],
      }) as never,
    );
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api,
    });
    await openSpells(user);
    expect(await screen.findByText('1st level · Range: 60’ · Instant')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'About Ember Dart' }));
    expect(await screen.findByText(/for 1d4 hit points of damage\.$/)).toBeInTheDocument();
    expect(
      screen.queryByText('A spark of glowing ember strikes one visible creature within range.'),
    ).toBeNull();
    expect(screen.getByText('60’')).toBeInTheDocument();
  });

  it("shows a reversed copy's own range from the view, and both ranges in the details when they differ", async () => {
    const { snapshot, caster } = mageSnapshot({
      memorized_spells: [{ spell_id: 'light_mu' }, { spell_id: 'light_mu', reversed: true }],
    });
    const view = snapshot.game?.view;
    if (!view) throw new Error('no view');
    view.spell_range_texts = { light_mu: 'The caster or a creature touched' };
    view.reversed_spell_range_texts = { light_mu: '120’' };
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api: spellApi(),
    });
    await openSpells(user);
    // The memorized copy and the spell book's row both read the normal range.
    expect(
      (await screen.findAllByText('1st level · Range: the caster or a creature touched · Instant')).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText('1st level · Range: 120’ · Instant')).toBeInTheDocument();
    const [about] = screen.getAllByRole('button', { name: 'About Light' });
    if (!about) throw new Error('No About Light button.');
    await user.click(about);
    const range = await screen.findByText('Reversed range');
    expect(range.previousElementSibling?.previousElementSibling).toHaveTextContent('Reversed');
    expect(range.nextElementSibling).toHaveTextContent('120’');
    expect(screen.getByText('The caster or a creature touched')).toBeInTheDocument();
  });

  it('shows one range in the details when the reverse has the same range', async () => {
    const { snapshot, caster } = mageSnapshot({
      memorized_spells: [{ spell_id: 'light_mu', reversed: true }],
    });
    const view = snapshot.game?.view;
    if (!view) throw new Error('no view');
    view.spell_range_texts = { light_mu: '120’' };
    view.reversed_spell_range_texts = { light_mu: '120’' };
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api: spellApi(),
    });
    await openSpells(user);
    expect((await screen.findAllByText('1st level · Range: 120’ · Instant')).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'About Darkness' }));
    expect(await screen.findByText('Range')).toBeInTheDocument();
    expect(screen.queryByText('Reversed range')).toBeNull();
  });

  it("shows a card's range from the view before the spell's details load", async () => {
    const { snapshot, caster } = mageSnapshot({
      memorized_spells: [{ spell_id: 'light_mu', reversed: true }],
    });
    const view = snapshot.game?.view;
    if (!view) throw new Error('no view');
    view.reversed_spell_range_texts = { light_mu: '120’' };
    const api = spellApi();
    // The spell catalog never answers, so the duration never joins the range.
    api.fullCatalog.mockImplementation((name) =>
      name === 'spells'
        ? new Promise(() => {})
        : Promise.resolve({ catalog: name, total: 0, items: [] } as never),
    );
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api,
    });
    await openSpells(user);
    expect(await screen.findByText('1st level · Range: 120’')).toBeInTheDocument();
  });

  it("keeps the details' range for a stored view without range texts", async () => {
    const { snapshot, caster } = mageSnapshot({
      memorized_spells: [{ spell_id: 'light_mu', reversed: true }],
    });
    const view = snapshot.game?.view;
    if (!view) throw new Error('no view');
    view.spell_range_texts = {};
    view.reversed_spell_range_texts = {};
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api: spellApi(),
    });
    await openSpells(user);
    expect((await screen.findAllByText('1st level · Range: 60 feet · Instant')).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'About Darkness' }));
    expect(await screen.findByText('Range')).toBeInTheDocument();
    expect(screen.queryByText('Reversed range')).toBeNull();
  });

  it('puts the info button at the top right of both kinds of card', async () => {
    const { snapshot, caster } = mageSnapshot({ memorized_spells: [{ spell_id: 'sleep' }] });
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api: spellApi(),
    });
    await openSpells(user);
    for (const info of screen.getAllByRole('button', { name: /^About / })) {
      expect(info.closest('[class*="spellTop"]')).not.toBeNull();
    }
  });

  it('marks the caster in the party panel while the party is in town', async () => {
    const { snapshot, caster } = mageSnapshot();
    const { user } = renderWithTable(<PartyPanel />, { snapshot, api: spellApi() });
    await user.click(await screen.findByRole('button', { name: /^No spells memorized for Wren/ }));
    expect(useTableUi.getState().sheetMemberId).toBe(caster.id);
    expect(useTableUi.getState().sheetTab).toBe('spells');
  });
});

describe('names the player view states', () => {
  /** The exploring snapshot with Brenna as a member of a class the adventure wrote. */
  function customClassSnapshot() {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const party = snapshot.game?.view.party ?? [];
    const brenna = party[0];
    if (!brenna) throw new Error('no Brenna');
    party[0] = { ...brenna, class_id: 'hollow_knight', class_name: 'Hollow knight' };
    return { snapshot, brenna: party[0] };
  }

  it('shows a custom class on the sheet and in the party panel', async () => {
    const { snapshot, brenna } = customClassSnapshot();
    renderWithTable(<CharacterSheet memberId={brenna.id} onClose={() => {}} />, { snapshot });
    expect(await screen.findByRole('button', { name: 'Hollow knight' })).toBeInTheDocument();
  });

  it('describes a party row with the view’s class name', () => {
    const { snapshot } = customClassSnapshot();
    renderWithTable(<PartyPanel />, { snapshot });
    const row = screen.getAllByRole('button', { description: /Opens the character sheet/ })[0];
    expect(row).toHaveAccessibleDescription(/level \d+ hollow knight/);
  });

  it('keeps the capitals of a proper name inside a custom class name', () => {
    const { snapshot } = customClassSnapshot();
    const party = snapshot.game?.view.party ?? [];
    const brenna = party[0];
    if (!brenna) throw new Error('no Brenna');
    party[0] = { ...brenna, class_name: 'Warlock of Sarn' };
    renderWithTable(<PartyPanel />, { snapshot });
    const row = screen.getAllByRole('button', { description: /Opens the character sheet/ })[0];
    expect(row).toHaveAccessibleDescription(/level \d+ warlock of Sarn/);
  });

  it('names a spell the adventure bundles, and the reverse of a spell, from the view', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const view = snapshot.game?.view;
    const wren = view?.party[1];
    if (!view || !wren) throw new Error('no Wren');
    view.party[1] = {
      ...wren,
      class_id: 'magic_user',
      spell_book: ['ember_lash', 'light_mu'],
      memorized_spells: [{ spell_id: 'light_mu', reversed: true }, { spell_id: 'ember_lash' }],
    };
    view.spell_names = { ember_lash: 'Ember Lash', light_mu: 'Light' };
    view.reversed_spell_names = { light_mu: 'Darkness' };
    const { user } = renderWithTable(<CharacterSheet memberId={wren.id} onClose={() => {}} />, {
      snapshot,
    });
    await user.click(await screen.findByRole('tab', { name: 'Spells' }));
    const memorized = await screen.findByRole('heading', { name: 'Memorized spells' });
    const section = memorized.closest('section');
    if (!section) throw new Error('no section');
    expect(within(section).getByText('Ember Lash')).toBeInTheDocument();
    expect(within(section).getByText('Darkness')).toBeInTheDocument();
    expect(within(section).queryByText(/ember_lash|light_mu/i)).toBeNull();
    const book = screen.getByRole('heading', { name: 'Spell book' }).closest('section');
    if (!book) throw new Error('no book');
    expect(within(book).getByText('Ember Lash')).toBeInTheDocument();
  });

  it('names an effect that is a spell by the view’s spell name', () => {
    const ctx = emptyContext();
    ctx.spells.ember_lash = 'Ember Lash';
    expect(effectLabel('ember_lash', ctx)).toBe('Ember Lash');
    expect(effectLabel('light', ctx)).toBe('Light');
    expect(effectLabel('protection_from_evil')).toBe('Protection from evil');
  });
});

/** Puts the party in the priory's first level, so a usage that accepts a cell can take the party's. */
function inDungeon(snapshot: ReturnType<typeof fixtureSnapshot>) {
  const view = snapshot.game?.view;
  if (!view) throw new Error('no view');
  view.location = {
    kind: 'dungeon',
    dungeon_id: 'priory',
    level_number: 1,
    position: [14, 22],
    facing: 'north',
  };
}

describe('the cast dialog, from the spell usages in the view', () => {
  it('offers where the party stands only for a usage that accepts a cell, and drops it on a switch', async () => {
    const { snapshot, caster } = mageSnapshot({ memorized_spells: [{ spell_id: 'light_mu' }] });
    inDungeon(snapshot);
    const api = spellApi();
    api.sendCommand.mockResolvedValue(accepted(snapshot));
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api,
    });
    await openSpells(user);
    await user.click(screen.getByRole('button', { name: 'Cast' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cast Light' });
    await user.click(within(dialog).getByRole('combobox', { name: 'Target' }));
    await user.click(await screen.findByRole('option', { name: 'Where the party stands' }));
    await user.click(within(dialog).getByRole('radio', { name: 'Blind a creature' }));
    const cast = within(dialog).getByRole('button', { name: 'Cast' });
    expect(cast).toHaveAccessibleDescription('Choose a target first.');
    await user.click(within(dialog).getByRole('combobox', { name: 'Target' }));
    expect(screen.queryByRole('option', { name: 'Where the party stands' })).toBeNull();
    await user.click(await screen.findByRole('option', { name: 'Brenna' }));
    await user.click(cast);
    await waitFor(() =>
      expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({
        mode: 'blind',
        targets: ['character-0001'],
      }),
    );
  });

  it('sends no target for a usage that takes none, and says who it affects', async () => {
    const { snapshot, caster } = mageSnapshot({
      spell_book: ['shield'],
      preparable_spells: ['shield'],
      memorized_spells: [{ spell_id: 'shield' }],
    });
    const view = snapshot.game?.view;
    if (!view) throw new Error('no view');
    view.spell_names.shield = 'Shield';
    view.spell_modes.shield = [
      modeView('shield', 'Shield', { targeting: 'self', min_targets: 0, max_targets: 0 }),
    ];
    const api = spellApi();
    api.sendCommand.mockResolvedValue(accepted(snapshot));
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api,
    });
    await openSpells(user);
    await user.click(screen.getByRole('button', { name: 'Cast' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cast Shield' });
    expect(within(dialog).getByText('The spell affects Wren.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cast' }));
    await waitFor(() => expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({ targets: [] }));
  });

  describe('a usage the referee resolves', () => {
    /** Wren has a memorized spell whose one usage is manual with the `manual_target` given. */
    async function castManual(target: SpellModeView['manual_target'], inDungeon = false) {
      const { snapshot, caster } = mageSnapshot({
        spell_book: ['knock'],
        preparable_spells: ['knock'],
        memorized_spells: [{ spell_id: 'knock' }],
      });
      const view = snapshot.game?.view;
      if (!view) throw new Error('no view');
      view.spell_names.knock = 'Knock';
      const knock = modeView('cast', 'Knock', {
        manual: true,
        manual_target: target,
        targeting: null,
        min_targets: 0,
        max_targets: null,
      });
      // An `undefined` target is a usage without the field, as a stored game has it, not a field with no value.
      if (target === undefined) delete (knock as { manual_target?: unknown }).manual_target;
      view.spell_modes.knock = [knock];
      if (inDungeon)
        view.location = {
          kind: 'dungeon',
          dungeon_id: 'priory',
          level_number: 1,
          position: [14, 22],
          facing: 'north',
        };
      const api = spellApi();
      api.sendCommand.mockResolvedValue(accepted(snapshot));
      const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
        snapshot,
        api,
      });
      await openSpells(user);
      await user.click(screen.getByRole('button', { name: 'Cast' }));
      const dialog = await screen.findByRole('dialog', { name: 'Cast Knock' });
      return { dialog, user, api };
    }

    it.each(['none', 'caster'] as const)(
      'asks for no target when the usage is aimed at %s',
      async (target) => {
        const { dialog, user, api } = await castManual(target);
        expect(within(dialog).getByText('The referee decides what this does.')).toBeInTheDocument();
        expect(within(dialog).queryByRole('group', { name: 'Targets' })).toBeNull();
        expect(within(dialog).queryByRole('combobox')).toBeNull();
        await user.click(within(dialog).getByRole('button', { name: 'Cast' }));
        await waitFor(() => expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({ targets: [] }));
      },
    );

    it('offers the creatures for a usage aimed at a creature, and sends the one chosen', async () => {
      const { dialog, user, api } = await castManual('creature');
      await user.click(within(dialog).getByRole('combobox', { name: 'Target' }));
      expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
        'Brenna',
        'Wren (self)',
        'Osric',
        'Tamsin',
      ]);
      await user.click(screen.getByRole('option', { name: 'Osric' }));
      await user.click(within(dialog).getByRole('button', { name: 'Cast' }));
      await waitFor(() =>
        expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({ targets: ['character-0003'] }),
      );
    });

    it('offers only the party’s cell for a usage aimed at an object or a place', async () => {
      const { dialog, user, api } = await castManual('object_or_place', true);
      await user.click(within(dialog).getByRole('combobox', { name: 'Target' }));
      expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
        'Where the party stands',
      ]);
      await user.keyboard('{Escape}');
      // The target is optional, since bxapi accepts the cast with none.
      await user.click(within(dialog).getByRole('button', { name: 'Cast' }));
      await waitFor(() => expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({ targets: [] }));
    });

    it('offers no place for a usage aimed at an object or a place in town, where no cell names one', async () => {
      const { dialog } = await castManual('object_or_place');
      expect(within(dialog).queryByRole('combobox')).toBeNull();
    });

    it('keeps the usual target list when the author left the target out', async () => {
      const { dialog } = await castManual(null);
      expect(within(dialog).getByRole('group', { name: 'Targets' })).toBeInTheDocument();
    });

    it('keeps the usual target list when the usage has no manual_target field, as in a stored game', async () => {
      const { dialog } = await castManual(undefined);
      expect(within(dialog).getByRole('group', { name: 'Targets' })).toBeInTheDocument();
    });
  });

  it("shows one picker per missile from the caster's missile count, and says when the referee decides", async () => {
    const { snapshot, caster } = mageSnapshot({
      spell_book: ['magic_missile'],
      preparable_spells: ['magic_missile'],
      memorized_spells: [{ spell_id: 'magic_missile' }],
      // The count of the usage the player picks, which differs from the first usage's count here.
      mode_missile_counts: { magic_missile: { missiles: 3 } },
      missile_counts: { magic_missile: 2 },
    });
    const view = snapshot.game?.view;
    if (!view) throw new Error('no view');
    view.spell_names.magic_missile = 'Magic Missile';
    view.spell_modes.magic_missile = [
      modeView('missiles', 'Missiles', {
        targeting: 'up_to_n',
        max_targets: null,
        one_target_per_missile: true,
        scroll_missile_count: 1,
      }),
      modeView('ask', 'Ask the referee', {
        manual: true,
        targeting: null,
        min_targets: 0,
        max_targets: null,
      }),
    ];
    const api = spellApi();
    api.sendCommand.mockResolvedValue(accepted(snapshot));
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api,
    });
    await openSpells(user);
    await user.click(screen.getByRole('button', { name: 'Cast' }));
    const dialog = await screen.findByRole('dialog', { name: 'Cast Magic Missile' });
    const group = within(dialog).getByRole('group', { name: 'Missiles' });
    expect(within(group).getAllByRole('combobox')).toHaveLength(3);
    expect(within(dialog).queryByText('The referee decides what this does.')).toBeNull();
    // Outside a battle every option is a party member, so no missile is aimed until the player aims it.
    expect(within(dialog).getByRole('button', { name: 'Cast' })).toHaveAttribute('aria-disabled', 'true');
    for (const [picker, target] of [
      ['Missile 1', 'Brenna'],
      ['Missile 2', 'Wren (self)'],
      ['Missile 3', 'Brenna'],
    ] as const) {
      await user.click(within(group).getByRole('combobox', { name: picker }));
      await user.click(await screen.findByRole('option', { name: target }));
    }
    await user.click(within(dialog).getByRole('button', { name: 'Cast' }));
    await waitFor(() =>
      expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({
        mode: 'missiles',
        targets: ['character-0001', caster.id, 'character-0001'],
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Cast' }));
    const again = await screen.findByRole('dialog', { name: 'Cast Magic Missile' });
    await user.click(within(again).getByRole('radio', { name: 'Ask the referee' }));
    expect(within(again).getByText('The referee decides what this does.')).toBeInTheDocument();
  });

  it('shows the text before a table, and a link to the full text in the rules', async () => {
    const { snapshot, caster } = mageSnapshot({ memorized_spells: [{ spell_id: 'sleep' }] });
    const api = createFakeApi();
    api.fullCatalog.mockResolvedValue({
      catalog: 'spells',
      total: 1,
      items: [
        spellTemplate('sleep', 'Sleep', {
          modes: [
            {
              key: 'cast',
              display_name: 'Cast',
              prose:
                'Creatures fall asleep.\nBehaviour: Roll below.\n| 2d6 | Behaviour |\n| --- | --- |\n| 2-5 | Snore |',
            },
          ],
        }),
      ],
    } as never);
    const { user } = renderWithTable(<CharacterSheet memberId={caster.id} onClose={() => {}} />, {
      snapshot,
      api,
    });
    await openSpells(user);
    const [about] = await screen.findAllByRole('button', { name: 'About Sleep' });
    if (!about) throw new Error('no info button');
    await user.click(about);
    expect(await screen.findByText('Creatures fall asleep.')).toBeInTheDocument();
    expect(screen.getByText('Roll below.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByRole('button', { name: 'Full text of Sleep' })).toBeInTheDocument();
  });
});

describe('the scroll dialog, from the scroll in the view', () => {
  function scrollSnapshot(items: unknown[]) {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const view = snapshot.game?.view;
    const brenna = view?.party[0];
    if (!view || !brenna) throw new Error('no view');
    const inventory = brenna.inventory as { items: unknown[] };
    inventory.items = [...items, ...inventory.items];
    view.spell_names = { ...view.spell_names, sleep: 'Sleep', light_mu: 'Light' };
    view.spell_modes = {
      ...view.spell_modes,
      sleep: [modeView('cast', 'Cast', { targeting: 'hd_budget', max_targets: null })],
      light_mu: [
        modeView('conjure', 'Conjure light', { accepts_cells: true }),
        modeView('blind', 'Blind a creature'),
      ],
    };
    return { snapshot, brenna };
  }
  const scroll = (id: string, spells?: string[]) => ({
    instance_type: 'magic_item',
    instance_id: id,
    template_id: spells ? 'spell_scroll_2' : 'cursed_scroll',
    name: spells ? 'Spell Scroll' : 'Cursed Scroll',
    identified: true,
    cursed: !spells,
    ...(spells ? { spells } : {}),
  });

  async function openUse(user: ReturnType<typeof renderWithTable>['user'], name: string) {
    await user.click(await screen.findByRole('tab', { name: 'Inventory' }));
    await user.click(screen.getByRole('button', { name: `Actions for ${name}` }));
    await user.click(await screen.findByRole('menuitem', { name: 'Use' }));
  }

  it("reads a scroll's one spell with no spell picker and no potion target", async () => {
    const { snapshot, brenna } = scrollSnapshot([scroll('magic-item-0101', ['sleep'])]);
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(accepted(snapshot));
    const { user } = renderWithTable(<CharacterSheet memberId={brenna.id} onClose={() => {}} />, {
      snapshot,
      api,
    });
    await openUse(user, 'Spell Scroll');
    const dialog = await screen.findByRole('dialog', { name: 'Read Sleep' });
    expect(within(dialog).queryByRole('radiogroup', { name: 'Spell' })).toBeNull();
    expect(within(dialog).queryByRole('combobox', { name: 'Target' })).toBeNull();
    expect(dialog).not.toHaveAccessibleDescription(/round/);
    await user.click(within(dialog).getByRole('checkbox', { name: 'Brenna' }));
    await user.click(within(dialog).getByRole('button', { name: 'Read scroll' }));
    await waitFor(() =>
      expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({
        command_type: 'use_item',
        character_id: brenna.id,
        item_id: 'magic-item-0101',
        spell_id: 'sleep',
        mode: 'cast',
        targets: [brenna.id],
      }),
    );
  });

  it("offers each of a scroll's spells once, with its count, and the chosen spell's usages", async () => {
    const { snapshot, brenna } = scrollSnapshot([
      scroll('magic-item-0101', ['light_mu', 'sleep', 'light_mu']),
    ]);
    inDungeon(snapshot);
    const { user } = renderWithTable(<CharacterSheet memberId={brenna.id} onClose={() => {}} />, {
      snapshot,
    });
    await openUse(user, 'Spell Scroll');
    const dialog = await screen.findByRole('dialog', { name: 'Read the scroll' });
    const spells = within(dialog).getByRole('radiogroup', { name: 'Spell' });
    expect(within(spells).getAllByRole('radio')).toHaveLength(2);
    expect(within(spells).getByRole('radio', { name: 'Light ×2' })).toBeChecked();
    expect(within(dialog).getByRole('radiogroup', { name: 'How to cast' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('combobox', { name: 'Target' }));
    expect(await screen.findByRole('option', { name: 'Where the party stands' })).toBeInTheDocument();
  });

  it('moves focus to the pack heading when the read uses up the scroll', async () => {
    const { snapshot, brenna } = scrollSnapshot([scroll('magic-item-0101', ['sleep'])]);
    const api = createFakeApi();
    api.sendCommand.mockResolvedValue(accepted(scrollSnapshot([]).snapshot));
    const { user } = renderWithTable(<CharacterSheet memberId={brenna.id} onClose={() => {}} />, {
      snapshot,
      api,
    });
    await openUse(user, 'Spell Scroll');
    const dialog = await screen.findByRole('dialog', { name: 'Read Sleep' });
    await user.click(within(dialog).getByRole('checkbox', { name: 'Brenna' }));
    await user.click(within(dialog).getByRole('button', { name: 'Read scroll' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Read Sleep' })).toBeNull());
    expect(screen.queryByRole('button', { name: 'Actions for Spell Scroll' })).toBeNull();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Gear' })).toHaveFocus());
  });

  it('uses a scroll with no spells as any magic item', async () => {
    const { snapshot, brenna } = scrollSnapshot([scroll('magic-item-0101')]);
    const { user } = renderWithTable(<CharacterSheet memberId={brenna.id} onClose={() => {}} />, {
      snapshot,
    });
    await openUse(user, 'Cursed Scroll');
    const dialog = await screen.findByRole('dialog', { name: 'Use cursed scroll' });
    expect(within(dialog).queryByRole('radiogroup')).toBeNull();
    expect(within(dialog).queryByText(/Some magic items/)).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Use item' })).toBeInTheDocument();
  });
});

describe('one row per item', () => {
  it('shows stacks of one item as one row with one light button', async () => {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const brenna = snapshot.game?.view.party[0];
    if (!brenna) throw new Error('no member');
    const inventory = brenna.inventory as { items: Array<Record<string, unknown>> };
    const torches = inventory.items.filter(
      (item) => (item.template as { id?: string } | undefined)?.id === 'torch',
    );
    const first = torches[0];
    if (!first) throw new Error('no torches');
    inventory.items.push({ ...first }, { ...first });
    const total = torches.reduce((sum, t) => sum + Number(t.quantity), 0) + 2 * Number(first.quantity);
    const { user } = renderWithTable(<CharacterSheet memberId={brenna.id} onClose={() => {}} />, {
      snapshot,
    });
    await user.click(await screen.findByRole('tab', { name: 'Inventory' }));
    expect(screen.getAllByText(`${total} torches`)).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Light a torch' })).toHaveLength(1);
  });
});

describe('taking from a member who can not hand over', () => {
  const ABLE = { code: 'exploration.take.source_able', params: { character: 'character-0001' } };
  const STONE = { code: 'exploration.take.source_petrified', params: { character: 'character-0001' } };
  const DOWN = { code: 'session.command.member_incapacitated', params: {} };

  /** Brenna can't act. `takers` says what bxapi answers for each of the others. */
  function deadBrenna(takers: Record<string, unknown[]>, mode = 'exploring') {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const game = snapshot.game;
    if (!game) throw new Error('No game.');
    game.mode = mode as typeof game.mode;
    game.view = {
      ...game.view,
      mode,
      take_items_rejections: { 'character-0001': takers },
    } as typeof game.view;
    game.commands = [
      ...game.commands,
      { command_type: 'take_items', kind: 'play', class: 'member', member_field: 'character_id' },
    ];
    return snapshot;
  }

  async function openInventory(snapshot: ReturnType<typeof fixtureSnapshot>, api = createFakeApi()) {
    const rendered = renderWithTable(<CharacterSheet memberId="character-0001" onClose={() => {}} />, {
      api,
      snapshot,
    });
    await rendered.user.click(await screen.findByRole('tab', { name: 'Inventory' }));
    return { ...rendered, api };
  }

  it('offers Take in place of Give, and keeps Drop', async () => {
    await openInventory(deadBrenna({ 'character-0002': [], 'character-0003': [], 'character-0004': [] }));
    expect(screen.getByRole('button', { name: 'Take' })).not.toHaveAttribute('aria-disabled');
    expect(screen.queryByRole('button', { name: 'Give' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Drop' })).toBeInTheDocument();
  });

  it('keeps Give, and never offers Take, for a member who can act', async () => {
    await openInventory(
      deadBrenna({ 'character-0002': [ABLE], 'character-0003': [ABLE], 'character-0004': [ABLE] }),
    );
    expect(screen.getByRole('button', { name: 'Give' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take' })).toBeNull();
  });

  it('keeps Give and offers no Take when the view lacks the field, as a stored game does', async () => {
    const snapshot = deadBrenna({ 'character-0002': [] });
    const view = snapshot.game?.view as unknown as Record<string, unknown>;
    delete view.take_items_rejections;
    expect('take_items_rejections' in view).toBe(false);
    await openInventory(snapshot);
    expect(screen.getByRole('button', { name: 'Give' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Take' })).toBeNull();
  });

  it('offers nothing to take in a mode where bxapi sends no map', async () => {
    const snapshot = deadBrenna({});
    await openInventory(snapshot);
    expect(screen.queryByRole('button', { name: 'Take' })).toBeNull();
  });

  it('takes the worn and wielded items, the pack, and the coins, for the first member bxapi accepts', async () => {
    const api = createFakeApi();
    const snapshot = deadBrenna({ 'character-0002': [], 'character-0003': [], 'character-0004': [] });
    api.sendCommand.mockResolvedValue(accepted(snapshot));
    const { user } = await openInventory(snapshot, api);
    await user.click(screen.getByRole('button', { name: 'Take' }));
    const dialog = await screen.findByRole('dialog', { name: 'Take from Brenna' });
    // Sam acts for Brenna and Wren, so Brenna is not a taker and Wren is the first.
    expect(within(dialog).getByRole('combobox', { name: 'Taken by' })).toHaveTextContent('Wren');
    expect(within(dialog).getByText('Equipped')).toBeInTheDocument();
    expect(within(dialog).queryByText('Taking uses the round.')).toBeNull();
    const submit = within(dialog).getByRole('button', { name: 'Take' });
    expect(submit).toHaveAttribute('aria-disabled', 'true');
    expect(submit).toHaveAccessibleDescription('Nothing is chosen.');
    // The item's visible name labels the checkbox, so a click on the name toggles it.
    const armour = within(dialog).getByRole('checkbox', { name: /^Leather armour/ });
    expect(armour).not.toBeChecked();
    await user.click(within(dialog).getByText('Leather armour'));
    expect(armour).toBeChecked();
    await user.click(within(dialog).getByRole('button', { name: 'More torches' }));
    await user.click(within(dialog).getByRole('button', { name: 'More gold pieces' }));
    await user.click(within(dialog).getByRole('button', { name: 'Take' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalled());
    expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({
      command_type: 'take_items',
      character_id: 'character-0002',
      from_id: 'character-0001',
      item_ids: ['leather', 'torch'],
      coins: { gp: 1 },
    });
  });

  it('takes a bundle of magic arrows whole, because the bundle has one ID', async () => {
    const api = createFakeApi();
    const snapshot = deadBrenna({ 'character-0002': [] });
    api.sendCommand.mockResolvedValue(accepted(snapshot));
    const brenna = snapshot.game?.view.party[0];
    if (!brenna) throw new Error('No Brenna.');
    const arrows = {
      instance_type: 'magic_item',
      instance_id: 'magic-item-0001',
      name: 'Arrows +1',
      quantity: 14,
    };
    Object.assign(brenna.inventory, { items: [arrows] });
    const { user } = await openInventory(snapshot, api);
    await user.click(screen.getByRole('button', { name: 'Take' }));
    const dialog = await screen.findByRole('dialog', { name: 'Take from Brenna' });
    await user.click(within(dialog).getByRole('checkbox', { name: /^Arrows \+1/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Take' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalled());
    expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({ item_ids: ['magic-item-0001'] });
  });

  it('says no one can take an item whose curse holds the member, without naming the item twice', async () => {
    const snapshot = deadBrenna({ 'character-0002': [] });
    const brenna = snapshot.game?.view.party[0];
    if (!brenna) throw new Error('No Brenna.');
    const inventory = brenna.inventory as { items: unknown[] };
    Object.assign(inventory, {
      items: [
        ...inventory.items,
        {
          instance_type: 'magic_item',
          instance_id: 'magic-item-0001',
          template_id: 'shield_minus_2',
          name: 'Shield -2, cursed',
          identified: true,
          cursed: true,
          stuck: true,
        },
      ],
    });
    const { user } = await openInventory(snapshot);
    await user.click(screen.getByRole('button', { name: 'Take' }));
    const dialog = await screen.findByRole('dialog', { name: 'Take from Brenna' });
    const shield = within(dialog).getByRole('checkbox', { name: /shield/i });
    expect(shield).toBeDisabled();
    expect(shield).toHaveAccessibleDescription('No one can take it until the curse is lifted.');
  });

  it('says the take uses the round during an encounter', async () => {
    const snapshot = deadBrenna({ 'character-0002': [] }, 'encounter');
    const { user } = await openInventory(snapshot);
    await user.click(screen.getByRole('button', { name: 'Take' }));
    const dialog = await screen.findByRole('dialog', { name: 'Take from Brenna' });
    expect(within(dialog).getByText('Taking uses the round.')).toBeInTheDocument();
  });

  it('keeps the dialog open with the refusal when bxapi refuses', async () => {
    const api = createFakeApi();
    const snapshot = deadBrenna({ 'character-0002': [] });
    api.sendCommand.mockResolvedValue({
      accepted: false,
      rejections: [{ code: 'items.curse.stuck', params: { item: 'sword' } }],
      events: [],
      messages: [],
      game: snapshot.game,
    } as unknown as CommandResult);
    const { user } = await openInventory(snapshot, api);
    await user.click(screen.getByRole('button', { name: 'Take' }));
    const dialog = await screen.findByRole('dialog', { name: 'Take from Brenna' });
    await user.click(within(dialog).getByRole('button', { name: 'More gold pieces' }));
    await user.click(within(dialog).getByRole('button', { name: 'Take' }));
    expect(await within(dialog).findByText("Couldn't take items")).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Take' })).toBeInTheDocument();
  });

  it('disables Take with bxapi’s reason for a member turned to stone', async () => {
    await openInventory(
      deadBrenna({ 'character-0002': [STONE], 'character-0003': [STONE], 'character-0004': [DOWN] }),
    );
    const take = screen.getByRole('button', { name: 'Take' });
    expect(take).toHaveAttribute('aria-disabled', 'true');
    expect(take).toHaveAccessibleDescription(/turned to stone/);
  });

  it('disables Take when none of the viewer’s characters is an accepted taker', async () => {
    await openInventory(deadBrenna({ 'character-0002': [DOWN], 'character-0003': [], 'character-0004': [] }));
    const take = screen.getByRole('button', { name: 'Take' });
    expect(take).toHaveAttribute('aria-disabled', 'true');
    expect(take).toHaveAccessibleDescription('None of your characters can take from Brenna.');
  });

  it('disables Take when the member carries nothing', async () => {
    const snapshot = deadBrenna({ 'character-0002': [] });
    const brenna = snapshot.game?.view.party[0];
    if (!brenna) throw new Error('No member.');
    (brenna as { inventory: unknown }).inventory = {
      items: [],
      wielded: [],
      valuables: [],
      purse: { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 },
    };
    await openInventory(snapshot);
    const take = screen.getByRole('button', { name: 'Take' });
    expect(take).toHaveAttribute('aria-disabled', 'true');
    expect(take).toHaveAccessibleDescription("Brenna isn't carrying anything.");
  });
});

describe('the marching width', () => {
  const none: unknown[] = [];
  const refused = [
    { code: 'session.command.wrong_mode', params: { command: 'set_party_columns', mode: 'encounter' } },
  ];

  function withWidth(map: Record<string, unknown[]>, columns: number | null = null, mode = 'exploring') {
    const snapshot = fixtureSnapshot('exploring', 'player');
    const game = snapshot.game;
    if (!game) throw new Error('No game.');
    game.view = {
      ...game.view,
      mode,
      party_columns: columns,
      party_columns_rejections: map,
    } as typeof game.view;
    if (mode === 'exploring')
      game.commands = [
        ...game.commands,
        { command_type: 'set_party_columns', kind: 'play', class: 'party', member_field: null },
      ];
    return snapshot;
  }

  it('lists the widths bxapi accepts, with the space first, and shows the setting', async () => {
    const snapshot = withWidth(
      { none, '1': none, '2': none, '3': [{ code: 'x', params: {} }], '4': none },
      2,
    );
    const { user } = renderWithTable(<PartyPanel />, { snapshot });
    const select = screen.getByRole('combobox', { name: 'Width' });
    expect(select).toHaveTextContent('2 abreast');
    await user.click(select);
    const options = await screen.findAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual([
      'As the space allows',
      '1 abreast',
      '2 abreast',
      '3 abreast',
      '4 abreast',
    ]);
    expect(options[3]).toHaveAttribute('aria-disabled', 'true');
  });

  it('reads "As the space allows" when the party has set no width', () => {
    renderWithTable(<PartyPanel />, { snapshot: withWidth({ none, '1': none, '2': none }) });
    expect(screen.getByRole('combobox', { name: 'Width' })).toHaveTextContent('As the space allows');
  });

  it('sends the width at once, and null for the space', async () => {
    const api = createFakeApi();
    const snapshot = withWidth({ none, '1': none, '2': none }, 2);
    api.sendCommand.mockResolvedValue(accepted(snapshot));
    const { user } = renderWithTable(<PartyPanel />, { api, snapshot });
    await user.click(screen.getByRole('combobox', { name: 'Width' }));
    await user.click(await screen.findByRole('option', { name: 'As the space allows' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalled());
    expect(api.sendCommand.mock.calls[0]?.[1]).toEqual({ command_type: 'set_party_columns', columns: null });
  });

  it('shows a refusal in the panel and keeps the setting the view states', async () => {
    const api = createFakeApi();
    const snapshot = withWidth({ none, '1': none, '2': none }, 2);
    api.sendCommand.mockResolvedValue({
      accepted: false,
      rejections: [{ code: 'exploration.party.bad_columns', params: { columns: 5, max_columns: 4 } }],
      events: [],
      messages: [],
      game: snapshot.game,
    } as unknown as CommandResult);
    const { user } = renderWithTable(<PartyPanel />, { api, snapshot });
    await user.click(screen.getByRole('combobox', { name: 'Width' }));
    await user.click(await screen.findByRole('option', { name: '1 abreast' }));
    expect(await screen.findByText('The party can march at most 4 abreast.')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Width' })).toHaveTextContent('2 abreast');
  });

  it('disables the select with bxapi’s reason when every width is refused', () => {
    const snapshot = withWidth({ none: refused, '1': refused, '2': refused }, null, 'encounter');
    renderWithTable(<PartyPanel />, { snapshot });
    const select = screen.getByRole('combobox', { name: 'Width' });
    expect(select).toHaveAttribute('aria-disabled', 'true');
    expect(select).toHaveAccessibleDescription("You can't set the marching width during an encounter.");
  });

  it('shows no select when the view has no map, as in a stored game', () => {
    renderWithTable(<PartyPanel />, { snapshot: withWidth({}) });
    expect(screen.queryByRole('combobox', { name: 'Width' })).toBeNull();
  });

  it('shows no select when the view lacks the fields themselves', () => {
    const snapshot = withWidth({ none, '2': none }, 2);
    const view = snapshot.game?.view as unknown as Record<string, unknown>;
    delete view.party_columns_rejections;
    delete view.party_columns;
    expect('party_columns_rejections' in view || 'party_columns' in view).toBe(false);
    renderWithTable(<PartyPanel />, { snapshot });
    expect(screen.queryByRole('combobox', { name: 'Width' })).toBeNull();
  });

  it('reads "As the space allows" when the view lacks the setting but has the map', () => {
    const snapshot = withWidth({ none, '2': none }, 2);
    delete (snapshot.game?.view as unknown as Record<string, unknown>).party_columns;
    renderWithTable(<PartyPanel />, { snapshot });
    expect(screen.getByRole('combobox', { name: 'Width' })).toHaveTextContent('As the space allows');
  });
});
