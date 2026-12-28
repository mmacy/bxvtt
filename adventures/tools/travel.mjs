// Isolated room checks start at the entrance. Only the separate march checks the road.
export async function enterAtSite(send, adventure, dungeon_id) {
  if (adventure.setting) {
    const hex = adventure.placement.dungeons[dungeon_id].at;
    await send({ command_type: 'place_party', location: { kind: 'wilderness' }, hex });
  }
  return send({ command_type: 'enter_dungeon', dungeon_id });
}

// Prefer a move toward the address, then a route the party can follow. Only bxapi supplies neighbours.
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

// A march can stop short, a rest can start a fight, and finding the way can change the whole chart.
// Read the new view before choosing another direction, even when the command succeeded.
export async function march(session, destination) {
  const visited = new Set();
  const path = [];
  const blocked = new Set();
  for (let order = 0; order < 200; order += 1) {
    await session.finishEncounter();
    if (session.mode === 'victory') return;
    const travel = session.view.travel;
    const { at, chart } = travel;
    const goal = destination(chart);
    if (at === goal) return;
    if (path.at(-1) !== at) {
      if (path.at(-2) === at) path.pop();
      else path.push(at);
      visited.add(at);
    }
    for (const option of travel.moves) {
      if (!option.open) for (const reason of option.rejections) blocked.add(reason.code);
    }
    const move = nextMove(travel, goal, visited, path.at(-2));
    if (!move) {
      throw new Error(`the party found no march to ${goal} (${[...blocked].join(', ')})`);
    }
    if (move.rejections.some(({ code }) => code === 'travel.day.spent')) {
      await session.must({ command_type: 'rest', kind: travel.day.rest_owed ? 'day' : 'night' });
      continue;
    }
    const result = await session.must(
      { command_type: 'travel', direction: move.direction },
      `march from ${at} toward ${move.to}`,
    );
    if (result.events.some((event) => event.event_type === 'bearings_found')) {
      blocked.clear();
      visited.clear();
      path.length = 0;
    }
  }
  throw new Error(`the party is still at ${session.view.travel.at} after 200 orders`);
}

export async function onRoad(session) {
  await session.finishEncounter();
  if (session.mode === 'town') await session.must({ command_type: 'set_out' });
  if (session.mode === 'exploring') {
    const { dungeon_id } = session.location();
    const dungeon = session.adventure.dungeons.find(({ id }) => id === dungeon_id);
    const level = dungeon.levels.find((entry) => entry.entrance);
    // A room check can end far from the exit. Return to the entrance cell before stepping out.
    if (!session.at(dungeon_id, level.number, level.entrance)) {
      await session.place(dungeon_id, level.number, level.entrance);
    }
    await session.must({ command_type: 'leave_dungeon' });
  }
}

export async function visitTown(session, townId = session.adventure.placement.town) {
  await onRoad(session);
  const town = session.adventure.setting.towns.find(({ id }) => id === townId);
  await march(session, (chart) => chart.hexes.find((hex) => hex.town_id === townId)?.at ?? town.at);
  if (session.mode === 'victory') return;
  if (session.view.travel.town_id !== townId) throw new Error(`the party couldn't find ${town.town.name}`);
  return session.must({ command_type: 'enter_town' });
}

export async function visitDungeon(session, dungeonId) {
  const site = session.adventure.placement.dungeons[dungeonId];
  if (!site) throw new Error(`${dungeonId} has no entrance on the map`);
  await onRoad(session);
  await march(session, (chart) => chart.sites.find((entry) => entry.dungeon_id === dungeonId)?.at ?? site.at);
  if (session.mode === 'victory') return;
  const entrance = session.view.travel.entrances.find((entry) => entry.dungeon_id === dungeonId);
  if (!entrance && site.shown_when) return;
  return session.must({ command_type: 'enter_dungeon', dungeon_id: dungeonId });
}
