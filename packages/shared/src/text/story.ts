/**
 * Names for the parts of an adventure's story that only the referee reads: triggers, gates, and areas in the
 * referee's sentences. The referee panel's Story tab and the referee log both use them, so the referee finds the
 * same name in both places.
 */
import type { components } from '../bxapi';
import {
  capitalizeFirst,
  levelIsDungeon,
  levelLabel,
  onlyAreaKey,
  placeInSentence,
  prettifyId,
} from './format';

type Schemas = components['schemas'];

/**
 * A trigger's title: the author's `name` when the document has one, otherwise its ID in words with the first
 * letter capitalized. `gashnak_falls` gives `Gashnak falls`, and `priory.bell_louder` gives `Priory bell louder`.
 *
 * osrlib's `TriggerSpec` has no `name` yet. The field is read when a later engine adds it.
 */
export function triggerTitle(trigger: { id: string; name?: string | null }): string {
  const name = trigger.name?.trim();
  if (name) return name;
  return capitalizeFirst(prettifyId(trigger.id.replace(/\./g, ' ')));
}

/**
 * Every trigger's title by ID. Two triggers can read alike, because a title comes from the ID with its punctuation
 * turned to spaces: `dup_x` and `dup.x` both read `Dup x`. A title that more than one trigger has carries the
 * trigger's ID after it, `Dup x (dup.x)`, so the referee tells the triggers apart in a list and in a sentence.
 *
 * @param triggers - The adventure's triggers.
 */
export function triggerTitles(
  triggers: ReadonlyArray<{ id: string; name?: string | null }>,
): Map<string, string> {
  const counts = new Map<string, number>();
  for (const trigger of triggers) {
    const title = triggerTitle(trigger);
    counts.set(title, (counts.get(title) ?? 0) + 1);
  }
  const titles = new Map<string, string>();
  for (const trigger of triggers) {
    const title = triggerTitle(trigger);
    titles.set(trigger.id, (counts.get(title) ?? 0) > 1 ? `${title} (${trigger.id})` : title);
  }
  return titles;
}

const LEADING_KEY = /^(\d+[a-zA-Z]?)[.):]\s+(\S.*)$/;
const TRAILING_KEY = /^(\S.*?)\s+\((\d+[a-zA-Z]?)\)$/;

/**
 * An area's name inside a referee's sentence, as `placeInSentence` writes it: `the gatehouse stair`, `the Drain Folk
 * warren`, `the chapel of Saint Corvane`. A key number at the start (`4. `, `11a. `, `4) `, `4: `) or the end
 * (` (5)`) moves to the end in parentheses: `4. Old kitchen` gives `the old kitchen (4)`, and `Guard post (5)` gives
 * `the guard post (5)`. A name that is only a key reads as the feed reads it, as written without a final period:
 * `12.` gives `12`.
 */
export function refereeAreaInSentence(name: string): string {
  const key = onlyAreaKey(name);
  if (key !== null) return key;
  const leading = LEADING_KEY.exec(name);
  if (leading?.[1] && leading[2]) return `${placeInSentence(leading[2])} (${leading[1]})`;
  const trailing = TRAILING_KEY.exec(name);
  if (trailing?.[1] && trailing[2]) return `${placeInSentence(trailing[1])} (${trailing[2]})`;
  return placeInSentence(name);
}

/**
 * A level named with its dungeon, for a list that spans dungeons: `The Pan Halls in the Old Saltworks`, or `Level 1
 * in the Gull Tower` for a level with no name. The level leads, as the author wrote it, and the dungeon follows
 * {@link placeInSentence}. A level named the same as its dungeon is named once (see {@link levelIsDungeon}).
 *
 * @param level - The level's `name` and 1-based `number`. An empty or missing name means none.
 * @param dungeonName - The dungeon's name as written. An empty name reads as `the dungeon`.
 */
export function levelInDungeon(level: { name?: string | null; number: number }, dungeonName: string): string {
  const label = levelLabel(level.name, level.number);
  if (levelIsDungeon(level.name, dungeonName)) return label;
  return `${label} in ${dungeonName.trim() === '' ? 'the dungeon' : placeInSentence(dungeonName)}`;
}

/** What the referee calls each kind of transition. */
export const TRANSITION_KIND_LABELS: Readonly<Record<string, string>> = {
  stairs_up: 'Stairs up',
  stairs_down: 'Stairs down',
  trapdoor: 'Trapdoor',
  chute: 'Chute',
  passage: 'Passage',
};

/** The parts of an adventure document that `adventureGates` reads. An `Adventure` from bxapi fits it. */
export type GateSource = Pick<Schemas['Adventure'], 'dungeons'>;

/** A gate on a door or a transition, with the names the referee reads it by. */
export interface AdventureGate {
  /** Unique in the document: `{dungeon}:{level}:{edge key}` for a door, `{dungeon}:{level}:transition:{n}` for a transition. */
  id: string;
  kind: 'door' | 'transition';
  dungeonId: string;
  levelNumber: number;
  /** `Door to the chapel of Saint Corvane`, `Stairs down in the flooded stair`. */
  title: string;
  /** `The Pan Halls in the Old Saltworks`, or `Level 2 in the priory on Corvane's Holm` for a level with no name. */
  place: string;
  /** The door's cell (the cell its edge key is written from) or the transition's cell. */
  cell: readonly [number, number];
  /** The side of `cell` the door is on, or `null` for a transition. */
  direction: 'north' | 'east' | 'south' | 'west' | null;
  /** The door's edge key, or `null` for a transition. */
  edgeKey: string | null;
  requires: Schemas['GateSpec'];
}

/** Where a gate is, as the Story tab's "Show IDs" writes it: `cell 19, 16`, or `cell 18, 15, north side` for a door. */
export function gateCell(gate: Pick<AdventureGate, 'cell' | 'direction'>): string {
  return gate.direction === null
    ? `cell ${gate.cell[0]}, ${gate.cell[1]}`
    : `cell ${gate.cell[0]}, ${gate.cell[1]}, ${gate.direction} side`;
}

type LevelLike = GateSource['dungeons'][number]['levels'][number];

function areaAtCell(level: LevelLike, x: number, y: number) {
  return (level.areas ?? []).find((area) => (area.cells ?? []).some((c) => c[0] === x && c[1] === y)) ?? null;
}

function neighbour(x: number, y: number, direction: string): [number, number] {
  if (direction === 'north') return [x, y - 1];
  if (direction === 'south') return [x, y + 1];
  if (direction === 'east') return [x + 1, y];
  return [x - 1, y];
}

function isDirection(value: string): value is 'north' | 'east' | 'south' | 'west' {
  return value === 'north' || value === 'east' || value === 'south' || value === 'west';
}

/**
 * Every gate in an adventure, in document order: by dungeon, then level, then doors in edge-key order, then
 * transitions. Each gate's title names where it is, because a gate has no ID or name of its own. The list is
 * built once for each document object, so don't change it.
 */
export function adventureGates(adventure: GateSource): readonly AdventureGate[] {
  let gates = gatesByDocument.get(adventure);
  if (!gates) {
    gates = buildGates(adventure);
    gatesByDocument.set(adventure, gates);
  }
  return gates;
}

/** The gates of each adventure document the text layer has read. A document doesn't change once loaded. */
const gatesByDocument = new WeakMap<GateSource, readonly AdventureGate[]>();

/** Sorts edge keys in natural order. One collator serves every sort, because `localeCompare` with options builds a new one per call. */
const NATURAL = new Intl.Collator(undefined, { numeric: true });

/** Adds a gate's cell to a title that another gate has, such as two `Door in a corridor`, so each reads differently. */
function distinguishTitles(gates: AdventureGate[]): AdventureGate[] {
  const counts = new Map<string, number>();
  for (const gate of gates) counts.set(gate.title, (counts.get(gate.title) ?? 0) + 1);
  return gates.map((gate) =>
    (counts.get(gate.title) ?? 0) > 1 ? { ...gate, title: `${gate.title} (${gateCell(gate)})` } : gate,
  );
}

/** The conditions of a gate, which must all hold. The document has either one `condition` or a list of `conditions`. */
export function gateConditions(gate: {
  condition?: Schemas['GateSpec']['condition'];
  conditions?: Schemas['GateSpec']['conditions'];
}): NonNullable<Schemas['GateSpec']['condition']>[] {
  return [...(gate.condition == null ? [] : [gate.condition]), ...(gate.conditions ?? [])];
}

function buildGates(adventure: GateSource): AdventureGate[] {
  const gates: AdventureGate[] = [];
  for (const dungeon of adventure.dungeons ?? []) {
    for (const level of dungeon.levels ?? []) {
      const place = levelInDungeon(level, dungeon.name);
      const keys = Object.keys(level.edges ?? {}).sort(NATURAL.compare);
      for (const key of keys) {
        const requires = level.edges[key]?.door?.requires;
        const match = /^(-?\d+),(-?\d+):(\w+)$/.exec(key);
        if (!requires || !match) continue;
        const x = Number(match[1]);
        const y = Number(match[2]);
        const side = match[3] ?? '';
        if (!isDirection(side)) continue;
        const [nx, ny] = neighbour(x, y, side);
        const here = areaAtCell(level, x, y);
        const there = areaAtCell(level, nx, ny);
        const one = here ?? there;
        let title: string;
        if (here && there && here.id === there.id) title = `Door in ${refereeAreaInSentence(here.name)}`;
        else if (here && there)
          title = `Door between ${refereeAreaInSentence(here.name)} and ${refereeAreaInSentence(there.name)}`;
        else if (one) title = `Door to ${refereeAreaInSentence(one.name)}`;
        else title = 'Door in a corridor';
        gates.push({
          id: `${dungeon.id}:${level.number}:${key}`,
          kind: 'door',
          dungeonId: dungeon.id,
          levelNumber: level.number,
          title,
          place,
          cell: [x, y],
          direction: side,
          edgeKey: key,
          requires,
        });
      }
      (level.transitions ?? []).forEach((transition, index) => {
        const requires = transition.requires;
        if (!requires) return;
        const [x, y] = transition.position;
        const area = areaAtCell(level, x, y);
        const label = TRANSITION_KIND_LABELS[transition.kind] ?? 'Way out';
        gates.push({
          id: `${dungeon.id}:${level.number}:transition:${index}`,
          kind: 'transition',
          dungeonId: dungeon.id,
          levelNumber: level.number,
          title: `${label} in ${area ? refereeAreaInSentence(area.name) : 'a corridor'}`,
          place,
          cell: [x, y],
          direction: null,
          edgeKey: null,
          requires,
        });
      });
    }
  }
  return distinguishTitles(gates);
}
