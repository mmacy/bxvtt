import type { CatalogOrder } from '@bxvtt/shared/protocol';
import type { CommandDetail, CommandSummary } from '@bxvtt/shared/bxapi';
import type { RulesCache } from '../rules';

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

/** What the server reads of a command's entry: whose order it is, and the kind of service that a town needs for it. */
export type CatalogEntry = CatalogOrder & Pick<CommandSummary, 'town_service'>;

/**
 * What bxapi's command catalog says of every command, read once. `commandOrders` from `@bxvtt/shared/protocol` reads
 * whose order a command is from its entry. A command type that isn't in the catalog makes the server read the catalog
 * again, at most once a minute, so a command bxapi adds later needs no code change.
 */
export class CommandCatalog {
  private catalog: Map<string, CatalogEntry> | null = null;
  private loading: Promise<Map<string, CatalogEntry>> | null = null;
  private loadedAt = 0;

  /**
   * @param rules - The rules cache, which reads bxapi's catalog.
   */
  constructor(private readonly rules: RulesCache) {}

  /**
   * Finds a command type.
   *
   * @param commandType - The command type.
   * @returns Its entry, or `null` for a type bxapi doesn't have.
   */
  async find(commandType: string): Promise<CatalogEntry | null> {
    let catalog = await this.all();
    let entry = catalog.get(commandType);
    if (entry === undefined && Date.now() - this.loadedAt > 60_000) {
      this.catalog = null;
      catalog = await this.all();
      entry = catalog.get(commandType);
    }
    return entry ?? null;
  }

  /** Reads the whole catalog. */
  all(): Promise<Map<string, CatalogEntry>> {
    if (this.catalog !== null) return Promise.resolve(this.catalog);
    this.loading ??= this.rules
      .json<{ items: CatalogEntry[] }>('commands?limit=200')
      .then((page) => {
        this.catalog = new Map(page.items.map((entry) => [entry.command_type, entry]));
        this.loadedAt = Date.now();
        return this.catalog;
      })
      .finally(() => {
        this.loading = null;
      });
    return this.loading;
  }

  /**
   * The values that a command's schema lists for its fields, such as `north`. Every other string is an ID.
   *
   * @param commandType - A command type in the catalog.
   */
  async schemaWords(commandType: string): Promise<ReadonlySet<string>> {
    const detail = await this.rules.json<CommandDetail>(`commands/${encodeURIComponent(commandType)}`);
    return addSchemaWords(detail.json_schema, new Set());
  }
}
