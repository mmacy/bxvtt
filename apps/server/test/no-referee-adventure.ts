/**
 * The adventure that `no-referee-privacy.test.ts` plays. Every field that an author writes for the referee holds a
 * marker of its own, which starts with {@link MARKER}, so a leak names its field. The rest is what the players read.
 */
import { expect } from 'vitest';
import openapi from '../../../packages/shared/src/bxapi/openapi.json' with { type: 'json' };
import type { TestUser } from './helpers';
import { viewHere } from './helpers';

/**
 * What every marker in the adventure starts with. No other text at the table contains it. It is long, because a random
 * token can contain any three letters.
 */
export const MARKER = 'zq-marker-';

let markers = 0;
/** A marker for one field, such as `zq-marker-AreaSpec-referee_notes-7`. */
function secret(field: string): string {
  markers += 1;
  return `${MARKER}${field}-${markers}`;
}

/**
 * The text fields of an adventure that only the referee reads, by schema: notes, narration instructions, what a trap
 * or a creature really is, and the IDs and names that bxapi's player view leaves out. The fixture has a marker in each.
 */
export const FOR_THE_REFEREE: Record<string, string> = {
  RefereeSection: 'title text',
  RosterEntry: 'id name referee_notes',
  TownSpec: 'referee_notes',
  DungeonSpec: 'referee_notes',
  LevelSpec: 'referee_notes guidance',
  AreaSpec: 'referee_notes',
  FeatureSpec: 'referee_notes',
  TriggerSpec: 'id name',
  NarrativeBlock: 'fired guidance',
  TrapEffect: 'manual',
  MonsterTemplate: 'id name intro',
  CharacterSpec: 'id',
  RetainerCandidate: 'id',
  SetFlag: 'key value',
  IncrementFlag: 'key',
  FlagSetPattern: 'key value',
  FlagEqualsCondition: 'key value',
  FlagAtLeastCondition: 'key',
  TimeElapsedPattern: 'since_flag',
  WanderingTable: 'id label',
  WanderingRow: 'name',
  FeatureUseSpec: 'id',
  FeatureUsedPattern: 'use_id',
  LastingModifier: 'id',
  LiftModifier: 'modifier_id',
  RollFlag: 'key',
};

/**
 * Every other field of an adventure that can hold text: what the players read, IDs that the player view names, dice,
 * and values that name something in the rules.
 */
export const NOT_FOR_THE_REFEREE: Record<string, string> = {
  Adventure: 'name description hooks author based_on license_notice document_version cover',
  TownSpec: 'name description services travel_turns healing_prices',
  DungeonSpec: 'id name description',
  MonsterTemplate:
    'display_name display_name_plural family_id appears_as page player_intro categories overrides_applied',
  WeaponTemplate: 'description id name display_name display_name_plural damage overrides_applied',
  ArmourTemplate: 'description id name display_name display_name_plural overrides_applied',
  GearTemplate: 'description id name display_name display_name_plural params overrides_applied',
  AmmunitionTemplate: 'description id name display_name display_name_plural fired_by overrides_applied',
  SpellTemplate: 'id name spell_list duration range intro conjured_monster_ids overrides_applied',
  QuestSpec: 'id name',
  CharacterSpec: 'name class_id scores item_ids appears_as',
  DescriptionVariant: 'text',
  TownRetainers: 'applicants_dice',
  LevelSpec: 'edges name description',
  AcAlternate: 'condition',
  MovementMode: 'descriptor',
  MonsterSaves: 'save_as',
  MoraleAlternate: 'condition',
  XpNote: 'role',
  TreasureRef: 'letters parenthetical special',
  MonsterAbility: 'tag name prose params',
  Defenses: 'energy',
  CombatFacet: 'damage',
  DurationSpec: 'dice',
  ReversedForm: 'name prose duration range',
  SpellMode: 'key display_name prose',
  AreaEnteredPattern: 'dungeon_id area_id',
  LevelEnteredPattern: 'dungeon_id',
  DungeonEnteredPattern: 'dungeon_id',
  FeatureUsedPattern: 'dungeon_id town_id feature_id',
  ItemAcquiredPattern: 'item_id',
  MonsterDefeatedPattern: 'template_id',
  EncounterStartedPattern: 'template_id',
  ParleyAnsweredPattern: 'template_id',
  StanceChangedPattern: 'template_id',
  EncounterEndedPattern: 'template_id',
  TownEnteredPattern: 'town_id',
  MemberJoinedPattern: 'character_ref',
  MemberLeftPattern: 'character_ref',
  MemberDiedPattern: 'character_ref',
  HasItemCondition: 'item_id',
  EffectActiveCondition: 'kind',
  GrantItem: 'source character_id item_id spell_ids',
  GrantCoins: 'source character_id coins_dice',
  AwardXP: 'source character_id',
  SetFlag: 'source',
  SpawnMonsters: 'source template_id count_dice',
  SpawnNpcParty: 'source count_dice',
  SetDoorState: 'source dungeon_id',
  PlaceParty: 'source hex',
  AdvanceTime: 'source n_dice',
  EndEncounter: 'source',
  RemoveItem: 'source character_id item_id',
  RemoveCoins: 'source character_id',
  SetTrapState: 'source dungeon_id area_id feature_id',
  SetHiddenState: 'source dungeon_id feature_id',
  IncrementFlag: 'source',
  ResolveArea: 'source dungeon_id area_id',
  DamageMember: 'source character_id amount_dice',
  HealMember: 'source character_id amount_dice',
  GrantValuable: 'source character_id id name phrase',
  KeyedEncounter: 'description',
  LastingModifier: 'label duration_dice',
  LiftModifier: 'source character_ids',
  ApplyHazard: 'source character_ids text',
  RollFlag: 'source expression',
  KeyedGroupCondition: 'dungeon_id area_id',
  MemberCondition: 'class_id character_ref',
  TrapStateCondition: 'dungeon_id area_id feature_id',
  PriceItemSpec: 'item_id',
  TreasureSoldPattern: 'item_id',
  TownServiceSpec: 'name description',
  TrapSpec: 'found_text sprung_text',
  CheckLoyalty: 'source member_id',
  JoinParty: 'source character_ref',
  LeaveParty: 'source character_ref',
  NarrativeBlock: 'refusal success offer progress completion failure journal speaker',
  ObjectiveSpec: 'id name',
  RetainerCandidate: 'name class_id item_ids',
  AreaSpec: 'id name description',
  FeatureSpec: 'id description description_emptied item_ids magic_item_ids',
  TransitionSpec: 'to_dungeon_id',
  MonsterAttack: 'name damage effects',
  NumberAppearingValue: 'dice',
  TargetingSpec: 'count_dice hd_budget_dice shape dimensions',
  SpellEffect: 'kind cures_effect_kinds params',
  PartyLocation: 'dungeon_id town_id',
  DoorSpec: 'key_item_id',
  AreaTreasureSpec: 'letters',
  MagicItemSpec: 'template_id spell_ids',
  ValuableSpec: 'id name phrase',
  FeatureUseSpec: 'label',
  WanderingTable: 'dice overrides_applied',
  ModifierSpec: 'kind dice element save_categories',
  KeyedMonster: 'template_id count_dice',
  TrapEffect: 'damage_dice volley_dice condition_duration_dice',
  WanderingRow: 'count_dice',
  MonsterEncounterEntry: 'monster_ids variant_dice',
};

/**
 * The text fields of the map that an adventure can have. The marked adventure has no map, because bxvtt has no screen for
 * travel, so no field here has a marker. The referee's notes on a hex, the places of hidden sites, and the parts of the
 * map that the players' chart leaves out are the referee's. bxapi keeps them out of the player view's `travel`.
 */
export const OF_A_MAP: Record<string, string> = {
  AdventurePlacement: 'town dungeons flags',
  SitePlacement: 'at',
  Setting: 'id name',
  SettingTown: 'id at',
  HexSpec: 'at name description referee_notes',
  RegionSpec: 'rows legend charted',
  RouteSpec: 'name path',
  ZoneSpec: 'id hexes',
  HexEnteredPattern: 'at',
};

/** A JSON schema, as far as this module reads one. */
interface Schema {
  $ref?: string;
  type?: string;
  enum?: unknown[];
  const?: unknown;
  properties?: Record<string, Schema>;
  items?: Schema;
  anyOf?: Schema[];
}

const schemas = openapi.components.schemas as unknown as Record<string, Schema>;

/** The names of the schemas that a schema refers to anywhere inside it. */
function schemasIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(schemasIn);
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) => {
    if (key === '$ref' && typeof child === 'string') return [child.split('/').at(-1) ?? ''];
    return key === 'discriminator' ? [] : schemasIn(child);
  });
}

/** Whether a field can hold text that its author chose, itself, in a list, or in a map's keys. */
function holdsText(schema: Schema): boolean {
  if (schema.enum !== undefined || schema.const !== undefined) return false;
  if (schema.type === 'string' || schema.type === 'object') return true;
  if (schema.type === 'array') return holdsText(schema.items ?? {});
  return (schema.anyOf ?? []).some(holdsText);
}

/** Every field of an adventure that can hold text, as `AreaSpec.referee_notes`, from bxapi's adventure schema. */
export function textFieldsOfAdventures(): string[] {
  const fields: string[] = [];
  const seen = new Set(['Adventure']);
  for (const name of seen) {
    const schema = schemas[name] ?? {};
    for (const found of schemasIn(schema)) seen.add(found);
    for (const [field, value] of Object.entries(schema.properties ?? {}))
      if (holdsText(value)) fields.push(`${name}.${field}`);
  }
  return fields;
}

/** The fields that a list of this module names, as `AreaSpec.referee_notes`. */
export function fieldsIn(list: Record<string, string>): string[] {
  return Object.entries(list).flatMap(([schema, fields]) =>
    fields.split(' ').map((field) => `${schema}.${field}`),
  );
}

/** A narrative block whose referee fields hold markers. */
function narrative(lines: Record<string, string> = {}): Record<string, string> {
  return { ...lines, fired: secret('NarrativeBlock-fired'), guidance: secret('NarrativeBlock-guidance') };
}

const DISGUISED = secret('MonsterTemplate-id');
const KEEPER = secret('MonsterTemplate-id');
const UNMET = secret('MonsterTemplate-id');
const openEdge = { kind: 'open', door: null };
const pondFlag = secret('SetFlag-key');
const pondValue = secret('SetFlag-value');
const bellFlag = secret('IncrementFlag-key');
const askUse = secret('FeatureUsedPattern-use_id');
const passingCurse = secret('LiftModifier-modifier_id');
/** A hazard that lays a lasting penalty on the whole party. */
const curse = (id: string, label: string) => ({
  command_type: 'apply_hazard',
  character_ids: ['@party'],
  text: 'The stone grows cold.',
  effect: { modifier: { id, label, modifiers: [{ kind: 'save_bonus', value: -1 }] } },
});
const flagIs = {
  condition_type: 'flag_equals',
  key: secret('FlagEqualsCondition-key'),
  value: secret('FlagEqualsCondition-value'),
};

/**
 * The adventure's document: a mill with a trap in its yard, a trap that only the referee can work out, a lever that
 * fires a trigger, a calm group that the party never meets, and a goblin that isn't one. Two people for hire live in the town.
 *
 * @param goblin - bxapi's goblin, which the disguised creature copies.
 * @param calmKeeper - Whether a calm keeper stands beside the lever, so the party meets them on the way to the goblin.
 */
export function markedAdventure(goblin: Record<string, unknown>, { calmKeeper = false } = {}): string {
  const payload = {
    name: 'The Mill on the Weir',
    description: 'The mill has stood silent since the spring.',
    hooks: ['The miller owes the town a year of flour.'],
    referee_sections: [
      { kind: 'background', title: secret('RefereeSection-title'), text: secret('RefereeSection-text') },
    ],
    roster: [
      {
        id: secret('RosterEntry-id'),
        name: secret('RosterEntry-name'),
        referee_notes: secret('RosterEntry-referee_notes'),
      },
    ],
    town: {
      name: 'Weirford',
      description: 'A village beside a millpond.',
      description_when: [{ condition: flagIs, text: 'A village beside a dry pond.' }],
      referee_notes: secret('TownSpec-referee_notes'),
      travel_turns: { mill: 1 },
      offered_services: [
        { kind: 'outfitter', name: 'The chandler', description: 'Rope hangs from the beams.' },
        { kind: 'hiring_hall', name: 'The green', description: 'Two people lean on the pump.' },
      ],
      features: [
        {
          id: 'miller',
          kind: 'custom',
          description: 'The miller sits on a sack.',
          referee_notes: secret('FeatureSpec-referee_notes'),
          uses: [
            { id: secret('FeatureUseSpec-id'), label: 'Ask about the mill', turns: 0 },
            {
              id: secret('FeatureUseSpec-id'),
              label: 'Buy the mill',
              turns: 0,
              price: { value_cp: 100_000_000 },
            },
            {
              id: secret('FeatureUseSpec-id'),
              // Nobody hears of a use before it is on offer, so its label is as secret as its ID.
              label: secret('FeatureUseSpec-label'),
              turns: 0,
              shown_when: [flagIs],
            },
          ],
        },
        {
          id: secret('FeatureSpec-id'),
          kind: 'custom',
          // Nobody hears of a place before it is in the town.
          description: secret('FeatureSpec-description'),
          shown_when: [flagIs],
          use: { label: secret('FeatureUseSpec-label'), turns: 0 },
        },
      ],
      retainers: {
        // As many applicants as there are candidates.
        applicants_dice: '1d2+1',
        search_fee_gp: 1,
        candidates: ['Hild', 'Bree'].map((name) => ({
          id: secret('RetainerCandidate-id'),
          name,
          class_id: 'fighter',
          item_ids: ['leather', 'sword'],
        })),
      },
    },
    dungeons: [
      {
        id: 'mill',
        name: 'The mill',
        description: 'A mill of grey stone.',
        referee_notes: secret('DungeonSpec-referee_notes'),
        levels: [
          {
            number: 1,
            width: 5,
            // The cells of the second row are behind doors that don't open.
            height: 2,
            name: 'The mill floor',
            description: 'Flour lies thick on the boards.',
            referee_notes: secret('LevelSpec-referee_notes'),
            guidance: secret('LevelSpec-guidance'),
            light: 'daylight',
            entrance: [0, 0],
            edges: {
              '1,0:west': openEdge,
              '2,0:west': openEdge,
              '3,0:west': openEdge,
              '4,0:west': openEdge,
              '0,1:north': { kind: 'door', door: { kind: 'normal', stuck: true } },
              '4,1:north': { kind: 'door', door: { kind: 'normal', locked: true } },
            },
            wandering: {
              chance_in_six: 0,
              table: {
                id: secret('WanderingTable-id'),
                label: secret('WanderingTable-label'),
                min_level: 1,
                dice: '1d6',
                rows: [
                  {
                    roll: 1,
                    roll_max: 6,
                    name: secret('WanderingRow-name'),
                    entry: { kind: 'monster', monster_ids: ['giant_rat'] },
                    count_fixed: 1,
                    requires: {
                      condition_type: 'flag_at_least',
                      key: secret('FlagAtLeastCondition-key'),
                      value: 1,
                    },
                  },
                ],
              },
            },
            areas: [
              {
                // Behind the stuck door, so nobody hears of the room or of the calm group in it.
                id: 'loft',
                name: secret('AreaSpec-name'),
                description: secret('AreaSpec-description'),
                referee_notes: secret('AreaSpec-referee_notes'),
                cells: [[0, 1]],
                encounter: {
                  description: secret('KeyedEncounter-description'),
                  monsters: [{ template_id: UNMET, count_fixed: 2 }],
                  stance: 'friendly',
                },
              },
              {
                id: 'yard',
                name: 'Yard',
                description: 'Loose stones cover the yard.',
                referee_notes: secret('AreaSpec-referee_notes'),
                cells: [[1, 0]],
                trap: {
                  kind: 'room',
                  trigger: 'enter',
                  affects: 'triggerer',
                  chance_in_six: 6,
                  effect: { damage_dice: '1d2' },
                  sprung_text: 'The stones slide from under you.',
                  found_text: 'The stones lie on a rotten board.',
                },
              },
              {
                id: 'wheel_room',
                name: 'Wheel room',
                description: 'The wheel stands still.',
                referee_notes: secret('AreaSpec-referee_notes'),
                cells: [[2, 0]],
                ...(calmKeeper && {
                  encounter: {
                    description: 'A keeper oils the axle.',
                    description_when: [{ condition: flagIs, text: secret('DescriptionVariant-text') }],
                    monsters: [{ template_id: KEEPER, count_fixed: 1 }],
                    hoard: false,
                    carried_treasure: false,
                    aware: true,
                    party_aware: true,
                    stance: 'friendly',
                    stance_fixed: true,
                  },
                }),
                trap: {
                  kind: 'room',
                  trigger: 'enter',
                  chance_in_six: 6,
                  effect: { manual: secret('TrapEffect-manual') },
                },
                features: [
                  {
                    id: 'lever',
                    kind: 'custom',
                    description: 'An iron lever stands beside the gate.',
                    referee_notes: secret('FeatureSpec-referee_notes'),
                    use: { label: 'Pull the lever', turns: 0 },
                  },
                  {
                    id: 'millstone',
                    kind: 'custom',
                    description: 'A cracked millstone leans on the wall.',
                    referee_notes: secret('FeatureSpec-referee_notes'),
                    uses: [
                      { id: secret('FeatureUseSpec-id'), label: 'Turn the stone', turns: 0 },
                      { id: askUse, label: 'Read the marks', turns: 0 },
                      {
                        id: secret('FeatureUseSpec-id'),
                        label: 'Gild the stone',
                        turns: 0,
                        price: { value_cp: 100_000_000, items: [{ item_id: 'torch', quantity: 2 }] },
                        narrative: narrative({ refusal: 'The party has no such gold.' }),
                      },
                      {
                        id: secret('FeatureUseSpec-id'),
                        label: secret('FeatureUseSpec-label'),
                        turns: 0,
                        shown_when: [flagIs],
                      },
                    ],
                  },
                ],
              },
              {
                id: 'store',
                name: 'Store',
                description: 'Sacks lean on the walls.',
                referee_notes: secret('AreaSpec-referee_notes'),
                cells: [[3, 0]],
                encounter: {
                  description: 'Something chews on a sack.',
                  monsters: [{ template_id: DISGUISED, count_fixed: 1, hit_points: [1] }],
                  aware: true,
                  party_aware: true,
                  stance: 'hostile',
                  stance_fixed: true,
                  distance_feet: 20,
                },
              },
            ],
          },
        ],
      },
    ],
    monsters: [
      {
        ...goblin,
        id: DISGUISED,
        name: secret('MonsterTemplate-name'),
        // The players learn the family when the disguise falls.
        family_id: 'hollow_goblin',
        appears_as: 'goblin',
        intro: secret('MonsterTemplate-intro'),
      },
      {
        ...goblin,
        id: KEEPER,
        name: secret('MonsterTemplate-name'),
        display_name: 'weir-keeper',
        display_name_plural: 'weir-keepers',
        player_intro: 'A keeper with oil on both sleeves.',
        intro: secret('MonsterTemplate-intro'),
      },
      {
        ...goblin,
        id: UNMET,
        name: secret('MonsterTemplate-name'),
        display_name: secret('MonsterTemplate-display_name'),
        display_name_plural: secret('MonsterTemplate-display_name_plural'),
        player_intro: secret('MonsterTemplate-player_intro'),
        intro: secret('MonsterTemplate-intro'),
      },
    ],
    triggers: [
      {
        id: secret('TriggerSpec-id'),
        name: secret('TriggerSpec-name'),
        when: { pattern_type: 'feature_used', dungeon_id: 'mill', level_number: 1, feature_id: 'lever' },
        consequences: [
          { command_type: 'set_flag', key: pondFlag, value: pondValue },
          { command_type: 'increment_flag', key: bellFlag },
        ],
        narrative: narrative({ journal: 'The sluice gate grinds open.' }),
      },
      {
        id: secret('TriggerSpec-id'),
        name: secret('TriggerSpec-name'),
        when: {
          pattern_type: 'feature_used',
          dungeon_id: 'mill',
          level_number: 1,
          feature_id: 'millstone',
          use_id: askUse,
        },
        // One curse stays with the party, and the other ends as soon as it falls.
        consequences: [
          { command_type: 'roll_flag', key: secret('RollFlag-key'), expression: '1d6' },
          curse(secret('LastingModifier-id'), 'The miller’s curse'),
          curse(passingCurse, 'The river’s curse'),
          { command_type: 'lift_modifier', character_ids: ['@party'], modifier_id: passingCurse },
        ],
        narrative: narrative(),
      },
      {
        id: secret('TriggerSpec-id'),
        name: secret('TriggerSpec-name'),
        when: {
          pattern_type: 'flag_set',
          key: secret('FlagSetPattern-key'),
          value: secret('FlagSetPattern-value'),
        },
        consequences: [],
        narrative: narrative(),
      },
      {
        id: secret('TriggerSpec-id'),
        name: secret('TriggerSpec-name'),
        when: { pattern_type: 'time_elapsed', turns: 1, since_flag: secret('TimeElapsedPattern-since_flag') },
        consequences: [],
        narrative: narrative(),
      },
    ],
    quests: [
      {
        id: 'sluice',
        name: 'Open the sluice',
        objectives: [
          {
            id: 'gate',
            name: 'Open the gate',
            when: { pattern: { pattern_type: 'flag_set', key: pondFlag, value: pondValue } },
            narrative: narrative({ progress: 'The gate is open.' }),
          },
        ],
        narrative: narrative({ completion: 'The mill turns again.' }),
      },
    ],
    characters: [
      { id: secret('CharacterSpec-id'), name: 'Osk', class_id: 'thief', level: 1, appears_as: 'fighter' },
    ],
  };
  return JSON.stringify({ kind: 'adventure', schema_version: 5, engine_version: '2.35.0', payload });
}

/** Takes a party through {@link markedAdventure} to the goblin, and opens the battle on a grid. */
export const toBattle = async (user: TestUser, tableId: string): Promise<void> => {
  const send = async (command: Record<string, unknown>) => {
    const { game, rejections } = await user.client.sendCommand(tableId, command as never);
    expect(rejections, JSON.stringify(command)).toEqual([]);
    return game;
  };
  await send({ command_type: 'enter_dungeon', dungeon_id: 'mill' });
  await send({ command_type: 'move_party', direction: 'east' });
  const beside = await send({ command_type: 'move_party', direction: 'east' });
  await send({ command_type: 'use_feature', feature_id: viewHere(beside)?.features[0]?.id });
  await send({ command_type: 'move_party', direction: 'east' });
  expect((await send({ command_type: 'engage_battle' })).mode).toBe('tactical');
};
