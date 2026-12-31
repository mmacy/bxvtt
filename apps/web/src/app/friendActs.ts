/**
 * What a friend did for the party, in one sentence that names them. The line beside the actions says it, and so does the
 * refusal of an act that came after a friend's.
 */
import type { ActedFirst, FeedEntry, GameEntry, TableDetail } from '@bxvtt/shared/protocol';
import {
  blockedDoorText,
  dungeonName,
  extendContextWithEntryNames,
  memberName,
  nameInSentence,
  type TextContext,
} from '@bxvtt/shared/text';
import { isRunningOn } from './chase';

/** The commands that say the same thing each time. */
const FIXED_ACTS: Readonly<Record<string, string>> = {
  move_party: 'moved the party',
  turn_party: 'moved the party',
  use_stairs: 'moved the party',
  wait: 'had the party wait',
  evade: 'had the party flee',
  engage_battle: 'chose to fight',
  rest: 'had the party rest',
  take_treasure: 'took the treasure',
  reorder_party: 'changed the marching order',
  travel_to_town: 'took the party back to town',
  set_out: 'led the party out of town',
  leave_dungeon: 'led the party out of the dungeon',
};

/** The commands whose words start with "chose". */
const CHOICES: ReadonlySet<string | null> = new Set(['engage_battle', 'parley', 'search']);

/** What an entry says a person did, to follow their name with no full stop, or `null` for an act with no words here. */
function actOf(entry: GameEntry, ctx: TextContext, onMap: boolean): string | null {
  // A friend who runs on in a chase is still fleeing.
  const command = isRunningOn(entry) ? 'evade' : entry.command_type;
  if (command === null) return null;
  const fixed = FIXED_ACTS[command];
  if (fixed !== undefined) return fixed;
  switch (command) {
    case 'open_door':
    case 'close_door': {
      const code = command === 'open_door' ? 'exploration.door.opened' : 'exploration.door.closed';
      for (const event of entry.events)
        if (event.event_type === 'door' && event.code === code)
          return `${command === 'open_door' ? 'opened' : 'closed'} the ${event.direction} door`;
      return null;
    }
    case 'parley':
    case 'search':
      return entry.actor_id == null
        ? null
        : `chose ${memberName(entry.actor_id, extendContextWithEntryNames(ctx, entry.names))} to ${command === 'parley' ? 'talk' : 'search'}`;
    case 'enter_dungeon':
      for (const event of entry.events)
        if (event.event_type === 'location_entered' && event.location_kind === 'dungeon')
          return `${onMap ? 'led the party into' : 'set out for'} ${nameInSentence(event.display_name?.trim() || dungeonName(event.location_id, ctx))}`;
      return null;
    case 'enter_town':
      for (const event of entry.events)
        if (event.event_type === 'location_entered' && event.location_kind === 'town')
          return `led the party into ${nameInSentence(event.display_name?.trim() || 'town')}`;
      return null;
    case 'travel':
      // The direction is the one that the friend chose.
      for (const event of entry.events)
        if (event.event_type === 'march_ended') return `ordered a march ${event.direction}`;
      return null;
    case 'declare_tactical_round':
      for (const event of entry.events)
        if (event.event_type === 'tactical_round' && event.code !== 'tactical.round.ended')
          return `started round ${event.round}`;
      return null;
    case 'end_tactical_turn':
      return entry.actor_id == null ? "ended the party's turn" : null;
    default:
      return null;
  }
}

/**
 * What a friend did for the party, such as "Cy opened the north door.", or `null` for an act with no sentence of its own.
 * The story's line for that act says it instead.
 *
 * @param entry - The friend's entry in the feed.
 * @param name - The friend's name.
 * @param ctx - The text context.
 * @param onMap - Whether the game has a map of the country, where the party enters a dungeon from the hex around it.
 */
export function friendActText(
  entry: GameEntry,
  name: string,
  ctx: TextContext,
  onMap = false,
): string | null {
  if (entry.command_type === 'open_door') {
    const blocked = blockedDoorText(entry.events, ctx);
    if (blocked) return `${name} tried to open a door. ${blocked}`;
  }
  // The story's line says where the stairs took the party.
  const act = entry.command_type === 'use_stairs' ? null : actOf(entry, ctx, onMap);
  return act === null ? null : `${name} ${act}.`;
}

/**
 * What a person reads when a friend acted before them, so the game refused their act: "Cy moved the party first." It's
 * `null` when the server names nobody this browser knows.
 *
 * @param table - The table, which has the friends' names.
 * @param feed - The feed, which has what the friend did once it arrived.
 * @param first - Who acted, and the feed entry of what they did.
 * @param ctx - The text context.
 * @param onMap - Whether the game has a map of the country.
 */
export function actedFirstText(
  table: TableDetail | null,
  feed: readonly FeedEntry[],
  first: ActedFirst,
  ctx: TextContext,
  onMap = false,
): string | null {
  const name = table?.members.find((member) => member.user_id === first.user_id)?.name;
  if (name === undefined) return null;
  const entry = feed.find((candidate) => candidate.seq === first.seq);
  // After "chose", "first" would belong to what the friend chose: "Cy chose to fight first."
  const act = entry?.kind === 'game' && !CHOICES.has(entry.command_type) ? actOf(entry, ctx, onMap) : null;
  return act === null ? `${name} acted first.` : `${name} ${act} first.`;
}
