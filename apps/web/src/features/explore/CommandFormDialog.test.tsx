import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import type { Snapshot } from '@/app/testing/fixtures';
import { CommandFormDialog } from './CommandForm';

const USE_ITEM = {
  command_type: 'use_item',
  json_schema: {
    required: ['character_id', 'item_id'],
    properties: {
      command_type: { const: 'use_item' },
      character_id: { type: 'string' },
      item_id: { type: 'string' },
      target_id: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    },
  },
};

function apiFor(schema: { command_type: string }) {
  const api = createFakeApi();
  api.rules.mockImplementation((path: string) =>
    path === `commands/${schema.command_type}`
      ? Promise.resolve(structuredClone(schema))
      : Promise.reject(new Error(`no ${path}`)),
  );
  return api;
}

const TAKE = {
  command_type: 'take_items',
  json_schema: {
    required: ['character_id', 'from_id'],
    properties: {
      command_type: { const: 'take_items' },
      character_id: { type: 'string' },
      from_id: { type: 'string' },
      item_ids: { type: 'array', items: { type: 'string' } },
    },
  },
};

/** What the dead member carries for the tests of the whole list, in the shape bxapi sends it. */
const LADEN = {
  worn_armour: {
    instance_type: 'item',
    template: { id: 'chainmail', name: 'Chainmail', item_type: 'armour' },
    quantity: 1,
  },
  wielded: [
    { instance_type: 'item', template: { id: 'dagger', name: 'Dagger', item_type: 'weapon' }, quantity: 1 },
  ],
  items: [
    { instance_type: 'item', template: { id: 'dagger', name: 'Dagger', item_type: 'weapon' }, quantity: 1 },
    { instance_type: 'magic_item', instance_id: 'magic-item-0001', name: 'Arrows +1', quantity: 14 },
    { instance_type: 'magic_item', instance_id: 'magic-item-0002', name: 'Shield -2, cursed', stuck: true },
  ],
  valuables: [{ instance_type: 'valuable', instance_id: 'valuable-0001', kind: 'gem', name: 'Ruby' }],
};

/** A snapshot whose first member is dead with two torches, and whose others can take from them. */
function deadFirst(name: 'exploring' | 'town') {
  const snapshot = fixtureSnapshot(name, 'referee');
  const game = snapshot.game;
  const [dead, taker, other] = game?.view.party ?? [];
  if (!game || !dead || !taker || !other) throw new Error('The fixture needs three members.');
  dead.conditions = ['dead'];
  dead.inventory = {
    items: [
      {
        kind: 'mundane',
        template: { id: 'torch', name: 'Torch', item_type: 'gear' },
        quantity: 2,
      },
    ],
  };
  const refused = [{ code: 'exploration.take.source_able', params: { character: other.id } }];
  game.view.take_items_rejections = {
    [dead.id]: Object.fromEntries(game.view.party.slice(1).map((member) => [member.id, []])),
    [other.id]: { [taker.id]: refused },
  } as unknown as typeof game.view.take_items_rejections;
  if (!game.commands.some((command) => command.command_type === 'take_items'))
    game.commands = [
      ...game.commands,
      { command_type: 'take_items', kind: 'play', class: 'member', member_field: 'character_id' },
    ];
  return { snapshot, dead, taker, other };
}

describe('the exploring command form', () => {
  it("offers a dead member to take from, and lists that member's goods", async () => {
    const { snapshot, dead, taker } = deadFirst('exploring');
    const { api, user } = renderWithTable(<CommandFormDialog commandType="take_items" onClose={() => {}} />, {
      snapshot,
      api: apiFor(TAKE),
    });
    const dialog = await screen.findByRole('dialog');
    const [acting, source] = await within(dialog).findAllByRole('combobox');
    await user.click(acting as HTMLElement);
    await user.click(await screen.findByRole('option', { name: taker.name }));
    expect(within(dialog).queryAllByRole('checkbox')).toEqual([]);
    await user.click(source as HTMLElement);
    const options = within(await screen.findByRole('listbox')).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual([dead.name]);
    await user.click(options[0] as HTMLElement);
    const boxes = await within(dialog).findAllByRole('checkbox');
    expect(boxes).toHaveLength(1);
    await user.click(within(dialog).getByRole('checkbox', { name: /2 torches/i }));
    api.sendCommand.mockResolvedValue({ accepted: false, rejections: [], events: [], messages: [] } as never);
    await user.click(within(dialog).getByRole('button', { name: 'Take' }));
    expect(api.sendCommand).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        command_type: 'take_items',
        character_id: taker.id,
        from_id: dead.id,
        item_ids: ['torch', 'torch'],
      }),
      expect.any(Number),
    );
  });

  it('takes worn items, magic items, and valuables, and names a bundle of magic arrows once', async () => {
    const { snapshot, dead, taker } = deadFirst('exploring');
    dead.inventory = structuredClone(LADEN);
    const { api, user } = renderWithTable(<CommandFormDialog commandType="take_items" onClose={() => {}} />, {
      snapshot,
      api: apiFor(TAKE),
    });
    api.sendCommand.mockResolvedValue({ accepted: false, rejections: [], events: [], messages: [] } as never);
    const dialog = await screen.findByRole('dialog');
    const [acting, source] = await within(dialog).findAllByRole('combobox');
    await user.click(acting as HTMLElement);
    await user.click(await screen.findByRole('option', { name: taker.name }));
    await user.click(source as HTMLElement);
    await user.click(await screen.findByRole('option', { name: dead.name }));
    const cursed = await within(dialog).findByRole('checkbox', { name: 'Shield -2, cursed' });
    expect(cursed).toBeDisabled();
    expect(cursed).toHaveAccessibleDescription('No one can take it until the curse is lifted.');
    for (const name of ['Chainmail', '2 daggers', 'Arrows +1', 'Ruby'])
      await user.click(within(dialog).getByRole('checkbox', { name }));
    await user.click(within(dialog).getByRole('button', { name: 'Take' }));
    expect(api.sendCommand).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        item_ids: ['chainmail', 'dagger', 'dagger', 'magic-item-0001', 'valuable-0001'],
      }),
      expect.any(Number),
    );
  });

  it('keeps the acting member among the targets, because a member can use an item on themselves', async () => {
    const snapshot = fixtureSnapshot('exploring', 'referee');
    const [first] = snapshot.game?.view.party ?? [];
    if (!first) throw new Error('No party.');
    const { user } = renderWithTable(<CommandFormDialog commandType="use_item" onClose={() => {}} />, {
      snapshot,
      api: apiFor(USE_ITEM),
    });
    const dialog = await screen.findByRole('dialog');
    const [acting, , target] = await within(dialog).findAllByRole('combobox');
    await user.click(acting as HTMLElement);
    await user.click(await screen.findByRole('option', { name: first.name }));
    await user.click(target as HTMLElement);
    const options = within(await screen.findByRole('listbox')).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toContain(first.name);
  });
});

/** A pair of whole numbers, as bxapi's schemas state a square. */
const SQUARE = {
  maxItems: 2,
  minItems: 2,
  prefixItems: [{ type: 'integer' }, { type: 'integer' }],
  type: 'array',
};

/** The schemas bxapi serves for the three tactical commands that a member sends, without their descriptions. */
const TACTICAL_SCHEMAS = {
  take_tactical_action: {
    command_type: 'take_tactical_action',
    json_schema: {
      $defs: {
        Direction: { enum: ['north', 'east', 'south', 'west'], type: 'string' },
        TacticalAction: {
          properties: {
            character_id: { minLength: 1, type: 'string' },
            action: {
              enum: ['attack', 'hide', 'hold', 'open_door', 'close_door', 'cast', 'use_item', 'wake'],
              type: 'string',
            },
            targets: { default: [], items: { type: 'string' }, maxItems: 64, type: 'array' },
            weapon_id: { anyOf: [{ type: 'string' }, { type: 'null' }], default: null },
            back_stab: { default: false, type: 'boolean' },
            door_side: { anyOf: [{ $ref: '#/$defs/Direction' }, { type: 'null' }], default: null },
            spell_id: { anyOf: [{ type: 'string' }, { type: 'null' }], default: null },
            item_id: { anyOf: [{ type: 'string' }, { type: 'null' }], default: null },
            aim: {
              anyOf: [SQUARE, { type: 'null' }],
              default: null,
              description: 'The square an area is placed on, `(x, y)`.',
            },
          },
          required: ['character_id', 'action'],
          type: 'object',
        },
      },
      properties: {
        command_type: { const: 'take_tactical_action', type: 'string' },
        source: { anyOf: [{ minLength: 1, type: 'string' }, { type: 'null' }], default: null },
        action: { $ref: '#/$defs/TacticalAction' },
      },
      required: ['action'],
      type: 'object',
    },
  },
  move_combatant: {
    command_type: 'move_combatant',
    json_schema: {
      properties: {
        command_type: { const: 'move_combatant', type: 'string' },
        character_id: { minLength: 1, type: 'string' },
        path: { items: SQUARE, maxItems: 512, minItems: 1, type: 'array' },
        exit: { anyOf: [{ type: 'string' }, { type: 'null' }], default: null },
      },
      required: ['character_id', 'path'],
      type: 'object',
    },
  },
  end_tactical_turn: {
    command_type: 'end_tactical_turn',
    json_schema: {
      properties: {
        command_type: { const: 'end_tactical_turn', type: 'string' },
        character_id: { anyOf: [{ minLength: 1, type: 'string' }, { type: 'null' }], default: null },
        delay: { default: false, type: 'boolean' },
      },
      type: 'object',
    },
  },
};

type TacticalCommand = keyof typeof TACTICAL_SCHEMAS;

/**
 * The captured snapshot of a battle on a grid, whose legal commands state each member field as bxapi does:
 * `character_id`, and `action.character_id` for `take_tactical_action`.
 */
function tacticalSnapshot(role: 'referee' | 'player'): Snapshot {
  return fixtureSnapshot('tactical-round', role);
}

function tacticalApi(commandType: TacticalCommand) {
  const api = apiFor(TACTICAL_SCHEMAS[commandType]);
  api.sendCommand.mockResolvedValue({ accepted: true, rejections: [], events: [], messages: [] } as never);
  return api;
}

describe('the form for a command whose member sits inside an object', () => {
  it('offers the members for the acting field and puts the chosen member inside the action', async () => {
    const snapshot = tacticalSnapshot('referee');
    const [first] = snapshot.game?.view.party ?? [];
    if (!first) throw new Error('No party.');
    const api = tacticalApi('take_tactical_action');
    const { user } = renderWithTable(
      <CommandFormDialog commandType="take_tactical_action" onClose={() => {}} />,
      {
        snapshot,
        api,
      },
    );
    const dialog = await screen.findByRole('dialog');
    // The field's own words come from the text for the action, not from the command's own `action` field.
    await user.click(await within(dialog).findByRole('combobox', { name: /Who acts/ }));
    await user.click(await screen.findByRole('option', { name: first.name }));
    await user.click(within(dialog).getByRole('combobox', { name: /^Action/ }));
    await user.click(await screen.findByRole('option', { name: 'Attack' }));
    expect(within(dialog).getByText('What the member does. Taking it ends their turn.')).toBeVisible();
    await user.type(within(dialog).getByRole('textbox', { name: /Targets/ }), 'goblin-1');
    await user.click(within(dialog).getByRole('button', { name: 'Act' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        {
          command_type: 'take_tactical_action',
          action: { character_id: first.id, action: 'attack', targets: ['goblin-1'] },
        },
        expect.any(Number),
      ),
    );
  });

  it('starts with the one member who can act chosen, inside the action', async () => {
    const snapshot = tacticalSnapshot('player');
    // Wren's seat is empty, so Brenna is the one member the player can act for.
    for (const seat of snapshot.game?.seats ?? [])
      if (seat.member_id === 'character-0002') seat.user_id = null;
    const api = tacticalApi('take_tactical_action');
    const { user } = renderWithTable(
      <CommandFormDialog commandType="take_tactical_action" onClose={() => {}} />,
      {
        snapshot,
        api,
      },
    );
    const dialog = await screen.findByRole('dialog');
    const who = await within(dialog).findByRole('combobox', { name: /Who acts/ });
    // One member can act, so the form has already chosen them.
    expect(who).toHaveTextContent('Brenna');
    await user.click(within(dialog).getByRole('combobox', { name: /^Action/ }));
    await user.click(await screen.findByRole('option', { name: 'Hold' }));
    await user.click(within(dialog).getByRole('button', { name: 'Act' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        {
          command_type: 'take_tactical_action',
          action: { character_id: 'character-0001', action: 'hold' },
        },
        expect.any(Number),
      ),
    );
  });

  it('labels the two numbers of a square Column and Row, and sends them as a pair', async () => {
    const snapshot = tacticalSnapshot('referee');
    const [first] = snapshot.game?.view.party ?? [];
    if (!first) throw new Error('No party.');
    const api = tacticalApi('take_tactical_action');
    const { user } = renderWithTable(
      <CommandFormDialog commandType="take_tactical_action" onClose={() => {}} />,
      { snapshot, api },
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('combobox', { name: /Who acts/ }));
    await user.click(await screen.findByRole('option', { name: first.name }));
    await user.click(within(dialog).getByRole('combobox', { name: /^Action/ }));
    await user.click(await screen.findByRole('option', { name: 'Cast a spell' }));
    const aim = within(dialog).getByRole('group', { name: 'Aim' });
    await user.type(within(aim).getByRole('spinbutton', { name: 'Column' }), '3');
    await user.tab();
    await user.tab();
    expect(within(dialog).getByRole('button', { name: 'Act' })).toHaveAttribute('aria-disabled', 'true');
    await user.type(within(aim).getByRole('spinbutton', { name: 'Row' }), '5');
    await user.tab();
    await user.click(within(dialog).getByRole('button', { name: 'Act' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        {
          command_type: 'take_tactical_action',
          action: { character_id: first.id, action: 'cast', aim: [3, 5] },
        },
        expect.any(Number),
      ),
    );
  });

  it('keeps the send button off until the action names its member', async () => {
    const snapshot = tacticalSnapshot('referee');
    renderWithTable(<CommandFormDialog commandType="take_tactical_action" onClose={() => {}} />, {
      snapshot,
      api: tacticalApi('take_tactical_action'),
    });
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByRole('combobox', { name: /Who acts/ });
    expect(within(dialog).getByRole('button', { name: 'Act' })).toHaveAttribute('aria-disabled', 'true');
  });
});

describe('the forms for the other tactical commands', () => {
  it('sends a move with the member, the squares, and no exit', async () => {
    const snapshot = tacticalSnapshot('referee');
    const [first] = snapshot.game?.view.party ?? [];
    if (!first) throw new Error('No party.');
    const api = tacticalApi('move_combatant');
    const { user } = renderWithTable(<CommandFormDialog commandType="move_combatant" onClose={() => {}} />, {
      snapshot,
      api,
    });
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('combobox', { name: /Who moves/ }));
    await user.click(await screen.findByRole('option', { name: first.name }));
    await user.click(within(dialog).getByRole('textbox', { name: /Path/ }));
    await user.paste('[[1,1],[2,1]]');
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        {
          command_type: 'move_combatant',
          character_id: first.id,
          path: [
            [1, 1],
            [2, 1],
          ],
        },
        expect.any(Number),
      ),
    );
  });

  it('ends the turn of whoever can act when no member is chosen, and delays a chosen one', async () => {
    const snapshot = tacticalSnapshot('referee');
    const [first] = snapshot.game?.view.party ?? [];
    if (!first) throw new Error('No party.');
    const api = tacticalApi('end_tactical_turn');
    const { user } = renderWithTable(
      <CommandFormDialog commandType="end_tactical_turn" onClose={() => {}} />,
      {
        snapshot,
        api,
      },
    );
    const dialog = await screen.findByRole('dialog');
    await user.click(await within(dialog).findByRole('combobox', { name: /Member/ }));
    await user.click(await screen.findByRole('option', { name: first.name }));
    await user.click(within(dialog).getByRole('checkbox', { name: /Act last/ }));
    await user.click(within(dialog).getByRole('button', { name: 'End turn' }));
    await waitFor(() =>
      expect(api.sendCommand).toHaveBeenCalledWith(
        expect.any(String),
        { command_type: 'end_tactical_turn', character_id: first.id, delay: true },
        expect.any(Number),
      ),
    );
  });
});
