import { introFamilies } from '@bxvtt/shared/protocol';
import type { PlayerView } from '@bxvtt/shared/protocol';
import type { RulesCache } from '../rules';

/**
 * The built-in catalog's intro for each kind of creature (`family_id`) the server has met, which
 * `withPlayerIntros` compares a group's intro with. An adventure's own template can carry the rulebook's name and
 * text for the referee in its intro, so the server gives players an intro only when it is the catalog's text word for
 * word. The catalog doesn't change while bxapi runs, so the server keeps each text it reads.
 */
export class CatalogIntros {
  private readonly texts = new Map<string, string>();

  /**
   * @param rules - The rules cache, which reads `GET /v1/rules/monsters/{template_id}`.
   */
  constructor(private readonly rules: RulesCache) {}

  /**
   * Reads the catalog's intro for each kind in a view's encounter that the server hasn't read yet. A kind that bxapi
   * doesn't answer for stays unknown, and {@link text} gives `undefined` for it, so its group's intro is emptied.
   *
   * @param view - The player view.
   */
  async load(view: PlayerView): Promise<void> {
    const missing = introFamilies(view).filter((family) => !this.texts.has(family));
    await Promise.all(
      missing.map(async (family) => {
        try {
          const template = await this.rules.json<{ intro?: string | null }>(
            `monsters/${encodeURIComponent(family)}`,
          );
          this.texts.set(family, template.intro ?? '');
        } catch {
          // Unknown until a later view asks again. The group's intro is emptied meanwhile.
        }
      }),
    );
  }

  /**
   * The catalog's intro for a kind, or `undefined` when the server hasn't read it.
   *
   * @param familyId - The kind, a group's `family_id`.
   */
  readonly text = (familyId: string): string | undefined => this.texts.get(familyId);
}
