import type { CommandClass } from '@bxvtt/shared/protocol';
import type { CommandDetail, CommandSummary } from '@bxvtt/shared/bxapi';
import type { RulesCache } from '../rules';

/** How the server decides who may send one command type. */
export interface CommandInfo {
  commandType: string;
  kind: 'play' | 'referee';
  class: CommandClass;
  /**
   * The field that names the acting member, or `null`. A dotted path reaches into an object field, as
   * `action.character_id` does. A `party` command that has one may name a member there, and then the member's
   * rule applies.
   */
  memberField: string | null;
  /**
   * The field where a `party` command names a member who does part of it, or `null`: the searcher, the speaker, the
   * member who takes a treasure, or the caster who bars a door behind the party. The command stays the party's
   * decision, and a player may not name a member whose orders only a referee gives.
   */
  helperField: string | null;
  /** The values that the command's schema lists for its fields, such as `north`. Every other string is an ID. */
  schemaWords: ReadonlySet<string>;
}

/** Adds the values of every `enum` and `const` in a JSON schema to a set. */
function addSchemaWords(schema: unknown, found: Set<string>): Set<string> {
  if (typeof schema !== 'object' || schema === null) return found;
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'enum' || key === 'const')
      for (const word of [value].flat()) if (typeof word === 'string') found.add(word);
    addSchemaWords(value, found);
  }
  return found;
}

/**
 * Commands whose schema names a member who acts for the whole party. `search` names the searcher and `parley`
 * the speaker, but each is something the party does together, so the caller sends it.
 */
const PARTY_OVERRIDES: ReadonlySet<string> = new Set(['search', 'parley']);

/** The field of each party command that names a member who does part of it. See {@link CommandInfo.helperField}. */
const HELPER_FIELDS: Readonly<Record<string, string>> = {
  search: 'character_id',
  parley: 'character_id',
  take_treasure: 'recipient_id',
  evade: 'caster_id',
};

/**
 * Commands that name two members, with the field of the one whose orders they are about. `take_control` hands the
 * companion in `member_id` to the player character in `character_id`, so the person who gives the companion's orders
 * now sends it.
 */
const ORDERED_MEMBER_FIELDS: Readonly<Record<string, string>> = {
  take_control: 'member_id',
};

/** The command that pays the temple. Its `character_id` is the patient, who does nothing, so it orders nobody. */
export const PURCHASE_HEALING = 'purchase_healing';

/** The command that ends one member's turn in a tactical round, or the whole party's when it names nobody. */
export const END_TACTICAL_TURN = 'end_tactical_turn';

/** The command that resolves a battle round, which goes through the declarations routes. */
export const RESOLVE_ROUND = 'resolve_battle_round';

/** The command that opens a tactical round, which goes through the tactical round route. */
export const OPEN_TACTICAL_ROUND = 'declare_tactical_round';

/**
 * Commands whose member sits in a field that the schema doesn't state at the top level, with the path to it.
 * `take_tactical_action` takes the member as `action.character_id`.
 */
const NESTED_MEMBER_FIELDS: Readonly<Record<string, string>> = {
  take_tactical_action: 'action.character_id',
};

/**
 * Commands that act for the whole party but may name one member instead, with the field that names it.
 * `end_tactical_turn` ends the turn of every member who may act, or of the member in `character_id`.
 */
const OPTIONAL_MEMBER_FIELDS: Readonly<Record<string, string>> = {
  end_tactical_turn: 'character_id',
};

/**
 * Reads the party member that a command names, from the field a {@link CommandInfo} gives.
 *
 * @param command - The command.
 * @param field - The field, possibly a dotted path such as `action.character_id`.
 * @returns The member ID, or `undefined` when the command doesn't name one.
 */
export function memberOf(
  command: Readonly<Record<string, unknown>>,
  field: string | null,
): string | undefined {
  if (field === null) return undefined;
  let value: unknown = command;
  for (const key of field.split('.')) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return typeof value === 'string' ? value : undefined;
}

/** The property names that name the acting member of a command. */
const MEMBER_FIELDS = ['character_id', 'member_id', 'actor_id'];

/**
 * Classifies one command from its catalog entry and JSON schema.
 *
 * A referee command is `referee`. `resolve_battle_round` and `declare_tactical_round` are `battle`. A command whose
 * schema requires a string property that names a member, such as `character_id`, is `member`, unless
 * {@link PARTY_OVERRIDES} lists it. `take_tactical_action` is `member` with the path of its nested field,
 * `take_control` is `member` with the companion's field, and `end_tactical_turn` is `party` with the field that may
 * name a member. Every other command is `party`.
 *
 * @param detail - bxapi's command detail, with `json_schema`.
 */
export function classifyCommand(detail: CommandDetail): CommandInfo {
  const schema = detail.json_schema as {
    required?: unknown;
    properties?: Record<string, { type?: unknown }>;
  };
  const helperField = HELPER_FIELDS[detail.command_type] ?? null;
  const schemaWords = addSchemaWords(detail.json_schema, new Set());
  const base = { commandType: detail.command_type, kind: detail.kind, helperField, schemaWords };
  if (detail.kind === 'referee') return { ...base, class: 'referee', memberField: null };
  if (detail.command_type === RESOLVE_ROUND || detail.command_type === OPEN_TACTICAL_ROUND) {
    return { ...base, class: 'battle', memberField: null };
  }
  const nested = NESTED_MEMBER_FIELDS[detail.command_type];
  if (nested !== undefined) return { ...base, class: 'member', memberField: nested };
  const ordered = ORDERED_MEMBER_FIELDS[detail.command_type];
  if (ordered !== undefined) return { ...base, class: 'member', memberField: ordered };
  const optional = OPTIONAL_MEMBER_FIELDS[detail.command_type];
  if (optional !== undefined) return { ...base, class: 'party', memberField: optional };
  if (PARTY_OVERRIDES.has(detail.command_type)) return { ...base, class: 'party', memberField: null };
  const required = Array.isArray(schema.required) ? (schema.required as unknown[]) : [];
  const field = MEMBER_FIELDS.find(
    (name) => required.includes(name) && schema.properties?.[name]?.type === 'string',
  );
  if (field !== undefined) return { ...base, class: 'member', memberField: field };
  return { ...base, class: 'party', memberField: null };
}

/**
 * The command classes of every bxapi command, read once from the command catalog and the command schemas. A
 * command type that isn't in the catalog makes it read the catalog again, at most once a minute, so a command
 * bxapi adds later is classified without a code change.
 */
export class CommandClassifier {
  private catalog: Map<string, CommandInfo> | null = null;
  private loading: Promise<Map<string, CommandInfo>> | null = null;
  private loadedAt = 0;

  /**
   * @param rules - The rules cache, which reads bxapi's catalog.
   */
  constructor(private readonly rules: RulesCache) {}

  /**
   * Classifies a command type.
   *
   * @param commandType - The command type.
   * @returns The classification, or `null` for a type bxapi doesn't have.
   */
  async classify(commandType: string): Promise<CommandInfo | null> {
    let catalog = await this.load();
    let info = catalog.get(commandType);
    if (info === undefined && Date.now() - this.loadedAt > 60_000) {
      this.catalog = null;
      catalog = await this.load();
      info = catalog.get(commandType);
    }
    return info ?? null;
  }

  /** Reads the whole catalog. */
  async all(): Promise<Map<string, CommandInfo>> {
    return this.load();
  }

  private load(): Promise<Map<string, CommandInfo>> {
    if (this.catalog !== null) return Promise.resolve(this.catalog);
    if (this.loading === null) {
      this.loading = (async () => {
        const page = await this.rules.json<{ items: CommandSummary[] }>('commands?limit=200');
        const details = await Promise.all(
          page.items.map((item) =>
            this.rules.json<CommandDetail>(`commands/${encodeURIComponent(item.command_type)}`),
          ),
        );
        const catalog = new Map(details.map((detail) => [detail.command_type, classifyCommand(detail)]));
        this.catalog = catalog;
        this.loadedAt = Date.now();
        return catalog;
      })().finally(() => {
        this.loading = null;
      });
    }
    return this.loading;
  }
}
