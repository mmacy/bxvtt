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
