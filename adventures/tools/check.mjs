// Check the adventure documents in adventures/ against a running bxapi server.
//
// Usage: node adventures/tools/check.mjs [--url http://127.0.0.1:8651] [--no-maps] [--party-hp 600] [--minutes 30]
//        [file.json ...]
//   --party-hp  the hit points of each member of the test party (default 600, or CHECK_PARTY_HP).
//   --minutes   stop the run, after it deletes what it created, when it takes longer (default none, or CHECK_MINUTES).
//
// For each document, the tool:
//   1. validates it with POST /v1/adventures/validate, and fails on each field that the adventure model doesn't
//      define, which bxapi ignores in play. It counts the text for the referee, and warns about a level whose
//      name starts with "Level" and a number,
//   2. draws each level as text,
//   3. walks the map from the entrance through open edges, doors, stairs, trapdoors, passages, and
//      trap chutes, and reports any area it can't reach or any transition that lands on rock,
//   4. uploads the document, starts sessions with a generated party, and plays: it takes every
//      transition, walks into every area that has monsters and checks that the encounter starts,
//      and plays each quest. On a map the party marches from town and plays the quest without a referee.
//      A referee can supply weapons in isolated dungeon checks and games without a map.
// It deletes the sessions and adventures it creates, and exits with status 1 when a check fails.
import { readFileSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { placeInSentence } from '../../packages/shared/src/text/format.ts';
import { NotChecked, enterAtSite, enterHex, onRoad, visitDungeon, visitTown } from './travel.mjs';
import { DIRECTIONS, edgeKey, edgeOf, opposite, renderLevel, step } from './lib.mjs';

// The settings of the run. `checkDocuments` sets them, and the command line reads them from its arguments.
const config = { baseUrl: 'http://127.0.0.1:8651', showMaps: true, partyHp: 600, seed: 7 };

// ---------------------------------------------------------------------------------------------
// Reporting.

let failures = 0;
let passed = 0;
let unchecked = 0;
let output = console.log;
const seenNotes = new Set();
const MAX_SEEDS = 4;
const COMBAT_MODE = 'abstract';
const report = {
  section(title) {
    output(`\n== ${title}`);
  },
  pass(message) {
    passed += 1;
    output(`  ok    ${message}`);
  },
  skip(label, reason) {
    unchecked += 1;
    output(`  Not checked  ${label}: ${reason}`);
  },
  fail(message) {
    failures += 1;
    output(`  FAIL  ${message}`);
  },
  // Something the author should fix that doesn't stop the adventure from playing, so it doesn't fail the run.
  warn(message) {
    output(`  warn  ${message}`);
  },
  // A note that a document's run already printed isn't printed again, because each trigger's session repeats it.
  note(message) {
    if (seenNotes.has(message)) return;
    seenNotes.add(message);
    output(`  note  ${message}`);
  },
};

// ---------------------------------------------------------------------------------------------
// The HTTP client.

async function request(method, path, body) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await fetch(new URL(path, config.baseUrl), {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    const json = text ? JSON.parse(text) : null;
    if (response.status === 409 && json?.code === 'session_busy') continue;
    return { status: response.status, body: json };
  }
  throw new Error(`${method} ${path}: the session stayed busy`);
}

async function mustRequest(method, path, body, expected) {
  const { status, body: json } = await request(method, path, body);
  if (status !== expected) throw new Error(`${method} ${path} returned ${status}: ${JSON.stringify(json)}`);
  return json;
}

// ---------------------------------------------------------------------------------------------
// Geometry from the document.

const cellKey = (dungeonId, levelNumber, [x, y]) => `${dungeonId}:${levelNumber}:${x},${y}`;
const sameCell = (a, b) => a[0] === b[0] && a[1] === b[1];

function levelOf(adventure, dungeonId, number) {
  return adventure.dungeons.find((d) => d.id === dungeonId)?.levels.find((l) => l.number === number);
}

function areaAt(level, cell) {
  return level.areas.find((area) => area.cells.some((c) => sameCell(c, cell))) ?? null;
}

function inBounds(level, [x, y]) {
  return x >= 0 && y >= 0 && x < level.width && y < level.height;
}

// A cell the party can stand on: in an area, on an edge that isn't a wall, or under a transition.
function carvedCells(level) {
  const cells = new Set();
  for (const area of level.areas) for (const cell of area.cells) cells.add(`${cell[0]},${cell[1]}`);
  for (const edge of Object.keys(level.edges)) {
    const [cellPart, side] = edge.split(':');
    const cell = cellPart.split(',').map(Number);
    cells.add(`${cell[0]},${cell[1]}`);
    const other = step(cell, side);
    cells.add(`${other[0]},${other[1]}`);
  }
  for (const transition of level.transitions)
    cells.add(`${transition.position[0]},${transition.position[1]}`);
  if (level.entrance) cells.add(`${level.entrance[0]},${level.entrance[1]}`);
  return cells;
}

function isCarved(level, cell) {
  return carvedCells(level).has(`${cell[0]},${cell[1]}`);
}

// Each exit gives the kind, destination dungeon, level, cell, direction and any door or transition.
function exits(adventure, dungeonId, level, cell) {
  const out = [];
  for (const direction of DIRECTIONS) {
    const passage = level.transitions.find(
      (t) => t.kind === 'passage' && sameCell(t.position, cell) && t.side === direction,
    );
    if (passage) {
      out.push([
        'passage',
        passage.to_dungeon_id,
        passage.to_level_number,
        passage.to_position,
        direction,
        passage,
      ]);
      continue;
    }
    const edge = edgeOf(level, cell, direction);
    if (edge.kind === 'open' || edge.kind === 'door')
      out.push([edge.kind, dungeonId, level.number, step(cell, direction), direction, edge.door]);
  }
  const stairs = level.transitions.find((t) => t.kind !== 'passage' && sameCell(t.position, cell));
  if (stairs)
    out.push([
      stairs.kind,
      stairs.to_dungeon_id,
      stairs.to_level_number,
      stairs.to_position,
      undefined,
      stairs,
    ]);
  const area = areaAt(level, cell);
  const chute = area?.trap?.effect?.transition;
  if (chute) out.push(['trap', chute.to_dungeon_id, chute.to_level_number, chute.to_position]);
  return out;
}

function staticChecks(adventure) {
  report.section('Map: reachability from each entrance');
  for (const dungeon of adventure.dungeons) {
    const entranceLevel = dungeon.levels.find((level) => level.entrance);
    const seen = new Set();
    const queue = [[dungeon.id, entranceLevel.number, entranceLevel.entrance]];
    seen.add(cellKey(dungeon.id, entranceLevel.number, entranceLevel.entrance));
    while (queue.length) {
      const [dungeonId, levelNumber, cell] = queue.shift();
      const level = levelOf(adventure, dungeonId, levelNumber);
      for (const [, toDungeon, toLevel, toCell] of exits(adventure, dungeonId, level, cell)) {
        const id = cellKey(toDungeon, toLevel, toCell);
        if (!seen.has(id)) {
          seen.add(id);
          queue.push([toDungeon, toLevel, toCell]);
        }
      }
    }
    for (const level of dungeon.levels) {
      const unreachable = level.areas.filter(
        (area) => !area.cells.some((cell) => seen.has(cellKey(dungeon.id, level.number, cell))),
      );
      const carved = [...carvedCells(level)].filter((k) => !seen.has(`${dungeon.id}:${level.number}:${k}`));
      if (unreachable.length) {
        report.fail(
          `${dungeon.id} level ${level.number}: unreachable areas ${unreachable.map((a) => a.id).join(', ')}`,
        );
      } else {
        report.pass(`${dungeon.id} level ${level.number}: all ${level.areas.length} areas are reachable`);
      }
      if (carved.length)
        report.note(`${dungeon.id} level ${level.number}: unreachable cells ${carved.join(' ')}`);
    }
  }

  report.section('Map: doors and transitions');
  for (const dungeon of adventure.dungeons) {
    for (const level of dungeon.levels) {
      const where = `${dungeon.id} level ${level.number}`;
      const doors = Object.values(level.edges).filter((edge) => edge.kind === 'door');
      const kinds = {
        secret: doors.filter((e) => e.door.kind === 'secret').length,
        locked: doors.filter((e) => e.door.locked).length,
        stuck: doors.filter((e) => e.door.stuck).length,
        gated: doors.filter((e) => e.door.requires).length,
        open: doors.filter((e) => e.door.starts_open).length,
      };
      report.note(
        `${where}: ${level.areas.length} areas, ${doors.length} doors (${Object.entries(kinds)
          .map(([k, n]) => `${n} ${k}`)
          .join(', ')}), ${level.transitions.length} transitions`,
      );
      const chutes = level.areas
        .filter((area) => area.trap?.effect?.transition)
        .map((area) => ({ ...area.trap.effect.transition, from: `trap in ${area.id}` }));
      for (const transition of [...level.transitions, ...chutes]) {
        const target = levelOf(adventure, transition.to_dungeon_id, transition.to_level_number);
        const label =
          `${where}: ${transition.kind} at (${transition.position}) ${transition.from ?? ''}`.trim();
        if (!target || !inBounds(target, transition.to_position)) {
          report.fail(`${label} leads off the map`);
        } else if (!isCarved(target, transition.to_position)) {
          report.fail(`${label} lands on solid rock at (${transition.to_position})`);
        } else {
          const back = target.transitions.some(
            (t) =>
              t.to_dungeon_id === dungeon.id &&
              t.to_level_number === level.number &&
              sameCell(t.position, transition.to_position),
          );
          report.pass(
            `${label} lands on ${transition.to_dungeon_id} level ${transition.to_level_number} (${transition.to_position})${back ? '' : ', one way'}`,
          );
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Play.

// Find the next step from the party's current cell, including passages and stairs between dungeons.
function nextStep(adventure, start, matches) {
  // Try ordinary doors before locks, secret doors and gates that need an item.
  for (const route of ['ordinary', 'search', 'gated']) {
    const next = findStep(adventure, start, matches, route);
    if (next !== undefined) return next;
  }
  // A fall counts for reachability, but the party can't order a trap to spring.
  if (findStep(adventure, start, matches, 'trap')) return { kind: 'trap' };
}

function findStep(adventure, start, matches, route) {
  const queue = [[...start, null]];
  const seen = new Set();
  for (const [id, number, cell, first] of queue) {
    const key = cellKey(id, number, cell);
    if (seen.has(key)) continue;
    seen.add(key);
    if (matches(id, number, cell)) return first;
    const level = levelOf(adventure, id, number);
    for (const [kind, to, floor, target, direction, obstacle] of exits(adventure, id, level, cell)) {
      if (kind === 'trap' && route !== 'trap') continue;
      const gate = obstacle?.requires?.condition;
      const needsItem = gate?.condition_type === 'has_item' && !gate.consumes;
      if ((route === 'ordinary' || route === 'search') && (obstacle?.hidden || (gate && !needsItem)))
        continue;
      if (route === 'ordinary' && (needsItem || obstacle?.locked || obstacle?.kind === 'secret')) continue;
      queue.push([to, floor, target, first ?? { kind, direction, obstacle }]);
    }
  }
}

// Ask bxapi who can pick the lock or search here. A refusal for lack of light calls for a torch.
function doorOrder(view, direction, reason, attempt) {
  const { dungeon_id, level_number, position } = view.location;
  if (reason === 'exploration.door.stuck') {
    const member = view.party[attempt % view.party.length];
    return { command_type: 'force_door', character_id: member.id, direction };
  }
  const pick = reason === 'exploration.door.locked';
  if (!pick && reason !== 'exploration.door.no_door') return;
  const edge = view.explored.find((l) => l.dungeon_id === dungeon_id && l.level_number === level_number)
    ?.edges[edgeKey(position, direction)];
  let dark = false;
  for (const { id } of view.party) {
    const reasons = pick ? edge?.pick_lock_rejections[id] : view.search_rejections[id]?.secret_doors;
    if (reasons?.length === 0)
      return pick
        ? { command_type: 'pick_lock', character_id: id, direction }
        : { command_type: 'search', character_id: id, kind: 'secret_doors' };
    if (reasons?.some((r) => r.code === 'exploration.action.requires_light')) dark = true;
  }
  const bearer = view.party.find((m) => m.class_id === 'thief');
  if (dark && bearer)
    return { command_type: 'light_source', character_id: bearer.id, item_id: 'torch', until_lit: true };
}

// Return to the gate after a detour. A key may lie behind the gate it opens.
async function tryGate(session, obstacle) {
  if (!obstacle?.requires || session.gatesInProgress.has(obstacle)) return false;
  const { dungeon_id, level_number, position } = session.location();
  session.gatesInProgress.add(obstacle);
  try {
    await satisfyGate(session, obstacle.requires);
    if (session.mode !== 'victory' && !session.at(dungeon_id, level_number, position))
      await session.place(dungeon_id, level_number, position);
    return true;
  } finally {
    session.gatesInProgress.delete(obstacle);
  }
}

const DOOR_ATTEMPTS = 12;

async function passDoor(session, direction, door) {
  const { dungeon_id, level_number, position } = session.location();
  const where = `${dungeon_id} level ${level_number} at (${position}) facing ${direction}`;
  const tried = new Map();
  const order = (body) => {
    tried.set(body.command_type, (tried.get(body.command_type) ?? 0) + 1);
    return session.command(body);
  };
  let reason;
  let triedGate = false;
  for (let attempt = 0; attempt <= DOOR_ATTEMPTS; attempt += 1) {
    if (!reason) {
      const result = await order({ command_type: 'open_door', direction });
      if (session.mode !== 'exploring' || !session.at(dungeon_id, level_number, position)) return false;
      const level = session.view.explored.find(
        (entry) => entry.dungeon_id === dungeon_id && entry.level_number === level_number,
      );
      if (level?.edges[edgeKey(position, direction)]?.door_open) return true;
      reason = result.rejections[0]?.code ?? result.events.find((event) => event.event_type === 'door')?.code;
    }
    if (attempt === DOOR_ATTEMPTS) break;
    if (reason === 'exploration.door.gate_refused') {
      if (triedGate || !(await tryGate(session, door))) break;
      if (!session.at(dungeon_id, level_number, position) || session.mode !== 'exploring') return false;
      triedGate = true;
      reason = undefined;
      continue;
    }
    const action = doorOrder(session.view, direction, reason, attempt);
    if (!action) break;
    const result = await order(action);
    await session.finishEncounter();
    if (!session.at(dungeon_id, level_number, position) || session.mode !== 'exploring') return false;
    // Forcing a stuck door can reveal a lock. Lighting a torch leaves that lock to pick.
    if (!result.accepted) reason = result.rejections[0]?.code;
    else if (action.command_type !== 'light_source') reason = undefined;
  }
  const kinds = [
    door.kind === 'secret' && 'secret',
    door.stuck && 'stuck',
    door.wizard_lock_level ? 'wizard-locked' : door.locked && 'locked',
    door.requires && 'gated',
  ].filter(Boolean);
  const orders = [...tried].map(([name, count]) => `${name} (${count})`).join(', ');
  throw new RetryRoute(
    `the party could not pass the ${kinds.join(' ') || door.kind} door in ${where} after ${orders}`,
  );
}

// A trigger can move the party during a walk. Read its position again after each step.
async function walk(session, matches) {
  let rests = 0;
  const triedGates = new Set();
  for (let n = 0; n < 200; n += 1) {
    await session.finishEncounter();
    if (session.mode !== 'exploring') return;
    const { dungeon_id, level_number, position } = session.location();
    const next = nextStep(session.adventure, [dungeon_id, level_number, position], matches);
    if (next === undefined)
      throw new Error(`no passage from ${dungeon_id} level ${level_number} at ${position}`);
    if (!next) return;
    const { kind, direction, obstacle } = next;
    if (kind === 'trap')
      throw new NotChecked(
        `the only route from ${dungeon_id} level ${level_number} at (${position}) requires a fall through a trap`,
      );
    if (obstacle?.hidden)
      throw new NotChecked(
        `the checker can't reveal the hidden ${kind} in ${dungeon_id} level ${level_number} at (${position})`,
      );
    if (kind === 'door' && !(await passDoor(session, direction, obstacle))) continue;
    const move = direction ? { command_type: 'move_party', direction } : { command_type: 'use_stairs' };
    const outcome = await session.command(move);
    if (!outcome.accepted) {
      const reason = outcome.rejections[0]?.code;
      if (
        reason === 'exploration.transition.gate_refused' &&
        !triedGates.has(obstacle) &&
        (await tryGate(session, obstacle))
      ) {
        triedGates.add(obstacle);
        continue;
      }
      if (reason === 'exploration.move.cannot_move' && rests < 12) {
        rests += 1;
        await session.must({ command_type: 'rest', kind: 'turn' });
        continue;
      }
      throw new NotChecked(
        `the party could not continue from ${dungeon_id} level ${level_number} at (${position}) with ${move.command_type} (${reason})`,
      );
    }
    rests = 0;
    const here = session.location();
    if (here.kind === 'dungeon' && matches(here.dungeon_id, here.level_number, here.position)) return;
  }
  throw new NotChecked('the party has not arrived after 200 dungeon steps');
}

class RetryRoute extends NotChecked {}

class Session {
  constructor(adventure, id, playerCommands) {
    this.playerCommands = playerCommands;
    this.byRoad = Boolean(playerCommands);
    this.winningQuest = null;
    this.firings = new Map();
    this.defeated = new Set();
    this.quarry = new Set();
    this.engage = false;
    this.objectives = [];
    this.battles = 0;
    this.adventure = adventure;
    this.id = id;
    this.view = null;
    this.mode = 'town';
    this.notes = [];
    // The triggers that the checker is making happen right now, so a flag that only a ring of triggers sets
    // is followed once around instead of for ever.
    this.settersInProgress = new Set();
    this.gatesInProgress = new Set();
    // Track the party's starting weapons and any supplies a referee gives it in isolated fights.
    this.means = [];
    this.supplied = new Set();
  }

  async command(body) {
    if (this.playerCommands && !this.playerCommands.has(body.command_type))
      throw new NotChecked(`the checker can't use ${body.command_type} without a referee`);
    const outcome = await mustRequest(
      'POST',
      `/v1/sessions/${this.id}/commands?include=view&visibility=referee`,
      body,
      200,
    );
    this.view = outcome.view;
    this.mode = outcome.mode;
    this.engage = false;
    for (const event of outcome.events) {
      if (event.event_type === 'trigger_fired') {
        this.firings.set(event.trigger_id, (this.firings.get(event.trigger_id) ?? 0) + 1);
        const trigger = this.adventure.triggers.find((t) => t.id === event.trigger_id);
        if (
          trigger?.consequences.some(
            (c) => c.command_type === 'spawn_monsters' && this.quarry.has(c.template_id),
          )
        )
          this.engage = true;
      }
      if (event.event_type === 'monster_defeated') {
        this.defeated.add(event.template_id);
        this.quarry.delete(event.template_id);
      }
      if (event.event_type === 'objective_completed') this.objectives.push(event);
      if (event.event_type === 'battle_started') this.battles += 1;
      if (event.code === 'session.adventure.completed') this.winningQuest = event.quest_id;
      if (event.code === 'session.note.recorded') this.notes.push(event.text);
    }
    return outcome;
  }

  async must(body, what) {
    if (this.mode === 'victory')
      throw new NotChecked('victory ended the game before the checker could finish');
    const outcome = await this.command(body);
    if (!outcome.accepted) {
      const reason = outcome.rejections[0]?.code;
      if (
        reason === 'exploration.transition.gate_refused' ||
        reason === 'exploration.move.cannot_move' ||
        this.view.encounter
      )
        throw new NotChecked(`the test party could not continue with ${body.command_type} (${reason})`);
      throw new Error(`${what ?? body.command_type} was refused: ${JSON.stringify(outcome.rejections)}`);
    }
    return outcome;
  }

  async referee() {
    return mustRequest('GET', `/v1/sessions/${this.id}/referee-view`, undefined, 200);
  }

  get first() {
    return this.view.party.find((member) => !member.conditions.includes('dead')) ?? this.view.party[0];
  }

  async refresh() {
    this.view = await mustRequest('GET', `/v1/sessions/${this.id}/view`, undefined, 200);
    this.mode = this.view.mode;
  }

  // Close any open encounter, so the referee commands that move the party are legal. With `resolveArea`, the referee
  // also rules the keyed area resolved, so its monsters no longer guard the treasure there.
  async calm({ resolveArea = false } = {}) {
    if (this.byRoad) return this.finishEncounter();
    if (this.mode === 'encounter' || this.mode === 'battle') {
      await this.must({ command_type: 'end_encounter', outcome: 'departed', resolve_area: resolveArea });
    }
    if (this.mode === 'game_over') throw new NotChecked('the party died');
    // A member who is asleep or paralysed stops the party from moving. Let time pass.
    for (let turn = 0; turn < 12; turn += 1) {
      const stuck = this.view?.party.some(
        (m) =>
          !m.conditions.includes('dead') &&
          m.conditions.some((c) => ['asleep', 'paralysed', 'entangled'].includes(c)),
      );
      if (!stuck) break;
      await this.must({ command_type: 'advance_time', n: 1, unit: 'turn' });
      if (this.mode === 'encounter' || this.mode === 'battle') {
        await this.must({ command_type: 'end_encounter', outcome: 'departed', resolve_area: false });
      }
    }
  }

  // Walk to the cell in a game without a referee. In isolated checks a referee places the party there.
  async place(dungeonId, levelNumber, position, facing = 'north') {
    if (this.byRoad) {
      await reachDungeon(this, dungeonId);
      return walk(
        this,
        (id, floor, cell) => id === dungeonId && floor === levelNumber && sameCell(cell, position),
      );
    }
    await this.calm();
    const outcome = await this.must({
      command_type: 'place_party',
      location: { kind: 'dungeon', dungeon_id: dungeonId, level_number: levelNumber, position, facing },
    });
    await this.calm();
    return outcome;
  }

  async finishEncounter() {
    if (this.location().kind !== 'wilderness') return this.finishFight();
    try {
      await this.evade();
      await this.finishFight();
    } catch (error) {
      if (!(error instanceof NotChecked)) throw error;
      throw new RetryRoute(error.message, { cause: error });
    }
  }

  async evade() {
    if (!this.view.encounter) return;
    const groups = this.view.encounter.groups.map((g) => g.label).join(', ');
    report.note(`at chart hex ${this.view.travel.at} the party met ${groups}`);
    if (this.engage) return;
    for (let i = 0; this.mode === 'encounter' && i < 20; i += 1) {
      const choices = this.view.encounter.evade_rejections;
      const drop = ['none', 'food', 'treasure'].find((key) => choices[key]?.length === 0);
      if (!drop) break;
      await this.must({ command_type: 'evade', drop });
    }
    if (this.mode === 'encounter') await this.command({ command_type: 'part_ways' });
  }

  async finishFight() {
    if (this.mode === 'encounter' || this.mode === 'battle') await fight(this);
    if (this.mode === 'game_over' || this.view.party_fallen) throw new NotChecked('the party fell');
  }

  async toTown() {
    if (this.view.travel) return visitTown(this);
    await this.calm();
    // The trip ends too, or the party couldn't enter a dungeon again.
    return this.must({ command_type: 'place_party', location: { kind: 'town' }, ends_expedition: true });
  }

  async openDoor(dungeonId, levelNumber, [x, y], direction) {
    return this.must({
      command_type: 'set_door_state',
      dungeon_id: dungeonId,
      level_number: levelNumber,
      x,
      y,
      direction,
      open: true,
      discovered: true,
      unlocked: true,
    });
  }

  location() {
    return this.view.location;
  }

  at(dungeonId, levelNumber, cell) {
    const location = this.location();
    return (
      location.kind === 'dungeon' &&
      location.dungeon_id === dungeonId &&
      location.level_number === levelNumber &&
      sameCell(location.position, cell)
    );
  }

  carries(itemId) {
    return this.view.party.some((member) => JSON.stringify(member.inventory).includes(`"${itemId}"`));
  }
}

async function newSession(adventureId, adventure, party, seed, playerCommands) {
  const info = await mustRequest(
    'POST',
    '/v1/sessions',
    {
      adventure_id: adventureId,
      party_document: party,
      seed,
      ruleset: { referee: playerCommands ? 'absent' : 'present', combat_mode: COMBAT_MODE },
    },
    201,
  );
  created.sessions.push(info.id);
  const session = new Session(adventure, info.id, playerCommands);
  await session.refresh();
  if (playerCommands) {
    for (const [classId, key] of [
      ['fighter', 'magic'],
      ['thief', 'silver'],
    ]) {
      const member = session.view.party.find((m) => m.class_id === classId);
      session.means.push({ memberId: member.id, keys: [key], use: null });
    }
  }
  return session;
}

// The monster templates the checker has read from bxapi's catalog, by id.
const catalogTemplates = new Map();

// A monster template the adventure bundles, or else the one in bxapi's catalog.
async function templateOf(session, templateId) {
  const bundled = session.adventure.monsters.find((m) => m.id === templateId);
  if (bundled) return bundled;
  if (!catalogTemplates.has(templateId)) {
    catalogTemplates.set(
      templateId,
      await mustRequest('GET', `/v1/rules/monsters/${templateId}`, undefined, 200),
    );
  }
  return catalogTemplates.get(templateId);
}

// How the party gets a source of each kind of damage that a monster's `harmed_only_by` can list. Each adds the
// source to `session.means`, with the declaration that uses it on a group. The engine decides what each harms.
const SUPPLIERS = {
  // The fighter wields a sword +1 in place of the mundane sword, and attacks with it as usual.
  async magic(session, { member, grant }) {
    const fighter = member('fighter');
    const sword = await grant(fighter, 'sword_plus_1');
    await session.must({ command_type: 'unequip_item', character_id: fighter.id, item_id: 'sword' });
    await session.must({ command_type: 'equip_item', character_id: fighter.id, item_id: sword });
    session.means.push({ memberId: fighter.id, keys: ['magic'], use: null });
  },
  // The thief wields a short bow beside the sword and shoots silver tipped arrows.
  async silver(session, { member, grant }) {
    const thief = member('thief');
    await grant(thief, 'short_bow');
    await grant(thief, 'silver_tipped_arrow', 40);
    await session.must({ command_type: 'equip_item', character_id: thief.id, item_id: 'short_bow' });
    session.means.push({
      memberId: thief.id,
      keys: ['silver'],
      use: (group) => ({
        action: 'attack',
        target_group_id: group.id,
        weapon_id: 'short_bow',
        ammunition_id: 'silver_tipped_arrow',
      }),
    });
  },
  // The magic-user uses a wand of cold, which only an arcane caster can use.
  async cold(session, { member, grant }) {
    const magicUser = member('magic_user');
    const wand = await grant(magicUser, 'wand_of_cold');
    session.means.push({
      memberId: magicUser.id,
      keys: ['cold'],
      use: (group) => ({ action: 'use_item', item_id: wand, target_group_id: group.id }),
    });
  },
  // The cleric throws holy water, which harms undead whatever else they resist.
  async holy(session, { member, grant }) {
    const cleric = member('cleric');
    await grant(cleric, 'holy_water', 10);
    session.means.push({
      memberId: cleric.id,
      keys: ['holy'],
      use: (group) => ({ action: 'use_item', item_id: 'holy_water', target_group_id: group.id }),
    });
  },
  // Every member throws flasks of oil.
  async fire(session, { grant }) {
    for (const character of session.view.party) {
      await grant(character, 'oil_flask', 10);
      session.means.push({
        memberId: character.id,
        keys: ['fire'],
        use: (group) => ({ action: 'use_item', item_id: 'oil_flask', target_group_id: group.id }),
      });
    }
  },
};

// Before a fight, give the party a source of each kind of damage that the monsters' `harmed_only_by` lists, as the
// referee would hand over gear. The party carries nothing extra until a fight needs it, so its gear doesn't change
// what an adventure's items, conditions, and quests see.
async function prepare(session, templateIds) {
  const keys = new Set();
  for (const templateId of templateIds) {
    for (const key of (await templateOf(session, templateId)).defenses?.harmed_only_by ?? []) keys.add(key);
  }
  const member = (classId) => session.view.party.find((m) => m.class_id === classId);
  const grant = async (character, itemId, quantity) => {
    const granted = await session.must({
      command_type: 'grant_item',
      character_id: character.id,
      item_id: itemId,
      ...(quantity ? { quantity } : {}),
    });
    return granted.events.flatMap((event) => event.item_ids ?? [])[0];
  };
  for (const key of keys) {
    if (session.supplied.has(key) || !SUPPLIERS[key]) continue;
    await session.calm();
    await SUPPLIERS[key](session, { member, grant });
    session.supplied.add(key);
  }
}

// A generated first-level character, whom bxapi hasn't given an id yet.
async function generateCharacter(name, classId, purchases, equipped, spells) {
  const { character } = await mustRequest(
    'POST',
    '/v1/generate/character',
    {
      name,
      class_id: classId,
      alignment: 'lawful',
      purchases: purchases.map((item_id) => ({ item_id })),
      equip_item_ids: equipped,
      ...(spells ? { starting_spell_ids: spells } : {}),
      seed: 7,
    },
    200,
  );
  return character;
}

// A party of generated first-level characters, raised to level 8 with `config.partyHp` hit points each, so that
// the checks can walk into every trap and fight every monster without the party dying.
async function generateParty() {
  const kits = [
    ['fighter', ['sword', 'chainmail', 'shield'], ['sword', 'chainmail', 'shield']],
    ['cleric', ['mace', 'chainmail', 'shield', 'holy_symbol'], ['mace', 'chainmail', 'shield']],
    ['thief', ['sword', 'leather', 'thieves_tools'], ['sword', 'leather']],
    ['dwarf', ['war_hammer', 'chainmail', 'shield'], ['war_hammer', 'chainmail', 'shield']],
    ['magic_user', ['dagger'], ['dagger'], ['sleep']],
  ];
  const characters = [];
  for (const [classId, purchases, equipped, spells] of kits) {
    const character = await generateCharacter(`Checker ${classId}`, classId, purchases, equipped, spells);
    character.level = 8;
    character.max_hp = config.partyHp;
    character.current_hp = config.partyHp;
    characters.push(character);
  }
  const meta = await mustRequest('GET', '/v1/meta', undefined, 200);
  return {
    kind: 'party',
    schema_version: meta.schema_version,
    engine_version: meta.engine_version,
    payload: { characters },
  };
}

// Give the party its equipment before play. No referee supplies gear on the road.
async function roadParty(party) {
  const equipped = structuredClone(party);
  const characters = equipped.payload.characters;
  const fighter = characters.find((c) => c.class_id === 'fighter');
  fighter.inventory.wielded = [
    {
      instance_type: 'magic_item',
      instance_id: 'checker-sword',
      template_id: 'sword_plus_1',
      identified: true,
    },
  ];
  const thief = characters.find((c) => c.class_id === 'thief');
  const gear = await generateCharacter(
    thief.name,
    thief.class_id,
    ['silver_dagger', 'leather', 'thieves_tools', 'torch', 'tinder_box'],
    ['silver_dagger', 'leather'],
  );
  thief.inventory = gear.inventory;
  return equipped;
}

// The `harmed_only_by` list of the monsters in a group, empty when any attack harms them, from the templates that the
// referee view gives each monster.
async function harmedOnlyBy(session, group) {
  const referee = await session.referee();
  const monsterIds = referee.encounter.groups.find((g) => g.id === group.id)?.monster_ids ?? [];
  const template = referee.monsters.find((monster) => monsterIds.includes(monster.id))?.template;
  return { templateId: template?.id ?? group.family_id, gate: template?.defenses?.harmed_only_by ?? [] };
}

// Whether a source of damage gets past a monster's `harmed_only_by`. Holy water harms undead whatever the list says,
// and nothing else.
function getsPast(means, gate, categories) {
  if (means.keys.includes('holy')) return categories.includes('undead');
  return means.keys.some((key) => gate.includes(key));
}

// Fight the open encounter until it ends. Against a monster that any attack harms, every member attacks. Against one
// that only some kinds of damage harm, each member uses a source that gets past its defense, and holds otherwise.
async function fight(session) {
  if (session.mode === 'encounter') await session.must({ command_type: 'engage_battle' });
  for (let round = 0; round < 80 && session.mode === 'battle'; round += 1) {
    const encounter = session.view.encounter;
    const target = encounter.groups.find((group) => group.count > 0 && !group.fled) ?? encounter.groups[0];
    const rates = Object.fromEntries(session.view.party.map((m) => [m.id, m.encounter_rate_feet]));
    const attack = (id) => {
      if (target.front_rank.includes(id))
        return { character_id: id, action: 'attack', target_group_id: target.id };
      const distance = target.member_distance_feet[id] ?? 999;
      if (distance <= rates[id] + 5) {
        return { character_id: id, action: 'attack', target_group_id: target.id, move: 'close' };
      }
      return { character_id: id, action: 'move', move: 'close', target_group_id: target.id };
    };
    const { templateId, gate } = await harmedOnlyBy(session, target);
    let declare = attack;
    if (gate.length > 0) {
      const usable = session.means.filter((means) => getsPast(means, gate, target.categories ?? []));
      if (usable.length === 0) {
        throw new NotChecked(
          `nothing the test party carries harms ${templateId}, which only ${gate.join(' or ')} harms`,
        );
      }
      declare = (id) => {
        const means = usable.find((m) => m.memberId === id);
        if (!means) return { character_id: id, action: 'hold' };
        return means.use ? { character_id: id, ...means.use(target) } : attack(id);
      };
    }
    let declarations = encounter.declarers.map(declare);
    let outcome = await session.command({ command_type: 'resolve_battle_round', declarations });
    if (!outcome.accepted) {
      const refused = new Set(outcome.rejections.map((r) => r.params?.character).filter(Boolean));
      declarations = declarations.map((d) =>
        refused.size === 0 || refused.has(d.character_id)
          ? { character_id: d.character_id, action: 'hold' }
          : d,
      );
      outcome = await session.command({ command_type: 'resolve_battle_round', declarations });
      if (!outcome.accepted)
        throw new NotChecked(
          `bxapi refused the party's orders (${outcome.rejections.map((r) => r.code).join(', ')})`,
        );
    }
  }
  if (session.mode === 'battle') throw new NotChecked('the battle did not end in 80 rounds');
  if (session.mode === 'game_over') throw new NotChecked('the party died in battle');
}

// Find a way into an area from a cell outside it: [outside cell, direction into the area, edge].
function approaches(level, area) {
  const out = [];
  for (const cell of area.cells) {
    for (const direction of DIRECTIONS) {
      const outside = step(cell, direction);
      if (!inBounds(level, outside) || areaAt(level, outside) === area) continue;
      const edge = edgeOf(level, cell, direction);
      if (edge.kind === 'open' || edge.kind === 'door') out.push([outside, opposite(direction), edge]);
    }
  }
  return out.sort(([, , a], [, , b]) => (a.kind === 'open' ? 0 : 1) - (b.kind === 'open' ? 0 : 1));
}

// Make the flag conditions that the checker made hold before a move hold again. The steps that bring the party to
// the move can fire other triggers, such as those of the area beside the one it walks into, and one of them can
// change a flag. The referee sets it back, and the checker says so.
async function holdConditions(session, conditions, where) {
  if (session.byRoad) return;
  const flagConditions = conditions.filter((c) => c.condition_type === 'flag_equals' && !c.negate);
  if (flagConditions.length === 0) return;
  const { flags } = await session.referee();
  for (const condition of flagConditions) {
    if (flags[condition.key] === condition.value) continue;
    report.note(
      `flag ${condition.key} changed ${where}, so the referee sets it back to ${JSON.stringify(condition.value)}`,
    );
    await session.must(
      { command_type: 'set_flag', key: condition.key, value: condition.value },
      `setting flag ${condition.key}`,
    );
  }
}

// Walk the party into an area from outside, so the engine runs its arrival checks. `conditions` are the conditions
// of the trigger the move is for.
async function enterArea(session, dungeonId, level, area, conditions = []) {
  if (session.byRoad) {
    await reachDungeon(session, dungeonId);
    return walk(
      session,
      (id, floor, cell) => id === dungeonId && floor === level.number && areaAt(level, cell) === area,
    );
  }
  const [way] = approaches(level, area);
  if (way) {
    const [outside, direction, edge] = way;
    await session.place(dungeonId, level.number, outside, direction);
    if (edge.kind === 'door') await session.openDoor(dungeonId, level.number, outside, direction);
    await holdConditions(session, conditions, `when the party was placed beside ${area.id}`);
    return session.must({ command_type: 'move_party', direction }, `the move into ${area.id}`);
  }
  // No neighbouring cell: arrive by a transition that lands in the area.
  for (const dungeon of session.adventure.dungeons) {
    for (const from of dungeon.levels) {
      for (const transition of from.transitions) {
        if (
          transition.to_dungeon_id === dungeonId &&
          transition.to_level_number === level.number &&
          area.cells.some((cell) => sameCell(cell, transition.to_position))
        ) {
          return takeTransition(session, dungeon.id, from, transition, conditions);
        }
      }
    }
  }
  throw new Error(`no way into area ${area.id}`);
}

async function satisfyGate(session, gate) {
  if (!gate) return;
  const condition = gate.condition;
  if (session.byRoad) return meetConditions(session, [condition]);
  // Let bxapi test a negated condition when the party arrives.
  if (condition.negate) return;
  if (condition.condition_type === 'flag_at_least') {
    await satisfyCount(session, condition.key, condition.value);
  } else if (condition.condition_type === 'has_item') {
    await session.must({
      command_type: 'grant_item',
      character_id: session.first.id,
      item_id: condition.item_id,
    });
  } else if (condition.condition_type === 'flag_equals') {
    await satisfyFlag(session, condition.key, condition.value);
  }
}

async function takeTransition(session, dungeonId, level, transition, conditions = []) {
  // A hidden transition (osrlib 2.18.0) is a wall until a search finds it. The referee reveals it, as the checker
  // can't count on a search's roll.
  if (transition.hidden && session.byRoad)
    throw new NotChecked(`the checker can't reveal the hidden ${transition.kind} without a referee`);
  if (transition.hidden) await revealHidden(session, dungeonId, level.number, { transition });
  await session.place(dungeonId, level.number, transition.position, transition.side ?? 'north');
  await satisfyGate(session, transition.requires);
  await session.place(dungeonId, level.number, transition.position, transition.side ?? 'north');
  await holdConditions(session, conditions, `when the party was placed at the ${transition.kind}`);
  if (transition.kind === 'passage') {
    return session.must({ command_type: 'move_party', direction: transition.side }, 'the passage');
  }
  return session.must({ command_type: 'use_stairs' }, `the ${transition.kind}`);
}

function findArea(adventure, dungeonId, levelNumber, areaId) {
  const level = levelOf(adventure, dungeonId, levelNumber);
  return [level, level.areas.find((area) => area.id === areaId)];
}

// The triggers whose consequences set a flag to a value, cheapest to make happen first: a trigger that answers
// something the party does before one that waits on another flag, then the one with fewest conditions.
function settersOf(session, key, value) {
  const dependsOnFlag = (trigger) =>
    trigger.when.pattern_type === 'flag_set' ||
    trigger.conditions.some((condition) => condition.condition_type === 'flag_equals');
  return session.adventure.triggers
    .filter(
      (trigger) =>
        !session.settersInProgress.has(trigger.id) &&
        trigger.consequences.some((c) => c.command_type === 'set_flag' && c.key === key && c.value === value),
    )
    .sort(
      (a, b) =>
        Number(dependsOnFlag(a)) - Number(dependsOnFlag(b)) || a.conditions.length - b.conditions.length,
    );
}

// Make a flag hold a value the way the party would, by making a trigger that sets it happen. A flag that no
// trigger can set, or that every setter fails to set, is one the referee sets, so the checker sets it with
// `set_flag` as the referee would and says so.
async function satisfyFlag(session, key, value) {
  const holds = async () => (await session.referee()).flags[key] === value;
  if (await holds()) return;
  const failed = [];
  let limit;
  for (const setter of settersOf(session, key, value)) {
    session.settersInProgress.add(setter.id);
    try {
      await satisfy(session, setter.when, setter.conditions);
    } catch (error) {
      if (error instanceof RetryRoute) throw error;
      if (error instanceof NotChecked) limit = error;
      failed.push(`${setter.id}: ${error.message}`);
    } finally {
      session.settersInProgress.delete(setter.id);
    }
    if (await holds()) return;
  }
  if (limit) throw limit;
  if (session.byRoad)
    throw new Error(
      `no trigger set flag ${key} to ${JSON.stringify(value)}${failed.length ? ' (' + failed.join(', ') + ')' : ''}`,
    );
  const why = failed.length
    ? `no trigger set it (${failed.join('; ')})`
    : 'no trigger in the adventure sets it, so the referee does';
  report.note(`flag ${key} is ${JSON.stringify(value)} by the referee's set_flag: ${why}`);
  await session.must({ command_type: 'set_flag', key, value }, `setting flag ${key}`);
}

// Make a counting flag hold at least a value. A count is the referee's to raise when no trigger raises it, so the
// checker raises it with `increment_flag` and says so.
async function satisfyCount(session, key, value) {
  const current = (await session.referee()).flags[key];
  const count = typeof current === 'number' ? current : 0;
  if (count >= value) return;
  if (session.byRoad) {
    for (const trigger of session.adventure.triggers) {
      if (
        session.settersInProgress.has(trigger.id) ||
        !trigger.consequences.some(
          (c) => ['increment_flag', 'set_flag'].includes(c.command_type) && c.key === key,
        )
      )
        continue;
      session.settersInProgress.add(trigger.id);
      try {
        for (let i = 0; i < 100; i += 1) {
          const before = (await session.referee()).flags[key];
          await satisfy(session, trigger.when, trigger.conditions);
          const after = (await session.referee()).flags[key];
          if (after >= value) return;
          if (!trigger.repeatable || after === before) break;
          if (i === 99) throw new NotChecked(`the checker stops after 100 attempts to raise flag ${key}`);
        }
      } finally {
        session.settersInProgress.delete(trigger.id);
      }
    }
    throw new Error(`no trigger raised flag ${key} to ${value}`);
  }
  report.note(`flag ${key} reaches ${value} by the referee's increment_flag`);
  await session.must({ command_type: 'increment_flag', key, by: value - count }, `counting flag ${key}`);
}

// Mark a hidden cache or transition found (osrlib 2.18.0) with the referee's `set_hidden_state`, and say so.
async function revealHidden(session, dungeonId, levelNumber, { feature, transition }) {
  const target = feature
    ? { feature_id: feature.id }
    : { x: transition.position[0], y: transition.position[1], side: transition.side ?? null };
  report.note(
    `${feature ? `cache ${feature.id}` : `${transition.kind} at (${transition.position})`} is hidden, so the referee reveals it`,
  );
  await session.must(
    {
      command_type: 'set_hidden_state',
      dungeon_id: dungeonId,
      level_number: levelNumber,
      ...target,
      found: true,
    },
    'revealing a hidden thing',
  );
}

// Report a trigger or a quest that didn't do what the document says, or that the checker couldn't try.
function reportProblem(id, error) {
  if (error instanceof NotChecked) report.skip(id, error.message);
  else report.fail(`${id}: ${error.message}`);
}

// The member an event happens to: the character a pattern names, who joins first, or the adventure's first character.
// An adventure without characters uses the dwarf of the test party, who has no part in getting past a monster's defenses.
async function someone(session, characterRef) {
  await session.calm();
  const ref = characterRef ?? session.adventure.characters?.[0]?.id;
  if (ref !== undefined) {
    await joinCharacter(session, ref);
    return (await session.referee()).joined_characters[ref];
  }
  const living = session.view.party.filter((member) => !member.conditions.includes('dead'));
  return (living.find((member) => member.class_id === 'dwarf') ?? living.at(-1)).id;
}

// Have someone join as the pattern says. An adventure's own character always joins as a companion.
async function makeMemberJoin(session, { kind, character_ref: ref }, conditions) {
  const { characters } = session.adventure;
  if (ref != null || (characters?.length > 0 && (kind ?? 'companion') === 'companion')) {
    if ((kind ?? 'companion') !== 'companion')
      throw new Error(`${ref} joins as a companion, so nothing makes them join as a ${kind}`);
    await session.calm();
    await holdConditions(session, conditions, 'when the encounter closed');
    return joinCharacter(session, ref ?? characters[0].id);
  }
  if (kind === 'companion') throw new Error('the adventure has no characters, so no companion can join');
  if (kind === 'retainer') return hireSomeone(session, conditions);
  await session.calm();
  await holdConditions(session, conditions, 'when the encounter closed');
  const character = await generateCharacter('Checker newcomer', 'fighter', [], []);
  return session.must({ command_type: 'add_member', character }, 'a new player character joining');
}

// Hire a retainer in town. Whether someone takes an offer is a roll, so each living player character offers each
// applicant twice what they ask, over several searches.
async function hireSomeone(session, conditions) {
  if (session.mode !== 'town') await session.toTown();
  await session.must({ command_type: 'grant_coins', character_id: session.first.id, coins: { gp: 100_000 } });
  await holdConditions(session, conditions, 'when the party went to town');
  for (let search = 0; search < 5; search += 1) {
    await session.must({ command_type: 'seek_retainers' }, 'looking for retainers');
    for (const applicant of session.view.town_applicants) {
      for (const employer of session.view.party) {
        if (employer.kind !== 'player_character') continue;
        const outcome = await session.command({
          command_type: 'offer_retainer',
          character_id: employer.id,
          applicant_id: applicant.id,
          wage_cp_per_day: applicant.wage_cp_per_day * 2,
          treasure_share_pct: applicant.treasure_share_pct,
        });
        if ((await session.referee()).party.retainers?.length > 0) return outcome;
      }
    }
  }
  throw new NotChecked('nobody for hire in town took an offer');
}

// Have someone leave the party for the reason the pattern gives, or any way that fits when it gives none.
async function makeMemberLeave(session, { reason, character_ref: ref }, conditions) {
  if (reason === 'quit')
    throw new NotChecked('a retainer quits only when a loyalty check fails, which is a roll');
  const character = ref ?? session.adventure.characters?.[0]?.id;
  if (reason === 'left' && character === undefined)
    throw new Error('the adventure has no characters, so no companion can leave');
  const memberId = await someone(session, ref);
  if (reason === 'dismissed' || reason === 'deserted') {
    // Only a retainer deserts or is dismissed, so the referee makes them one. An employer dismisses them in town.
    const employer = session.view.party.find(
      (member) =>
        member.kind === 'player_character' && member.id !== memberId && !member.conditions.includes('dead'),
    );
    await session.must(
      { command_type: 'set_retainer', member_id: memberId, employer_id: employer.id },
      'making someone a retainer',
    );
    if (reason === 'dismissed' && session.mode !== 'town') await session.toTown();
  }
  await holdConditions(session, conditions, 'when the party was made ready');
  if (reason === 'dismissed')
    return session.must({ command_type: 'dismiss_retainer', member_id: memberId }, 'dismissing a retainer');
  if (reason === 'deserted')
    return session.must(
      { command_type: 'set_retainer', member_id: memberId, deserting: true },
      'a retainer deserting',
    );
  if (reason !== 'removed' && character !== undefined)
    return session.must({ command_type: 'leave_party', character_ref: character }, `${character} leaving`);
  return session.must({ command_type: 'remove_member', character_id: memberId }, 'removing a member');
}

async function meetConditions(session, conditions) {
  for (const condition of conditions) {
    if (condition.negate) continue;
    if (condition.condition_type === 'flag_at_least') {
      await satisfyCount(session, condition.key, condition.value);
    } else if (condition.condition_type === 'has_item' && !session.carries(condition.item_id)) {
      await satisfy(session, { pattern_type: 'item_acquired', item_id: condition.item_id });
    } else if (condition.condition_type === 'flag_equals') {
      await satisfyFlag(session, condition.key, condition.value);
    }
  }
}

// A condition the checker can't arrange may hold in play. Only explain the limit if the event didn't count.
function unmet(message, pattern, conditions = []) {
  const condition = conditions.find(
    (c) => c.negate || !['has_item', 'flag_equals', 'flag_at_least'].includes(c.condition_type),
  );
  if (condition)
    throw new NotChecked(
      `the checker can't arrange the ${condition.negate ? 'negated ' : ''}${condition.condition_type} condition`,
    );
  if (pattern?.pattern_type === 'flag_set')
    throw new NotChecked(`the checker could not arrange a fresh write of flag ${pattern.key}`);
  if (pattern?.pattern_type === 'monster_defeated' && pattern.outcome)
    throw new NotChecked(`the checker can't choose the outcome of the fight with ${pattern.template_id}`);
  throw new Error(message);
}

async function shopStocks(itemId) {
  const { status } = await request('GET', `/v1/rules/equipment/${encodeURIComponent(itemId)}`);
  if (status === 404) return false;
  if (status !== 200) throw new NotChecked(`the checker could not look up ${itemId} (HTTP ${status})`);
  return true;
}

async function buyItem(session, itemId) {
  const { setting, placement } = session.adventure;
  const towns = new Set([session.location().town_id, placement.town, ...setting.towns.map((t) => t.id)]);
  for (const town of towns) {
    if (!town) continue;
    if (session.location().town_id !== town) await visitTown(session, town);
    if (session.mode === 'victory') return;
    if (!session.view.town_service_kinds.includes('outfitter')) continue;
    const result = await session.command({
      command_type: 'purchase_equipment',
      character_id: session.first.id,
      item_ids: [itemId],
    });
    if (result.accepted) {
      report.note(`the party bought ${itemId} in ${town}`);
      return result;
    }
    const reason = result.rejections[0]?.code;
    if (reason === 'items.purchase.insufficient_funds')
      throw new NotChecked(`the party can't afford ${itemId} in ${town}`);
    throw new NotChecked(`the party could not buy ${itemId} in ${town} (${reason})`);
  }
  throw new NotChecked(`the party found no outfitter selling ${itemId}`);
}

// Make the event a pattern matches happen, after making its conditions hold.
async function satisfy(session, pattern, conditions = []) {
  const adventure = session.adventure;
  if (pattern.pattern_type === 'monster_defeated') session.quarry.add(pattern.template_id);
  await meetConditions(session, conditions);
  switch (pattern.pattern_type) {
    case 'hex_entered': {
      return enterHex(session, pattern.at);
    }
    case 'dungeon_entered': {
      if (session.view.travel) return reachDungeon(session, pattern.dungeon_id);
      if (session.mode !== 'town') await session.toTown();
      await holdConditions(session, conditions, 'when the party went to town');
      return session.must({ command_type: 'enter_dungeon', dungeon_id: pattern.dungeon_id });
    }
    case 'town_entered': {
      if (session.view.travel) return visitTown(session, pattern.town_id ?? adventure.placement.town);
      // The party enters town when it comes back from a dungeon. A party that is already in town enters nothing, so
      // it goes to a dungeon first, as a party does between expeditions.
      if (session.mode === 'town') {
        await session.must({ command_type: 'enter_dungeon', dungeon_id: adventure.dungeons[0].id });
      }
      await session.calm();
      await holdConditions(session, conditions, 'when the party left town');
      return session.toTown();
    }
    case 'level_entered': {
      if (session.byRoad) {
        await reachDungeon(session, pattern.dungeon_id);
        return walk(session, (id, floor) => id === pattern.dungeon_id && floor === pattern.level_number);
      }
      for (const dungeon of adventure.dungeons) {
        for (const level of dungeon.levels) {
          if (dungeon.id === pattern.dungeon_id && level.number === pattern.level_number) continue;
          const transition = level.transitions
            .toSorted((a, b) => Number(Boolean(a.requires)) - Number(Boolean(b.requires)))
            .find(
              (t) => t.to_dungeon_id === pattern.dungeon_id && t.to_level_number === pattern.level_number,
            );
          if (transition) return takeTransition(session, dungeon.id, level, transition, conditions);
        }
      }
      return satisfy(session, { pattern_type: 'dungeon_entered', dungeon_id: pattern.dungeon_id });
    }
    case 'area_entered': {
      const [level, area] = findArea(adventure, pattern.dungeon_id, pattern.level_number, pattern.area_id);
      return enterArea(session, pattern.dungeon_id, level, area, conditions);
    }
    case 'item_acquired': {
      const forSale = session.byRoad && (await shopStocks(pattern.item_id));
      if (forSale && session.mode === 'town' && session.view.town_service_kinds.includes('outfitter'))
        return buyItem(session, pattern.item_id);
      for (const dungeon of adventure.dungeons) {
        for (const level of dungeon.levels) {
          const holders = [
            ...level.areas.flatMap((area) => area.features.map((feature) => [area, feature])),
            ...level.features.map((feature) => [null, feature]),
          ];
          for (const [area, feature] of holders) {
            const holds =
              [...feature.item_ids, ...feature.magic_item_ids].includes(pattern.item_id) ||
              feature.valuables.some((piece) => piece.id === pattern.item_id);
            if (!holds) continue;
            if (area) {
              await enterArea(session, dungeon.id, level, area);
              // The engine keeps a cache from the party while the area's monsters remain.
              await session.calm({ resolveArea: true });
            }
            if (feature.hidden && session.byRoad)
              throw new NotChecked(
                `the checker can't reveal the hidden cache ${feature.id} without a referee`,
              );
            if (feature.hidden) await revealHidden(session, dungeon.id, level.number, { feature });
            await session.place(dungeon.id, level.number, feature.cell ?? area.cells[0]);
            return session.must(
              { command_type: 'take_treasure', feature_id: feature.id, recipient_id: session.first.id },
              `taking ${feature.id}`,
            );
          }
        }
      }
      // Try a trigger before sending the party back to town.
      const granters = adventure.triggers.filter(
        (trigger) =>
          !session.settersInProgress.has(trigger.id) &&
          trigger.consequences.some((c) => c.command_type === 'grant_item' && c.item_id === pattern.item_id),
      );
      for (const granter of granters) {
        session.settersInProgress.add(granter.id);
        try {
          await satisfy(session, granter.when, granter.conditions);
        } finally {
          session.settersInProgress.delete(granter.id);
        }
        if (session.carries(pattern.item_id)) return;
      }
      if (forSale) return buyItem(session, pattern.item_id);
      if (session.byRoad) throw new Error(`no cache or trigger gives ${pattern.item_id}`);
      report.note(`no cache or trigger gives ${pattern.item_id}, so the referee grants it`);
      return session.must({
        command_type: 'grant_item',
        character_id: session.first.id,
        item_id: pattern.item_id,
      });
    }
    case 'monster_defeated': {
      if (session.byRoad && session.defeated.has(pattern.template_id)) return;
      for (const dungeon of adventure.dungeons) {
        for (const level of dungeon.levels) {
          const area = level.areas.find((a) =>
            a.encounter?.monsters.some((m) => m.template_id === pattern.template_id),
          );
          if (!area) continue;
          if (!session.byRoad)
            await prepare(
              session,
              area.encounter.monsters.map((m) => m.template_id),
            );
          const outcome = await enterArea(session, dungeon.id, level, area);
          if (session.byRoad && session.defeated.has(pattern.template_id)) return;
          if (session.mode !== 'encounter' && session.mode !== 'battle') {
            throw new Error(`entering ${area.id} started no encounter`);
          }
          await fight(session);
          return outcome;
        }
      }
      if (session.byRoad) {
        const spawn = adventure.triggers.find(
          (t) =>
            !session.settersInProgress.has(t.id) &&
            t.consequences.some(
              (c) => c.command_type === 'spawn_monsters' && c.template_id === pattern.template_id,
            ),
        );
        if (!spawn) throw new Error(`no encounter supplies ${pattern.template_id}`);
        session.settersInProgress.add(spawn.id);
        try {
          await satisfy(session, spawn.when, spawn.conditions);
          return session.finishEncounter();
        } finally {
          session.settersInProgress.delete(spawn.id);
        }
      }
      report.note(`no keyed area holds a ${pattern.template_id}, so the checker spawns one to fight`);
      // Monsters can't be spawned in town.
      if (session.mode === 'town') {
        await session.must({ command_type: 'enter_dungeon', dungeon_id: adventure.dungeons[0].id });
      }
      await session.calm();
      await prepare(session, [pattern.template_id]);
      await session.must({
        command_type: 'spawn_monsters',
        template_id: pattern.template_id,
        count_fixed: 1,
        distance_feet: 10,
      });
      return fight(session);
    }
    case 'flag_set': {
      // A trigger on a flag waits for a write of it, and a write that happened before the trigger's conditions held
      // doesn't count. When the flag already holds the value, the referee writes it again, as the referee would.
      const { flags } = await session.referee();
      const holds = pattern.value == null ? pattern.key in flags : flags[pattern.key] === pattern.value;
      if (!holds) return satisfyFlag(session, pattern.key, pattern.value ?? 'set');
      if (session.byRoad) return;
      report.note(`flag ${pattern.key} already holds its value, so the referee writes it again`);
      return session.must(
        { command_type: 'set_flag', key: pattern.key, value: pattern.value ?? flags[pattern.key] },
        `setting flag ${pattern.key}`,
      );
    }
    case 'feature_used': {
      // A feature the party works (osrlib 2.29.0). The party uses it from its cell, or from anywhere in its area
      // when it has no cell. bxapi refuses a document whose pattern names no feature, or one with no use.
      const level = levelOf(adventure, pattern.dungeon_id, pattern.level_number);
      const area = level.areas.find((a) => a.features.some((f) => f.id === pattern.feature_id)) ?? null;
      const feature = (area?.features ?? level.features).find((f) => f.id === pattern.feature_id);
      const cell = feature.cell ?? area?.cells[0];
      if (!cell)
        throw new Error(`feature ${feature.id} has no cell and no area, so the party can't reach it`);
      if (area) {
        await enterArea(session, pattern.dungeon_id, level, area);
        // The party can use a feature only while it explores.
        await session.calm({ resolveArea: true });
      }
      await session.place(pattern.dungeon_id, level.number, cell);
      await satisfyGate(session, feature.use.requires);
      await session.place(pattern.dungeon_id, level.number, cell);
      await holdConditions(session, conditions, `when the party was placed at ${feature.id}`);
      return session.must({ command_type: 'use_feature', feature_id: feature.id }, `using ${feature.id}`);
    }
    // Someone joins, leaves, or dies (osrlib 2.35.0).
    case 'member_joined':
      if (session.byRoad)
        throw new NotChecked("the checker can't arrange for someone to join without a referee");
      return makeMemberJoin(session, pattern, conditions);
    case 'member_left':
      if (session.byRoad)
        throw new NotChecked("the checker can't arrange for someone to leave without a referee");
      return makeMemberLeave(session, pattern, conditions);
    case 'member_died': {
      if (session.byRoad) throw new NotChecked("the checker can't arrange a death without a referee");
      const memberId = await someone(session, pattern.character_ref);
      await holdConditions(session, conditions, 'when the party was made ready');
      const member = (await session.referee()).party.members.find((m) => m.id === memberId);
      return session.must(
        { command_type: 'damage_member', character_id: memberId, amount: member.current_hp },
        `killing ${member.name}`,
      );
    }
    default:
      throw new NotChecked(`the checker can't make a ${pattern.pattern_type} event happen`);
  }
}

async function playTransitions(session) {
  report.section('Play: every transition');
  const adventure = session.adventure;
  for (const dungeon of adventure.dungeons) {
    for (const level of dungeon.levels) {
      for (const transition of level.transitions) {
        const label = `${dungeon.id} level ${level.number}: ${transition.kind} at (${transition.position})`;
        try {
          const { events } = await takeTransition(session, dungeon.id, level, transition);
          if (session.at(transition.to_dungeon_id, transition.to_level_number, transition.to_position)) {
            report.pass(
              `${label} took the party to level ${transition.to_level_number} (${transition.to_position})`,
            );
          } else if (
            events.some((event) => event.event_type === 'location_entered' && event.via === 'trap')
          ) {
            report.skip(label, 'a trap moved the party before the checker could verify the landing');
          } else {
            report.fail(`${label} left the party at ${JSON.stringify(session.location())}`);
          }
        } catch (error) {
          reportProblem(label, error);
        }
      }
    }
  }
}

async function playEncounters(session) {
  report.section('Play: every keyed encounter');
  const adventure = session.adventure;
  for (const dungeon of adventure.dungeons) {
    for (const level of dungeon.levels) {
      for (const area of level.areas.filter((a) => a.encounter)) {
        const label = `${dungeon.id} level ${level.number}: ${area.id}`;
        try {
          let started = false;
          // A keyed encounter that `requires` a condition (osrlib 2.18.0) opens only once it holds.
          if (area.encounter.requires) await satisfyGate(session, { condition: area.encounter.requires });
          for (let attempt = 0; attempt < 3 && !started; attempt += 1) {
            await enterArea(session, dungeon.id, level, area);
            if (session.mode === 'encounter' || session.mode === 'battle') {
              const referee = await session.referee();
              started = referee.encounter?.area_ref?.endsWith(`:${area.id}`) ?? false;
            }
            await session.calm();
          }
          const monsters = area.encounter.monsters
            .map((m) => `${m.count_fixed ?? m.count_dice} ${m.template_id}`)
            .join(', ');
          if (started) report.pass(`${label} starts its encounter (${monsters})`);
          else
            unmet(
              `walking in started no encounter (${monsters})`,
              null,
              area.encounter.requires ? [area.encounter.requires] : [],
            );
        } catch (error) {
          reportProblem(label, error);
        }
      }
    }
  }
}

// Add one of the adventure's characters to the party, unless a trigger already did. bxapi adds each one once.
async function joinCharacter(session, ref) {
  if (Object.hasOwn((await session.referee()).joined_characters ?? {}, ref)) return null;
  return session.must({ command_type: 'join_party', character_ref: ref }, `${ref} joining`);
}

// Whether a trigger or a quest's reward adds a character to the party.
export function addsCharacter(adventure, ref) {
  const authored = [
    ...(adventure.triggers ?? []).flatMap((trigger) => trigger.consequences),
    ...(adventure.quests ?? []).flatMap((quest) => quest.rewards ?? []),
  ];
  return authored.some((c) => c.command_type === 'join_party' && c.character_ref === ref);
}

async function playCharacters(adventure, open) {
  const characters = adventure.characters ?? [];
  if (characters.length === 0) return;
  report.section('Play: every character who can join');
  for (const { id, name, class_id: classId, appears_as: disguise } of characters) {
    try {
      const session = await open();
      await joinCharacter(session, id);
      const memberId = (await session.referee()).joined_characters[id];
      // What the players see while the referee controls the companion, which is a new game's default.
      const seen = session.view.companions?.find((companion) => companion.id === memberId)?.class_id;
      const expected = disguise ?? classId;
      if (seen === expected) report.pass(`${name} joins, and the players see a ${seen}`);
      else report.fail(`${name}: the players see ${seen}, not ${expected}`);
      if (!addsCharacter(adventure, id))
        report.note(`nothing in the adventure adds ${name}, so the referee does`);
    } catch (error) {
      reportProblem(name, error);
    }
  }
}

// Each retry starts the same route with a fresh party. Never turn a failed assertion into a pass.
async function playCheck(label, start, play) {
  for (let attempt = 1; attempt <= MAX_SEEDS; attempt += 1) {
    const seed = config.seed + attempt - 1;
    let session;
    try {
      session = await start(seed);
      await play(session);
      if (session.byRoad)
        report.note(`${label}: 1 of ${plural(attempt, 'seed', 'seeds')} got through (seed ${seed})`);
      return;
    } catch (error) {
      if (!session?.byRoad) {
        reportProblem(label, error);
        return;
      }
      const where =
        session.location().dungeon_id ?? session.location().town_id ?? `chart hex ${session.view.travel.at}`;
      const reason = `seed ${seed} at ${where}: ${error.message}`;
      if (error instanceof RetryRoute && attempt < MAX_SEEDS) {
        report.note(`${label}: ${reason}`);
        continue;
      }
      if (error instanceof NotChecked) {
        const count = error instanceof RetryRoute ? `0 of ${attempt} seeds got through, ` : '';
        report.skip(label, count + reason);
      } else report.fail(`${label}: 0 of ${plural(attempt, 'seed', 'seeds')} got through. ${reason}`);
      return;
    }
  }
}

async function checkHexTrigger(session, trigger) {
  const { id, when, narrative, repeatable } = trigger;
  if (!repeatable && session.mode !== 'victory') await enterHex(session, when.at);
  if (session.mode !== 'victory') await visitTown(session);
  if (!repeatable && session.firings.get(id) !== 1) throw new Error('the trigger fired more than once');
  const journal = narrative?.journal;
  if (journal && !session.view.journal.some((entry) => entry.text === journal))
    throw new Error('the journal lacks the trigger text');
  const home = session.location().town_id === session.adventure.placement.town;
  if (!home && session.mode !== 'victory') throw new Error('the party did not return home');
  const fired = plural(session.firings.get(id), 'firing', 'firings');
  const fought = plural(session.battles, 'battle', 'battles');
  report.pass(
    `${id}: ${fired}, ${fought}${journal ? ', journal checked' : ''}${home ? ', walked home' : ', victory'}`,
  );
}

async function playTriggers(adventure, start, open) {
  report.section('Play: every trigger');
  for (const trigger of adventure.triggers) {
    const hex = trigger.when.pattern_type === 'hex_entered';
    const isolated = ['area_entered', 'level_entered', 'monster_defeated', 'feature_used'].includes(
      trigger.when.pattern_type,
    );
    await playCheck(trigger.id, isolated ? open : start, async (session) => {
      session.settersInProgress.add(trigger.id);
      await satisfy(session, trigger.when, trigger.conditions);
      await session.calm();
      const referee = await session.referee();
      if (!referee.fired_triggers.includes(trigger.id))
        unmet('the trigger did not fire', trigger.when, trigger.conditions);
      if (hex) await checkHexTrigger(session, trigger);
      const did = trigger.consequences.map((c) => c.command_type).join(', ') || 'journal only';
      report.pass(`${trigger.id}: fires (${did})`);
      for (const note of session.notes) report.note(`${trigger.id}: ${note}`);
    });
  }
}

async function reachDungeon(session, id) {
  const { adventure } = session;
  if (session.location().dungeon_id === id) return;
  const sites = adventure.placement.dungeons;
  let entrance = sites[id] && id;
  if (!entrance) {
    for (const key of Object.keys(sites)) {
      const level = adventure.dungeons.find((d) => d.id === key).levels.find((l) => l.entrance);
      const step = nextStep(adventure, [key, level.number, level.entrance], (to) => to === id);
      if (!step) continue;
      entrance = key;
      if (step.kind !== 'trap') break;
    }
  }
  if (!entrance) throw new Error(`no overland entrance or passage leads to ${id}`);
  const gate = sites[entrance].shown_when;
  if (gate) await satisfyGate(session, { condition: gate });
  if (session.location().dungeon_id !== entrance) await visitDungeon(session, entrance, Boolean(gate));
  if (gate && session.location().dungeon_id !== entrance && session.mode !== 'victory')
    unmet(`the entrance to ${entrance} stayed hidden`, null, [gate]);
  if (entrance !== id && session.mode !== 'victory') {
    await walk(session, (to) => to === id);
    if (session.location().dungeon_id !== id) throw new Error(`the party did not reach ${id}`);
    report.note(`the party reached ${id} through ${entrance}`);
  }
}

async function playRoads(adventure, start) {
  report.section('Play: the march out and home');
  for (const [id, site] of Object.entries(adventure.placement.dungeons)) {
    const label = `${id} at ${site.at}`;
    await playCheck(label, start, async (session) => {
      await visitDungeon(session, id, Boolean(site.shown_when));
      if (session.mode === 'victory') {
        throw new NotChecked('the party won before it could return');
      }
      if (session.location().dungeon_id !== id) report.note(`${label}: the party sees no entrance`);
      await visitTown(session);
      if (session.location().town_id === adventure.placement.town) {
        report.pass(`${label}: the party marched out and home`);
      } else {
        throw new NotChecked('the party won on the way home');
      }
    });
  }

  const homecomings = adventure.quests.flatMap((q) =>
    q.objectives.filter((o) => o.when.pattern.pattern_type === 'town_entered').map((o) => [q.id, o.id]),
  );
  if (!homecomings.length) return;
  await playCheck('early return', start, async (session) => {
    await onRoad(session);
    const move = session.view.travel.moves.find((m) => m.open);
    if (move) await enterHex(session, move.to);
    if (session.mode === 'victory') throw new NotChecked('the party won before the early trip home');
    const before = session.objectives.length;
    await visitTown(session);
    if (session.location().town_id !== adventure.placement.town)
      throw new NotChecked('the party won before the early trip home');
    report.pass('the party made an early trip home');
    for (const event of session.objectives.slice(before)) {
      if (homecomings.some(([q, o]) => q === event.quest_id && o === event.objective_id))
        report.warn(`${event.quest_id}: objective ${event.objective_id} completes on an early trip home`);
    }
  });
}

async function startQuest(session, quest) {
  if (!session.view.travel) {
    await satisfy(session, { pattern_type: 'dungeon_entered', dungeon_id: session.adventure.dungeons[0].id });
  }
  if (quest.activation) await satisfy(session, quest.activation.pattern, quest.activation.conditions);
}

async function playQuest(session, quest) {
  const state = async () => (await session.referee()).quests[quest.id];
  // The party may meet its quarry on the way to an earlier objective.
  for (const { when } of quest.objectives) {
    if (when.pattern.pattern_type === 'monster_defeated') session.quarry.add(when.pattern.template_id);
  }
  await startQuest(session, quest);
  if ((await state()).status !== 'active')
    unmet('the quest did not activate', quest.activation?.pattern, quest.activation?.conditions);
  let last = null;
  for (const objective of quest.objectives) {
    if (objective.hidden && objective.reveal_when) {
      await satisfy(session, objective.reveal_when.pattern, objective.reveal_when.conditions);
      const revealed = (await state()).objectives[objective.id];
      if (!revealed?.revealed)
        unmet(
          `hidden objective ${objective.id} was not revealed`,
          objective.reveal_when.pattern,
          objective.reveal_when.conditions,
        );
    }
    const { pattern, conditions } = objective.when;
    if (!(await state()).objectives[objective.id]?.complete) {
      try {
        await satisfy(session, pattern, conditions);
      } catch (error) {
        if (error instanceof NotChecked) throw error;
        throw new Error(`objective ${objective.id} did not complete: ${error.message}`, { cause: error });
      }
    }
    const after = (await state()).objectives[objective.id];
    if (!after?.complete) {
      unmet(`objective ${objective.id} did not complete (${JSON.stringify(after)})`, pattern, conditions);
    }
    last = objective;
    if ((await state()).status === 'completed') break;
  }
  const final = await state();
  if (final.status !== 'completed') throw new Error(`the quest ended ${final.status}`);
  // Without `wins_on: "completion"`, the party wins once it's back in town.
  if (quest.concludes_adventure && quest.wins_on !== 'completion' && session.mode !== 'victory') {
    await session.toTown();
  }
  if (quest.concludes_adventure && (session.mode !== 'victory' || session.winningQuest !== quest.id)) {
    throw new Error(`the adventure did not end in victory (mode ${session.mode})`);
  }
  if (quest.concludes_adventure && session.byRoad) {
    const { town_id, dungeon_id } = session.location();
    report.pass(`${quest.id}: victory at ${town_id ?? dungeon_id ?? session.view.travel.at}`);
  }
  // What the quest's state says: how many objectives were complete when the engine completed the quest, and which
  // one completed it. A quest with `completion: "any"` completes on the first.
  const done = Object.values(final.objectives).filter((objective) => objective.complete).length;
  return { done, last };
}

// Make a quest's failure clause happen while the quest is active, and check that the quest fails.
async function playQuestFailure(session, quest) {
  const status = async () => (await session.referee()).quests[quest.id].status;
  await startQuest(session, quest);
  if ((await status()) !== 'active')
    unmet('the quest did not activate', quest.activation?.pattern, quest.activation?.conditions);
  await satisfy(session, quest.failure.pattern, quest.failure.conditions);
  const final = await status();
  if (final !== 'failed')
    unmet(`the quest did not fail (${final})`, quest.failure.pattern, quest.failure.conditions);
}

// ---------------------------------------------------------------------------------------------
// Main.

const created = { sessions: [], adventures: [] };

// bxapi loads a field that its models don't define without an error and ignores it in play, so a misspelling does
// nothing. Print where each one is, and fail, so the author fixes the document before anyone uploads it. The list
// holds at most 100 entries, and the count is the total.
function reportUnknownFields({ unknown_fields: fields = [], unknown_field_count: count = 0 }) {
  if (count === 0) {
    report.pass('no unknown fields');
    return;
  }
  report.fail(`${count} unknown ${count === 1 ? 'field' : 'fields'}, which bxapi ignores in play:`);
  for (const { location, model } of fields) output(`          ${location} (${model})`);
  if (count > fields.length) output(`          and ${count - fields.length} more`);
}

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

/**
 * The line that counts an adventure's text for the referee: its sections, its NPCs and factions, and the rooms that
 * have referee notes, such as "Referee text: 5 sections, 9 NPCs, 3 factions, notes on 24 of 36 rooms.".
 *
 * @param {object} adventure - The adventure, the `payload` of its document.
 * @returns {string | null} The line, or null when the adventure has no sections, no roster, and no room notes.
 */
export function refereeTextLine(adventure) {
  const roster = adventure.roster ?? [];
  const npcs = roster.filter((entry) => (entry.kind ?? 'npc') === 'npc').length;
  const factions = roster.filter((entry) => entry.kind === 'faction').length;
  const sections = (adventure.referee_sections ?? []).length;
  const areas = (adventure.dungeons ?? []).flatMap((dungeon) =>
    dungeon.levels.flatMap((level) => level.areas),
  );
  const rooms = areas.length;
  const withNotes = areas.filter((area) => (area.referee_notes ?? '').trim() !== '').length;
  if (sections === 0 && npcs === 0 && factions === 0 && withNotes === 0) return null;
  const parts = [];
  if (sections > 0) parts.push(plural(sections, 'section', 'sections'));
  if (npcs > 0) parts.push(plural(npcs, 'NPC', 'NPCs'));
  if (factions > 0) parts.push(plural(factions, 'faction', 'factions'));
  if (rooms === 1) parts.push(withNotes === 1 ? 'notes on 1 room' : 'notes on 0 of 1 room');
  else if (rooms > 1) {
    parts.push(
      withNotes === rooms ? `notes on all ${rooms} rooms` : `notes on ${withNotes} of ${rooms} rooms`,
    );
  }
  return parts.length ? `Referee text: ${parts.join(', ')}.` : null;
}

/**
 * A warning for each level whose name starts with "Level" and a number. bxvtt adds a level's number where a reader
 * needs it, so a name with the number in it prints the number twice.
 *
 * @param {object} adventure - The adventure, the `payload` of its document.
 * @returns {string[]} One sentence for each such level.
 */
// True when a level's name starts with the word Level and a number: digits, a Roman numeral in capitals, or a number
// word from one to ten. "Level IV: The Catacombs" and "Level two" match, and "Level Civic" doesn't.
export function namesItsNumber(name) {
  const rest = /^level(?![a-z])\s*(.*)$/i.exec(name.trim())?.[1];
  if (rest === undefined) return false;
  return (
    /^\d/.test(rest) ||
    /^[IVXLCDM]+\b/.test(rest) ||
    /^(one|two|three|four|five|six|seven|eight|nine|ten)\b/i.test(rest)
  );
}

export function levelNameWarnings(adventure) {
  const warnings = [];
  for (const dungeon of adventure.dungeons ?? []) {
    const where = dungeon.name?.trim() ? placeInSentence(dungeon.name) : 'the dungeon';
    for (const level of dungeon.levels) {
      if (!namesItsNumber(level.name ?? '')) continue;
      warnings.push(
        `Level ${level.number} of ${where} is named “${level.name}”. Leave the number out of the name. bxvtt adds it where a reader needs it.`,
      );
    }
  }
  return warnings;
}

/**
 * A warning for each bundled monster that has a description for the referee and none for the players, so the players
 * read nothing about it when they meet it.
 *
 * @param {object} adventure - The adventure, the `payload` of its document.
 * @returns {string[]} One sentence for each such monster.
 */
export function playerIntroWarnings(adventure) {
  return (adventure.monsters ?? [])
    .filter((monster) => (monster.intro ?? '').trim() !== '' && (monster.player_intro ?? '').trim() === '')
    .map(
      (monster) =>
        `The monster ${monster.id} has an intro and no player_intro. Only the referee reads an intro, so the players read no description of it.`,
    );
}

async function checkFile(name, document) {
  seenNotes.clear();
  output(`\n#### ${name}`);
  report.section('Validation');
  const validation = await mustRequest(
    'POST',
    '/v1/adventures/validate?referee=absent&combat_mode=tactical',
    document,
    200,
  );
  reportUnknownFields(validation);
  if (!validation.valid) {
    report.fail(`bxapi refused the document: ${validation.code}: ${validation.detail}`);
    return;
  }
  const uploaded = await mustRequest('POST', '/v1/adventures', document, 201);
  created.adventures.push(uploaded.id);
  const adventure = await mustRequest('GET', `/v1/adventures/${uploaded.id}/parsed`, undefined, 200);
  report.pass(`bxapi accepts "${adventure.name}"`);
  const counts = refereeTextLine(adventure);
  if (counts) output(`          ${counts}`);
  for (const warning of [...levelNameWarnings(adventure), ...playerIntroWarnings(adventure)])
    report.warn(warning);

  const { unfinishable, not_checked } = validation.review.summary;
  output(`          bxapi review (tactical, referee absent): unfinishable: ${unfinishable}`);
  let shown = 0;
  let skipped = 0;
  for (const { finding, message } of validation.review.findings) {
    if (finding.severity === 'unfinishable') {
      shown += 1;
      report.fail(`${finding.code}: ${message}`);
    } else if (finding.severity === 'not_checked') {
      skipped += 1;
      report.skip(`bxapi review (${finding.code})`, message);
    } else if (finding.code.startsWith('review.dungeon.') || finding.code === 'review.quest.no_way_home')
      report.warn(`${finding.code}: ${message}`);
  }

  if (skipped < not_checked)
    report.skip('bxapi review', `bxapi left ${not_checked - skipped} more findings out of the report`);
  if (shown < unfinishable) report.fail(`bxapi reports ${unfinishable - shown} more unfinishable findings`);

  if (config.showMaps) {
    for (const dungeon of adventure.dungeons) {
      for (const level of dungeon.levels) {
        output('\n' + renderLevel(level, { title: `${dungeon.id} level ${level.number}` }));
      }
    }
  }

  staticChecks(adventure);

  const party = await generateParty();
  const members = party.payload.characters;
  const firstSeed = adventure.setting ? config.seed : 20261121;
  const partyNames = members.map((m) => m.class_id.replaceAll('_', '-')).join(', ');
  output(
    `          Play by range (${COMBAT_MODE}), seed ${firstSeed}. Level ${members[0].level}, ${members[0].max_hp} hit points each: ${partyNames}.`,
  );
  const playerCommands = new Set();
  if (adventure.setting) {
    const catalog = await mustRequest('GET', '/v1/rules/commands?kind=play&limit=200', undefined, 200);
    for (const command of catalog.items) playerCommands.add(command.command_type);
  }
  const open = async () => {
    const session = await newSession(uploaded.id, adventure, party, firstSeed);
    const dungeon = adventure.setting
      ? Object.keys(adventure.placement.dungeons).find((id) => !adventure.placement.dungeons[id].shown_when)
      : adventure.dungeons[0].id;
    if (dungeon) await enterAtSite((command) => session.must(command), adventure, dungeon);
    return session;
  };

  const travelers = adventure.setting ? await roadParty(party) : null;
  if (travelers) output('          On the road the fighter wields a sword +1 and the thief a silver dagger.');
  const play = travelers
    ? (seed) => newSession(uploaded.id, adventure, travelers, seed, playerCommands)
    : open;
  if (adventure.setting) await playRoads(adventure, play);
  await playTransitions(await open());
  await playEncounters(await open());
  await playCharacters(adventure, open);
  await playTriggers(adventure, play, open);

  report.section('Play: every quest');
  for (const quest of adventure.quests) {
    await playCheck(quest.id, play, async (session) => {
      const { done, last } = await playQuest(session, quest);
      for (const note of session.notes) report.note(`${quest.id}: ${note}`);
      const total = quest.objectives.length;
      const progress =
        done === total
          ? `all ${total} objectives complete`
          : `complete after objective ${last.id} (${done} of ${total})`;
      report.pass(
        `${quest.id}: ${progress}${quest.concludes_adventure ? ', and the adventure ends in victory' : ''}`,
      );
    });
    if (!quest.failure) continue;
    await playCheck(`${quest.id} failure`, play, async (session) => {
      await playQuestFailure(session, quest);
      for (const note of session.notes) report.note(`${quest.id}: ${note}`);
      report.pass(`${quest.id}: fails when its failure clause comes true`);
    });
  }
}

/**
 * Check adventure documents against a running bxapi, and delete every session and upload the run created.
 *
 * @param {{ name: string, document: object }[]} documents - The adventure documents to check, by display name.
 * @param {{ baseUrl?: string, showMaps?: boolean, partyHp?: number, seed?: number, log?: (line: string) => void }} [options]
 *   `baseUrl` is the bxapi to play on, `seed` the starting seed on a map, `partyHp` each member's hit points, and `log`
 *   where the report goes (default `console.log`).
 * @returns {Promise<number>} How many checks failed.
 */
export async function checkDocuments(documents, options = {}) {
  Object.assign(config, { baseUrl: 'http://127.0.0.1:8651', showMaps: true, partyHp: 600, seed: 7 }, options);
  output = options.log ?? console.log;
  failures = 0;
  passed = 0;
  unchecked = 0;
  created.sessions = [];
  created.adventures = [];
  try {
    const meta = await mustRequest('GET', '/v1/meta', undefined, 200);
    output(
      `bxapi at ${config.baseUrl}: engine ${meta.engine_version}, schema ${meta.schema_version}, role ${meta.role}`,
    );
    if (meta.role !== 'referee') throw new Error('the checks need a referee key or an anonymous server');
    for (const { name, document } of documents) {
      try {
        if (document.engine_version !== meta.engine_version) {
          report.note(
            `${name} is stamped osrlib ${document.engine_version} and bxapi runs ${meta.engine_version}. bxapi doesn't read the stamp, but a rebuild records the version you checked it against.`,
          );
        }
        await checkFile(name, document);
      } catch (error) {
        reportProblem(name, error);
      }
    }
  } finally {
    for (const id of created.sessions) await request('DELETE', `/v1/sessions/${id}`);
    for (const id of created.adventures) await request('DELETE', `/v1/adventures/${id}`);
    output(
      `\nDeleted ${created.sessions.length} sessions and ${created.adventures.length} uploaded adventures.`,
    );
  }
  output(`\n${passed} passed, ${failures} failed, ${unchecked} not checked.`);
  return failures;
}

async function main() {
  const args = process.argv.slice(2);
  const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const valueOf = new Set(['--url', '--party-hp', '--minutes']);
  const files = args.filter((arg, index) => !arg.startsWith('--') && !valueOf.has(args[index - 1]));
  const adventuresDir = new URL('..', import.meta.url).pathname;
  const targets = files.length
    ? files.map((file) => resolve(file))
    : readdirSync(adventuresDir)
        .filter((name) => name.endsWith('.json'))
        .sort()
        .map((name) => join(adventuresDir, name));
  const minutes = Number(option('--minutes') ?? process.env.CHECK_MINUTES ?? 0);
  const settings = {
    baseUrl: option('--url') ?? process.env.BXAPI_URL ?? 'http://127.0.0.1:8651',
    showMaps: !args.includes('--no-maps'),
    partyHp: Number(option('--party-hp') ?? process.env.CHECK_PARTY_HP ?? 600),
  };
  if (minutes > 0) {
    // A run that hangs stops by itself, after it deletes what it created.
    setTimeout(
      async () => {
        console.log(`\nThe checks ran past ${minutes} minutes, so the checker stops.`);
        for (const id of created.sessions) await request('DELETE', `/v1/sessions/${id}`).catch(() => {});
        for (const id of created.adventures) await request('DELETE', `/v1/adventures/${id}`).catch(() => {});
        process.exit(2);
      },
      minutes * 60 * 1000,
    ).unref();
  }
  const documents = targets.map((path) => ({
    name: basename(path),
    document: JSON.parse(readFileSync(path, 'utf8')),
  }));
  process.exitCode = (await checkDocuments(documents, settings)) ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
