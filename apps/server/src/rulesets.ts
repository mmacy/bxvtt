import type { FastifyInstance } from 'fastify';
import type {
  AbilityScoreRerolls,
  CreationRules,
  Ruleset,
  SettingsPatch,
  StartingRuleset,
  StartingRulesetList,
  TableSettings,
} from '@bxvtt/shared/protocol';
import {
  BUILT_IN_TABLE_SETTINGS,
  RulesetPatch,
  completeRuleset,
  osrlibDefaultRuleset,
} from '@bxvtt/shared/protocol';
import houseRules from '../rulesets/creation_house_rules.json' with { type: 'json' };
import type { Context } from './context';

/**
 * The rules that bxvtt starts a game with where osrlib's default differs: the SRD's optional first-level hit die
 * re-roll and its optional individual initiative, and dungeon battles on a grid, which is an adaptation.
 */
const BXVTT_RULES = {
  hp_reroll_at_first_level: true,
  individual_initiative: true,
  combat_mode: 'tactical',
} as const satisfies Partial<Ruleset>;

/** The `standard` starting ruleset: osrlib's defaults, which follow the SRD, with bxvtt's own on top. */
export function standardRuleset(): Ruleset {
  return { ...osrlibDefaultRuleset(), ...BXVTT_RULES };
}

/**
 * The rules behind a person's saved default settings: a rule that the saved settings lack has this value. They are
 * the `standard` ruleset from before bxvtt 0.28.0, with side initiative and battles without a map, so that settings
 * saved before then keep their meaning.
 */
export function savedDefaultRuleset(): Ruleset {
  return { ...osrlibDefaultRuleset(), hp_reroll_at_first_level: true };
}

/**
 * The `creation_house_rules` starting ruleset: osrlib's example `examples/rulesets/creation_house_rules.json` at
 * tag v2.9.0, which `apps/server/rulesets/` holds a verbatim copy of, with bxvtt's own rules on top. A field that the
 * copy lacks takes osrlib's default. It has the rules of play of {@link standardRuleset}.
 *
 * @throws ZodError at startup when the copy names a rule that bxapi doesn't know.
 */
export function houseRuleset(): Ruleset {
  return { ...completeRuleset(RulesetPatch.parse(houseRules)), ...BXVTT_RULES };
}

/** Both starting rulesets, as `GET /api/rulesets` returns them. */
export function startingRulesets(): StartingRuleset[] {
  return [
    { id: 'standard', ruleset: standardRuleset() },
    { id: 'creation_house_rules', ruleset: houseRuleset() },
  ];
}

/** The settings a new table starts with. The caller isn't among them: a new table has none. */
export type NewTableSettings = Omit<TableSettings, 'caller_user_id'>;

/**
 * The settings a new table starts with: the built-in values, with a settings change applied, such as the creator's
 * default. `completeRuleset` drops a rule that bxapi no longer knows.
 *
 * @param patch - The change, already checked, such as the `patch` that `readSettingsObject` returns. Without it,
 *   the built-in values: the caller moves the party, rounds resolve and the game saves by itself, the `standard`
 *   ruleset, no rerolls, and no sub-par restart.
 * @param base - The ruleset that a rule missing from the change takes its value from.
 */
export function newTableSettings(patch: SettingsPatch = {}, base = standardRuleset()): NewTableSettings {
  return {
    party_control: patch.party_control ?? BUILT_IN_TABLE_SETTINGS.party_control,
    auto_resolve: patch.auto_resolve ?? BUILT_IN_TABLE_SETTINGS.auto_resolve,
    autosave: patch.autosave ?? BUILT_IN_TABLE_SETTINGS.autosave,
    // `null` is a value here: no limit.
    ability_score_rerolls: patch.ability_score_rerolls === undefined ? 0 : patch.ability_score_rerolls,
    sub_par_restart: patch.sub_par_restart ?? false,
    ruleset: completeRuleset({ ...base, ...patch.ruleset }),
  };
}

/**
 * The rules the server records on an ability roll when it's made: the table's whole ruleset and its two creation
 * settings at that moment. The server sends `ruleset` to bxapi for the roll's hit points, gold, checks, and
 * creation, so a later change to the table's settings never changes a roll.
 */
export interface RecordedRules {
  ruleset: Ruleset;
  ability_score_rerolls: AbilityScoreRerolls;
  sub_par_restart: boolean;
}

/**
 * Reads recorded rules from their JSON column, filling any field that bxapi added since with osrlib's default.
 *
 * @param text - The JSON.
 */
export function parseRecordedRules(text: string): RecordedRules {
  const raw = JSON.parse(text) as Partial<RecordedRules>;
  return {
    ruleset: completeRuleset(raw.ruleset),
    ability_score_rerolls: typeof raw.ability_score_rerolls === 'number' ? raw.ability_score_rerolls : null,
    sub_par_restart: raw.sub_par_restart === true,
  };
}

/**
 * The creation rules that recorded rules state: the ruleset fields that change character creation, and the two
 * creation settings.
 *
 * @param rules - The recorded rules.
 */
export function creationRulesOf(rules: RecordedRules): CreationRules {
  return {
    ability_score_method: rules.ruleset.ability_score_method,
    hp_reroll_at_first_level: rules.ruleset.hp_reroll_at_first_level,
    max_hp_at_first_level: rules.ruleset.max_hp_at_first_level,
    ability_score_rerolls: rules.ability_score_rerolls,
    sub_par_restart: rules.sub_par_restart,
  };
}

/**
 * Registers `GET /api/rulesets`, which any signed-in user may read.
 *
 * @param app - The Fastify instance.
 * @param ctx - The server's services.
 */
export function registerRulesetRoutes(app: FastifyInstance, ctx: Context): void {
  // Built once: both rulesets come from files that don't change while the server runs.
  const list: StartingRulesetList = { items: startingRulesets() };
  app.get('/api/rulesets', async (request) => {
    ctx.auth.user(request);
    return list;
  });
}
