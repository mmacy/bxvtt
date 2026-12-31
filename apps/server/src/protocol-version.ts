/** The check that every order comes from a client that gives orders as this server expects. */
import { PROTOCOL_HEADER, PROTOCOL_VERSION } from '@bxvtt/shared/protocol';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiError } from './errors';

/** Why a request or a frame isn't an order. */
interface NotAnOrder {
  notAnOrder: string;
}

const no = (reason: string): NotAnOrder => ({ notAnOrder: reason });

const LOBBY = no('It changes the party that the next game starts with.');
const LIBRARY = no('It changes the adventures that people can choose, and a game keeps its own copy.');
const CHARACTER = no("It's about a character outside a game.");
const PREVIEW = no('It asks what an act would do, and nothing happens.');
const PLACE = no("It's about who has a place at the table, whichever game the table plays.");
const ACCOUNT = no("It's about a person's account.");
const QUESTION = no("The question's ID ends with the game that it was asked in.");
const SAVE = no('It keeps, names, or deletes a copy of a game, and the game that is on stays as it is.');
const MARK = no('It changes marks on the map, which name their level.');
const GENERATED = no('It rolls something for the person to read, and nothing happens in a game.');

/**
 * Every route that writes, and whether its requests are orders: they change, start, end, or replace a game, so the server
 * has to know that the person chose them in the game that is on. A route that isn't an order says why. `orderIf` decides
 * for each request, whose body is parsed and not validated.
 *
 * A test fails for a route that isn't here. To add one, ask what happens when someone restores a save just before the
 * request arrives. When the request would then act in a game that the person didn't see, it's an `order`, and it also takes
 * `game_number`.
 */
export const WRITES: Record<
  string,
  'order' | NotAnOrder | (NotAnOrder & { orderIf: (request: FastifyRequest) => boolean })
> = {
  // The game.
  'POST /api/tables/:tableId/game': 'order',
  'DELETE /api/tables/:tableId/game': 'order',
  'POST /api/tables/:tableId/game/commands': 'order',
  'POST /api/tables/:tableId/game/payment/preview': PREVIEW,
  'POST /api/tables/:tableId/game/members': 'order',
  'POST /api/tables/:tableId/game/members/:memberId/remove': 'order',
  'PUT /api/tables/:tableId/game/seats/:memberId': 'order',
  'PUT /api/tables/:tableId/game/declarations/:memberId': 'order',
  'DELETE /api/tables/:tableId/game/declarations/:memberId': 'order',
  'POST /api/tables/:tableId/game/declarations/hold-for-away': 'order',
  'POST /api/tables/:tableId/game/declarations/resolve': 'order',
  'POST /api/tables/:tableId/game/declarations/preview': PREVIEW,
  'POST /api/tables/:tableId/game/declarations/check': PREVIEW,
  'PUT /api/tables/:tableId/game/tactical/declarations/:memberId': 'order',
  'DELETE /api/tables/:tableId/game/tactical/declarations/:memberId': 'order',
  'PUT /api/tables/:tableId/game/tactical/guards/:memberId': 'order',
  'POST /api/tables/:tableId/game/tactical/round': 'order',
  'POST /api/tables/:tableId/game/tactical/area-preview': PREVIEW,
  'POST /api/tables/:tableId/order-questions': 'order',
  'POST /api/tables/:tableId/order-questions/:questionId/answer': QUESTION,
  'POST /api/tables/:tableId/saves': SAVE,
  'PATCH /api/tables/:tableId/saves/:saveId': SAVE,
  'DELETE /api/tables/:tableId/saves/:saveId': SAVE,
  'POST /api/tables/:tableId/saves/:saveId/restore': 'order',
  'POST /api/tables/:tableId/restore-question/:questionId/answer': QUESTION,

  // The party starts another adventure.
  'POST /api/tables/:tableId/campaign/go-on': 'order',
  // A visit opens an adventure for the party.
  'POST /api/tables/:tableId/campaign/visits': 'order',
  // The party abandons the current visit.
  'POST /api/tables/:tableId/campaign/undo': 'order',
  // The survivors continue the campaign.
  'POST /api/tables/:tableId/campaign/carry-on': 'order',
  // The preview supplies the version for the order to carry on.
  'POST /api/tables/:tableId/campaign/carry-on/preview': 'order',
  // The referee ends the campaign.
  'DELETE /api/tables/:tableId/campaign': 'order',
  // A seat decides who gives a member's orders.
  'PUT /api/tables/:tableId/campaign/seats/:memberId': 'order',
  // The referee changes an adventure in this campaign.
  'PUT /api/tables/:tableId/campaign/adventures/:adventure': 'order',
  // The save starts a separate game.
  'POST /api/tables/:tableId/saves/:saveId/new-game': 'order',
  // The last vote can start the adventure.
  'POST /api/tables/:tableId/questions/:questionId/answers': 'order',
  // A retry resumes a change to the game.
  'POST /api/tables/:tableId/acts/:actId/retry': 'order',

  // The table.
  'POST /api/tables': no('It makes a table.'),
  'POST /api/tables/:tableId/again': no('It makes another table, and the game at this one stays as it is.'),
  'PATCH /api/tables/:tableId': {
    // Turning `auto_resolve` on can resolve the round that is on.
    orderIf: ({ body }) =>
      (body as { settings?: { auto_resolve?: unknown } | null } | null)?.settings?.auto_resolve === true,
    notAnOrder: "Every other change is about the table's name and rules, whichever game it plays.",
  },
  'DELETE /api/tables/:tableId': no('It deletes the table with everything in it, whichever game it plays.'),
  'POST /api/tables/:tableId/invite-code': PLACE,
  'POST /api/join': PLACE,
  'POST /api/tables/:tableId/leave': PLACE,
  'PATCH /api/tables/:tableId/members/:userId': PLACE,
  'DELETE /api/tables/:tableId/members/:userId': PLACE,
  'PUT /api/tables/:tableId/away': no("It sets the person's presence at the table."),
  'POST /api/tables/:tableId/moved-place/take-back': PLACE,
  'POST /api/tables/:tableId/moved-place/accept': PLACE,
  'POST /api/rejoin/lookup': PLACE,
  'POST /api/rejoin': PLACE,
  'POST /api/rejoin/:requestId/status': PLACE,
  'POST /api/rejoin/:requestId/cancel': PLACE,
  'POST /api/tables/:tableId/rejoin-requests/:requestId/approve': PLACE,
  'POST /api/tables/:tableId/rejoin-requests/:requestId/decline': PLACE,
  'POST /api/tables/:tableId/roster': LOBBY,
  'PUT /api/tables/:tableId/roster': LOBBY,
  'DELETE /api/tables/:tableId/roster/:entryId': LOBBY,
  'PUT /api/tables/:tableId/roster/:entryId/player': LOBBY,
  'PUT /api/tables/:tableId/roster/:entryId/name': LOBBY,
  'POST /api/tables/:tableId/roster/roll': LOBBY,
  'POST /api/tables/:tableId/roster/roll-again': LOBBY,
  'POST /api/tables/:tableId/feed': no('It adds a chat line or a roll of the dice to the story.'),
  'PUT /api/tables/:tableId/notes/:kind': no(
    "It changes the table's notes, which name the version they replace.",
  ),
  'POST /api/tables/:tableId/annotations': MARK,
  'DELETE /api/tables/:tableId/annotations/:annotationId': MARK,
  'POST /api/tables/:tableId/annotations/clear': MARK,

  // Adventures.
  'POST /api/tables/:tableId/adventures': LIBRARY,
  'POST /api/tables/:tableId/adventures/validate': no('It checks a file and stores nothing.'),
  'POST /api/tables/:tableId/adventures/roll': LIBRARY,
  'POST /api/tables/:tableId/adventures/rolled': LIBRARY,
  'POST /api/tables/:tableId/adventures/:adventureId/read': LIBRARY,
  'DELETE /api/tables/:tableId/adventures/:adventureId': LIBRARY,
  'POST /api/adventures': LIBRARY,
  'POST /api/adventures/roll': LIBRARY,
  'DELETE /api/adventures/:adventureId': LIBRARY,

  // Characters and dice.
  'POST /api/characters': CHARACTER,
  'POST /api/characters/preview': CHARACTER,
  'POST /api/characters/check': CHARACTER,
  'DELETE /api/characters/:characterId': CHARACTER,
  'POST /api/tables/:tableId/ability-rolls': CHARACTER,
  'POST /api/ability-rolls/:rollId/hit-points': CHARACTER,
  'POST /api/ability-rolls/:rollId/gold': CHARACTER,
  'POST /api/dice/roll': GENERATED,
  'POST /api/tables/:tableId/generate/:kind': GENERATED,

  // People.
  'POST /api/users': ACCOUNT,
  'PATCH /api/users/me': ACCOUNT,
  'DELETE /api/users/me': ACCOUNT,
  'PUT /api/users/me/table-defaults': ACCOUNT,
  'DELETE /api/users/me/table-defaults': ACCOUNT,
  'POST /api/users/me/sign-out': ACCOUNT,
  'POST /api/users/me/sign-out-others': ACCOUNT,
  'POST /api/users/me/return-links': ACCOUNT,
  'DELETE /api/users/me/return-links': ACCOUNT,
  'POST /api/users/me/return-links/revoke': ACCOUNT,
  'POST /api/return-links/lookup': ACCOUNT,
  'POST /api/return-links/sign-in': ACCOUNT,
};

/**
 * Every kind of frame that a client can send, and whether it's an order, as {@link WRITES} has it for routes. An `activity`
 * frame has a kind for each kind of activity, and is `activity null` when it reports the end of one. A test fails for a kind
 * that isn't here.
 */
export const FRAMES: Record<string, 'order' | NotAnOrder> = {
  auth: no('It signs the page in with an optional input report or reply to an idle check.'),
  heartbeat: no("It reports the page's presence, input, or reply to an idle check."),
  ping: no('It points at a place on the map, and nothing happens in the game.'),
  resync: no('It asks for the table again.'),
  'activity null': no("It ends the person's own visit in town, or the walk that has the ID."),
  'activity town_place': no(
    'It says which place in town the person has open, and nothing happens in the game.',
  ),
  'activity orders': 'order',
  stop_walk: 'order',
};

/**
 * Refuses an order from a client of another version than the server's, such as a page that was open during an upgrade. Such
 * a page can name the game that is on for a choice that its person made in the one before, so the game's number proves
 * nothing there.
 *
 * @param version - The version that the client sent: the header's value, or a frame's `protocol`.
 * @throws ApiError `bad_request`, because the text for it has told people to reload the page since before orders had a
 *   version.
 */
export function checkProtocol(version: unknown): void {
  if (String(version) === String(PROTOCOL_VERSION)) return;
  throw new ApiError(
    'bad_request',
    `This page is from another version of bxvtt. Reload it. An order needs protocol version ${PROTOCOL_VERSION}.`,
  );
}

/**
 * Adds the hook that checks the version of each order over HTTP, before its route reads anything else.
 *
 * @param app - The Fastify instance.
 */
export function registerProtocolCheck(app: FastifyInstance): void {
  app.addHook('preHandler', async (request) => {
    const choice = WRITES[`${request.method} ${request.routeOptions.url}`];
    if (choice === 'order' || (choice !== undefined && 'orderIf' in choice && choice.orderIf(request)))
      checkProtocol(request.headers[PROTOCOL_HEADER]);
  });
}

/** Whether a WebSocket frame is an order (see {@link FRAMES}). The frame isn't validated. */
export function isOrderFrame(frame: unknown): frame is { protocol?: unknown } {
  if (typeof frame !== 'object' || frame === null || !('type' in frame)) return false;
  const { type } = frame;
  if (typeof type !== 'string') return false;
  if (type !== 'activity') return FRAMES[type] === 'order';
  const activity = 'activity' in frame ? frame.activity : null;
  const kind = typeof activity === 'object' && activity !== null && 'kind' in activity ? activity.kind : null;
  return typeof kind === 'string' && FRAMES[`activity ${kind}`] === 'order';
}
