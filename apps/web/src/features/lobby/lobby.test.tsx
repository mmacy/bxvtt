import {
  CampaignState,
  osrlibDefaultRuleset,
  rulesetValues,
  settingsFileOf,
  type AdventureListing,
  type CreationRules,
  type Ruleset,
  type StartingRuleset,
  type TableDetail,
} from '@bxvtt/shared/protocol';
import { BxvttProblemError } from '@bxvtt/shared/client';
import { act, screen, waitFor, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetMyCharacters, useIdentity } from '@/app';
import { draftKey, emptyDraft } from '@/features/wizard/draft';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { LobbyPage } from './LobbyPage';
import { moveItem } from './useMarchingOrder';
import {
  CREATION_RULE_FIELDS,
  RULES_FOR_PLAY,
  creationRuleDifferences,
  hasStandardPlayRules,
  matchCreationPreset,
  playRuleHint,
  rosterMark,
  selectRulePatch,
} from './rules';
import { startChecks } from './StartGamePanel';
import { RunningTableForm } from './TableSettingsForm';
import { resetStartingRulesets } from './startingRulesets';

const bell: AdventureListing = {
  id: 'sample:the-drowned-bell',
  source: 'sample',
  map_name: null,
  uploaded_by: null,
  uploaded_at: null,
  info: {
    name: 'The Drowned Bell',
    description: 'A bell tolls under the Grey Mere.',
    hooks: ["Bring back the bell's tongue."],
    party: { min_level: 1, max_level: 1, min_size: 3, max_size: 6 },
    town: { id: 'hollin', name: 'Hollin Ferry', description: '', services: [] },
    dungeons: [],
    id: null,
    builtin: false,
    created_at: null,
    size: 'small',
    author: '',
    based_on: '',
    license_notice: '',
    document_version: '',
    cover: '',
  } as AdventureListing['info'],
};

beforeEach(() => {
  // A wizard draft is stored under its user, and these tests start without one.
  useIdentity.setState({ status: 'unknown', user: null, token: null });
  resetMyCharacters();
  resetStartingRulesets();
});

/** Use the fixture's rules as the defaults for these tests. */
const STANDARD = fixtureSnapshot('lobby', 'referee').table.settings.ruleset;
const STARTING: StartingRuleset[] = [
  { id: 'standard', ruleset: STANDARD },
  {
    id: 'creation_house_rules',
    ruleset: { ...STANDARD, ability_score_method: '4d6_drop_lowest', max_hp_at_first_level: true },
  },
];

/** The referee's button that opens the table settings dialog. */
function changeSettings() {
  return screen.getByRole('button', { name: 'Change settings' });
}

/** Opens the table settings dialog at a tab, as the lobby's button or the play screen's menu does. */
async function openSettings(
  user: UserEvent,
  tab: 'Running the table' | 'Creating characters' | 'Rules of play',
) {
  await user.click(changeSettings());
  const dialog = await screen.findByRole('dialog', { name: 'Table settings' });
  await user.click(within(dialog).getByRole('tab', { name: tab }));
  return dialog;
}

/** Every boolean rule for play turned off. */
const NO_OPTIONAL_RULES = Object.fromEntries(
  RULES_FOR_PLAY.filter((rule) => rule.kind === 'boolean').map((rule) => [rule.key, false]),
);

const TABLE_RULES: CreationRules = {
  ability_score_method: '3d6',
  hp_reroll_at_first_level: true,
  max_hp_at_first_level: false,
  ability_score_rerolls: 0,
  sub_par_restart: false,
};

describe('the presets', () => {
  it('names the creation preset from the creation rules alone, and none for custom creation rules', () => {
    expect(matchCreationPreset(STANDARD, STARTING)).toBe('standard');
    expect(matchCreationPreset(STARTING[1]!.ruleset, STARTING)).toBe('creation_house_rules');
    expect(matchCreationPreset({ ...STANDARD, weapon_reload: !STANDARD.weapon_reload }, STARTING)).toBe(
      'standard',
    );
    expect(matchCreationPreset({ ...STANDARD, max_hp_at_first_level: true }, STARTING)).toBeNull();
  });

  it('checks the default rules of play independently of character creation', () => {
    expect(hasStandardPlayRules(STARTING[1]!.ruleset, STARTING)).toBe(true);
    expect(hasStandardPlayRules({ ...STANDARD, weapon_reload: !STANDARD.weapon_reload }, STARTING)).toBe(
      false,
    );
  });
});

describe('the roster mark', () => {
  const entry = { name: 'Wren', creation_rules: TABLE_RULES, rolled_at_other_table: false };

  it('marks nothing for a character rolled here under the same rules', () => {
    expect(rosterMark(entry, TABLE_RULES)).toBeNull();
  });

  it("lists each creation rule that differs, with the character's value", () => {
    const built = { ...TABLE_RULES, ability_score_rerolls: null, hp_reroll_at_first_level: false };
    expect(creationRuleDifferences(built, TABLE_RULES)).toEqual([
      'Hit die reroll: Off',
      'Ability score rerolls: Unlimited',
    ]);
    expect(rosterMark({ ...entry, creation_rules: built }, TABLE_RULES)).toEqual({
      label: 'Different rules',
      tone: 'warning',
      lines: ['Wren was created with:', 'Hit die reroll: Off', 'Ability score rerolls: Unlimited'],
    });
  });

  it('ignores a rule the character never recorded', () => {
    const { sub_par_restart: _missing, ...older } = TABLE_RULES;
    expect(
      creationRuleDifferences(older as CreationRules, { ...TABLE_RULES, sub_par_restart: true }),
    ).toEqual([]);
  });

  it('says where the scores were rolled first, and keeps one mark', () => {
    expect(rosterMark({ ...entry, rolled_at_other_table: true }, TABLE_RULES)?.tone).toBe('info');
    const differs = rosterMark(
      { ...entry, rolled_at_other_table: true, creation_rules: { ...TABLE_RULES, ability_score_rerolls: 3 } },
      TABLE_RULES,
    );
    expect(differs).toEqual({
      label: 'Other table',
      tone: 'warning',
      lines: ["Wren's ability scores were rolled at another table, with:", 'Ability score rerolls: 3'],
    });
    expect(rosterMark({ ...entry, creation_rules: null }, TABLE_RULES)?.label).toBe('Rules unknown');
    expect(rosterMark({ ...entry, rolled_at_other_table: true }, TABLE_RULES, true)).toEqual({
      label: 'Other game',
      tone: 'info',
      lines: [
        "Wren's ability scores were rolled in another game, under the same creation rules as this one.",
      ],
    });
  });
});

describe('Readying takes an action', () => {
  it('is a house rule directly after Passage width, and applies in every kind of battle', () => {
    const labels = RULES_FOR_PLAY.map((rule) => rule.label);
    expect(labels[labels.indexOf('Passage width') + 1]).toBe('Readying takes an action');
    const rule = RULES_FOR_PLAY.find((candidate) => candidate.key === 'readying_takes_action');
    expect(rule).toMatchObject({ kind: 'boolean', group: 'house' });
    expect(
      playRuleHint('readying_takes_action', { ...osrlibDefaultRuleset(), combat_mode: 'abstract' }),
    ).toBeNull();
  });
});

describe('the rules for a battle on a grid', () => {
  const rule = (key: string) => {
    const found = RULES_FOR_PLAY.find((candidate) => candidate.key === key);
    if (found === undefined) throw new Error(`No rule ${key}.`);
    return found;
  };

  it('lists the three first among the house rules, with the values bxapi allows and its defaults', () => {
    const keys = RULES_FOR_PLAY.filter((candidate) => candidate.group === 'house').map(
      (candidate) => candidate.key,
    );
    expect(keys.slice(0, 3)).toEqual(['combat_mode', 'tactical_side_turns', 'back_stab_engaged_foe']);
    for (const key of ['combat_mode', 'tactical_side_turns'] as const) {
      const select = rule(key);
      if (select.kind !== 'select') throw new Error(`${key} is a select.`);
      expect(select.options.map((option) => option.value)).toEqual(rulesetValues(key));
    }
    const defaults = osrlibDefaultRuleset();
    expect(defaults.combat_mode).toBe('abstract');
    expect(defaults.tactical_side_turns).toBe('phases');
    expect(rule('back_stab_engaged_foe').kind).toBe('boolean');
  });

  it('changes a select rule by value, and refuses a value the rule does not list', () => {
    expect(selectRulePatch(rule('combat_mode') as never, 'tactical')).toEqual({ combat_mode: 'tactical' });
    expect(selectRulePatch(rule('tactical_side_turns') as never, 'combatants')).toEqual({
      tactical_side_turns: 'combatants',
    });
    expect(selectRulePatch(rule('combat_mode') as never, 'phases')).toBeNull();
  });

  it('says why a rule does not apply, and nothing when it does', () => {
    const base = osrlibDefaultRuleset();
    const grid: Ruleset = { ...base, combat_mode: 'tactical' };
    expect(playRuleHint('tactical_side_turns', base)).toBe('Applies only to battles on a grid.');
    expect(playRuleHint('back_stab_engaged_foe', base)).toBe('Applies only to battles on a grid.');
    expect(playRuleHint('tactical_side_turns', grid)).toBeNull();
    expect(playRuleHint('back_stab_engaged_foe', grid)).toBeNull();
    expect(playRuleHint('tactical_side_turns', { ...grid, individual_initiative: true })).toBe(
      "Doesn't apply with individual initiative, where each combatant takes a whole turn.",
    );
    // Back-stab does not depend on how the party shares its turn.
    expect(playRuleHint('back_stab_engaged_foe', { ...grid, individual_initiative: true })).toBeNull();
    expect(playRuleHint('combat_mode', base)).toBeNull();
  });
});

describe('moveItem', () => {
  it('moves one entry and keeps the rest in order', () => {
    expect(moveItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moveItem(['a', 'b', 'c'], 0, 5)).toEqual(['a', 'b', 'c']);
  });
});

describe('startChecks', () => {
  it('counts the party and includes waiting characters when checking who has a seat', () => {
    const { table, game } = fixtureSnapshot('exploring', 'referee');
    if (!game) throw new Error('Missing fixture game');
    table.phase = 'between';
    table.roster = [];
    const player = table.members.find((m) => m.role === 'player');
    if (!player) throw new Error('Missing fixture player');
    table.campaign = CampaignState.parse({
      game_number: 2,
      lasting: true,
      visit: null,
      going_on: null,
      may_ask: false,
      asker: null,
      act: null,
      carry_on: null,
      question: null,
      adventures: [],
      party: { members: game.view.party.slice(0, 1).map((m) => ({ ...m, user_id: null })) },
      waiting: [{ user_id: player.user_id }],
    });
    expect(startChecks(table, bell)).toEqual({ blockers: [], warnings: ['Written for 3 to 6 characters.'] });
    expect(startChecks(table, null).blockers).toEqual(['Choose an adventure.']);
  });

  it('keeps the start off without a party or an adventure', () => {
    const table: TableDetail = { ...fixtureSnapshot('lobby', 'referee').table, roster: [] };
    expect(startChecks(table, null).blockers).toEqual([
      'Add at least one character to the party.',
      'Choose an adventure.',
    ]);
  });

  it("warns when the party is outside the adventure's recommendation", () => {
    const table = fixtureSnapshot('lobby', 'referee').table;
    const small = { ...table, roster: table.roster.slice(0, 2) };
    const { blockers, warnings } = startChecks(small, bell);
    expect(blockers).toEqual([]);
    expect(warnings[0]).toBe('Written for 3 to 6 characters.');
    const high = { ...small, roster: small.roster.map((entry) => ({ ...entry, level: 9 })) };
    expect(startChecks(high, bell).warnings[1]).toBe('Written for level 1.');
  });
});

describe('LobbyPage', () => {
  it('lets the referee reorder the marching order with the keyboard buttons', async () => {
    const { api, store, user } = renderWithTable(<LobbyPage />, {
      snapshot: fixtureSnapshot('lobby', 'referee'),
    });
    api.listAdventures.mockResolvedValue({ items: [bell] });
    api.listCharacters.mockResolvedValue({ items: [] });
    const table = store.getState().table as TableDetail;
    const ids = table.roster.map((entry) => entry.id);
    const reordered = moveItem(ids, 1, 0);
    api.reorderRoster.mockResolvedValue({
      ...table,
      roster: reordered.map((id) => table.roster.find((entry) => entry.id === id) ?? table.roster[0]!),
    });
    await user.click(screen.getByRole('button', { name: 'Move Wren forward' }));
    expect(api.reorderRoster).toHaveBeenCalledWith(table.id, reordered);
    const party = screen.getByRole('list', { name: 'Party in marching order' });
    await waitFor(() => expect(within(party).getAllByRole('listitem')[0]).toHaveTextContent('Wren'));
  });

  it('starts the game with the chosen adventure', async () => {
    const fake = createFakeApi();
    fake.listAdventures.mockResolvedValue({ items: [bell] });
    fake.listCharacters.mockResolvedValue({ items: [] });
    const { api, store, user } = renderWithTable(<LobbyPage />, {
      snapshot: fixtureSnapshot('lobby', 'referee'),
      api: fake,
    });
    const game = fixtureSnapshot('town', 'referee').game;
    api.startGame.mockResolvedValue(game!);
    await screen.findByRole('radio', { name: /The Drowned Bell/ });
    await user.click(screen.getByRole('button', { name: 'Start game' }));
    expect(api.startGame).toHaveBeenCalledWith(store.getState().tableId, {
      adventure_id: 'sample:the-drowned-bell',
    });
    await waitFor(() => expect(store.getState().game?.mode).toBe('town'));
  });

  it('says who fixes an adventure the game service refuses, with its message under Full message', async () => {
    const fake = createFakeApi();
    fake.listAdventures.mockResolvedValue({ items: [bell] });
    fake.listCharacters.mockResolvedValue({ items: [] });
    const { api, user } = renderWithTable(<LobbyPage />, {
      snapshot: fixtureSnapshot('lobby', 'referee'),
      api: fake,
    });
    const sentence =
      "The game service can't load this adventure. Choose another, or ask the server host to update bxvtt.";
    const engine = 'adventure document payload failed validation: monsters.0.abilities.0.params';
    api.startGame.mockRejectedValue(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Unprocessable Content',
        status: 422,
        code: 'content_invalid',
        detail: sentence,
        engine_detail: engine,
      }),
    );
    await screen.findByRole('radio', { name: /The Drowned Bell/ });
    await user.click(screen.getByRole('button', { name: 'Start game' }));
    const banner = (await screen.findByText(sentence)).closest('[role="alert"]');
    if (!(banner instanceof HTMLElement)) throw new Error('No banner holds the sentence.');
    expect(banner).toHaveTextContent("The game service can't load this file");
    const full = within(banner).getByRole('button', { name: 'Full message' });
    expect(full).toHaveAttribute('aria-expanded', 'false');
    expect(banner).not.toHaveTextContent(engine);
    await user.click(full);
    expect(full).toHaveAttribute('aria-expanded', 'true');
    expect(banner).toHaveTextContent(engine);
  });

  it("says why the game can't start and why the leader can't move forward", async () => {
    const { api, store, user } = renderWithTable(<LobbyPage />, {
      snapshot: fixtureSnapshot('lobby', 'referee'),
    });
    api.listAdventures.mockResolvedValue({ items: [] });
    api.listCharacters.mockResolvedValue({ items: [] });
    const start = screen.getByRole('button', { name: 'Start game' });
    // The list under "Before you start" is the one place that says why, and the button points to it.
    expect(start).toBeDisabled();
    expect(start).toHaveAccessibleDescription('Choose an adventure.');
    expect(screen.getByRole('list', { name: 'Before you start' })).toHaveTextContent('Choose an adventure.');
    await user.click(start);
    expect(api.startGame).not.toHaveBeenCalled();
    const leader = (store.getState().table as TableDetail).roster[0]!.name;
    const forward = screen.getByRole('button', { name: `Move ${leader} forward` });
    expect(forward).toHaveAccessibleDescription(`${leader} already leads the marching order.`);
    await user.click(forward);
    expect(api.reorderRoster).not.toHaveBeenCalled();
  });

  it("shows a player the lobby without the referee's cards while waiting for the referee", async () => {
    const { api, store } = renderWithTable(<LobbyPage />, {
      snapshot: fixtureSnapshot('lobby', 'player'),
    });
    api.listCharacters.mockResolvedValue({ items: [] });
    expect(screen.getByText('Waiting for the referee to start')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start game' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Move .* forward/ })).not.toBeInTheDocument();
    // Sam may take his own characters off the roster, but not the referee's.
    expect(screen.getByRole('button', { name: 'Remove Brenna from party' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove Osric from party' })).not.toBeInTheDocument();
    expect(api.listAdventures).not.toHaveBeenCalled();
    expect(store.getState().role).toBe('player');
    // The referee's cards don't render for a player, so the page has nothing that looks barred.
    expect(screen.queryByRole('heading', { name: 'Invite players' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Invite link' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change settings' })).not.toBeInTheDocument();
  });

  it("shows a player the table's settings as a summary with no controls, and no marks on the party", async () => {
    const snapshot = fixtureSnapshot('lobby', 'player');
    const table: TableDetail = {
      ...snapshot.table,
      settings: {
        ...snapshot.table.settings,
        caller_user_id: snapshot.user.id,
        ability_score_rerolls: 2,
        auto_resolve: false,
        ruleset: {
          ...snapshot.table.settings.ruleset,
          ...NO_OPTIONAL_RULES,
          weapon_reload: true,
          aoe_friendly_fire: true,
        },
      },
      roster: snapshot.table.roster.map((entry) => ({ ...entry, creation_rules: null })),
    };
    const fake = createFakeApi();
    fake.listRulesets.mockResolvedValue({ items: STARTING });
    fake.listCharacters.mockResolvedValue({ items: [] });
    const { user } = renderWithTable(<LobbyPage />, { snapshot: { ...snapshot, table }, api: fake });
    const panel = screen.getByRole('heading', { name: 'Table settings' }).closest('section');
    if (panel === null) throw new Error('No Table settings panel.');
    const settings = within(panel);
    const running = within(settings.getByRole('region', { name: 'Running the table' }));
    expect(running.getByText('Who moves the party').nextSibling).toHaveTextContent('The caller');
    expect(running.getByText('Caller').nextSibling).toHaveTextContent(/^You$/);
    expect(running.getByText('Resolve rounds automatically').nextSibling).toHaveTextContent(/^Off$/);
    expect(running.getByText('Save automatically').nextSibling).toHaveTextContent('On');
    const creating = within(settings.getByRole('region', { name: 'Creating characters' }));
    expect(creating.getByText('Ability scores').nextSibling).toHaveTextContent('Roll 3d6');
    expect(creating.getByText('Ability score rerolls').nextSibling).toHaveTextContent('2 per character');
    expect(creating.getByText('First-level hit points').nextSibling).toHaveTextContent(
      'Roll, and reroll a 1 or 2',
    );
    expect(creating.getByText('Sub-par characters').nextSibling).toHaveTextContent('Keep the character');
    const playing = within(settings.getByRole('region', { name: 'Rules of play' }));
    expect(playing.getByText('Encumbrance').nextSibling).toHaveTextContent('Basic');
    // The SRD's optional rules and the house rules each have a row.
    expect(playing.getByText('Optional rules').nextSibling).toHaveTextContent(/^Weapon reload$/);
    expect(playing.getByText('Retainers and companions').nextSibling).toHaveTextContent(
      /^Who controls companions: The referee, Retainer experience: 50%$/,
    );
    expect(playing.getByText('House rules').nextSibling).toHaveTextContent(/^Friendly fire$/);
    // In the lobby, the rules of play are the table's, so the summary doesn't call them the game's.
    expect(settings.queryByText('The rules this game started with.')).toBeNull();
    // Nothing in the panel changes a setting, and a player sees no default.
    expect(settings.queryByRole('switch')).toBeNull();
    expect(settings.queryByRole('combobox')).toBeNull();
    expect(settings.queryByRole('spinbutton')).toBeNull();
    expect(settings.queryByText('Your default')).toBeNull();
    expect(screen.queryByText(/Rules unknown|Other table|Different rules/)).toBeNull();
    // A rule's name opens its explanation in place.
    await user.click(settings.getByRole('button', { name: 'Friendly fire' }));
    expect(await screen.findByRole('dialog', { name: 'Friendly fire' })).toHaveTextContent(
      'An area spell cast at monsters in melee also hits the party members fighting them.',
    );
    expect(fake.updateTable).not.toHaveBeenCalled();
  });

  it('names the three rules for a battle on a grid, with why one does not apply', async () => {
    const snapshot = fixtureSnapshot('lobby', 'player');
    const table = (ruleset: Ruleset): TableDetail => ({
      ...snapshot.table,
      settings: { ...snapshot.table.settings, ruleset },
    });
    const fake = createFakeApi();
    fake.listRulesets.mockResolvedValue({ items: STARTING });
    fake.listCharacters.mockResolvedValue({ items: [] });
    const abstract = { ...osrlibDefaultRuleset(), ...NO_OPTIONAL_RULES, back_stab_engaged_foe: true };
    const { store } = renderWithTable(<LobbyPage />, {
      snapshot: { ...snapshot, table: table(abstract) },
      api: fake,
    });
    const playing = within(await screen.findByRole('region', { name: 'Rules of play' }));
    expect(playing.getByText('Battles').nextSibling).toHaveTextContent('By range');
    expect(playing.getByText('Turns on the grid').nextSibling).toHaveTextContent(
      'In phasesApplies only to battles on a grid.',
    );
    expect(playing.getByText('Back-stab in melee').nextSibling).toHaveTextContent(/^On$/);
    // They have rows of their own, so the house rules do not repeat the back-stab rule.
    expect(playing.getByText('House rules').nextSibling).toHaveTextContent('None');
    const running = within(screen.getByRole('region', { name: 'Running the table' }));
    expect(running.getByText('Resolve rounds automatically').nextSibling).toHaveTextContent(/^On$/);
    act(() =>
      store.getState().receiveTable(
        table({
          ...abstract,
          combat_mode: 'tactical',
          tactical_side_turns: 'combatants',
          back_stab_engaged_foe: false,
        }),
      ),
    );
    await waitFor(() => expect(playing.getByText('Battles').nextSibling).toHaveTextContent('On a grid'));
    expect(playing.getByText('Turns on the grid').nextSibling).toHaveTextContent(/^One member at a time$/);
    expect(playing.getByText('Back-stab in melee').nextSibling).toHaveTextContent(/^Off$/);
    expect(running.getByText('Resolve rounds automatically').nextSibling).toHaveTextContent(
      'OnApplies only to battles fought by range.',
    );
  });

  it('names another member who is the caller by their name', async () => {
    const snapshot = fixtureSnapshot('lobby', 'player');
    const ruth = snapshot.table.members.find((member) => member.name === 'Ruth');
    const table: TableDetail = {
      ...snapshot.table,
      settings: { ...snapshot.table.settings, caller_user_id: ruth?.user_id ?? null },
    };
    const fake = createFakeApi();
    fake.listRulesets.mockResolvedValue({ items: STARTING });
    fake.listCharacters.mockResolvedValue({ items: [] });
    renderWithTable(<LobbyPage />, { snapshot: { ...snapshot, table }, api: fake });
    const running = within(await screen.findByRole('region', { name: 'Running the table' }));
    expect(running.getByText('Caller').nextSibling).toHaveTextContent(/^Ruth$/);
  });

  it('says none when no rule of play is on', async () => {
    const snapshot = fixtureSnapshot('lobby', 'player');
    const table: TableDetail = {
      ...snapshot.table,
      settings: {
        ...snapshot.table.settings,
        ability_score_rerolls: null,
        sub_par_restart: true,
        party_control: 'anyone',
        ruleset: { ...snapshot.table.settings.ruleset, ...NO_OPTIONAL_RULES, max_hp_at_first_level: true },
      },
    };
    const fake = createFakeApi();
    fake.listRulesets.mockResolvedValue({ items: STARTING });
    fake.listCharacters.mockResolvedValue({ items: [] });
    renderWithTable(<LobbyPage />, { snapshot: { ...snapshot, table }, api: fake });
    const summary = within(await screen.findByRole('region', { name: 'Creating characters' }));
    expect(summary.getByText('Ability score rerolls').nextSibling).toHaveTextContent('Unlimited');
    expect(summary.getByText('First-level hit points').nextSibling).toHaveTextContent('Maximum');
    expect(summary.getByText('Sub-par characters').nextSibling).toHaveTextContent('Can start over');
    const running = within(screen.getByRole('region', { name: 'Running the table' }));
    expect(running.getByText('Who moves the party').nextSibling).toHaveTextContent('Anyone with a character');
    expect(running.getByText('Caller').nextSibling).toHaveTextContent('No caller');
    const playing = within(screen.getByRole('region', { name: 'Rules of play' }));
    expect(playing.getByText('Optional rules').nextSibling).toHaveTextContent('None');
    expect(playing.getByText('House rules').nextSibling).toHaveTextContent('None');
  });

  it('gives a referee the same summary, and a button that opens the settings at Creating characters', async () => {
    const snapshot = fixtureSnapshot('lobby', 'referee');
    const fake = createFakeApi();
    fake.listRulesets.mockResolvedValue({ items: STARTING });
    fake.listAdventures.mockResolvedValue({ items: [] });
    fake.listCharacters.mockResolvedValue({ items: [] });
    const { user } = renderWithTable(<LobbyPage />, { snapshot, api: fake });
    expect(screen.getByRole('region', { name: 'Creating characters' })).toBeInTheDocument();
    // The side column has no settings of its own.
    expect(screen.getAllByRole('heading', { name: 'Table settings' })).toHaveLength(1);
    await user.click(changeSettings());
    const dialog = await screen.findByRole('dialog', { name: 'Table settings' });
    expect(dialog).toHaveAccessibleDescription('Changes save as you make them.');
    expect(within(dialog).getByRole('tab', { name: 'Creating characters' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(dialog).getByText('Changes apply to characters rolled from now on.')).toBeVisible();
    expect(await within(dialog).findByRole('combobox', { name: 'Preset' })).toHaveTextContent('Standard B/X');
    expect(within(dialog).getByRole('textbox', { name: 'Table name' })).toHaveValue(snapshot.table.name);
    await user.click(within(dialog).getByRole('tab', { name: 'Rules of play' }));
    expect(
      within(dialog).getByText(
        'Changes apply to the next new game. A game in progress and a restored save keep the rules they started with.',
      ),
    ).toBeVisible();
    expect(within(dialog).getByText('Default rules')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Use default rules' })).toBeNull();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(changeSettings()).toHaveFocus();
    expect(fake.updateTable).not.toHaveBeenCalled();
  });

  it('asks for confirmation only when restoring the default rules of play', async () => {
    const snapshot = fixtureSnapshot('lobby', 'referee');
    const [first, ...rest] = snapshot.table.roster;
    const custom: TableDetail = {
      ...snapshot.table,
      settings: { ...snapshot.table.settings, ruleset: { ...STANDARD, weapon_reload: true } },
      // A character created before the server recorded creation rules.
      roster: first === undefined ? [] : [{ ...first, creation_rules: null }, ...rest],
    };
    const fake = createFakeApi();
    fake.listRulesets.mockResolvedValue({ items: STARTING });
    fake.listAdventures.mockResolvedValue({ items: [] });
    fake.listCharacters.mockResolvedValue({ items: [] });
    const { api, user } = renderWithTable(<LobbyPage />, {
      snapshot: { ...snapshot, table: custom },
      api: fake,
    });
    api.updateTable.mockResolvedValue(custom);
    // A tap on the mark shows the reason, so a referee on a touch screen reads it too.
    await user.click(screen.getByRole('button', { name: 'Rules unknown: show why' }));
    expect(await screen.findByRole('dialog', { name: 'Rules unknown' })).toHaveTextContent(
      `No creation rules were recorded for ${first?.name ?? ''}.`,
    );
    await user.keyboard('{Escape}');
    const dialog = await openSettings(user, 'Creating characters');
    // A change to a rule of play leaves the creation preset as it was.
    const preset = await within(dialog).findByRole('combobox', { name: 'Preset' });
    expect(preset).toHaveTextContent('Standard B/X');
    expect(preset).toHaveAccessibleDescription(
      'Choosing one sets Hit die reroll, 4d6 drop lowest, and Maximum hit points.',
    );
    await user.click(preset);
    await user.click(await screen.findByRole('option', { name: '4d6 and maximum hit points' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(api.updateTable).toHaveBeenCalledWith(custom.id, {
      settings: {
        ruleset: {
          hp_reroll_at_first_level: true,
          ability_score_method: '4d6_drop_lowest',
          max_hp_at_first_level: true,
        },
      },
    });
    await user.click(within(dialog).getByRole('tab', { name: 'Rules of play' }));
    expect(within(dialog).getByText('Custom')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Use default rules' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Use default rules?' });
    expect(confirm).toHaveAccessibleDescription('This discards your changes to the rules of play.');
    api.updateTable.mockResolvedValueOnce({
      ...custom,
      settings: { ...custom.settings, ruleset: { ...custom.settings.ruleset, weapon_reload: false } },
    });
    await user.click(within(confirm).getByRole('button', { name: 'Use default rules' }));
    await waitFor(() => expect(api.updateTable).toHaveBeenCalledTimes(2));
    // The button goes with the custom rules, and focus moves to the first rule of the tab.
    await waitFor(() =>
      expect(within(dialog).queryByRole('button', { name: 'Use default rules' })).toBeNull(),
    );
    await waitFor(() => expect(within(dialog).getByRole('combobox', { name: 'Encumbrance' })).toHaveFocus());
    const sent = api.updateTable.mock.calls[1]?.[1].settings?.ruleset;
    expect(sent).toMatchObject({ weapon_reload: STANDARD.weapon_reload });
    // The creation rules stay as they are.
    for (const field of CREATION_RULE_FIELDS) expect(sent).not.toHaveProperty(field);
  });

  it('puts the caller under who moves the party, and keeps it open while anyone moves the party', async () => {
    const snapshot = fixtureSnapshot('lobby', 'referee');
    const fake = createFakeApi();
    fake.listRulesets.mockResolvedValue({ items: STARTING });
    fake.listAdventures.mockResolvedValue({ items: [] });
    fake.listCharacters.mockResolvedValue({ items: [] });
    const withControl = (party_control: 'caller' | 'anyone'): TableDetail => ({
      ...snapshot.table,
      settings: { ...snapshot.table.settings, party_control, caller_user_id: null },
    });
    const { store, user } = renderWithTable(<LobbyPage />, {
      snapshot: { ...snapshot, table: withControl('caller') },
      api: fake,
    });
    const dialog = await openSettings(user, 'Running the table');
    const caller = within(dialog).getByRole('combobox', { name: 'Caller' });
    expect(caller).toHaveTextContent('No caller');
    expect(caller).toBeEnabled();
    expect(caller).toHaveAccessibleDescription(
      'When the game starts without a caller, the player whose character leads the marching order becomes the caller.',
    );
    act(() => store.getState().receiveTable(withControl('anyone')));
    // The caller can still act for the party, so the select stays open, with the same lobby hint.
    await waitFor(() =>
      expect(within(dialog).getByRole('radio', { name: 'Anyone with a character' })).toBeChecked(),
    );
    expect(caller).toBeEnabled();
    expect(caller).toHaveTextContent('No caller');
    expect(caller).toHaveAccessibleDescription(
      'When the game starts without a caller, the player whose character leads the marching order becomes the caller.',
    );
  });

  it("sends a referee's rule changes one at a time, and unlimited rerolls as no limit", async () => {
    const snapshot = fixtureSnapshot('lobby', 'referee');
    const fake = createFakeApi();
    fake.listRulesets.mockResolvedValue({ items: STARTING });
    fake.listAdventures.mockResolvedValue({ items: [] });
    fake.listCharacters.mockResolvedValue({ items: [] });
    const { api, user } = renderWithTable(<LobbyPage />, { snapshot, api: fake });
    api.updateTable.mockResolvedValue(snapshot.table);
    await openSettings(user, 'Creating characters');
    await user.click(screen.getByRole('switch', { name: /4d6 drop lowest/ }));
    expect(api.updateTable).toHaveBeenCalledWith(snapshot.table.id, {
      settings: { ruleset: { ability_score_method: '4d6_drop_lowest' } },
    });
    // A typed number goes once, on Enter, not on each keystroke.
    const rerolls = screen.getByRole('spinbutton', { name: 'Ability score rerolls' });
    await user.clear(rerolls);
    await user.type(rerolls, '12{Enter}');
    expect(api.updateTable).toHaveBeenCalledTimes(2);
    expect(api.updateTable).toHaveBeenLastCalledWith(snapshot.table.id, {
      settings: { ability_score_rerolls: 12 },
    });
    await user.click(screen.getByRole('checkbox', { name: 'Unlimited' }));
    expect(api.updateTable).toHaveBeenLastCalledWith(snapshot.table.id, {
      settings: { ability_score_rerolls: null },
    });
  });

  it('keeps the rules that need a grid in view and disabled, with the reason, until the table fights on one', async () => {
    const snapshot = fixtureSnapshot('lobby', 'referee');
    const fake = createFakeApi();
    fake.listRulesets.mockResolvedValue({ items: STARTING });
    fake.listAdventures.mockResolvedValue({ items: [] });
    fake.listCharacters.mockResolvedValue({ items: [] });
    const abstract: TableDetail = {
      ...snapshot.table,
      settings: {
        ...snapshot.table.settings,
        ruleset: { ...osrlibDefaultRuleset(), combat_mode: 'abstract' },
      },
    };
    const { api, user } = renderWithTable(<LobbyPage />, {
      snapshot: { ...snapshot, table: abstract },
      api: fake,
    });
    api.updateTable.mockResolvedValue(abstract);
    const dialog = within(await openSettings(user, 'Rules of play'));
    const mode = await dialog.findByRole('combobox', { name: 'Battles' });
    expect(mode).toHaveTextContent('By range');
    expect(mode).toBeEnabled();
    expect(dialog.getByText('The party fights in ranks at distances measured in feet.')).toBeInTheDocument();
    expect(
      dialog.getByText(
        'On a grid, combatants act in initiative order. By range, initiative decides which side acts first.',
      ),
    ).toBeInTheDocument();
    const turns = dialog.getByRole('combobox', { name: 'Turns on the grid' });
    expect(turns).toBeDisabled();
    expect(turns).toHaveTextContent('In phases');
    const backStab = dialog.getByRole('switch', { name: 'Back-stab in melee' });
    expect(backStab).toBeDisabled();
    expect(backStab).toBeChecked();
    // The hint shows once, under the first of the two, and describes both.
    const [shown, spoken, ...more] = dialog.getAllByText('Applies only to battles on a grid.');
    expect(shown).not.toHaveClass('visually-hidden');
    expect(spoken).toHaveClass('visually-hidden');
    expect(more).toHaveLength(0);
    expect(turns).toHaveAccessibleDescription('Applies only to battles on a grid.');
    expect(backStab).toHaveAccessibleDescription(/Applies only to battles on a grid\./);
    await user.click(mode);
    await user.click(await screen.findByRole('option', { name: 'On a grid' }));
    expect(api.updateTable).toHaveBeenCalledWith(abstract.id, {
      settings: { ruleset: { combat_mode: 'tactical' } },
    });
  });

  it('enables the grid rules on a grid, and disables the turn rule under individual initiative', async () => {
    const snapshot = fixtureSnapshot('lobby', 'referee');
    const fake = createFakeApi();
    fake.listRulesets.mockResolvedValue({ items: STARTING });
    fake.listAdventures.mockResolvedValue({ items: [] });
    fake.listCharacters.mockResolvedValue({ items: [] });
    const withRules = (ruleset: Ruleset): TableDetail => ({
      ...snapshot.table,
      settings: { ...snapshot.table.settings, ruleset },
    });
    const grid = { ...osrlibDefaultRuleset(), combat_mode: 'tactical' } as const;
    const { user, store } = renderWithTable(<LobbyPage />, {
      snapshot: { ...snapshot, table: withRules(grid) },
      api: fake,
    });
    const dialog = within(await openSettings(user, 'Rules of play'));
    expect(await dialog.findByRole('combobox', { name: 'Turns on the grid' })).toBeEnabled();
    expect(
      dialog.getByText('Combatants move on squares. In the wilderness, a fight can start by range.'),
    ).toBeInTheDocument();
    expect(dialog.getByRole('switch', { name: 'Back-stab in melee' })).toBeEnabled();
    expect(dialog.queryByText('Applies only to battles on a grid.')).toBeNull();
    // The same table turns on individual initiative.
    act(() => store.getState().receiveTable(withRules({ ...grid, individual_initiative: true })));
    const turns = await dialog.findByRole('combobox', { name: 'Turns on the grid' });
    await waitFor(() => expect(turns).toBeDisabled());
    // The select also names the reason as its description, so the text can appear twice.
    expect(
      dialog.getAllByText(
        "Doesn't apply with individual initiative, where each combatant takes a whole turn.",
      ).length,
    ).toBeGreaterThan(0);
    expect(turns).toHaveAccessibleDescription(
      "Doesn't apply with individual initiative, where each combatant takes a whole turn.",
    );
    expect(dialog.getByRole('switch', { name: 'Back-stab in melee' })).toBeEnabled();
  });

  it('turns off automatic round resolution on a grid, keeps its value, and says why once', async () => {
    const snapshot = fixtureSnapshot('lobby', 'referee');
    const fake = createFakeApi();
    fake.listRulesets.mockResolvedValue({ items: STARTING });
    fake.listAdventures.mockResolvedValue({ items: [] });
    fake.listCharacters.mockResolvedValue({ items: [] });
    const withRules = (ruleset: Ruleset): TableDetail => ({
      ...snapshot.table,
      settings: { ...snapshot.table.settings, auto_resolve: true, ruleset },
    });
    const { store, user } = renderWithTable(<LobbyPage />, {
      snapshot: { ...snapshot, table: withRules(osrlibDefaultRuleset()) },
      api: fake,
    });
    const dialog = within(await openSettings(user, 'Running the table'));
    const resolve = () => dialog.getByRole('switch', { name: 'Resolve rounds automatically' });
    expect(resolve()).toBeEnabled();
    expect(dialog.queryByText('Applies only to battles fought by range.')).toBeNull();
    act(() =>
      store.getState().receiveTable(withRules({ ...osrlibDefaultRuleset(), combat_mode: 'tactical' })),
    );
    await waitFor(() => expect(resolve()).toBeDisabled());
    expect(resolve()).toBeChecked();
    expect(dialog.getAllByText('Applies only to battles fought by range.')).toHaveLength(1);
    expect(resolve()).toHaveAccessibleDescription(
      /^A battle round resolves as soon as every character who can act has declared.*Applies only to battles fought by range\.$/,
    );
  });

  it('leaves automatic round resolution to the game in play, whatever the next game plays by', () => {
    const snapshot = fixtureSnapshot('battle', 'referee');
    const abstract = osrlibDefaultRuleset();
    const grid: Ruleset = { ...abstract, combat_mode: 'tactical' };
    const playing = (now: Ruleset, next: Ruleset) => ({
      ...snapshot,
      game: snapshot.game === null ? null : { ...snapshot.game, ruleset: now },
      table: { ...snapshot.table, settings: { ...snapshot.table.settings, ruleset: next } },
    });
    const resolve = () => screen.getByRole('switch', { name: 'Resolve rounds automatically' });
    const { unmount } = renderWithTable(<RunningTableForm />, { snapshot: playing(abstract, grid) });
    expect(resolve()).toBeEnabled();
    expect(screen.queryByText('Applies only to battles fought by range.')).toBeNull();
    unmount();
    renderWithTable(<RunningTableForm />, { snapshot: playing(grid, abstract) });
    expect(resolve()).toBeDisabled();
  });

  it("loads a settings file after the referee confirms, and names what the table won't use", async () => {
    const snapshot = fixtureSnapshot('lobby', 'referee');
    const fake = createFakeApi();
    fake.listRulesets.mockResolvedValue({ items: STARTING });
    fake.listAdventures.mockResolvedValue({ items: [] });
    fake.listCharacters.mockResolvedValue({ items: [] });
    const { api, user } = renderWithTable(<LobbyPage />, { snapshot, api: fake });
    api.updateTable.mockResolvedValue(snapshot.table);
    const dialog = await openSettings(user, 'Running the table');
    const input = () => {
      // The adventure picker has a file input of its own, outside the dialog.
      const found = dialog.querySelector<HTMLInputElement>('input[type="file"]');
      if (found === null) throw new Error('No file input.');
      return found;
    };
    // A file the browser can't read changes nothing, and the banner reads as for a file of another kind.
    const unreadable = new File(['{}'], 'gone.json', { type: 'application/json' });
    unreadable.text = () => Promise.reject(new DOMException('The file was removed.', 'NotFoundError'));
    await user.upload(input(), unreadable);
    const gone = await within(dialog).findByRole('alert');
    expect(gone).toHaveTextContent("Couldn't load gone.json");
    expect(gone).toHaveTextContent("It isn't a bxvtt table settings file.");
    // A file that isn't a settings file changes nothing, and the banner names it.
    await user.upload(input(), new File(['{"kind":"adventure"}'], 'bell.json', { type: 'application/json' }));
    const banner = await within(dialog).findByRole('alert');
    expect(banner).toHaveTextContent("Couldn't load bell.json");
    expect(banner).toHaveTextContent("It isn't a bxvtt table settings file.");
    expect(api.updateTable).not.toHaveBeenCalled();
    const file = {
      format: 'bxvtt-table-settings',
      version: 1,
      settings: {
        party_control: 'anyone',
        autosave: 'often',
        ruleset: { weapon_reload: true, lantern_light: true, encumbrance: 'heavy' },
      },
    };
    await user.upload(
      input(),
      new File([JSON.stringify(file)], 'thursday.json', { type: 'application/json' }),
    );
    const confirm = await screen.findByRole('alertdialog', { name: "Replace this table's settings?" });
    expect(confirm).toHaveAccessibleDescription(
      'The settings in thursday.json take their place, except the table name and the caller.',
    );
    expect(confirm).toHaveTextContent("This version of bxvtt doesn't know 1 setting in the file.");
    expect(confirm).toHaveTextContent(
      "This version of bxvtt doesn't allow 2 values in the file, so the table keeps its own.",
    );
    // In the lobby, there is no game to keep its rules.
    expect(confirm).not.toHaveTextContent('This game keeps its rules of play.');
    // Each sentence has its own list, titled by what the table won't use.
    await user.click(within(confirm).getByRole('button', { name: "Settings the table won't use" }));
    expect(confirm).toHaveTextContent('lantern_light: true');
    await user.click(within(confirm).getByRole('button', { name: "Values the table won't use" }));
    expect(confirm).toHaveTextContent('encumbrance: "heavy"');
    expect(within(confirm).queryByRole('button', { name: 'Full message' })).toBeNull();
    await user.click(within(confirm).getByRole('button', { name: 'Load settings' }));
    await waitFor(() =>
      expect(api.updateTable).toHaveBeenCalledWith(snapshot.table.id, {
        settings: { party_control: 'anyone', ruleset: { weapon_reload: true } },
      }),
    );
    // The toast and its announcement both say so.
    expect((await screen.findAllByText('Loaded thursday.json')).length).toBeGreaterThan(0);
    // The banner about the earlier file went away when a file loaded.
    expect(within(dialog).queryByText("Couldn't load bell.json")).toBeNull();
  });

  describe('the table name', () => {
    async function openName() {
      const snapshot = fixtureSnapshot('lobby', 'referee');
      const fake = createFakeApi();
      fake.listRulesets.mockResolvedValue({ items: STARTING });
      fake.listAdventures.mockResolvedValue({ items: [] });
      fake.listCharacters.mockResolvedValue({ items: [] });
      fake.updateTable.mockImplementation(async (_id, body) => ({
        ...snapshot.table,
        name: body.name ?? '',
      }));
      const rendered = renderWithTable(<LobbyPage />, { snapshot, api: fake });
      const dialog = await openSettings(rendered.user, 'Running the table');
      const field = within(dialog).getByRole('textbox', { name: 'Table name' });
      return { ...rendered, dialog, field };
    }

    it('saves when the field loses focus and when the referee presses Enter, with no button of its own', async () => {
      const { api, user, dialog, field } = await openName();
      expect(within(dialog).queryByRole('button', { name: /Rename/ })).toBeNull();
      await user.clear(field);
      await user.type(field, 'Bell night');
      await user.tab();
      await waitFor(() =>
        expect(api.updateTable).toHaveBeenCalledWith(expect.any(String), { name: 'Bell night' }),
      );
      await user.clear(field);
      await user.type(field, 'Moor night{Enter}');
      await waitFor(() =>
        expect(api.updateTable).toHaveBeenCalledWith(expect.any(String), { name: 'Moor night' }),
      );
      expect(api.updateTable).toHaveBeenCalledTimes(2);
    });

    it('saves an edited name once when the dialog closes', async () => {
      const { api, user, field } = await openName();
      await user.clear(field);
      await user.type(field, 'Bell night');
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() =>
        expect(api.updateTable).toHaveBeenCalledWith(expect.any(String), { name: 'Bell night' }),
      );
      expect(api.updateTable).toHaveBeenCalledTimes(1);
    });

    it('shows the problem with an empty name and saves nothing, then or on close', async () => {
      const { api, user, dialog, field } = await openName();
      await user.clear(field);
      await user.tab();
      expect(field).toHaveAccessibleDescription('Enter at least one character.');
      await user.click(within(dialog).getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(api.updateTable).not.toHaveBeenCalled();
    });

    it("shows a name another referee saved, and doesn't send the old one back", async () => {
      const { api, user, store, snapshot, field } = await openName();
      act(() => store.getState().receiveTable({ ...snapshot.table, name: 'Their name' }));
      expect(field).toHaveValue('Their name');
      await user.click(field);
      await user.tab();
      await user.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(api.updateTable).not.toHaveBeenCalled();
    });

    it("keeps the referee's edit when another referee renames the table meanwhile", async () => {
      const { api, user, store, snapshot, field } = await openName();
      await user.clear(field);
      await user.type(field, 'Mine');
      act(() => store.getState().receiveTable({ ...snapshot.table, name: 'Their name' }));
      expect(field).toHaveValue('Mine');
      await user.tab();
      await waitFor(() => expect(api.updateTable).toHaveBeenCalledWith(expect.any(String), { name: 'Mine' }));
    });
  });

  it("saves the table's settings as the referee's default, and shows them as the default after", async () => {
    const snapshot = fixtureSnapshot('lobby', 'referee');
    const fake = createFakeApi();
    fake.listRulesets.mockResolvedValue({ items: STARTING });
    fake.listAdventures.mockResolvedValue({ items: [] });
    fake.listCharacters.mockResolvedValue({ items: [] });
    const other = settingsFileOf({ ...snapshot.table.settings, autosave: !snapshot.table.settings.autosave });
    const stored = settingsFileOf(snapshot.table.settings);
    fake.getTableDefaults.mockResolvedValue({ defaults: other });
    fake.setTableDefaults.mockResolvedValue({ defaults: stored });
    useIdentity.setState({ status: 'ready', user: snapshot.user, token: 'bxt_test' });
    const { api, user } = renderWithTable(<LobbyPage />, { snapshot, api: fake });
    const dialog = await openSettings(user, 'Running the table');
    // Another default exists, so saving this one asks first.
    const button = await within(dialog).findByRole('button', { name: 'Save as my default' });
    expect(button).toHaveAccessibleDescription('Tables you create later start with these settings.');
    await user.click(button);
    const confirm = await screen.findByRole('alertdialog', { name: 'Replace your default settings?' });
    expect(confirm).toHaveAccessibleDescription(
      "Tables you create later start with this table's settings instead.",
    );
    await user.click(within(confirm).getByRole('button', { name: 'Replace default' }));
    expect(api.setTableDefaults).toHaveBeenCalledWith(stored);
    const badge = await within(dialog).findByText('Your default');
    expect(within(dialog).queryByRole('button', { name: 'Save as my default' })).toBeNull();
    // The badge has the button's hint, outside the status region, which reads only the badge. Focus moves from
    // the button that went to Load from file.
    expect(within(dialog).getByRole('status')).toHaveTextContent(/^Your default$/);
    expect(badge.parentElement).toHaveAccessibleDescription(
      'Tables you create later start with these settings.',
    );
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Load from file' })).toHaveFocus());
    await user.keyboard('{Escape}');
    const panel = screen.getByRole('heading', { name: 'Table settings' }).closest('section');
    if (panel === null) throw new Error('No Table settings panel.');
    expect(within(panel).getByText('Your default')).toBeInTheDocument();
  });

  it('moves focus to Load from file when the first default is stored without asking', async () => {
    const snapshot = fixtureSnapshot('lobby', 'referee');
    const fake = createFakeApi();
    fake.listRulesets.mockResolvedValue({ items: STARTING });
    fake.listAdventures.mockResolvedValue({ items: [] });
    fake.listCharacters.mockResolvedValue({ items: [] });
    fake.getTableDefaults.mockResolvedValue({ defaults: null });
    fake.setTableDefaults.mockResolvedValue({ defaults: settingsFileOf(snapshot.table.settings) });
    useIdentity.setState({ status: 'ready', user: snapshot.user, token: 'bxt_test' });
    const { user } = renderWithTable(<LobbyPage />, { snapshot, api: fake });
    const dialog = await openSettings(user, 'Running the table');
    await user.click(await within(dialog).findByRole('button', { name: 'Save as my default' }));
    expect(await within(dialog).findByText('Your default')).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Load from file' })).toHaveFocus());
  });

  it("names a failed default as the user's default, with the server's reason under it", async () => {
    const snapshot = fixtureSnapshot('lobby', 'referee');
    const fake = createFakeApi();
    fake.listRulesets.mockResolvedValue({ items: STARTING });
    fake.listAdventures.mockResolvedValue({ items: [] });
    fake.listCharacters.mockResolvedValue({ items: [] });
    fake.getTableDefaults.mockResolvedValue({ defaults: null });
    fake.setTableDefaults.mockRejectedValue(
      new BxvttProblemError({
        type: 'about:blank',
        title: 'Forbidden',
        status: 403,
        code: 'forbidden',
        detail: 'Your account is read-only.',
      }),
    );
    useIdentity.setState({ status: 'ready', user: snapshot.user, token: 'bxt_test' });
    const { user } = renderWithTable(<LobbyPage />, { snapshot, api: fake });
    const dialog = await openSettings(user, 'Running the table');
    await user.click(await within(dialog).findByRole('button', { name: 'Save as my default' }));
    expect((await screen.findAllByText("Couldn't save your default settings")).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Your account is read-only\./).length).toBeGreaterThan(0);
    expect(within(dialog).queryByText('Your default')).toBeNull();
  });

  it("adds one of the user's characters to the party", async () => {
    const snapshot = fixtureSnapshot('lobby', 'player');
    const fake = createFakeApi();
    fake.listCharacters.mockResolvedValue({
      items: [
        {
          id: 'chr_nnnnnnnnnnnnnnnnnnnnnn',
          name: 'Nell',
          class_id: 'elf',
          level: 1,
          max_hp: 5,
          created_at: '2026-11-22T05:00:00Z',
        },
      ],
    });
    const { api, store, user } = renderWithTable(<LobbyPage />, { snapshot, api: fake });
    api.addToRoster.mockResolvedValue(snapshot.table);
    await user.click(await screen.findByRole('button', { name: 'Add to party' }));
    expect(api.addToRoster).toHaveBeenCalledWith(store.getState().tableId, 'chr_nnnnnnnnnnnnnnnnnnnnnn');
  });
  describe('the wizard button', () => {
    const snapshot = fixtureSnapshot('lobby', 'player');
    const tableId = snapshot.table.id;
    /** An unfinished character at the lobby's table, as the wizard stores it. */
    const unfinished = JSON.stringify({
      ...emptyDraft(),
      step: 'class',
      roll: {
        id: 'rol_test',
        scores: { str: 15, int: 9, wis: 10, dex: 12, con: 11, cha: 8 },
        eligible_class_ids: ['fighter'],
        used: false,
        created_at: '2026-11-21T00:00:00Z',
        table_id: tableId,
      },
    });

    function renderLobby() {
      const fake = createFakeApi();
      fake.listCharacters.mockResolvedValue({ items: [] });
      return renderWithTable(<LobbyPage />, { snapshot, api: fake });
    }

    beforeEach(() => localStorage.clear());

    it('offers to create a character when none is unfinished at this table', async () => {
      localStorage.setItem(draftKey(null, 'tbl_other'), unfinished);
      renderLobby();
      expect(await screen.findByText('You have no characters.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Create a character' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Resume character' })).toBeNull();
    });

    it('offers to resume an unfinished character, and returns focus to that button on close', async () => {
      localStorage.setItem(draftKey(null, tableId), unfinished);
      const { user } = renderLobby();
      await user.click(screen.getByRole('button', { name: 'Resume character' }));
      expect(await screen.findByRole('dialog', { name: 'Create a character' })).toBeInTheDocument();
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Resume character' })).toHaveFocus());
    });

    it('reads storage again when the wizard closes', async () => {
      const { user } = renderLobby();
      await user.click(screen.getByRole('button', { name: 'Create a character' }));
      await screen.findByRole('dialog', { name: 'Create a character' });
      // The wizard saves the character once the player rolls ability scores.
      localStorage.setItem(draftKey(null, tableId), unfinished);
      await user.click(screen.getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Resume character' })).toHaveFocus());
    });
  });

  it('sets the rules for retainers and companions between the optional and the house rules', async () => {
    const snapshot = fixtureSnapshot('lobby', 'referee');
    const fake = createFakeApi();
    fake.listRulesets.mockResolvedValue({ items: STARTING });
    fake.listAdventures.mockResolvedValue({ items: [] });
    fake.listCharacters.mockResolvedValue({ items: [] });
    const { api, user } = renderWithTable(<LobbyPage />, { snapshot, api: fake });
    api.updateTable.mockResolvedValue(snapshot.table);
    const dialog = await openSettings(user, 'Rules of play');
    const groups = within(dialog)
      .getAllByRole('region')
      .map((region) => within(region).getByRole('heading').textContent);
    expect(groups).toEqual(['Optional rules', 'Retainers and companions', 'House rules']);

    const share = within(dialog).getByRole('spinbutton', { name: 'Retainer experience' });
    // The number in the text is the standard starting ruleset's.
    await waitFor(() =>
      expect(share).toHaveAccessibleDescription(
        `The percentage of each experience award a retainer keeps. The SRD's rule is ${STANDARD.retainer_xp_pct}%.`,
      ),
    );
    await user.clear(share);
    await user.type(share, '75');
    expect(api.updateTable).not.toHaveBeenCalled();
    await user.tab();
    expect(api.updateTable).toHaveBeenCalledExactlyOnceWith(snapshot.table.id, {
      settings: { ruleset: { retainer_xp_pct: 75 } },
    });

    await user.click(within(dialog).getByRole('combobox', { name: 'Who controls companions' }));
    await user.click(await screen.findByRole('option', { name: 'A player' }));
    expect(api.updateTable).toHaveBeenLastCalledWith(snapshot.table.id, {
      settings: { ruleset: { companion_control: 'player' } },
    });
  });

  it('keeps a newer rerolls number on screen while an older one saves, and saves a number left waiting', async () => {
    const snapshot = fixtureSnapshot('lobby', 'referee');
    const fake = createFakeApi();
    fake.listRulesets.mockResolvedValue({ items: STARTING });
    fake.listAdventures.mockResolvedValue({ items: [] });
    fake.listCharacters.mockResolvedValue({ items: [] });
    const answers: Array<() => void> = [];
    fake.updateTable.mockImplementation(
      (_id, body) =>
        new Promise((resolve) => {
          answers.push(() =>
            resolve({
              ...snapshot.table,
              settings: {
                ...snapshot.table.settings,
                ability_score_rerolls: body.settings?.ability_score_rerolls ?? 0,
              },
            }),
          );
        }),
    );
    const { user, unmount } = renderWithTable(<LobbyPage />, { snapshot, api: fake });
    await openSettings(user, 'Creating characters');
    const rerolls = screen.getByRole('spinbutton', { name: 'Ability score rerolls' });
    await user.clear(rerolls);
    await user.type(rerolls, '5{Enter}');
    await user.clear(rerolls);
    await user.type(rerolls, '6{Enter}');
    // The table stores 5 first. The 6 the referee chose since stays on screen until it's stored too.
    answers[0]?.();
    await waitFor(() => expect(fake.updateTable).toHaveBeenCalledTimes(2));
    expect(rerolls).toHaveValue('6');
    // A step waits a moment before it's sent. Closing the form sends it at once.
    await user.keyboard('{ArrowUp}');
    unmount();
    expect(fake.updateTable).toHaveBeenLastCalledWith(snapshot.table.id, {
      settings: { ability_score_rerolls: 7 },
    });
  });
});

describe('Forced doors stay unstuck', () => {
  it('is the last of the house rules, and is a switch', () => {
    const house = RULES_FOR_PLAY.filter((rule) => rule.group === 'house');
    expect(house.at(-1)).toMatchObject({ key: 'forced_doors_stay_unstuck', kind: 'boolean' });
  });
});
