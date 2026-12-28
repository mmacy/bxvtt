/**
 * Whether an adventure has anything for the adventure module. The module is offered when the author wrote a referee
 * section, an NPC or a faction, a character who can join, the town's hiring, a hook, or any description, referee notes, or narration notes. A rolled dungeon has
 * none of these, so it has no module, and its stocking view stays its preparation.
 */
import type { AdventureListing } from '@bxvtt/shared/protocol';
import type { Adventure } from '../model/adventure';

/**
 * A text field of the adventure, as a string. A sample read from its file before any table plays it can lack the
 * fields that newer versions of the engine added, so every field the module reads goes through here or {@link list}.
 */
export function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** A list field of the adventure, or an empty list when the document lacks it. */
export function list<T>(value: readonly T[] | null | undefined): readonly T[] {
  return Array.isArray(value) ? value : [];
}

/** Whether a text has anything in it besides whitespace. */
export function written(value: unknown): boolean {
  return text(value).trim() !== '';
}

/** Whether the adventure document has anything for the module. */
export function adventureHasBook(adventure: Adventure | null): boolean {
  if (adventure === null) return false;
  if (list(adventure.referee_sections).some((section) => written(section.text))) return true;
  if (list(adventure.roster).length > 0) return true;
  if (list(adventure.characters).length > 0) return true;
  if (list(adventure.hooks).some(written)) return true;
  if (written(adventure.description)) return true;
  const town = adventure.town;
  if (written(town.description) || written(town.referee_notes)) return true;
  if ((town.retainers ?? null) !== null) return true;
  return list(adventure.dungeons).some(
    (dungeon) =>
      written(dungeon.description) ||
      written(dungeon.referee_notes) ||
      list(dungeon.levels).some(
        (level) =>
          written(level.description) ||
          written(level.referee_notes) ||
          written(level.guidance) ||
          list(level.areas).some(
            (area) =>
              written(area.description) ||
              written(area.referee_notes) ||
              list(area.features).some(
                (feature) => written(feature.description) || written(feature.referee_notes),
              ),
          ),
      ),
  );
}

/**
 * Whether a lobby card offers the module, from what the referee's listing says: the counts of the referee's text,
 * the hooks, and the description. A listing with no counts says that the server hasn't read the document, so there can be
 * something to read. A rolled dungeon never offers the module: its card keeps the button that reads its stocking.
 */
export function listingHasBook(listing: AdventureListing): boolean {
  if (listing.source === 'rolled') return false;
  const counts = listing.referee_text;
  if (counts === undefined) return true;
  if (counts.sections + counts.npcs + counts.factions + counts.rooms_with_notes > 0) return true;
  return written(listing.info.description) || list(listing.info.hooks).some(written);
}
