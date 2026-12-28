// A limit of the checker leaves the result open.
export class NotChecked extends Error {}

// Isolated room checks start at the entrance. Only the separate march checks the road.
export async function enterAtSite(send, adventure, dungeon_id) {
  if (adventure.setting) {
    const hex = adventure.placement.dungeons[dungeon_id].at;
    await send({ command_type: 'place_party', location: { kind: 'wilderness' }, hex });
  }
  return send({ command_type: 'enter_dungeon', dungeon_id });
}

// Only bxapi supplies neighbours. Prefer a move toward the address and a route the party can follow.
function nextMove(travel, goal, visited, previous) {
  const score = ({ to, follows }) => {
    const columns = Math.abs(Number(to.slice(0, 2)) - Number(goal.slice(0, 2)));
    const rows = Math.abs(Number(to.slice(2)) - Number(goal.slice(2)));
    return columns + rows - (follows ? 0.5 : 0);
  };
  const open = travel.moves.filter((move) => move.open && move.to);
  const choices = open.filter(({ to }) => !visited.has(to));
  return choices.sort((a, b) => score(a) - score(b))[0] ?? open.find(({ to }) => to === previous);
}

// A trigger test verifies a crossing against the event log. Only the players' chart guides the march.
function crossed(events, at) {
  return events.some((event) => event.event_type === 'hex_reached' && event.at === at);
}

async function march(session, destination, arrived) {
  const visited = new Set();
  const path = [];
  const blocked = new Set();
  let events = [];
  for (let order = 0; order <= 200; order += 1) {
    await session.finishEncounter();
    const travel = session.view.travel;
    if (session.mode === 'victory' || arrived(travel, events)) return;
    if (order === 200) throw new NotChecked('the party has not arrived after 200 orders');
    if (session.mode !== 'traveling') {
      await onRoad(session);
      events = [];
      path.length = 0;
      visited.clear();
      continue;
    }
    const { at, chart } = travel;
    const goal = destination(chart);
    // A fresh crossing can require stepping off the goal and coming straight back.
    if (path.length === 1 && path[0] === goal && at !== goal) visited.delete(goal);
    if (path.at(-1) !== at) {
      if (path.at(-2) === at) path.pop();
      else path.push(at);
      visited.add(at);
    }
    for (const option of travel.moves) {
      if (!option.open) for (const reason of option.rejections) blocked.add(reason.code);
    }
    const move = nextMove(travel, goal, visited, path.at(-2));
    if (!move) throw new Error(`the party found no march to ${goal} (${[...blocked].join(', ')})`);
    const result = move.rejections.some(({ code }) => code === 'travel.day.spent')
      ? await session.must({ command_type: 'rest', kind: travel.day.rest_owed ? 'day' : 'night' })
      : await session.must(
          { command_type: 'travel', direction: move.direction },
          `march from ${at} toward ${move.to}`,
        );
    events = result.events;
    if (events.some((event) => event.event_type === 'bearings_found') || session.view.encounter) {
      blocked.clear();
      visited.clear();
      path.length = 0;
    }
  }
}

export async function onRoad(session) {
  await session.finishEncounter();
  if (session.mode === 'town') await session.must({ command_type: 'set_out' });
  if (session.mode === 'exploring') {
    const { dungeon_id } = session.location();
    const dungeon = session.adventure.dungeons.find(({ id }) => id === dungeon_id);
    const level = dungeon.levels.find((entry) => entry.entrance);
    if (!session.at(dungeon_id, level.number, level.entrance)) {
      await session.place(dungeon_id, level.number, level.entrance);
    }
    if (session.mode === 'exploring') await session.must({ command_type: 'leave_dungeon' });
  }
}

// Only a fresh crossing counts, even when the party starts on the requested hex.
export async function enterHex(session, at) {
  await onRoad(session);
  await march(
    session,
    () => at,
    (_, events) => crossed(events, at),
  );
}

export async function visitTown(session, townId = session.adventure.placement.town) {
  await onRoad(session);
  const town = session.adventure.setting.towns.find(({ id }) => id === townId);
  await march(
    session,
    (chart) => chart.hexes.find((hex) => hex.town_id === townId)?.at ?? town.at,
    (travel) =>
      session.mode === 'town'
        ? session.location().town_id === townId
        : session.mode === 'traveling' && travel.town_id === townId,
  );
  if (session.mode === 'victory' || session.mode === 'town') return;
  return session.must({ command_type: 'enter_town' });
}

export async function visitDungeon(session, dungeonId, hidden = false) {
  const site = session.adventure.placement.dungeons[dungeonId];
  await onRoad(session);
  const visible = (travel) => travel.entrances.some((entry) => entry.dungeon_id === dungeonId);
  await march(
    session,
    (chart) => chart.sites.find((entry) => entry.dungeon_id === dungeonId)?.at ?? site.at,
    (travel, events) =>
      session.location().dungeon_id === dungeonId ||
      (session.mode === 'traveling' && (visible(travel) || (hidden && crossed(events, site.at)))),
  );
  if (session.mode === 'victory' || session.location().dungeon_id === dungeonId) return;
  if (!visible(session.view.travel)) return;
  return session.must({ command_type: 'enter_dungeon', dungeon_id: dungeonId });
}
