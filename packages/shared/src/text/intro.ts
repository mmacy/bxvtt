/**
 * The rulebook's description of a group the party meets (`EncounterGroupView.intro`, osrlib 2.29.0). The text fits
 * only a group that the players see as the rulebook's creature, and an adventure's own template can put text for
 * the referee in it, such as who a disguised creature really is.
 */
import type { EncounterGroupView } from '../bxapi';
import { monsterTemplateLabels } from './catalog';

/**
 * The intro that players may read for a group, or `null` for none. There is none for an empty intro, for a group
 * of people (the `person` category), whose rulebook entry reads as a monster entry, and for a group whose label
 * isn't the rulebook's name for its kind (`family_id`), because the author named or recast it, such as bandits
 * labelled "pilgrims" or a drowned prior labelled "robed corpse". A kind that the built-in catalog doesn't name
 * can't be compared, so it has none either. The server sends players only this text, and the encounter panel shows
 * it.
 *
 * @param group - The group, from the player view.
 */
export function rulebookIntro(
  group: Pick<EncounterGroupView, 'intro' | 'label' | 'family_id' | 'categories'>,
): string | null {
  const intro = group.intro.trim();
  if (intro === '' || group.categories.includes('person') || !group.family_id) return null;
  const rulebook = monsterTemplateLabels(group.family_id);
  if (rulebook === undefined || rulebook.label.toLowerCase() !== group.label.trim().toLowerCase())
    return null;
  return intro;
}
