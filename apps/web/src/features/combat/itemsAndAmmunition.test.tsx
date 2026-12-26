import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetCatalogCache } from '@/app/rules';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable, type FakeApi } from '@/app/testing/renderWithTable';
import { BattleBoard } from './BattleBoard';
import { judgeWith } from './judge.fixtures';
import { resetJudgements } from './judge';
import { resetCombatMemory } from './memory';
import { resetQuickActions } from './quick';
import { resetCombatUi } from './state';

beforeEach(() => {
  resetCombatMemory();
  resetCombatUi();
  resetJudgements();
  resetQuickActions();
  resetCatalogCache();
});

async function openActions(user: ReturnType<typeof renderWithTable>['user'], name: string) {
  const row = screen.getAllByRole('listitem').find((li) => within(li).queryByText(name, { exact: true }));
  if (!row) throw new Error(`No row for ${name}.`);
  await user.click(within(row).getByRole('button', { name: `Actions for ${name}` }));
  return screen.findByRole('region', { name: `Declare for ${name}` });
}

function quietRules(api: FakeApi) {
  api.rules.mockImplementation(
    async (path: string) => ({ id: path, abilities: [], progression: [] }) as never,
  );
}

describe('reading a scroll reversed (spec B-10)', () => {
  /** The battle with Wren carrying a scroll of Light, whose spell has a reverse, and a scroll of Sleep, which has none. */
  function scrolls() {
    const api = createFakeApi();
    quietRules(api);
    const snapshot = fixtureSnapshot('battle', 'player');
    const view = snapshot.game?.view;
    const wren = view?.party.find((m) => m.name === 'Wren');
    if (!view || !wren) throw new Error('No Wren.');
    wren.inventory = {
      wielded: [],
      items: [
        {
          instance_type: 'magic_item',
          instance_id: 'magic-item-0001',
          template_id: 'scroll_spell_1',
          name: 'scroll of light',
          quantity: 1,
          identified: true,
          spells: ['light_mu'],
        },
        {
          instance_type: 'magic_item',
          instance_id: 'magic-item-0002',
          template_id: 'scroll_spell_1',
          name: 'scroll of sleep',
          quantity: 1,
          identified: true,
          spells: ['sleep'],
        },
      ],
    };
    view.reversed_spell_names = { ...view.reversed_spell_names, light_mu: 'Darkness' };
    return { api, snapshot };
  }

  it('offers the reverse only for the spell that has one, and reads it reversed only while checked', async () => {
    const { api, snapshot } = scrolls();
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    const composer = await openActions(user, 'Wren');
    await user.click(within(composer).getByRole('radio', { name: 'Item' }));

    expect(within(composer).getAllByRole('checkbox')).toHaveLength(1);
    const reverse = within(composer).getByRole('checkbox', { name: 'Read the reverse (Darkness)' });
    expect(reverse).not.toBeChecked();
    const [readLight, readSleep] = within(composer).getAllByRole('button', { name: 'Read' });
    if (!readLight || !readSleep) throw new Error('No Read buttons.');

    await user.click(readLight);
    expect(api.declare).toHaveBeenLastCalledWith(
      expect.any(String),
      'character-0002',
      {
        action: 'use_item',
        item_id: 'magic-item-0001',
      },
      expect.any(Number),
    );

    await user.click(reverse);
    await user.click(readLight);
    expect(api.declare).toHaveBeenLastCalledWith(
      expect.any(String),
      'character-0002',
      {
        action: 'use_item',
        item_id: 'magic-item-0001',
        reversed: true,
      },
      expect.any(Number),
    );

    // The box belongs to its own scroll: the scroll of Sleep still reads its spell as written.
    await user.click(readSleep);
    expect(api.declare).toHaveBeenLastCalledWith(
      expect.any(String),
      'character-0002',
      {
        action: 'use_item',
        item_id: 'magic-item-0002',
      },
      expect.any(Number),
    );
  });
});

describe('the weapon the Attack tab starts on', () => {
  const weapon = (id: string, name: string, qualities: string[]) => ({
    instance_type: 'item',
    template: { item_type: 'weapon', id, name, qualities },
    quantity: 1,
  });
  const CLUB = weapon('club', 'Club', ['melee', 'blunt']);
  const SWORD = weapon('sword', 'Sword', ['melee']);
  const SLING = weapon('sling', 'Sling', ['missile']);
  const FAR = 'group-0002';

  /** Opens Wren's actions with some weapons in hand, of which bxapi accepts an attack only with some. */
  async function attackWith(
    wielded: unknown[],
    accepts: (body: Record<string, unknown>, group: string) => boolean,
  ) {
    const api = createFakeApi();
    quietRules(api);
    api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
      judgeWith(
        candidates,
        (c, target) =>
          c.declaration.action === 'attack' && accepts(c.declaration, target)
            ? null
            : { code: 'combat.attack.out_of_reach', params: { character: c.member_id } },
        'melee',
      ),
    );
    const snapshot = fixtureSnapshot('battle', 'player');
    const wren = snapshot.game?.view.party.find((m) => m.name === 'Wren');
    const groups = snapshot.game?.view.encounter?.groups;
    const [near] = groups ?? [];
    if (!wren || !groups || !near) throw new Error('No Wren, or nobody to fight.');
    wren.inventory = { wielded, items: [] };
    groups.push({ ...structuredClone(near), id: FAR });
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    const composer = await openActions(user, 'Wren');
    const tile = (index: number) => {
      const found = within(composer).getAllByRole('button', { name: /: .+ feet away$/ })[index];
      if (!found) throw new Error('No such tile.');
      return found;
    };
    const farTile = () => tile(1);
    const list = within(composer).getByRole('combobox', { name: 'Weapon' });
    const strike = () => user.click(tile(0));
    const declared = () => api.declare.mock.lastCall?.[2];
    return { user, list, strike, declared, farTile };
  }

  it('is named, and is the one the attack sends', async () => {
    const { user, list, strike, declared } = await attackWith([CLUB, SWORD], () => true);
    expect(list).toHaveTextContent('Club');
    await user.click(list);
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual([
      'Club',
      'Sword',
    ]);
    await user.click(screen.getByRole('option', { name: 'Sword' }));
    await strike();
    expect(declared()).toMatchObject({ action: 'attack', weapon_id: 'sword' });
  });

  it('is the first one bxapi accepts, from where the member stands before after closing in', async () => {
    const { list, strike, declared } = await attackWith(
      [CLUB, SLING],
      (body) => body.weapon_id === 'sling' || body.move === 'close',
    );
    await vi.waitFor(() => expect(list).toHaveTextContent('Sling'));
    await strike();
    expect(declared()).toEqual({ action: 'attack', weapon_id: 'sling', target_group_id: 'group-0001' });
  });

  it('closes in with the melee weapon when bxapi accepts nothing else', async () => {
    const { list, strike, declared } = await attackWith([SLING, CLUB], (body) => body.move === 'close');
    await vi.waitFor(() => expect(list).toHaveTextContent('Club'));
    await strike();
    expect(declared()).toMatchObject({ weapon_id: 'club', move: 'close' });
  });

  it('gives way at a group it can’t attack to another weapon in hand, until the player picks one', async () => {
    const { user, list, strike, declared, farTile } = await attackWith([CLUB, SLING], (body, group) =>
      group === FAR ? body.weapon_id === 'sling' : body.weapon_id === 'club',
    );
    await vi.waitFor(() => expect(farTile()).toBeEnabled());
    expect(list).toHaveTextContent('Club');
    expect(farTile()).toHaveAccessibleDescription(/with a sling\./);
    await user.click(farTile());
    expect(declared()).toEqual({ action: 'attack', weapon_id: 'sling', target_group_id: FAR });
    await strike();
    expect(declared()).toMatchObject({ weapon_id: 'club', target_group_id: 'group-0001' });
  });

  it('is the only one that every group takes once the player has picked it', async () => {
    const { user, list, farTile } = await attackWith([CLUB, SWORD, SLING], (body, group) =>
      group === FAR ? body.weapon_id === 'sling' : body.weapon_id !== 'sling',
    );
    await vi.waitFor(() => expect(farTile()).toBeEnabled());
    await user.click(list);
    await user.click(await screen.findByRole('option', { name: 'Sword' }));
    expect(farTile()).toHaveAttribute('aria-disabled', 'true');
  });
});

describe('tiles judged with the chosen ammunition (spec B-3)', () => {
  const shortBow = {
    instance_type: 'item',
    template: {
      item_type: 'weapon',
      id: 'short_bow',
      name: 'Short bow',
      qualities: ['missile', 'two_handed'],
    },
    quantity: 1,
  };
  const ammunition = (id: string, plural: string, material: string, quantity: number) => ({
    instance_type: 'item',
    template: {
      item_type: 'ammunition',
      id,
      name: plural,
      display_name_plural: plural,
      material,
      fired_by: ['short_bow', 'long_bow'],
    },
    quantity,
  });

  it('judges the shot with the kind chosen: no plain arrows left refuses it, and silver tipped arrows open it', async () => {
    const api = createFakeApi();
    quietRules(api);
    api.fullCatalog.mockResolvedValue({
      catalog: 'equipment',
      total: 2,
      items: [
        {
          item_type: 'ammunition',
          id: 'arrows',
          display_name_plural: 'arrows',
          material: 'standard',
          fired_by: ['short_bow', 'long_bow'],
        },
        {
          item_type: 'ammunition',
          id: 'silver_tipped_arrow',
          display_name_plural: 'silver tipped arrows',
          material: 'silver',
          fired_by: ['short_bow', 'long_bow'],
        },
      ],
    } as never);
    // Wren has fired her last plain arrow, so bxapi refuses a bow shot that names no ammunition and accepts one that
    // names her silver tipped arrows. The goblins are out of reach of a blow without the bow.
    api.previewCandidates.mockImplementation(async (_tableId, candidates) =>
      judgeWith(
        candidates,
        (c) => {
          if (c.declaration.weapon_id !== 'short_bow')
            return { code: 'combat.attack.out_of_reach', params: { character: c.member_id } };
          if (c.declaration.ammunition_id === 'silver_tipped_arrow') return null;
          return {
            code: 'battle.declaration.no_ammunition',
            params: { character: c.member_id, weapon: 'short_bow' },
          };
        },
        'missile',
      ),
    );
    const snapshot = fixtureSnapshot('battle', 'player');
    const wren = snapshot.game?.view.party.find((m) => m.name === 'Wren');
    if (!wren) throw new Error('No Wren.');
    wren.inventory = {
      wielded: [shortBow],
      items: [ammunition('silver_tipped_arrow', 'silver tipped arrows', 'silver', 6)],
    };
    const { user } = renderWithTable(<BattleBoard />, { snapshot, api });
    const composer = await openActions(user, 'Wren');
    const kind = await within(composer).findByRole('combobox', { name: 'Ammunition' });
    expect(kind).toHaveTextContent('Arrows, 0');
    const tile = () => within(composer).getByRole('button', { name: /: the goblins, 30 feet away$/ });
    await vi.waitFor(() => expect(tile()).toHaveAttribute('aria-disabled', 'true'));

    await user.click(kind);
    await user.click(await screen.findByRole('option', { name: 'Silver tipped arrows, 6' }));
    await vi.waitFor(() => expect(tile()).not.toHaveAttribute('aria-disabled', 'true'));
    expect(tile()).toHaveAccessibleName('Shoot: the goblins, 30 feet away');
    await user.click(tile());
    expect(api.declare).toHaveBeenLastCalledWith(
      expect.any(String),
      'character-0002',
      {
        action: 'attack',
        weapon_id: 'short_bow',
        ammunition_id: 'silver_tipped_arrow',
        target_group_id: 'group-0001',
      },
      expect.any(Number),
    );
  });
});
