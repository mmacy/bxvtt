/**
 * The battle that opens with the monsters' turns already played. When the monsters surprise the party, the game
 * resolves their free round inside the command that starts the encounter, so the feed entry that holds that round
 * reaches the browser before the battle's stage mounts. This module finds that entry and rebuilds the scene from
 * before it, so the board can play the round from where the monsters stood.
 *
 * The stage plays the entry back when all of these hold:
 *
 * - It is the newest game entry of the session, and it opened the battle: it has a `battle_started` event.
 * - A monster acted in the copy of its events that the person sees.
 * - The game is still at the entry's revision, so nothing has happened in the battle since.
 * - This browser tab hasn't played it before, which a reload would otherwise repeat.
 */
import type { MemberView, TacticalView } from '@bxvtt/shared/bxapi';
import {
  memberTest,
  redactForPlayers,
  type FeedEntry,
  type GameEntry,
  type GameEvent,
  type HitPointsBefore,
} from '@bxvtt/shared/protocol';
import { scopedStorage } from '@/app';
import { monsterActed } from './account';
import { asFacing } from './tokens';
import type { Scene } from './usePlayback';

/** Where this tab records the opening entry it played, which lasts as long as the tab. */
const storage = scopedStorage('tactical', 'session');
const PLAYED_KEY = 'openingPlayed';

/**
 * The events of an entry that the person sees: every event for a referee with the lens on, and the players' copy
 * for everyone else.
 *
 * @param entry - A game entry.
 * @param seeAll - Whether the person sees what the referee sees.
 * @param partyIds - The IDs of everyone in the party, the companions whom the referee controls included.
 * @param hiddenIds - The IDs of those companions, whose rolls read as a monster's do.
 */
export function viewerEvents(
  entry: GameEntry,
  seeAll: boolean,
  partyIds: readonly string[],
  hiddenIds: readonly string[] = [],
): GameEvent[] {
  if (seeAll) return entry.events;
  return redactForPlayers(
    entry.events.filter((event) => event.visibility !== 'referee'),
    [],
    memberTest(partyIds),
    memberTest(hiddenIds),
  ).events;
}

/** The place in the entry of each event that {@link viewerEvents} keeps, with the same arguments. */
export function viewerPlaces(
  entry: GameEntry,
  seeAll: boolean,
  partyIds: readonly string[],
  hiddenIds: readonly string[] = [],
): number[] {
  if (seeAll) return entry.events.map((_, index) => index);
  const [isMember, isHidden] = [memberTest(partyIds), memberTest(hiddenIds)];
  return entry.events.flatMap((event, index) =>
    event.visibility === 'referee' || redactForPlayers([event], [], isMember, isHidden).events.length === 0
      ? []
      : [index],
  );
}

/** Whether a game entry's events open a battle in which the monsters have already acted. */
export function opensWithMonstersActing(events: readonly GameEvent[]): boolean {
  return events.some((event) => event.event_type === 'battle_started') && events.some(monsterActed);
}

function playedKey(entry: GameEntry): string {
  return `${entry.session_id}:${entry.seq}`;
}

/** The most openings the tab remembers, newest last. A tab never comes back to more battles than this. */
const PLAYED_LIMIT = 50;

/** The openings this tab has played, by game session and entry. */
function playedKeys(): string[] {
  const stored = storage.read(PLAYED_KEY);
  return Array.isArray(stored) ? stored.filter((key): key is string => typeof key === 'string') : [];
}

/** Whether this tab has already played an entry that opened a battle. */
export function playedOpening(entry: GameEntry): boolean {
  return playedKeys().includes(playedKey(entry));
}

/** Records that this tab has played an entry that opened a battle, so a reload doesn't play it again. */
export function markOpeningPlayed(entry: GameEntry): void {
  const key = playedKey(entry);
  const keys = playedKeys().filter((played) => played !== key);
  storage.write(PLAYED_KEY, [...keys, key].slice(-PLAYED_LIMIT));
}

/**
 * The entry that opened the battle on screen with the monsters' turns already played, when the board should play it
 * back now, or `null`.
 *
 * @param feed - The feed entries this client has.
 * @param sessionId - The game's session.
 * @param revision - The game's revision.
 * @param see - The events of an entry that the person sees.
 */
export function openingToPlay(
  feed: readonly FeedEntry[],
  sessionId: string | null,
  revision: number | null,
  see: (entry: GameEntry) => readonly GameEvent[],
): GameEntry | null {
  if (sessionId === null || revision === null) return null;
  const entry = feed.findLast(
    (candidate): candidate is GameEntry => candidate.kind === 'game' && candidate.session_id === sessionId,
  );
  if (entry?.kind !== 'game' || entry.revision !== revision) return null;
  if (!opensWithMonstersActing(see(entry)) || playedOpening(entry)) return null;
  return entry;
}

type Placement = Extract<GameEvent, { event_type: 'combatant_placed' }>;

/**
 * The scene from before an entry that opened a battle: every combatant on the square and facing its
 * `combatant_placed` event states, the party's hit points before the entry, and no body of a creature that died in
 * it. Playback then takes the board from there to the scene after the entry, setting each member's hit points from
 * the entry's `hit_points_reported` events.
 *
 * A member starts from the current and maximum hit points the entry recorded from the player view before the
 * command (`GameEntry.hit_points_before`), so a member whose maximum a level drain lowered starts at the maximum it
 * had. For an entry without them, such as one stored before the server recorded them, a member starts from the hit
 * points after the entry plus the damage in it, no more than the maximum after the entry, and a monster in the
 * referee's state always does.
 *
 * @param scene - The scene after the entry.
 * @param events - The entry's events, in the copy the person sees.
 * @param hitPointsBefore - The entry's `hit_points_before`, when it has them.
 */
export function sceneBefore(
  scene: Scene,
  events: readonly GameEvent[],
  hitPointsBefore?: Readonly<Record<string, HitPointsBefore>>,
): Scene {
  const placed = new Map<string, Placement>();
  const damage = new Map<string, number>();
  // The hit points a creature had before the entry, where a report of its hit points states them.
  const stated = new Map<string, number>();
  const died = new Set<string>();
  for (const event of events) {
    if (event.event_type === 'combatant_placed') placed.set(event.combatant_id, event);
    else if (event.event_type === 'damage_dealt')
      damage.set(event.target_id, (damage.get(event.target_id) ?? 0) + event.amount);
    else if (event.event_type === 'death') died.add(event.target_id);
    else if (event.event_type === 'hit_points_reported') {
      // A report after damage that left the creature standing states what it had: what is left plus the damage so
      // far. Hit points stop at 0, so a report of 0 doesn't say how much the last blow went past it.
      const lost = damage.get(event.target_id);
      if (lost !== undefined && event.current_hp > 0 && !stated.has(event.target_id))
        stated.set(event.target_id, event.current_hp + lost);
    }
  }
  // The hit points before the entry: the ones a report states, or the ones now plus the damage, no more than the
  // maximum. Damage past 0 is lost, so a creature that was already wounded and then dropped past 0 shows too many.
  const before = (id: string, current: number, max: number): number => {
    const lost = damage.get(id);
    if (lost === undefined) return current;
    return stated.get(id) ?? Math.min(max, current + lost);
  };
  if (placed.size === 0) return scene;

  const { view } = scene;
  const referee = scene.referee;
  const grid = referee?.battle?.grid;
  const after = new Map(view.combatants.map((combatant) => [combatant.id, combatant]));
  // A monster that the referee's grid places and the view doesn't is one the party can't see, which the board draws
  // from the grid.
  const unseen = (id: string) => !after.has(id) && grid?.positions[id] !== undefined;
  const combatants: TacticalView['combatants'] = [...placed.values()]
    .filter((event) => !unseen(event.combatant_id))
    .map((event) => {
      const now = after.get(event.combatant_id);
      return {
        id: event.combatant_id,
        group_id: event.group_id ?? now?.group_id ?? null,
        square: event.square,
        facing: event.facing,
        side: now?.side ?? (event.combatant_id.startsWith('character-') ? 'party' : 'monsters'),
        able: now?.able ?? true,
        turn_over: false,
      };
    });
  // A combatant that the entry didn't place, which a battle's opening never leaves, stays where the view has it.
  for (const combatant of view.combatants) if (!placed.has(combatant.id)) combatants.push(combatant);

  const unhurt = (member: MemberView): MemberView => {
    const recorded = hitPointsBefore?.[member.id];
    if (recorded !== undefined) {
      const { current_hp, max_hp } = recorded;
      return current_hp === member.current_hp && max_hp === member.max_hp
        ? member
        : { ...member, current_hp, max_hp };
    }
    const hp = before(member.id, member.current_hp, member.max_hp);
    return hp === member.current_hp ? member : { ...member, current_hp: hp };
  };

  // A companion's hit points are only in the referee's state.
  const companions = new Set((scene.companions ?? []).map((companion) => companion.id));
  let refereeBefore = referee;
  if (referee && grid) {
    const positions = { ...grid.positions };
    for (const [id, event] of placed) {
      const now = positions[id];
      const facing = asFacing(event.facing);
      if (now) positions[id] = { ...now, square: event.square, facing: facing ?? now.facing };
    }
    refereeBefore = {
      ...referee,
      party: {
        ...referee.party,
        members: referee.party.members.map((member) => {
          const id = member.id ?? '';
          const hp = companions.has(id) ? before(id, member.current_hp, member.max_hp) : member.current_hp;
          return hp === member.current_hp ? member : { ...member, current_hp: hp };
        }),
      },
      monsters: referee.monsters.map((monster) => {
        const hp = before(monster.id, monster.current_hp, monster.max_hp);
        return hp === monster.current_hp ? monster : { ...monster, current_hp: hp };
      }),
      battle: referee.battle ? { ...referee.battle, grid: { ...grid, positions } } : referee.battle,
    };
  }

  return {
    ...scene,
    view: {
      ...view,
      combatants,
      acting: [],
      bodies: view.bodies.filter((body) => !died.has(body.id)),
    },
    party: scene.party.map(unhurt),
    referee: refereeBefore,
  };
}
