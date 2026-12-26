// Helpers for writing osrlib adventure documents from map masks, and for drawing levels as text.
//
// A level is written as a mask: one character per 10-foot cell, `#` or a space for solid rock.
// Cells with the same character join with open edges. Cells with different characters are walled
// apart unless the level opens the edge or puts a door on it. Area symbols are declared with
// `LevelBuilder.area`. Every other carved character is corridor.

// The version that osrlib 2.35.0 writes. Version 5 changed nothing in an adventure, so bxapi reads the same document
// under 4 too, but an osrlib that writes 4 doesn't know the fields for characters and retainers. The stamp makes that
// osrlib refuse the document for its version, before it reads a field it can't name.
export const SCHEMA_VERSION = 5;

// The osrlib version that stamps a document's envelope. osrlib stamps its own documents with the version that wrote
// them and reads an adventure without checking the stamp, so the value records which engine the document was built
// and checked against. `build.mjs` sets it from the bxapi it builds against, before it loads any adventure script.
let engineVersion = null;

export function setEngineVersion(version) {
  if (typeof version !== 'string' || version === '') throw new Error('the engine version must be a string');
  engineVersion = version;
}

// Read the osrlib version from a bxapi server's `GET /v1/meta`.
export async function fetchEngineVersion(baseUrl, key = process.env.BXAPI_KEY) {
  const headers = key ? { authorization: `Bearer ${key}` } : {};
  const response = await fetch(new URL('/v1/meta', baseUrl), { headers });
  if (!response.ok) throw new Error(`GET ${new URL('/v1/meta', baseUrl)} returned ${response.status}`);
  const { engine_version: version } = await response.json();
  if (typeof version !== 'string' || version === '')
    throw new Error('GET /v1/meta returned no engine_version');
  return version;
}

export const DIRECTIONS = ['north', 'east', 'south', 'west'];
const VECTORS = { north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] };
const OPPOSITE = { north: 'south', east: 'west', south: 'north', west: 'east' };

export function step([x, y], direction) {
  const [dx, dy] = VECTORS[direction];
  return [x + dx, y + dy];
}

export function opposite(direction) {
  return OPPOSITE[direction];
}

// The key osrlib uses for an edge: the cell and its north or west side.
export function edgeKey([x, y], direction) {
  if (direction === 'south') return `${x},${y + 1}:north`;
  if (direction === 'east') return `${x + 1},${y}:west`;
  return `${x},${y}:${direction}`;
}

const key = ([x, y]) => `${x},${y}`;

export function coins(values = {}) {
  return { pp: 0, gp: 0, ep: 0, sp: 0, cp: 0, ...values };
}

export function narrative(beats = {}) {
  return {
    refusal: '',
    success: '',
    fired: '',
    offer: '',
    progress: '',
    completion: '',
    // osrlib 2.36.0: what the players read when a quest fails.
    failure: '',
    journal: '',
    guidance: '',
    speaker: '',
    ...beats,
  };
}

export function door(spec = {}) {
  return { kind: 'normal', stuck: false, locked: false, starts_open: false, requires: null, ...spec };
}

export function gate(condition, beats = {}) {
  return { condition, narrative: narrative(beats) };
}

export const hasItem = (item_id, consumes = false) => ({ condition_type: 'has_item', item_id, consumes });
// `negate` makes the condition hold while the flag has any other value, or none.
export const flagEquals = (k, value, { negate = false } = {}) => ({
  condition_type: 'flag_equals',
  key: k,
  value,
  ...(negate ? { negate } : {}),
});
// Holds while the monsters keyed to an area are `calm`, `present`, or `gone` (osrlib 2.38.0).
export const keyedGroup = (dungeon_id, level_number, area_id, state) => ({
  condition_type: 'keyed_group',
  dungeon_id,
  level_number,
  area_id,
  state,
});
// Holds while the party knows the room trap of an area to be `found`, `sprung`, or `removed` (osrlib 2.38.0).
export const trapState = (dungeon_id, level_number, area_id, state) => ({
  condition_type: 'trap_state',
  dungeon_id,
  level_number,
  area_id,
  state,
});

export function trapEffect(spec = {}) {
  return {
    damage_dice: null,
    volley_dice: null,
    save: null,
    kills: false,
    condition: null,
    condition_duration_dice: null,
    condition_duration_amount: null,
    condition_duration_unit: null,
    fall_feet: null,
    transition: null,
    manual: null,
    ...spec,
  };
}

// `sprung_text` and `found_text` are what the players read when the trap springs and when somebody finds it (osrlib
// 2.38.0). They belong to the trap, and every other field to its effect.
export function trap({ kind, trigger, affects = 'triggerer', sprung_text, found_text, ...effect }) {
  return {
    kind,
    trigger,
    effect: trapEffect(effect),
    affects,
    ...(sprung_text === undefined ? {} : { sprung_text }),
    ...(found_text === undefined ? {} : { found_text }),
  };
}

export const save = (category, on_save = 'negates', modifier = 0) => ({ category, modifier, on_save });

// `lines` lists [template id, count, extra fields]. The optional third item adds fields to the line, such as
// `{ leader_line: 1 }`, the index of the line that leads this one.
export function monsters(lines, options = {}) {
  return {
    monsters: lines.map(([template_id, count, extra = {}]) =>
      typeof count === 'number'
        ? { template_id, count_dice: null, count_fixed: count, ...extra }
        : { template_id, count_dice: count, count_fixed: null, ...extra },
    ),
    alignment: null,
    aware: false,
    stance: null,
    hoard: false,
    ...options,
  };
}

// One thing the players can do with a custom feature, for its `use` or its `uses`. `price` is what the party pays, as
// `{ value_cp }` or `{ items: [{ item_id, quantity }] }`. `shown_when` lists the conditions that have to hold for the
// players to be offered it.
export function featureUse({ id, label, turns = 0, price, shown_when, narrative: beats }) {
  return {
    id,
    label,
    turns,
    ...(price === undefined ? {} : { price }),
    ...(shown_when === undefined ? {} : { shown_when }),
    narrative: narrative(beats),
  };
}

export function feature(spec) {
  return {
    id: spec.id,
    kind: spec.kind,
    description: spec.description ?? '',
    referee_notes: spec.referee_notes ?? '',
    cell: spec.cell ?? null,
    item_ids: spec.item_ids ?? [],
    magic_item_ids: spec.magic_item_ids ?? [],
    coins: coins(spec.coins),
    valuables: spec.valuables ?? [],
    trap: spec.trap ?? null,
    // osrlib 2.18.0: a cache that a search has to find first.
    ...(spec.hidden === undefined ? {} : { hidden: spec.hidden }),
    // osrlib 2.29.0: something the party can do with a custom feature, texts that replace the description while a
    // condition holds, and the text of a cache the party has emptied.
    ...(spec.use === undefined ? {} : { use: spec.use }),
    // osrlib 2.38.0: several things to do with one feature, and the conditions that have to hold for the players to see
    // the feature at all.
    ...(spec.uses === undefined ? {} : { uses: spec.uses }),
    ...(spec.shown_when === undefined ? {} : { shown_when: spec.shown_when }),
    ...(spec.description_when === undefined ? {} : { description_when: spec.description_when }),
    ...(spec.description_emptied === undefined ? {} : { description_emptied: spec.description_emptied }),
  };
}

// `phrase` is what the player view calls the piece in the middle of a sentence. Leave it out when the default reads
// right: osrlib lowers the first letter of `name` and puts `a` or `an` in front. Set it for a proper name
// ("Ossor's Eye"), for a name that takes `the` (a possessive, such as "the abbot's gold ring"), and for a plural.
// Set `id` when a trigger or a condition names the piece. No other valuable or item can have the same one.
export const valuable = (kind, name, value_gp, weight_coins = 0, phrase = undefined, id = undefined) => ({
  ...(id === undefined ? {} : { id }),
  kind,
  name,
  value_gp,
  weight_coins,
  ...(phrase === undefined ? {} : { phrase }),
});

export function transition(spec) {
  return { side: null, requires: null, ...spec };
}

// A wandering table rolled on `dice` (default `1d20`), such as `2d6` or `1d100`. `rows` lists [lowest total, highest
// total, name, monster ids or 'npc:basic', count, condition], and each row becomes one row of the table that covers its
// range of totals. The condition is optional. While it doesn't hold, the row brings nothing, so use it for creatures
// that can be gone for good. The rows have to cover every total of the dice in order, from the number of dice to the highest total, with
// no gap and no overlap. bxapi decides which dice it accepts.
export function wanderingTable(id, label, level, rows, { dice = '1d20' } = {}) {
  const parsed = /^(\d*)d(\d+)$/i.exec(dice);
  if (!parsed) throw new Error(`wandering table ${id}: dice ${dice} must be written like 1d20 or 2d6`);
  const count = parsed[1] === '' ? 1 : Number(parsed[1]);
  const lowest = count;
  const highest = count * Number(parsed[2]);
  let next = lowest;
  const out = rows.map(([from, to, name, what, number, requires]) => {
    if (to < from) {
      throw new Error(`wandering table ${id}: the row for ${from} to ${to} ends before it starts`);
    }
    if (from !== next) {
      throw new Error(`wandering table ${id}: the row for ${from} to ${to} must start at ${next}`);
    }
    next = to + 1;
    const entry =
      typeof what === 'string' && what.startsWith('npc:')
        ? { kind: 'npc_party', party_kind: what.slice(4) }
        : { kind: 'monster', monster_ids: Array.isArray(what) ? what : [what], variant_dice: null };
    return {
      roll: from,
      roll_max: to === from ? null : to,
      name,
      entry,
      count_dice: typeof number === 'number' ? null : number,
      count_fixed: typeof number === 'number' ? number : null,
      ...(requires === undefined ? {} : { requires }),
    };
  });
  if (next !== highest + 1) {
    throw new Error(`wandering table ${id}: the rows must cover ${dice} from ${lowest} to ${highest}`);
  }
  return { id, label, min_level: level, max_level: level, dice, rows: out, overrides_applied: [] };
}

// A headed section of text for the referee, such as the adventure's background. `kind` is `background`, `synopsis`,
// `running`, `approach`, `aftermath`, or `other`. Leave `title` empty and a client shows the kind instead.
export function section(kind, title, text) {
  return { kind, title, text };
}

// An entry in the adventure's roster: one NPC, or a faction such as a tribe or a band of rivals. `id` is unique in
// the roster, and `notes` says who the entry is, what it wants, and what it knows.
export const npc = (id, name, notes) => ({ id, name, kind: 'npc', referee_notes: notes });
export const faction = (id, name, notes) => ({ id, name, kind: 'faction', referee_notes: notes });

// The class and level of a character or a candidate. A normal human's level is 0, and bxapi refuses any other.
const classAndLevel = ({ class_id, level = class_id === 'normal_human' ? 0 : 1 }) => ({ class_id, level });

// Someone who can join the party as a companion, for the adventure's `characters` (osrlib 2.35.0). `class_id` is a
// built-in class or `normal_human`. Leave out `scores`, `hit_points`, or `alignment` and bxapi rolls them. `item_ids`
// lists mundane items, and each id gives the lot the store sells, so one `torch` is six torches. Leave it out for the
// class's usual gear, and write `[]` for none. `xp_share_pct` is the part of each experience award they keep. While
// the referee controls them, the players see the class in `appears_as`, or the true one when you leave it out.
// A `join_party` consequence adds them, or the referee does.
export function character(spec) {
  return {
    id: spec.id,
    name: spec.name,
    ...classAndLevel(spec),
    scores: spec.scores ?? null,
    hit_points: spec.hit_points ?? null,
    alignment: spec.alignment ?? null,
    item_ids: spec.item_ids ?? null,
    xp_share_pct: spec.xp_share_pct ?? 100,
    appears_as: spec.appears_as ?? null,
  };
}

// Someone for hire in the town (osrlib 2.35.0), who answers the party's first search for retainers. Gear works as it
// does for a `character`. Leave out the wage in copper pieces a day, or the share of treasure as a percentage of a
// player character's, and they ask the usual one.
export function candidate(spec) {
  return {
    id: spec.id,
    name: spec.name,
    ...classAndLevel(spec),
    item_ids: spec.item_ids ?? null,
    wage_cp_per_day: spec.wage_cp_per_day ?? null,
    treasure_share_pct: spec.treasure_share_pct ?? null,
  };
}

// A town's `retainers`: the dice for how many people a search finds besides the candidates, what the search costs, and
// the candidates. A town without it finds 1d4-1 people for nothing.
export function retainers({ applicants_dice = '1d4-1', search_fee_gp = 0, candidates = [] }) {
  return { applicants_dice, search_fee_gp, candidates: candidates.map(candidate) };
}

// Text in paragraphs, for any text field. A string is a paragraph. An array is a list: its first string leads it,
// and each later string becomes a line that starts with "- ", in the same paragraph.
export function prose(...parts) {
  return parts
    .map((part) =>
      Array.isArray(part) ? [part[0], ...part.slice(1).map((item) => `- ${item}`)].join('\n') : part,
    )
    .join('\n\n');
}

export function envelope(payload) {
  if (engineVersion === null) {
    throw new Error(
      'no engine version is set: build with `node adventures/tools/build.mjs`, which reads it from bxapi',
    );
  }
  return { kind: 'adventure', schema_version: SCHEMA_VERSION, engine_version: engineVersion, payload };
}

export class LevelBuilder {
  constructor({ dungeonId, number, mask }) {
    this.dungeonId = dungeonId;
    this.number = number;
    const lines = mask
      .replace(/^\n/, '')
      .replace(/\n\s*$/, '')
      .split('\n');
    this.height = lines.length;
    this.width = Math.max(...lines.map((line) => line.length));
    this.symbols = new Map();
    lines.forEach((line, y) => {
      [...line].forEach((symbol, x) => {
        if (symbol !== '#' && symbol !== ' ') this.symbols.set(key([x, y]), symbol);
      });
    });
    this.areaSymbols = new Map();
    this.areas = [];
    this.explicit = new Map();
    this.features = [];
    this.transitions = [];
  }

  carved(cell) {
    return this.symbols.has(key(cell));
  }

  symbolAt(cell) {
    return this.symbols.get(key(cell));
  }

  cellsOf(symbol) {
    const cells = [];
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        if (this.symbols.get(key([x, y])) === symbol) cells.push([x, y]);
      }
    }
    if (cells.length === 0) throw new Error(`level ${this.number}: no cells carry symbol ${symbol}`);
    return cells;
  }

  area(symbol, spec) {
    if (this.areaSymbols.has(symbol)) throw new Error(`level ${this.number}: symbol ${symbol} used twice`);
    this.areaSymbols.set(symbol, spec.id);
    this.areas.push({
      id: spec.id,
      name: spec.name ?? '',
      description: spec.description ?? '',
      referee_notes: spec.referee_notes ?? '',
      cells: this.cellsOf(symbol),
      encounter: spec.encounter ?? null,
      features: (spec.features ?? []).map(feature),
      trap: spec.trap ?? null,
      treasure: spec.treasure ?? null,
      // osrlib 2.29.0: texts that replace the description while a condition holds.
      ...(spec.description_when === undefined ? {} : { description_when: spec.description_when }),
    });
    return this;
  }

  #setEdge(cell, direction, edge) {
    const other = step(cell, direction);
    if (!this.carved(cell) || !this.carved(other)) {
      throw new Error(`level ${this.number}: edge ${key(cell)} ${direction} does not join two carved cells`);
    }
    this.explicit.set(edgeKey(cell, direction), edge);
  }

  open(cell, direction) {
    this.#setEdge(cell, direction, { kind: 'open', door: null });
    return this;
  }

  wall(cell, direction) {
    this.explicit.set(edgeKey(cell, direction), { kind: 'wall', door: null });
    return this;
  }

  door(cell, direction, spec = {}) {
    this.#setEdge(cell, direction, { kind: 'door', door: door(spec) });
    return this;
  }

  // Open every edge between cells of symbol `a` and cells of symbol `b`.
  join(a, b) {
    for (const cell of this.cellsOf(a)) {
      for (const direction of DIRECTIONS) {
        if (this.symbolAt(step(cell, direction)) === b) this.open(cell, direction);
      }
    }
    return this;
  }

  feature(spec) {
    this.features.push(feature(spec));
    return this;
  }

  transition(spec) {
    this.transitions.push(transition(spec));
    return this;
  }

  // `name` and `description` are for the players, and `referee_notes` for the referee alone. `guidance` is for a
  // narrator. `light` is `dark`, `daylight`, or `open_sky`. Leave it out for a dark level, osrlib's default.
  build({
    entrance = null,
    wandering,
    name = '',
    description = '',
    referee_notes = '',
    guidance = '',
    light = undefined,
  }) {
    const edges = {};
    for (const [cellKey, symbol] of this.symbols) {
      const cell = cellKey.split(',').map(Number);
      for (const direction of ['east', 'south']) {
        const other = step(cell, direction);
        if (this.symbolAt(other) === symbol) edges[edgeKey(cell, direction)] = { kind: 'open', door: null };
      }
    }
    for (const [edge, value] of this.explicit) {
      if (value.kind === 'wall') delete edges[edge];
      else edges[edge] = value;
    }
    const sorted = Object.fromEntries(
      Object.entries(edges).sort(([a], [b]) => {
        const [ax, ay] = a.split(':')[0].split(',').map(Number);
        const [bx, by] = b.split(':')[0].split(',').map(Number);
        return ay - by || ax - bx || a.localeCompare(b);
      }),
    );
    return {
      number: this.number,
      name,
      description,
      referee_notes,
      width: this.width,
      height: this.height,
      edges: sorted,
      areas: this.areas,
      features: this.features,
      transitions: this.transitions,
      wandering,
      entrance,
      guidance,
      ...(light === undefined ? {} : { light }),
    };
  }
}

// Return the edge spec on one side of a cell of a level spec: a wall when the map has no entry.
export function edgeOf(level, cell, direction) {
  const other = step(cell, direction);
  const inBounds = ([x, y]) => x >= 0 && y >= 0 && x < level.width && y < level.height;
  if (!inBounds(cell) || !inBounds(other)) return { kind: 'wall', door: null };
  return level.edges[edgeKey(cell, direction)] ?? { kind: 'wall', door: null };
}

// Draw a level spec as text. Each cell is two characters wide. The legend lists the glyphs.
export function renderLevel(level, { title = '' } = {}) {
  const areaAt = new Map();
  level.areas.forEach((area, index) => {
    for (const cell of area.cells) if (!areaAt.has(key(cell))) areaAt.set(key(cell), index);
  });
  const carved = new Set(areaAt.keys());
  for (const edge of Object.keys(level.edges)) {
    const [cellPart, side] = edge.split(':');
    const cell = cellPart.split(',').map(Number);
    carved.add(key(cell));
    carved.add(key(step(cell, side)));
  }
  const marks = new Map();
  const glyph = { stairs_up: 'up', stairs_down: 'dn', trapdoor: 'td', chute: 'ch' };
  for (const transition of level.transitions) {
    if (transition.kind !== 'passage') marks.set(key(transition.position), glyph[transition.kind]);
  }
  for (const area of level.areas) {
    if (area.trap?.effect?.transition) marks.set(key(area.trap.effect.transition.position), 'ch');
  }
  if (level.entrance) marks.set(key(level.entrance), 'EN');
  // Each area's number goes on its first cell that has no other mark.
  const labels = new Map();
  level.areas.forEach((area, index) => {
    const cell = area.cells.find((c) => !marks.has(key(c))) ?? area.cells[0];
    labels.set(key(cell), String(index + 1).padStart(2, '0'));
  });
  const passages = new Set(
    level.transitions.filter((t) => t.kind === 'passage').map((t) => edgeKey(t.position, t.side)),
  );
  const doorGlyph = (edge, horizontal) => {
    const spec = edge.door;
    let ch = 'D';
    if (spec.kind === 'secret') ch = 'S';
    else if (spec.requires) ch = 'G';
    else if (spec.locked) ch = 'L';
    else if (spec.stuck) ch = 'K';
    else if (spec.starts_open) ch = 'O';
    return horizontal ? ch + ch : ch;
  };
  const isCarved = (cell) => carved.has(key(cell));
  const lines = [];
  if (title) lines.push(title);
  let header = '   ';
  for (let x = 0; x < level.width; x += 1) header += String(x % 100).padStart(3, ' ');
  lines.push(header);
  for (let y = 0; y <= level.height; y += 1) {
    // The horizontal edges on the north side of row y.
    // A corner is drawn as rock unless a carved cell touches it.
    let wallLine = '   ';
    for (let x = 0; x < level.width; x += 1) {
      const above = [x, y - 1];
      const below = [x, y];
      const either = isCarved(above) || isCarved(below);
      wallLine += either || isCarved([x - 1, y - 1]) || isCarved([x - 1, y]) ? '+' : '#';
      if (y === level.height || y === 0) {
        wallLine += either ? '--' : '##';
        continue;
      }
      const edge = level.edges[`${x},${y}:north`];
      if (passages.has(`${x},${y}:north`)) wallLine += 'PP';
      else if (!edge) wallLine += either ? '--' : '##';
      else if (edge.kind === 'open') wallLine += '  ';
      else if (edge.kind === 'door') wallLine += doorGlyph(edge, true);
      else wallLine += '--';
    }
    wallLine += isCarved([level.width - 1, y - 1]) || isCarved([level.width - 1, y]) ? '+' : '#';
    lines.push(wallLine);
    if (y === level.height) break;
    let cellLine = String(y).padStart(2, ' ') + ' ';
    for (let x = 0; x <= level.width; x += 1) {
      const left = [x - 1, y];
      const here = [x, y];
      const either = isCarved(left) || isCarved(here);
      const edge = level.edges[`${x},${y}:west`];
      if (passages.has(`${x},${y}:west`)) cellLine += 'P';
      else if (x === 0 || x === level.width || !edge) cellLine += either ? '|' : '#';
      else if (edge.kind === 'open') cellLine += ' ';
      else if (edge.kind === 'door') cellLine += doorGlyph(edge, false);
      else cellLine += '|';
      if (x === level.width) break;
      if (marks.has(key(here))) cellLine += marks.get(key(here));
      else if (labels.has(key(here))) cellLine += labels.get(key(here));
      else if (areaAt.has(key(here))) cellLine += '..';
      else if (isCarved(here)) cellLine += '  ';
      else cellLine += '##';
    }
    lines.push(cellLine);
  }
  lines.push('');
  level.areas.forEach((area, index) => {
    lines.push(`${String(index + 1).padStart(2, '0')} ${area.id}: ${area.name}`);
  });
  lines.push(
    'Glyphs: EN entrance, up/dn stairs, td trapdoor, ch chute, P passage, D door, K stuck, L locked, G gated, S secret, O starts open, .. area, ## rock.',
  );
  return lines.join('\n');
}
