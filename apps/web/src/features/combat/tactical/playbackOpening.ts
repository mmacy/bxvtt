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
 * @param partyIds - The IDs of the party's members.
 */
export function viewerEvents(entry: GameEntry, seeAll: boolean, partyIds: readonly string[]): GameEvent[] {
  if (seeAll) return entry.events;
  return redactForPlayers(
    entry.events.filter((event) => event.visibility !== 'referee'),
    [],
    memberTest(partyIds),
  ).events;
}

/** Whether a game entry's events open a battle in which the monsters have already acted. */
export function opensWithMonstersActing(events: readonly GameEvent[]): boolean {
  return events.some((event) => event.event_type === 'battle_started') && events.some(monsterActed);
}

function playedKey(entry: GameEntry): string {
  return `${entry.session_id}:${entry.seq}`;
}

/** Whether this tab has already played an entry that opened a battle. */
export function playedOpening(entry: GameEntry): boolean {
  return storage.read(PLAYED_KEY) === playedKey(entry);
}

/** Records that this tab has played an entry that opened a battle, so a reload doesn't play it again. */
export function markOpeningPlayed(entry: GameEntry): void {
  storage.write(PLAYED_KEY, playedKey(entry));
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
 * `combatant_placed` event states, the party's hit points before the entry's damage, and no body of a creature
 * that died in it. Playback then takes the board from there to the scene after the entry.
 *
 * @param scene - The scene after the entry.
 * @param events - The entry's events, in the copy the person sees.
 */
export function sceneBefore(scene: Scene, events: readonly GameEvent[]): Scene {
  const placed = new Map<string, Placement>();
  const damage = new Map<string, number>();
  const died = new Set<string>();
  for (const event of events) {
    if (event.event_type === 'combatant_placed') placed.set(event.combatant_id, event);
    else if (event.event_type === 'damage_dealt')
      damage.set(event.target_id, (damage.get(event.target_id) ?? 0) + event.amount);
    else if (event.event_type === 'death') died.add(event.target_id);
  }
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
    const lost = damage.get(member.id);
    return lost === undefined ? member : { ...member, current_hp: member.current_hp + lost };
  };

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
      monsters: referee.monsters.map((monster) => {
        const lost = damage.get(monster.id);
        return lost === undefined ? monster : { ...monster, current_hp: monster.current_hp + lost };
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
