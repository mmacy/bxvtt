/**
 * The figures of a battle on the grid, from the party's view of it. A party member's figure comes from the member's
 * class, and a monster's from its family, or a counter with its initials when it has no figure. A monster's name comes from `creatureNames`, and its hit points go on the
 * token only for a referee with the lens on: the token's `hp` is whatever this module passes, and a player's board
 * never gets a monster's.
 */
import type {
  CompanionView,
  EncounterGroupView,
  MemberView,
  MonsterInstance,
  TacticalBattle,
  TacticalView,
} from '@bxvtt/shared/bxapi';
import type { RefereeState } from '@bxvtt/shared/protocol';
import { creatureNames } from '@bxvtt/shared/text';
import { initialsForName } from '@/ui';
import { sheetOfCompanion } from '../model';
import { spriteFor, type BoardToken, type Facing } from './board';
import { memberStatus } from './model';

const FACINGS: readonly Facing[] = [
  'north',
  'northeast',
  'east',
  'southeast',
  'south',
  'southwest',
  'west',
  'northwest',
];

/** Reads a facing off a bxapi string, or `null` for one the board doesn't draw. */
export function asFacing(facing: string | null | undefined): Facing | null {
  return (FACINGS as readonly string[]).includes(facing ?? '') ? (facing as Facing) : null;
}

/** How large a monster's figure is drawn, from its hit dice. A creature of up to 3 hit dice is ordinary size. */
export function tokenSize(hitDice: number | undefined): number {
  if (hitDice === undefined || hitDice <= 3) return 1;
  if (hitDice <= 6) return 1.25;
  if (hitDice <= 10) return 1.5;
  return 1.75;
}

/**
 * The number each monster carries in the corner of its square, by its ID: the number in its name, such as 3 for
 * `Goblin 3`. A creature whose name has no number, because it's the only one of its label, carries none.
 */
export function monsterBadges(groups: readonly EncounterGroupView[] | undefined): Map<string, string> {
  const badges = new Map<string, string>();
  for (const creature of creatureNames(groups)) {
    if (creature.number !== null) badges.set(creature.id, String(creature.number));
  }
  return badges;
}

/** The first two letters of a name, such as "Wr" for Wren. */
function shortName(name: string): string {
  const letters = Array.from(name.replace(/[^\p{L}\p{N}]/gu, '')).slice(0, 2);
  return letters.length === 0 ? '?' : (letters[0] ?? '').toUpperCase() + (letters[1] ?? '').toLowerCase();
}

/**
 * The mark each person of the party carries in the corner of their square, by their ID: their initials, such as JR for
 * Jo Reed. People with the same initials have the first two letters of their names instead, and a number after them when
 * those match too.
 *
 * @param people - Everyone in the party, the dead included, so no mark changes as people fall.
 * @param order - The marching order, which numbers the marks that match.
 */
export function partyMarks(
  people: readonly { id: string; name: string }[],
  order: readonly string[] = [],
): Map<string, string> {
  const place = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  const ranked = [...people].sort((a, b) => place(a.id) - place(b.id));
  const sharing = (marks: ReadonlyMap<string, string>, mark: string | undefined) =>
    ranked.filter(({ id }) => marks.get(id)?.toLowerCase() === mark?.toLowerCase());
  const initials = new Map(ranked.map(({ id, name }) => [id, initialsForName(name)]));
  const short = new Map(
    ranked.map(({ id, name }) => {
      const mark = initials.get(id) ?? '';
      return [id, sharing(initials, mark).length > 1 ? shortName(name) : mark];
    }),
  );
  return new Map(
    [...short].map(([id, mark]) => {
      const same = sharing(short, mark);
      return [id, same.length > 1 ? `${mark}${same.findIndex((person) => person.id === id) + 1}` : mark];
    }),
  );
}

/** Names a creature that the referee sees and the party doesn't, from its template. */
export function templateName(instance: MonsterInstance): string {
  const name = instance.template.name;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/**
 * Names a monster as the referee's roster does: its group's label and its place in the group, such as "Goblin 3".
 * A monster the referee state doesn't place in a group takes its template's name, and one it doesn't know is `null`.
 */
export function refereeMonsterName(referee: RefereeState | null | undefined, id: string): string | null {
  const place = rosterPlace(referee, id);
  if (place) return `${place.label.charAt(0).toUpperCase()}${place.label.slice(1)} ${place.number}`;
  const instance = referee?.monsters.find((monster) => monster.id === id);
  return instance ? templateName(instance) : null;
}

/** A monster's group label and its place in the group, as the referee's roster lists it. */
function rosterPlace(
  referee: RefereeState | null | undefined,
  id: string,
): { label: string; number: number } | null {
  for (const group of referee?.encounter?.groups ?? []) {
    const index = group.monster_ids.indexOf(id);
    if (index >= 0) return { label: group.label, number: index + 1 };
  }
  return null;
}

/** The number of a monster the player view doesn't list, from its place in the referee's roster. */
function rosterBadge(referee: RefereeState | null | undefined, id: string): string | undefined {
  const place = rosterPlace(referee, id);
  return place ? String(place.number) : undefined;
}

function conditionsOf(instance: MonsterInstance): string[] {
  return instance.conditions.map((entry) => entry.condition);
}

export interface TokenInput {
  view: TacticalView;
  party: readonly MemberView[];
  /** The companions whom the referee controls, as the players see them. */
  companions?: readonly CompanionView[];
  /** The player view's encounter groups, which name each monster and say what it is. */
  groups: readonly EncounterGroupView[] | undefined;
  /** The referee's state, for a referee with the lens on, and `null` for everyone else. */
  referee: RefereeState | null;
  /** The party's marching order, which numbers people whose marks would match. */
  marchingOrder?: readonly string[];
  /** The hit dice of a monster by its family or template ID, from the rules catalog. */
  hitDiceOf?: (familyId: string | undefined) => number | undefined;
  /** The member the person selected. */
  selected?: string | null;
  /** The creatures the selected member can attack or choose, or that an open pick marks. */
  targets?: ReadonlySet<string>;
}

/** What names a monster that has just come into view, for a figure that playback adds before the view does. */
export function monsterLook(
  groups: readonly EncounterGroupView[] | undefined,
  groupId: string | null | undefined,
  hitDiceOf?: TokenInput['hitDiceOf'],
): Pick<BoardToken, 'sprite' | 'size' | 'groupId'> {
  const group = groups?.find((entry) => entry.id === groupId);
  return {
    groupId,
    sprite: spriteFor({
      side: 'monsters',
      familyId: group?.family_id ?? undefined,
      initials: initialsForName(group?.label ?? 'Monster'),
    }),
    size: tokenSize(hitDiceOf?.(group?.family_id ?? undefined)),
  };
}

/**
 * The monsters of the referee's grid that the party can't see and that still stand. The party sees every monster on
 * the field that isn't invisible, so these are the invisible ones.
 */
export function unseenMonsters(
  grid: TacticalBattle | null | undefined,
  monsters: readonly MonsterInstance[] | undefined,
  seen: ReadonlySet<string>,
): { instance: MonsterInstance; square: [number, number]; facing: string }[] {
  const found: { instance: MonsterInstance; square: [number, number]; facing: string }[] = [];
  const byId = new Map((monsters ?? []).map((monster) => [monster.id, monster]));
  for (const [id, position] of Object.entries(grid?.positions ?? {})) {
    const instance = byId.get(id);
    if (seen.has(id) || !instance || instance.current_hp <= 0 || conditionsOf(instance).includes('dead'))
      continue;
    found.push({ instance, square: position.square, facing: position.facing });
  }
  return found;
}

/** Every figure on the board, in the order the view lists them. */
export function tacticalTokens(input: TokenInput): BoardToken[] {
  const { view, party, groups, referee, hitDiceOf } = input;
  const names = new Map(creatureNames(groups).map((creature) => [creature.id, creature.name]));
  const badges = monsterBadges(groups);
  const marks = partyMarks([...party, ...(input.companions ?? [])], input.marchingOrder);
  const monsters = new Map((referee?.monsters ?? []).map((monster) => [monster.id, monster]));
  const targets = input.targets ?? new Set<string>();
  const tokens: BoardToken[] = [];
  const present = new Set<string>();
  for (const combatant of view.combatants) {
    present.add(combatant.id);
    const base = {
      id: combatant.id,
      square: combatant.square,
      facing: asFacing(combatant.facing),
      side: combatant.side,
      able: combatant.able,
      turnOver: combatant.turn_over,
      acting: view.acting.includes(combatant.id),
      selected: combatant.id === input.selected,
      target: targets.has(combatant.id),
      played: memberStatus(view, combatant.id) === 'played',
    } satisfies Partial<BoardToken>;
    if (combatant.side === 'party') {
      const companion = input.companions?.find((entry) => entry.id === combatant.id);
      const member = party.find((entry) => entry.id === combatant.id);
      // A companion is drawn as the class the players see, for a referee too, and only a referee's state has their hit
      // points.
      const person = member ?? companion;
      const sheet = member ?? (companion && sheetOfCompanion(companion, referee));
      tokens.push({
        ...base,
        name: person?.name ?? 'Party member',
        badge: marks.get(combatant.id),
        sprite: spriteFor({ side: 'party', classId: person?.class_id }),
        hp: sheet ? { current: sheet.current_hp, max: sheet.max_hp } : null,
      });
      continue;
    }
    const instance = monsters.get(combatant.id);
    tokens.push({
      ...base,
      name: names.get(combatant.id) ?? 'Monster',
      badge: badges.get(combatant.id),
      ...monsterLook(groups, combatant.group_id, hitDiceOf),
      // Only the referee's state has a monster's hit points, so a player's token never has them.
      hp: instance ? { current: instance.current_hp, max: instance.max_hp } : null,
      showHp: instance !== undefined,
    });
  }
  // A referee with the lens on also sees the monsters the party can't, which are the invisible ones.
  for (const { instance, square, facing } of unseenMonsters(
    referee?.battle?.grid,
    referee?.monsters,
    present,
  )) {
    const family = instance.template.family_id ?? instance.template.id;
    tokens.push({
      id: instance.id,
      square,
      facing: asFacing(facing),
      side: 'monsters',
      able: true,
      unseen: true,
      // The player view lists every creature of the encounter, so the token takes the name and number that the feed
      // and the order strip use. The roster's are for a creature the view doesn't list.
      name: names.get(instance.id) ?? refereeMonsterName(referee, instance.id) ?? templateName(instance),
      badge: names.has(instance.id) ? badges.get(instance.id) : rosterBadge(referee, instance.id),
      sprite: spriteFor({
        side: 'monsters',
        familyId: family,
        initials: initialsForName(templateName(instance)),
      }),
      size: tokenSize(hitDiceOf?.(family)),
      hp: { current: instance.current_hp, max: instance.max_hp },
      showHp: true,
    });
  }
  return tokens;
}
