import type { Adventure, AdventureSize, BattleDeclaration, EncounterTable, PaymentPreview } from '../bxapi';
import type {
  AddedAdventure,
  AbilityRoll,
  AbilityRollRequest,
  AdjustmentLimits,
  AdjustmentLimitsQuery,
  AdventureDocument,
  AdventureList,
  AdventureListing,
  AdventureValidation,
  PlayableAdventure,
  PlayableAdventureList,
  RollDungeonRequest,
  RolledDungeon,
  RollAgainRequest,
  RollPartyRequest,
  ReturnLink,
  RevokeReturnLinksResponse,
  RollPlayableRequest,
  CharacterCheck,
  CharacterCheckRequest,
  CharacterList,
  CharacterPreview,
  CharacterPreviewRequest,
  CharacterRequest,
  Command,
  CommandResult,
  CreateAnnotationRequest,
  CreateTableRequest,
  CreateUserResponse,
  DeclarationBody,
  DeclarationCheck,
  BattleEnd,
  DeclarationsState,
  OpenTacticalRoundResult,
  TacticalActionBody,
  TacticalAreaResult,
  GazeGuard,
  TacticalDeclarationBody,
  TacticalState,
  PreviewCandidate,
  Presence,
  PreviewCandidatesResult,
  DiceRollRequest,
  DiceRollResponse,
  EventPage,
  EventsQuery,
  FeedEntry,
  FeedPage,
  FeedQuery,
  FullCatalog,
  FullCatalogName,
  GameState,
  GameStocking,
  GeneratorKind,
  Health,
  LevelAnnotations,
  LevelRef,
  Annotation,
  Notes,
  NotesKind,
  PostFeedRequest,
  Problem,
  ProblemCode,
  RefereeState,
  RejoinLookup,
  RejoinRequestList,
  RejoinStatus,
  RejoinTicket,
  ResolveRoundResult,
  Role,
  AnswerOrderRequest,
  AnswerOrderResponse,
  AnswerRestoreRequest,
  AskedOrder,
  AskOrderResponse,
  RestoreAnswer,
  RestoreQuestionResponse,
  SaveEntry,
  SaveList,
  SeatList,
  SpellTemplate,
  StartAgainRequest,
  StartGameRequest,
  StartingRollRequest,
  StartingRolls,
  StartingRollsStatus,
  StartingRulesetList,
  StoredCharacter,
  RefereeTableDetail,
  TableDefaultsResponse,
  TableDetail,
  TableQuery,
  TableList,
  TableSettingsFile,
  UpdateTableRequest,
  UpdateUserRequest,
  User,
  WalkStep,
} from '../protocol';
import { HOST_KEY_HEADER, PROTOCOL_HEADER, PROTOCOL_VERSION } from '../protocol';

/** A problem document that the server returned, thrown by every {@link BxvttClient} method on an error status. */
export class BxvttProblemError extends Error {
  /** The problem document. */
  readonly problem: Problem;

  /**
   * @param problem - The problem document from the response body.
   */
  constructor(problem: Problem) {
    super(`${problem.code}: ${problem.detail}`);
    this.name = 'BxvttProblemError';
    this.problem = problem;
  }

  /** The HTTP status. */
  get status(): number {
    return this.problem.status;
  }

  /** The stable problem code. */
  get code(): ProblemCode | string {
    return this.problem.code;
  }
}

/**
 * Whether a value is a {@link BxvttProblemError}, optionally with one code.
 *
 * @param error - The value to test, usually from a `catch`.
 * @param code - The problem code to match.
 */
export function isProblem(error: unknown, code?: ProblemCode): error is BxvttProblemError {
  return error instanceof BxvttProblemError && (code === undefined || error.problem.code === code);
}

/** Options for {@link BxvttClient}. */
export interface BxvttClientOptions {
  /** The server's origin, such as `http://127.0.0.1:8660`. Leave it empty in a browser that loads the client from the server. */
  baseUrl?: string;
  /** The user token from `createUser`. Set it later with {@link BxvttClient.setToken}. */
  token?: string | null;
  /** A `fetch` implementation. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** Hears of each problem that a request throws, with the token that the request sent. The request still throws it. */
  onProblem?: (error: BxvttProblemError, token: string | null) => void;
}

/** Options for one request. */
interface RequestOptions {
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
  /** Return `null` on a 204 response instead of parsing a body. */
  empty?: boolean;
  /** The token to send instead of the client's own. */
  token?: string;
  /** Extra headers. */
  headers?: Record<string, string>;
  /**
   * Asks the server whether a stored copy is current before using it. A browser can still have a copy from an older
   * bxvtt, which let it use one for an hour without asking.
   */
  revalidate?: boolean;
}

/** The header that carries a host key, or no header without one. */
function hostKeyHeader(hostKey: string | undefined): Record<string, string> {
  return hostKey === undefined ? {} : { [HOST_KEY_HEADER]: encodeURIComponent(hostKey) };
}

/**
 * A typed client for the bxvtt HTTP API. Each method sends one request and returns the parsed response, or throws
 * a {@link BxvttProblemError} with the server's problem document. It works in a browser and in Node 24.
 */
export class BxvttClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly onProblem: BxvttClientOptions['onProblem'];
  private token: string | null;
  /** The number of the game, or of the lobby, that this client last heard of, by table ID. */
  private readonly gameNumbers = new Map<string, number>();
  /** The number that {@link BxvttClient.orderIn} gives the order it sends now. */
  private chosenGame: number | undefined;

  /**
   * @param options - The server address, the user token, and an optional `fetch` implementation.
   */
  constructor(options: BxvttClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? '').replace(/\/$/, '');
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.onProblem = options.onProblem;
    this.token = options.token ?? null;
  }

  /**
   * Sets the user token that later requests send.
   *
   * @param token - The token, or `null` to send none.
   */
  setToken(token: string | null): void {
    this.token = token;
  }

  /** The token the client sends, or `null`. */
  getToken(): string | null {
    return this.token;
  }

  /**
   * Records the game that a table plays, so that the user's next orders name it. The client calls it with every game
   * state in a response. A {@link TableConnection} that has this client as its `client` option calls it with every state
   * that arrives on the WebSocket. Without one, the first order after someone else restores a save or starts
   * another game is refused with `revision_conflict`, and you must call {@link BxvttClient.getGame} before the next. A state
   * can arrive after a newer one, so one of an older game changes nothing.
   *
   * @param game - The game state.
   */
  noteGame({ table_id, game_number }: Pick<GameState, 'table_id' | 'game_number'>): void {
    this.noteNumber(table_id, game_number);
  }

  /**
   * Records the game that a table plays, or its stay in the lobby, as {@link BxvttClient.noteGame} does. An older table than
   * the last changes nothing. The client calls it with every table in a response, and a {@link TableConnection} with every
   * table that arrives on the WebSocket.
   *
   * @param table - The table.
   */
  noteTable({ id, game_number }: Pick<TableDetail, 'id' | 'game_number'>): void {
    this.noteNumber(id, game_number);
  }

  /** Records the number of a table's game or lobby. The number of a table never goes down. */
  private noteNumber(tableId: string, number: number | undefined): void {
    if (number !== undefined && number > (this.gameNumbers.get(tableId) ?? -1))
      this.gameNumbers.set(tableId, number);
  }

  /**
   * Sends an order for the game that its person chose it in, or for the lobby that they started or restored a game from.
   * Without it, an order names the newest game that the client has heard of, which can be one that a restored save has just
   * put in the place of the game on the screen.
   *
   * @param gameNumber - The `game_number` of the game on the screen, or of the table in its lobby, or `undefined` for the
   *   newest game.
   * @param send - Calls the order's method before it returns. A method called later names the newest game.
   * @returns What `send` returns.
   */
  orderIn<T>(gameNumber: number | undefined, send: () => T): T {
    const before = this.chosenGame;
    this.chosenGame = gameNumber;
    try {
      return send();
    } finally {
      this.chosenGame = before;
    }
  }

  /**
   * The part of an order that names the game it's for, or nothing before the client has heard of the game. The server refuses
   * an order that names none.
   */
  private orderFor(tableId: string): { game_number?: number } {
    const number = this.chosenGame ?? this.gameNumbers.get(tableId);
    return number === undefined ? {} : { game_number: number };
  }

  /**
   * Records the table or the game state in a response. A response is a table or a game state, has one as `game`, or has the
   * result of a command as `result`, with the state in that.
   */
  private noteResponse(value: unknown): void {
    if (typeof value !== 'object' || value === null) return;
    if ('id' in value && 'phase' in value) this.noteTable(value as TableDetail);
    const { game, result } = value as { game?: unknown; result?: { game?: unknown } | null };
    for (const state of [value, game, result?.game]) {
      if (typeof state !== 'object' || state === null || !('table_id' in state) || !('game_number' in state))
        continue;
      this.noteGame(state as Pick<GameState, 'table_id' | 'game_number'>);
    }
  }

  /**
   * Sends a request and parses the JSON response.
   *
   * @param method - The HTTP method.
   * @param path - The path under the server's origin, starting with `/api`.
   * @param options - The body, the query parameters, and whether the response has no body.
   * @returns The parsed body, or `null` for a 204 response.
   * @throws BxvttProblemError when the server answers with an error status.
   */
  async request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    const url = new URL(this.baseUrl + path, this.baseUrl === '' ? pageLocation()?.href : undefined);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const headers: Record<string, string> = {
      Accept: 'application/json',
      [PROTOCOL_HEADER]: String(PROTOCOL_VERSION),
      ...options.headers,
    };
    const token = options.token ?? this.token;
    if (token !== null) headers.Authorization = `Bearer ${token}`;
    let body: string | undefined;
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.body);
    }
    const response = await this.fetchImpl(url, {
      method,
      headers,
      body,
      ...(options.revalidate === true ? { cache: 'no-cache' as const } : {}),
    });
    if (response.status === 204) return null as T;
    const text = await response.text();
    const parsed = parseJson(text);
    if (!response.ok) {
      const error = new BxvttProblemError(toProblem(parsed.ok ? parsed.value : undefined, response.status));
      this.onProblem?.(error, token);
      throw error;
    }
    if (!parsed.ok) {
      throw new BxvttProblemError({
        type: 'about:blank',
        title: 'Invalid response',
        status: response.status,
        code: 'invalid_response',
        detail: 'The server returned an unreadable response. Reload the page or check the server address.',
      });
    }
    this.noteResponse(parsed.value);
    return parsed.value as T;
  }

  // Health and users.

  /** Reads the server's status and bxapi's. Needs no token. */
  health(): Promise<Health> {
    return this.request('GET', '/api/health');
  }

  /**
   * Creates a user and stores the new token in this client.
   *
   * @param name - The display name. Leave it out for a person who plays alone and chooses a name later.
   */
  async createUser(name?: string): Promise<CreateUserResponse> {
    const result = await this.request<CreateUserResponse>('POST', '/api/users', { body: { name } });
    this.token = result.token;
    return result;
  }

  /** Reads the user the token belongs to. */
  me(): Promise<User> {
    return this.request('GET', '/api/users/me');
  }

  /**
   * Changes the user's display name or color.
   *
   * @param body - The new name, color, or both.
   */
  updateMe(body: UpdateUserRequest): Promise<User> {
    return this.request('PATCH', '/api/users/me', { body });
  }

  /**
   * Deletes the user. The user leaves every table as {@link BxvttClient.leaveTable} would, which deletes a table
   * they are the last member of, and their characters are deleted. What they wrote in a table's feed stays, under
   * a new, unassigned user ID. The user's tokens and return links stop working, and the client forgets it.
   *
   * @throws BxvttProblemError `last_referee` when the user is the only referee of a table with other members.
   *   Nothing changes then.
   */
  async deleteMe(): Promise<void> {
    await this.request('DELETE', '/api/users/me');
    this.token = null;
  }

  /**
   * Signs this browser out: the server stops accepting the token, and the client forgets it at once, before the
   * server answers. The user, their tables and characters, and their other browsers' sign-ins stay. To sign in again, the
   * user needs a return link or a referee's approval of a rejoin request. Does nothing when the client has no token.
   */
  async signOut(): Promise<void> {
    const token = this.token;
    if (token === null) return;
    this.token = null;
    await this.request('POST', '/api/users/me/sign-out', { token });
  }

  /**
   * Signs the user out of every other browser: the server stops accepting those browsers' tokens and closes their
   * connections. This client stays signed in. Return links keep working, so after a link leaked, call
   * {@link BxvttClient.revokeReturnLinks} instead. Otherwise whoever has the link can sign in again.
   */
  async signOutOthers(): Promise<void> {
    await this.request('POST', '/api/users/me/sign-out-others');
  }

  // Return links.

  /**
   * Makes a return link, which signs the user in from another browser. The server shows the secret only here. A user has
   * at most 10 links, and making another ends the oldest. Anyone who has the link can sign in as the user.
   *
   * ```ts
   * const { secret } = await client.createReturnLink();
   * const link = returnLink(location.origin, secret);
   * ```
   */
  createReturnLink(): Promise<ReturnLink> {
    return this.request('POST', '/api/users/me/return-links');
  }

  /** Ends every return link of the user. The browsers where the user is signed in stay signed in. */
  async turnOffReturnLinks(): Promise<void> {
    await this.request('DELETE', '/api/users/me/return-links');
  }

  /**
   * Ends every return link of the user and signs them out of every other browser, for a link that leaked. Whoever has the link
   * gets no moment between the two. This client stays signed in.
   *
   * @returns `signed_out`, how many browsers the server signed out.
   */
  revokeReturnLinks(): Promise<RevokeReturnLinksResponse> {
    return this.request('POST', '/api/users/me/return-links/revoke');
  }

  /**
   * Reads whose return link a secret is, so a page can name the person before it signs them in. Needs no token.
   *
   * @param secret - The link's secret, from `readPastedLink` or the part of the address after `#`.
   * @throws BxvttProblemError `return_link_invalid` for a link that doesn't work, `rate_limited` after too many links
   *   that don't work.
   */
  lookupReturnLink(secret: string): Promise<User> {
    return this.request('POST', '/api/return-links/lookup', { body: { secret } });
  }

  /**
   * Signs in as the user whose return link it is, and stores the new token in this client. The user's other browsers stay
   * signed in, up to 20 browsers in all: past that, the browser unused longest is signed out. Needs no token, and replaces the one this
   * client has.
   *
   * @param secret - The link's secret, from `readPastedLink` or the part of the address after `#`.
   * @throws BxvttProblemError `return_link_invalid` for a link that doesn't work, `rate_limited` after too many links
   *   that don't work, or too many sign-ins of the user.
   */
  async signInWithReturnLink(secret: string): Promise<CreateUserResponse> {
    const result = await this.request<CreateUserResponse>('POST', '/api/return-links/sign-in', {
      body: { secret },
    });
    this.token = result.token;
    return result;
  }

  /**
   * Reads the user's default settings for the tables they create, as the settings a new table would start with, or
   * `null` for none.
   */
  getTableDefaults(): Promise<TableDefaultsResponse> {
    return this.request('GET', '/api/users/me/table-defaults');
  }

  /**
   * Stores the user's default settings. Each table the user creates from then on starts with them, without a
   * caller. It changes no table that exists.
   *
   * @param body - The settings, such as `settingsFileOf(table.settings)`.
   */
  setTableDefaults(body: TableSettingsFile): Promise<TableDefaultsResponse> {
    return this.request('PUT', '/api/users/me/table-defaults', { body });
  }

  /** Clears the user's default settings, so new tables start with the built-in settings. */
  async clearTableDefaults(): Promise<void> {
    await this.request('DELETE', '/api/users/me/table-defaults');
  }

  // Tables.

  /** Lists the user's tables, and in `moved` the places in games that a friend moved to another profile. */
  listTables(): Promise<TableList> {
    return this.request('GET', '/api/tables');
  }

  /**
   * Creates a table with the user as its referee, or a game with no referee.
   *
   * @param body - The name, or the kind `no_referee` and the adventure, and the host key when the server needs one.
   */
  createTable(body: CreateTableRequest): Promise<RefereeTableDetail> {
    return this.request('POST', '/api/tables', { body });
  }

  /**
   * Starts again after a game with no referee finished: makes a new game of the same adventure and rules, with the same
   * people in it and an empty party. When someone did so already, it answers with that game.
   *
   * @param tableId - The finished game's table ID.
   * @param body - The host key, when the server needs one.
   * @returns The new game, which nobody has started.
   * @throws BxvttProblemError `game_active` or `no_game` for a game that isn't finished, and `host_key_required`.
   */
  startAgain(tableId: string, body: StartAgainRequest = {}): Promise<TableDetail> {
    return this.request('POST', `/api/tables/${enc(tableId)}/again`, { body });
  }

  /**
   * Reads a table. The response holds `invite_code` for a referee of the table, and for every member of a
   * game with no referee.
   *
   * @param tableId - The table ID.
   * @param query - Request the adventure list when a member chooses where to go next.
   */
  getTable(tableId: string, query: TableQuery = {}): Promise<TableDetail> {
    return this.request('GET', `/api/tables/${enc(tableId)}`, { query });
  }

  /**
   * Renames a table or changes its settings. A referee may. In a game with no referee, any member changes the rules
   * before the game starts, and nobody changes anything else. Turning `auto_resolve` on can resolve a round, so that request
   * names a game, as an order does.
   *
   * @param tableId - The table ID.
   * @param body - The new name, settings, or both.
   */
  updateTable(tableId: string, body: Omit<UpdateTableRequest, 'game_number'>): Promise<TableDetail> {
    const order =
      body.settings?.auto_resolve === true || body.settings?.ruleset !== undefined
        ? this.orderFor(tableId)
        : {};
    return this.request('PATCH', `/api/tables/${enc(tableId)}`, { body: { ...body, ...order } });
  }

  /**
   * Deletes a table and its games. A referee may, or the person who started a game with no referee.
   *
   * @param tableId - The table ID.
   */
  async deleteTable(tableId: string): Promise<void> {
    await this.request('DELETE', `/api/tables/${enc(tableId)}`);
  }

  /**
   * Replaces the invite code, so the old one stops working. A referee may, or any member of a game
   * with no referee.
   *
   * @param tableId - The table ID.
   */
  regenerateInviteCode(tableId: string): Promise<RefereeTableDetail> {
    return this.request('POST', `/api/tables/${enc(tableId)}/invite-code`);
  }

  /**
   * Joins a table as a player. For a game with no referee where the user's place moved to another profile, it takes the place
   * back, as {@link BxvttClient.takePlaceBack} does.
   *
   * @param inviteCode - The table's invite code.
   */
  joinTable(inviteCode: string): Promise<TableDetail> {
    return this.request('POST', '/api/join', { body: { invite_code: inviteCode } });
  }

  /**
   * Leaves a table.
   *
   * @param tableId - The table ID.
   */
  async leaveTable(tableId: string): Promise<void> {
    await this.request('POST', `/api/tables/${enc(tableId)}/leave`);
  }

  /**
   * Steps away from a game with no referee, so the others may give the orders of the user's characters, or comes back.
   *
   * @param tableId - The table ID.
   * @param away - `true` to step away, and `false` to come back.
   */
  setAway(tableId: string, away: boolean): Promise<Presence> {
    return this.request('PUT', `/api/tables/${enc(tableId)}/away`, { body: { away } });
  }

  /**
   * Changes a member's role. Referee only.
   *
   * @param tableId - The table ID.
   * @param userId - The member's user ID.
   * @param role - The new role.
   */
  setMemberRole(tableId: string, userId: string, role: Role): Promise<TableDetail> {
    return this.request('PATCH', `/api/tables/${enc(tableId)}/members/${enc(userId)}`, { body: { role } });
  }

  /**
   * Removes a member from a table. A referee may, or the person who started a game with no referee, where the member's
   * characters stay in the party with no player.
   *
   * @param tableId - The table ID.
   * @param userId - The member's user ID.
   */
  removeMember(tableId: string, userId: string): Promise<TableDetail> {
    return this.request('DELETE', `/api/tables/${enc(tableId)}/members/${enc(userId)}`);
  }

  // Rejoining a table.

  /**
   * Reads what a visitor needs to ask to rejoin a table: its name and its offline members. For a game with no referee,
   * `game` also has what the invite page shows. Needs no token. Counts as an invite code attempt.
   *
   * ```ts
   * const { table_name, members } = await client.lookupRejoin(inviteCode);
   * ```
   *
   * @param inviteCode - The table's invite code.
   * @throws BxvttProblemError `invite_invalid` for a wrong code, `rate_limited` after too many attempts.
   */
  lookupRejoin(inviteCode: string): Promise<RejoinLookup> {
    return this.request('POST', '/api/rejoin/lookup', { body: { invite_code: inviteCode } });
  }

  /**
   * Asks to rejoin a table as one of its offline members. Needs no token. The table's referees hear about it, and
   * one of them approves or declines. Keep the ticket's `secret` and poll {@link BxvttClient.rejoinStatus}.
   *
   * In a game with no referee, every other member hears about it and any of them answers. The visitor asks with the profile
   * this client is signed in to. Without one, the server makes a profile, and this client stores its token.
   *
   * ```ts
   * const ticket = await client.requestRejoin(inviteCode, member.user_id);
   * ```
   *
   * @param inviteCode - The table's invite code.
   * @param userId - The member to rejoin as, from {@link BxvttClient.lookupRejoin}.
   * @throws BxvttProblemError `rejoin_member_online`, `rejoin_pending`, `rejoin_no_approver`, `invite_invalid`,
   *   `not_found` for a user who isn't a member, or `rate_limited`.
   */
  async requestRejoin(inviteCode: string, userId: string): Promise<RejoinTicket> {
    const ticket = await this.request<RejoinTicket>('POST', '/api/rejoin', {
      body: { invite_code: inviteCode, user_id: userId },
    });
    if (ticket.token !== undefined) this.token = ticket.token;
    return ticket;
  }

  /**
   * Reads where a rejoin request stands. Needs no token. Call it every few seconds while the status is `pending`
   * or `approved`: a request that goes 20 seconds without a poll counts as abandoned and ends as `cancelled`. The
   * `approved` answer is the claim: it carries the member's new token once, and only then does the member's old
   * token stop working. This client stores the new token, so its next requests act as that member. In a game with no referee
   * the answer has no token, because the member's place is on the visitor's own profile now.
   *
   * ```ts
   * const status = await client.rejoinStatus(ticket.request_id, ticket.secret);
   * if (status.status === 'approved') saveToken(status.token);
   * ```
   *
   * @param requestId - The ticket's `request_id`.
   * @param secret - The ticket's `secret`.
   * @throws BxvttProblemError `not_found` for an unknown request or a wrong secret.
   */
  async rejoinStatus(requestId: string, secret: string): Promise<RejoinStatus> {
    const status = await this.request<RejoinStatus>('POST', `/api/rejoin/${enc(requestId)}/status`, {
      body: { secret },
    });
    if (status.token !== null) this.token = status.token;
    return status;
  }

  /**
   * Ends a rejoin request: the visitor stopped waiting. The referees' list drops it at once. Needs no token, and
   * ending a request that already ended does nothing. When the page is closing, send the same body with
   * `navigator.sendBeacon(url, JSON.stringify({ secret }))`, which the server accepts as `text/plain` on this
   * route alone.
   *
   * ```ts
   * await client.cancelRejoin(ticket.request_id, ticket.secret);
   * addEventListener('pagehide', () =>
   *   navigator.sendBeacon(`/api/rejoin/${ticket.request_id}/cancel`, JSON.stringify({ secret: ticket.secret })),
   * );
   * ```
   *
   * @param requestId - The ticket's `request_id`.
   * @param secret - The ticket's `secret`.
   * @throws BxvttProblemError `not_found` for an unknown request or a wrong secret.
   */
  async cancelRejoin(requestId: string, secret: string): Promise<void> {
    await this.request('POST', `/api/rejoin/${enc(requestId)}/cancel`, { body: { secret } });
  }

  /**
   * Lists the table's pending rejoin requests. For a referee, and any member of a game with no referee. The `rejoin_requests` WebSocket message carries the
   * same list after each change.
   *
   * @param tableId - The table ID.
   */
  listRejoinRequests(tableId: string): Promise<RejoinRequestList> {
    return this.request('GET', `/api/tables/${enc(tableId)}/rejoin-requests`);
  }

  /**
   * Approves a rejoin request: the member gets a new token, which the visitor receives, and the member's
   * other tokens stop working. Referee only, and never for a request to rejoin as yourself. In a game with no referee any other
   * member may, and the member's place in the game moves to the visitor's profile at once.
   *
   * @param tableId - The table ID.
   * @param requestId - The request ID.
   * @throws BxvttProblemError `rejoin_not_pending`, `rejoin_member_online`, `forbidden`, or `referee_required`.
   */
  approveRejoin(tableId: string, requestId: string): Promise<RejoinRequestList> {
    return this.request('POST', `/api/tables/${enc(tableId)}/rejoin-requests/${enc(requestId)}/approve`);
  }

  /**
   * Declines a rejoin request. For a referee, and any other member of a game with no referee.
   *
   * @param tableId - The table ID.
   * @param requestId - The request ID.
   * @throws BxvttProblemError `rejoin_not_pending`, `forbidden`, or `referee_required`.
   */
  declineRejoin(tableId: string, requestId: string): Promise<RejoinRequestList> {
    return this.request('POST', `/api/tables/${enc(tableId)}/rejoin-requests/${enc(requestId)}/decline`);
  }

  /**
   * Takes the user's place in a game with no referee back from the profile that a friend moved it to. Nobody approves it. The
   * other profile leaves the game, and everything that moved comes back. {@link BxvttClient.listTables} lists such places.
   *
   * ```ts
   * const { moved = [] } = await client.listTables();
   * for (const place of moved) await client.takePlaceBack(place.table_id);
   * ```
   *
   * @param tableId - The table ID.
   * @throws BxvttProblemError `not_found` when no place of the user's in the game moved.
   */
  takePlaceBack(tableId: string): Promise<TableDetail> {
    return this.request('POST', `/api/tables/${enc(tableId)}/moved-place/take-back`);
  }

  /**
   * Says that the browser which has the user's place in a game with no referee is the user's own. The place stays there, and
   * {@link BxvttClient.listTables} stops listing it.
   *
   * @param tableId - The table ID.
   * @throws BxvttProblemError `not_found` when no place of the user's in the game moved.
   */
  async acceptMovedPlace(tableId: string): Promise<void> {
    await this.request('POST', `/api/tables/${enc(tableId)}/moved-place/accept`);
  }

  // Characters.

  /**
   * Rolls ability scores for a new character at a table, under the table's ruleset. Any member may roll. The roll
   * keeps the table's rules as they are now, in `rules`, and `rerolls_left` says how many more rolls the table's
   * reroll limit allows.
   *
   * ```ts
   * const roll = await client.rollAbilities(tableId);
   * if (roll.rerolls_left === 0) disableRollAgain();
   * ```
   *
   * @param tableId - The table ID.
   * @param body - An optional seed, when the server allows one.
   * @throws BxvttProblemError `ability_rerolls_used` when the user has as many open rolls at the table as the
   *   reroll limit allows, with the newest one's `roll_id`, `not_found` for a table the user isn't a member of, and `forbidden` for a seed on a
   *   server that doesn't allow one.
   */
  rollAbilities(tableId: string, body: AbilityRollRequest = {}): Promise<AbilityRoll> {
    return this.request('POST', `/api/tables/${enc(tableId)}/ability-rolls`, { body });
  }

  /**
   * Reads the user's newest open ability roll at a table: the roll a character can be made from. A wizard that lost
   * its draft uses it to get back to the roll.
   *
   * @param tableId - The table ID.
   * @returns The roll, or `null` when the user has no open roll at the table.
   * @throws BxvttProblemError `not_found` when the user isn't a member of the table.
   */
  getCurrentAbilityRoll(tableId: string): Promise<AbilityRoll | null> {
    return this.request('GET', `/api/tables/${enc(tableId)}/ability-rolls/current`);
  }

  /**
   * Reads one of the user's ability rolls, with its table, its recorded rules, and the rerolls left at its table.
   *
   * @param rollId - The roll ID.
   * @throws BxvttProblemError `not_found` for a roll the user doesn't have, a roll from a table the user left, and
   *   a roll from before rolls belonged to tables.
   */
  getAbilityRoll(rollId: string): Promise<AbilityRoll> {
    return this.request('GET', `/api/ability-rolls/${enc(rollId)}`);
  }

  /**
   * Previews a character from a set of choices without a roll, storing nothing.
   *
   * @param body - The character choices, with an optional ruleset and seed.
   */
  previewCharacter(body: CharacterPreviewRequest): Promise<CharacterPreview> {
    return this.request('POST', '/api/characters/preview', { body });
  }

  /**
   * Reads the limits on the ability score trade for one of the user's ability rolls and a class: how far a trade
   * can move each score, and why it stops there. The limits don't depend on the trade, so read them once when the
   * player chooses a class.
   *
   * @param rollId - The ability roll ID, which must be the user's newest open roll at its table.
   * @param query - The class.
   * @throws BxvttProblemError `not_found` for a roll the user doesn't have, `ability_roll_used`,
   *   `ability_roll_superseded`, `ability_roll_locked` for another class than the hit points fixed,
   *   `character_invalid` for a class the scores don't qualify for, and `bxapi_outdated`.
   */
  getAdjustmentLimits(rollId: string, query: AdjustmentLimitsQuery): Promise<AdjustmentLimits> {
    return this.request('GET', `/api/ability-rolls/${enc(rollId)}/adjustment-limits`, { query });
  }

  /**
   * Reads which starting rolls the player has made from one of the user's ability rolls: whether the hit points
   * are rolled, with the class they fixed, whether the gold is rolled, and the rules recorded on the roll. Call it
   * when a character wizard opens, so it never offers a roll the player already made.
   *
   * @param rollId - The ability roll ID.
   * @throws BxvttProblemError `not_found` for a roll the user doesn't have.
   */
  getStartingRolls(rollId: string): Promise<StartingRollsStatus> {
    return this.request('GET', `/api/ability-rolls/${enc(rollId)}/starting-rolls`);
  }

  /**
   * Rolls the hit points of a character made from the user's newest ability roll at a table, under the roll's
   * recorded rules, and fixes the class for that ability roll. Once the hit points are rolled, the same request
   * returns the same dice, with the gold roll when the gold is rolled too, so call it again to show the rolls
   * after a reload.
   *
   * ```ts
   * const rolls = await client.rollHitPoints(roll.id, { class_id: 'fighter' });
   * show(rolls.hit_point_roll.rolls, rolls.hit_point_roll.hit_points);
   * ```
   *
   * @param rollId - The ability roll ID.
   * @param body - The class, and an arcane caster's first spell.
   * @throws BxvttProblemError `ability_roll_superseded` for a roll that isn't the user's newest open roll,
   *   `ability_roll_locked` when the hit points were rolled for another class, `character_invalid` when the class
   *   or the spells break a rule, `ability_roll_used`, `not_found`, and `rate_limited`.
   */
  rollHitPoints(rollId: string, body: StartingRollRequest): Promise<StartingRolls> {
    return this.request('POST', `/api/ability-rolls/${enc(rollId)}/hit-points`, { body });
  }

  /**
   * Rolls the starting gold of a character made from the user's newest ability roll at a table, after its hit
   * points. Repeating the request returns the same dice.
   *
   * @param rollId - The ability roll ID.
   * @param body - The class the hit points were rolled for, and an arcane caster's first spell.
   * @throws BxvttProblemError `hit_points_not_rolled`, `ability_roll_superseded`, `ability_roll_locked`,
   *   `character_invalid`, `ability_roll_used`, `not_found`, and `rate_limited`.
   */
  rollStartingGold(rollId: string, body: StartingRollRequest): Promise<StartingRolls> {
    return this.request('POST', `/api/ability-rolls/${enc(rollId)}/gold`, { body });
  }

  /**
   * Checks a set of choices against the user's newest ability roll at a table and its recorded rules, storing
   * nothing and leaving the roll unused. Use it to check each step of a character wizard. The answer never
   * reveals the hit points or the gold, so a check with purchases or equipped items needs the gold rolled first,
   * and a check after the hit points are rolled needs their class.
   *
   * ```ts
   * const check = await client.checkCharacter({ ...choices, ability_roll_id: roll.id });
   * if (!check.valid) showProblem(check.problem); // bxapi's character_invalid problem
   * ```
   *
   * @param body - The character choices, with `ability_roll_id`.
   * @throws BxvttProblemError `not_found` for a roll the user doesn't have, `ability_roll_used` for a roll that
   *   already made a character, `ability_roll_superseded`, `ability_roll_locked`, `gold_not_rolled`, and
   *   `rate_limited` after too many checks.
   */
  checkCharacter(body: CharacterCheckRequest): Promise<CharacterCheck> {
    return this.request('POST', '/api/characters/check', { body });
  }

  /**
   * Creates and stores a character that the user owns, from the user's newest ability roll at a table, under the
   * rules recorded on the roll. The character records those rules, and the user's other open rolls at the table
   * close.
   *
   * @param body - The character choices, with `ability_roll_id`.
   * @throws BxvttProblemError `ability_roll_superseded` for a roll that isn't the user's newest open roll,
   *   `ability_roll_locked` when the hit points of `ability_roll_id` were rolled for another class,
   *   `gold_not_rolled` for purchases or equipped items from an ability roll whose gold isn't rolled,
   *   `ability_roll_used`, and `character_invalid` when a choice breaks a rule.
   */
  createCharacter(body: CharacterRequest): Promise<StoredCharacter> {
    return this.request('POST', '/api/characters', { body });
  }

  /**
   * Lists the starting rulesets a referee picks from: `standard` and `creation_house_rules`, each a whole
   * `Ruleset`. Apply one with `updateTable(tableId, { settings: { ruleset } })`.
   */
  listRulesets(): Promise<StartingRulesetList> {
    return this.request('GET', '/api/rulesets');
  }

  /** Lists the user's characters. */
  listCharacters(): Promise<CharacterList> {
    return this.request('GET', '/api/characters');
  }

  /**
   * Reads a character the user owns, one on the roster of a table the user referees, or one on the roster of a game with
   * no referee that the user is in.
   *
   * @param characterId - The character ID.
   */
  getCharacter(characterId: string): Promise<StoredCharacter> {
    return this.request('GET', `/api/characters/${enc(characterId)}`);
  }

  /**
   * Deletes one of the user's characters and takes it off every lobby roster.
   *
   * @param characterId - The character ID.
   */
  async deleteCharacter(characterId: string): Promise<void> {
    await this.request('DELETE', `/api/characters/${enc(characterId)}`);
  }

  // Rules, dice, and generators.

  /**
   * Reads a rules catalog page or entry, such as `classes` or `spells/sleep`.
   *
   * @param path - The path under `/api/rules/`.
   * @param query - Query parameters such as `q` or `limit`.
   */
  rules<T = unknown>(path: string, query?: Record<string, string | number | undefined>): Promise<T> {
    return this.request('GET', `/api/rules/${path.replace(/^\//, '')}`, { query, revalidate: true });
  }

  /**
   * Reads the standard wandering monster table that bxapi rolls on for a dungeon level whose own `wandering.table`
   * is `null`. The table is one of the `tables` of `rules('tables/encounters')`, with the same `id`, and it rolls on
   * its `dice`.
   *
   * ```ts
   * const table = await client.getEncounterTable(3);
   * table.rows.map((row) => row.name);
   * ```
   *
   * @param levelNumber - The level's `number`, 1 or more.
   * @throws A `422` problem for a number below 1.
   */
  getEncounterTable(levelNumber: number): Promise<EncounterTable> {
    return this.rules<EncounterTable>('encounter-table', { level_number: levelNumber });
  }

  /**
   * Reads how many levels each `size` of a rolled dungeon has, and the layout of a level, such as its number of rooms.
   *
   * ```ts
   * const { items } = await client.getAdventureSizes();
   * items.map((size) => `${size.size}: ${size.level_count * size.layout.room_count} rooms`);
   * ```
   */
  getAdventureSizes(): Promise<{ items: AdventureSize[] }> {
    return this.rules<{ items: AdventureSize[] }>('adventure-sizes');
  }

  /**
   * Reads every full entry of one rules catalog in one response, such as every monster with its categories, or
   * every equipment item with its weight and damage. Each entry is what `rules('monsters/goblin')` returns.
   *
   * ```ts
   * const { items } = await client.fullCatalog('monsters');
   * const undead = items.filter((monster) => monster.categories.includes('undead'));
   * ```
   *
   * @param catalog - `classes`, `equipment`, `monsters`, `spells`, or `magic-items`.
   */
  fullCatalog<C extends FullCatalogName>(catalog: C): Promise<FullCatalog<C>> {
    return this.request('GET', `/api/catalogs/${catalog}`, { revalidate: true });
  }

  /**
   * Rolls dice through bxapi without posting to the feed.
   *
   * @param body - The expression, and optionally `times` and `seed`.
   */
  rollDice(body: DiceRollRequest): Promise<DiceRollResponse> {
    return this.request('POST', '/api/dice/roll', { body });
  }

  /**
   * Runs one of bxapi's generators. Referee only.
   *
   * @param tableId - The table ID.
   * @param kind - The generator.
   * @param body - The generator's request body.
   */
  generate<T = unknown>(tableId: string, kind: GeneratorKind, body: Record<string, unknown>): Promise<T> {
    return this.request('POST', `/api/tables/${enc(tableId)}/generate/${kind}`, { body });
  }

  // Adventures.

  /**
   * Lists the adventures a table can play. During a game, find the one being played by `GameState.adventure_id`, or by
   * an empty `id` when that is `null`. Its dungeons are the ones that the party can know of. Never find it by its title,
   * because two adventures can share one.
   *
   * @param tableId - The table ID.
   */
  listAdventures(tableId: string): Promise<AdventureList> {
    return this.request('GET', `/api/tables/${enc(tableId)}/adventures`);
  }

  /**
   * Checks an adventure document without storing it. Referee only.
   *
   * @param tableId - The table ID.
   * @param document - The adventure document.
   * @param hostKey - The host key, when the server needs one.
   * @throws BxvttProblemError `host_key_required` for a missing or wrong key.
   */
  validateAdventure(
    tableId: string,
    document: AdventureDocument,
    hostKey?: string,
  ): Promise<AdventureValidation> {
    return this.request('POST', `/api/tables/${enc(tableId)}/adventures/validate`, {
      body: document,
      headers: hostKeyHeader(hostKey),
    });
  }

  /**
   * Uploads an adventure document for the table. Referee only.
   *
   * @param tableId - The table ID.
   * @param document - The adventure document.
   * @param hostKey - The host key, when the server needs one.
   * @throws BxvttProblemError `host_key_required` for a missing or wrong key.
   */
  uploadAdventure(tableId: string, document: AdventureDocument, hostKey?: string): Promise<AdventureListing> {
    return this.request('POST', `/api/tables/${enc(tableId)}/adventures`, {
      body: document,
      headers: hostKeyHeader(hostKey),
    });
  }

  /**
   * Rolls a dungeon with the game service's generator. Referee only. With `unread: false` the answer is the dungeon
   * to read, and nothing is stored until {@link BxvttClient.addRolledDungeon}. With `unread: true` the server adds
   * it to the table at once and answers its listing alone.
   *
   * @param tableId - The table ID.
   * @param body - The name (empty to name it after its setting), town, size, top level, setting, and `unread`.
   */
  rollDungeon(tableId: string, body: RollDungeonRequest & { unread: true }): Promise<AdventureListing>;
  rollDungeon(tableId: string, body: RollDungeonRequest & { unread?: false }): Promise<RolledDungeon>;
  rollDungeon(tableId: string, body: RollDungeonRequest): Promise<AdventureListing | RolledDungeon> {
    return this.request('POST', `/api/tables/${enc(tableId)}/adventures/roll`, { body });
  }

  /**
   * Adds a dungeon that {@link BxvttClient.rollDungeon} returned to the table. Referee only.
   *
   * @param tableId - The table ID.
   * @param rolled - The dungeon, as the roll returned it.
   * @param hostKey - The host key, which a server that has one needs only for a dungeon whose seal it doesn't accept.
   * @throws BxvttProblemError `host_key_required` for a missing or wrong key.
   */
  addRolledDungeon(tableId: string, rolled: RolledDungeon, hostKey?: string): Promise<AdventureListing> {
    return this.request('POST', `/api/tables/${enc(tableId)}/adventures/rolled`, {
      body: rolled,
      headers: hostKeyHeader(hostKey),
    });
  }

  /**
   * Reads a rolled dungeon's document and stocking. Referee only. An unread dungeon answers `adventure_unread`.
   *
   * @param tableId - The table ID.
   * @param adventureId - The adventure's `id` from the list.
   */
  getStocking(tableId: string, adventureId: string): Promise<RolledDungeon> {
    return this.request('GET', `/api/tables/${enc(tableId)}/adventures/${enc(adventureId)}/stocking`);
  }

  /**
   * Reads an adventure's document before a game starts, for the adventure module: the adventure as osrlib reads
   * it, with no envelope. Referee only. For a built-in or uploaded adventure, or a sample that a table has played,
   * it's bxapi's parsed adventure, with every default filled in. For a sample that no table has played, it's the
   * sample file's `payload`. That can leave out any field that has a default, although the type lists it as
   * present: the fields that bxapi 0.12.0 and 0.13.0 added, such as `referee_sections`, `roster`, a level's `name`,
   * a room's `referee_notes`, and a wandering table's `dice`, so read each one with osrlib's default (`""`, `[]`,
   * and `"1d20"`). A rolled dungeon answers `not_found`: read it with {@link BxvttClient.getStocking}.
   *
   * @param tableId - The table ID.
   * @param adventureId - The adventure's `id` from the list.
   */
  getAdventureBook(tableId: string, adventureId: string): Promise<Adventure> {
    return this.request('GET', `/api/tables/${enc(tableId)}/adventures/${enc(adventureId)}/document`);
  }

  /**
   * Reads a rolled dungeon's stocking, which ends its being unread for every referee. Referee only.
   *
   * @param tableId - The table ID.
   * @param adventureId - The adventure's `id` from the list.
   */
  readStocking(tableId: string, adventureId: string): Promise<RolledDungeon> {
    return this.request('POST', `/api/tables/${enc(tableId)}/adventures/${enc(adventureId)}/read`);
  }

  /**
   * Deletes an adventure the table uploaded. Referee only.
   *
   * @param tableId - The table ID.
   * @param adventureId - The adventure's `id` from the list.
   */
  async deleteAdventure(tableId: string, adventureId: string): Promise<void> {
    await this.request('DELETE', `/api/tables/${enc(tableId)}/adventures/${enc(adventureId)}`);
  }

  // A person's own adventures.

  /**
   * Lists the adventures that the user can start a game with no referee from: their own, newest first, and then the
   * server's. Without a token, only the server's. No adventure in the list has its licence.
   */
  listPlayableAdventures(): Promise<PlayableAdventureList> {
    return this.request('GET', '/api/adventures');
  }

  /**
   * Reads one adventure from {@link BxvttClient.listPlayableAdventures}, with its licence.
   *
   * @param adventureId - The adventure's `id` from the list.
   */
  getPlayableAdventure(adventureId: string): Promise<PlayableAdventure> {
    return this.request('GET', `/api/adventures/${enc(adventureId)}`);
  }

  /**
   * Adds an adventure from a file to the user's own. The same file again answers `added: false` with the adventure the
   * user already has. A refused file throws `content_invalid` with `reason` and `problem_count`, and never says where
   * the problems are.
   *
   * @param document - The parsed file, whatever it holds.
   * @param hostKey - The host key, when the server needs one.
   * @throws BxvttProblemError `host_key_required` for a missing or wrong key.
   */
  addPlayableAdventure(document: unknown, hostKey?: string): Promise<AddedAdventure> {
    return this.request('POST', '/api/adventures', { body: document, headers: hostKeyHeader(hostKey) });
  }

  /**
   * Rolls a dungeon with the game service's generator and adds it to the user's own adventures. Nobody receives the
   * dungeon's document or its stocking.
   *
   * @param body - The name (empty to name it after its setting), town, size, top level, and setting.
   * @param hostKey - The host key, when the server needs one.
   * @throws BxvttProblemError `host_key_required` for a missing or wrong key.
   */
  rollPlayableAdventure(body: RollPlayableRequest, hostKey?: string): Promise<PlayableAdventure> {
    return this.request('POST', '/api/adventures/roll', { body, headers: hostKeyHeader(hostKey) });
  }

  /**
   * Removes one of the user's own adventures. Games already created from it go on.
   *
   * @param adventureId - The adventure's `id` from the list.
   */
  async removePlayableAdventure(adventureId: string): Promise<void> {
    await this.request('DELETE', `/api/adventures/${enc(adventureId)}`);
  }

  // Roster.

  /**
   * Puts one of the user's characters on the roster.
   *
   * @param tableId - The table ID.
   * @param characterId - The character ID.
   */
  addToRoster(tableId: string, characterId: string): Promise<TableDetail> {
    return this.request('POST', `/api/tables/${enc(tableId)}/roster`, {
      body: { character_id: characterId },
    });
  }

  /**
   * Takes a character off the roster. Its owner or a referee may, or any member of a game with no referee when the owner
   * has left.
   *
   * @param tableId - The table ID.
   * @param entryId - The roster entry ID.
   */
  removeFromRoster(tableId: string, entryId: string): Promise<TableDetail> {
    return this.request('DELETE', `/api/tables/${enc(tableId)}/roster/${enc(entryId)}`);
  }

  /**
   * Sets the roster's marching order. A referee may, or any member of a game with no referee before it starts.
   *
   * @param tableId - The table ID.
   * @param entryIds - Every roster entry ID, front first.
   */
  reorderRoster(tableId: string, entryIds: string[]): Promise<TableDetail> {
    return this.request('PUT', `/api/tables/${enc(tableId)}/roster`, { body: { entry_ids: entryIds } });
  }

  /**
   * Gives a character on the roster of a game with no referee to another member, or takes one whose player left. It works
   * until the game starts. After that, use {@link BxvttClient.setSeat}.
   *
   * @param tableId - The table ID.
   * @param entryId - The roster entry ID.
   * @param userId - The user who plays the character from now on.
   */
  setRosterPlayer(tableId: string, entryId: string, userId: string): Promise<TableDetail> {
    return this.request('PUT', `/api/tables/${enc(tableId)}/roster/${enc(entryId)}/player`, {
      body: { user_id: userId },
    });
  }

  /**
   * Renames a character on the roster of a game with no referee: the user's own stored character, or a ready-made one that
   * they play. It works until the game starts.
   *
   * @param tableId - The table ID.
   * @param entryId - The roster entry ID.
   * @param name - The new name.
   */
  renameRosterEntry(tableId: string, entryId: string, name: string): Promise<TableDetail> {
    return this.request('PUT', `/api/tables/${enc(tableId)}/roster/${enc(entryId)}/name`, { body: { name } });
  }

  /**
   * Makes ready-made characters for a game with no referee that hasn't started, played by the user. When bxapi
   * can't make them all, the party stays as it was.
   *
   * @param tableId - The table ID.
   * @param body - The size to fill the party to, or how many more to make. With neither, the size is the table's
   *   `ready_made_party.size`.
   */
  rollParty(tableId: string, body: RollPartyRequest = {}): Promise<TableDetail> {
    return this.request('POST', `/api/tables/${enc(tableId)}/roster/roll`, { body });
  }

  /**
   * Replaces ready-made characters of a game with no referee that hasn't started, each with a new one in its place.
   *
   * @param tableId - The table ID.
   * @param body - The roster entry to replace, or nothing for every ready-made character that the user or nobody plays.
   */
  rollPartyAgain(tableId: string, body: RollAgainRequest = {}): Promise<TableDetail> {
    return this.request('POST', `/api/tables/${enc(tableId)}/roster/roll-again`, { body });
  }

  // Game.

  /**
   * Starts a game from the roster. A referee may, or a member with a character on the roster of a game with no referee.
   *
   * @param tableId - The table ID.
   * @param body - The adventure, and an optional name and seed. The game plays by the table's stored ruleset.
   * @throws BxvttProblemError `game_active` while a game is on, and `revision_conflict` when a game has started and ended
   *   since the lobby that the client last heard of.
   */
  startGame(tableId: string, body: Omit<StartGameRequest, 'game_number'>): Promise<GameState> {
    return this.request('POST', `/api/tables/${enc(tableId)}/game`, {
      body: { ...body, ...this.orderFor(tableId) },
    });
  }

  /**
   * Reads the game state for the user's role.
   *
   * @param tableId - The table ID.
   */
  getGame(tableId: string): Promise<GameState> {
    return this.request('GET', `/api/tables/${enc(tableId)}/game`);
  }

  /**
   * Ends the game and returns the table to its lobby. The saves stay. Referee only. Without a {@link TableConnection}, call
   * {@link BxvttClient.getTable} before you start or restore a game from the lobby, because the lobby has a number of its own.
   *
   * @param tableId - The table ID.
   * @throws BxvttProblemError `revision_conflict` when a restored save has taken the game's place.
   */
  async endGame(tableId: string): Promise<void> {
    await this.request('DELETE', `/api/tables/${enc(tableId)}/game`, { query: this.orderFor(tableId) });
  }

  /**
   * Sends a bxapi command through the server's permission check.
   *
   * @param tableId - The table ID.
   * @param command - The command, with `command_type`.
   * @param expectedRevision - The revision of the state the user acted on.
   * @param walk - The walk that the command is a step of, with the same `id` for each of its steps.
   */
  sendCommand(
    tableId: string,
    command: Command,
    expectedRevision?: number,
    walk?: WalkStep,
  ): Promise<CommandResult> {
    return this.request('POST', `/api/tables/${enc(tableId)}/game/commands`, {
      body: { command, expected_revision: expectedRevision, walk, ...this.orderFor(tableId) },
    });
  }

  /**
   * Adds a character to the game in progress at a table with a referee. A referee may add a character from the table's roster or one of their
   * own stored characters. A player may add only their own character, and only in town. A character that isn't on
   * the roster goes on it first, with no offer in the feed. The new member's seat goes to the character's owner. A
   * refusal from the game has `accepted: false`, as for a command.
   *
   * @param tableId - The table ID.
   * @param characterId - The stored character's ID.
   * @param expectedRevision - The revision of the state the caller acted on.
   */
  addGameMember(tableId: string, characterId: string, expectedRevision?: number): Promise<CommandResult> {
    return this.request('POST', `/api/tables/${enc(tableId)}/game/members`, {
      body: { character_id: characterId, expected_revision: expectedRevision, ...this.orderFor(tableId) },
    });
  }

  /**
   * Takes a member out of the party for good at a table with a referee. A referee may remove any member. A player may remove only a member in
   * their own seat, in town, or while exploring when the member is dead. A refusal from the game has
   * `accepted: false`, as for a command.
   *
   * @param tableId - The table ID.
   * @param memberId - The party member who leaves.
   * @param giveTo - The member who takes everything the leaving member carries, or `null` to let it leave the game.
   * @param expectedRevision - The revision of the state the caller acted on.
   */
  removeGameMember(
    tableId: string,
    memberId: string,
    giveTo: string | null,
    expectedRevision?: number,
  ): Promise<CommandResult> {
    return this.request('POST', `/api/tables/${enc(tableId)}/game/members/${enc(memberId)}/remove`, {
      body: { give_to: giveTo, expected_revision: expectedRevision, ...this.orderFor(tableId) },
    });
  }

  /**
   * Reads a page of the session's event log. A referee may pass `visibility: 'referee'`.
   *
   * @param tableId - The table ID.
   * @param query - `after`, `limit`, and `visibility`.
   */
  listEvents(tableId: string, query: EventsQuery = {}): Promise<EventPage> {
    return this.request('GET', `/api/tables/${enc(tableId)}/game/events`, { query });
  }

  /**
   * Reads the dynamic referee state. Referee only.
   *
   * @param tableId - The table ID.
   */
  getRefereeState(tableId: string): Promise<RefereeState> {
    return this.request('GET', `/api/tables/${enc(tableId)}/game/referee`);
  }

  /**
   * Reads the stocking of the current game's adventure, `null` when it isn't a rolled dungeon. Referee only.
   *
   * @param tableId - The table ID.
   */
  getGameStocking(tableId: string): Promise<GameStocking> {
    return this.request('GET', `/api/tables/${enc(tableId)}/game/stocking`);
  }

  /**
   * Reads the full adventure of the current game, with its map and key. Referee only.
   *
   * @param tableId - The table ID.
   */
  getAdventureDocument<T = Record<string, unknown>>(tableId: string): Promise<T> {
    return this.request('GET', `/api/tables/${enc(tableId)}/game/adventure`);
  }

  /**
   * Reads a spell from the current game's own catalog, including a spell the adventure bundles, which
   * {@link BxvttClient.rules} doesn't have. Any member of the table may read it. A spell that the game's player view
   * doesn't name gets 404 `not_found`.
   *
   * @param tableId - The table ID.
   * @param spellId - The spell ID, such as `sleep` or `ember_dart`.
   */
  getSessionSpell(tableId: string, spellId: string): Promise<SpellTemplate> {
    return this.request('GET', `/api/tables/${enc(tableId)}/game/rules/spells/${enc(spellId)}`);
  }

  /**
   * Gives a seat to a member, or empties it. A referee may. In a game with no referee, the user in the seat gives it to
   * another member, and any member takes an empty one for themselves.
   *
   * @param tableId - The table ID.
   * @param memberId - The party member ID, such as `character-0001`.
   * @param userId - The user who takes the seat, or `null`.
   */
  setSeat(tableId: string, memberId: string, userId: string | null): Promise<SeatList> {
    return this.request('PUT', `/api/tables/${enc(tableId)}/game/seats/${enc(memberId)}`, {
      body: { user_id: userId, ...this.orderFor(tableId) },
    });
  }

  // Battle declarations.

  /**
   * Reads the current round's declarations, or `null` outside a battle.
   *
   * @param tableId - The table ID.
   */
  getDeclarations(tableId: string): Promise<DeclarationsState | null> {
    return this.request('GET', `/api/tables/${enc(tableId)}/game/declarations`);
  }

  /**
   * Reads the battle as it stood just before the command that ended it, or `null` when the game's newest command
   * didn't end a battle, or the server no longer holds it, as after a restart.
   *
   * @param tableId - The table ID.
   */
  getBattleEnd(tableId: string): Promise<BattleEnd | null> {
    return this.request('GET', `/api/tables/${enc(tableId)}/game/battle-end`);
  }

  /**
   * Saves a declaration for one member.
   *
   * @param tableId - The table ID.
   * @param memberId - The party member ID.
   * @param declaration - The declaration, without `character_id`.
   * @param round - The `round` of the declarations that the choice was made from. When another round is open, the
   *   server answers `409 revision_conflict` and stores nothing.
   */
  declare(
    tableId: string,
    memberId: string,
    declaration: DeclarationBody | Partial<BattleDeclaration>,
    round?: number,
  ): Promise<DeclarationsState> {
    return this.request('PUT', `/api/tables/${enc(tableId)}/game/declarations/${enc(memberId)}`, {
      body: { declaration, ...(round === undefined ? {} : { round }), ...this.orderFor(tableId) },
    });
  }

  /**
   * Clears one member's declaration.
   *
   * @param tableId - The table ID.
   * @param memberId - The party member ID.
   */
  clearDeclaration(tableId: string, memberId: string): Promise<DeclarationsState> {
    return this.request('DELETE', `/api/tables/${enc(tableId)}/game/declarations/${enc(memberId)}`, {
      query: this.orderFor(tableId),
    });
  }

  /**
   * Asks bxapi to judge candidate declarations at each of their targets, beside the stored declarations, without
   * storing anything.
   *
   * @param tableId - The table ID.
   * @param candidates - The candidates, each for a declarer the user declares for.
   */
  previewCandidates(
    tableId: string,
    candidates: readonly PreviewCandidate[],
  ): Promise<PreviewCandidatesResult> {
    return this.request('POST', `/api/tables/${enc(tableId)}/game/declarations/preview`, {
      body: { candidates },
    });
  }

  /**
   * Previews one declaration in the whole plan, in place of the member's own, without storing it, and says whether
   * the session would accept it and every saved declaration it accepted before.
   *
   * @param tableId - The table ID.
   * @param memberId - A declarer the user declares for.
   * @param declaration - The declaration.
   */
  checkDeclaration(
    tableId: string,
    memberId: string,
    declaration: DeclarationBody,
  ): Promise<DeclarationCheck> {
    return this.request('POST', `/api/tables/${enc(tableId)}/game/declarations/check`, {
      body: { member_id: memberId, declaration },
    });
  }

  /**
   * Resolves the battle round from the saved declarations.
   *
   * @param tableId - The table ID.
   * @param fillWithHold - Referee only: declare `hold` for each member who hasn't declared.
   */
  resolveRound(tableId: string, fillWithHold = false): Promise<ResolveRoundResult> {
    return this.request('POST', `/api/tables/${enc(tableId)}/game/declarations/resolve`, {
      body: { fill_with_hold: fillWithHold, ...this.orderFor(tableId) },
    });
  }

  /**
   * Declares `hold` in a game with no referee for each member who hasn't declared and whose player is away, or who has no
   * player. The round then resolves if everyone has declared.
   *
   * @param tableId - The table ID.
   * @param round - The round the user acted on, as `DeclarationsState.round` states it.
   */
  holdForAway(tableId: string, round?: number): Promise<DeclarationsState> {
    return this.request('POST', `/api/tables/${enc(tableId)}/game/declarations/hold-for-away`, {
      body: { ...(round === undefined ? {} : { round }), ...this.orderFor(tableId) },
    });
  }

  // Tactical battles.

  /**
   * Reads the tactical battle's state, or `null` outside a tactical battle.
   *
   * @param tableId - The table ID.
   */
  getTactical(tableId: string): Promise<TacticalState | null> {
    return this.request('GET', `/api/tables/${enc(tableId)}/game/tactical`);
  }

  /**
   * Stores what one member declares for the next round, between rounds. `{}` stores that the member declares
   * nothing, which differs from storing no declaration.
   *
   * @param tableId - The table ID.
   * @param memberId - The party member ID.
   * @param declaration - The declaration, without `character_id`.
   * @param expectedRevision - The revision of the state that the player acted on. The server refuses a declaration for
   *   another one with `revision_conflict`.
   */
  declareTactical(
    tableId: string,
    memberId: string,
    declaration: TacticalDeclarationBody,
    expectedRevision?: number,
  ): Promise<TacticalState> {
    return this.request('PUT', `/api/tables/${enc(tableId)}/game/tactical/declarations/${enc(memberId)}`, {
      body: {
        declaration,
        ...(expectedRevision === undefined ? {} : { expected_revision: expectedRevision }),
        ...this.orderFor(tableId),
      },
    });
  }

  /**
   * Clears one member's stored declaration, so the member has decided nothing.
   *
   * @param tableId - The table ID.
   * @param memberId - The party member ID.
   * @param expectedRevision - The revision of the state that the player acted on. The server refuses a clear for another
   *   one with `revision_conflict`.
   */
  clearTacticalDeclaration(
    tableId: string,
    memberId: string,
    expectedRevision?: number,
  ): Promise<TacticalState> {
    return this.request('DELETE', `/api/tables/${enc(tableId)}/game/tactical/declarations/${enc(memberId)}`, {
      query: { expected_revision: expectedRevision, ...this.orderFor(tableId) },
    });
  }

  /**
   * Chooses the guard against a gaze that a member keeps from round to round, in a game with no referee. During a round it
   * counts from the next round on.
   *
   * @param tableId - The table ID.
   * @param memberId - The party member ID.
   * @param guard - The guard, or `null` for none.
   * @param shown - The state that the player chose from. The server refuses a choice from another battle or round with
   *   `revision_conflict`.
   */
  chooseGuard(
    tableId: string,
    memberId: string,
    guard: GazeGuard | null,
    { revision, round }: Pick<TacticalState, 'revision' | 'round'>,
  ): Promise<TacticalState> {
    return this.request('PUT', `/api/tables/${enc(tableId)}/game/tactical/guards/${enc(memberId)}`, {
      body: { guard, revision, round, ...this.orderFor(tableId) },
    });
  }

  /**
   * Opens the next round with the stored declarations. The caller, a referee, or any seated player when
   * `party_control` is `anyone` may open it.
   *
   * @param tableId - The table ID.
   * @param expectedRevision - The revision of the state the user acted on. When the game has moved on, the server
   *   answers `409 revision_conflict` and opens nothing.
   * @param byItself - Whether the browser opens the round with nobody asking. The request then doesn't show that its
   *   sender is here, and a conflict sends no `table_changed` notice.
   */
  openTacticalRound(
    tableId: string,
    expectedRevision?: number,
    byItself = false,
  ): Promise<OpenTacticalRoundResult> {
    return this.request('POST', `/api/tables/${enc(tableId)}/game/tactical/round`, {
      body: {
        ...(expectedRevision === undefined ? {} : { expected_revision: expectedRevision }),
        ...(byItself ? { by_itself: true } : {}),
        ...this.orderFor(tableId),
      },
    });
  }

  /**
   * Asks bxapi which squares an aimed action would cover and which creatures it would take, without sending it.
   *
   * @param tableId - The table ID.
   * @param action - The action, as `take_tactical_action` takes it, with `aim` and `toward`.
   */
  previewTacticalArea(tableId: string, action: TacticalActionBody): Promise<TacticalAreaResult> {
    return this.request('POST', `/api/tables/${enc(tableId)}/game/tactical/area-preview`, {
      body: action,
    });
  }

  // Saves.

  /**
   * Lists the table's saves.
   *
   * @param tableId - The table ID.
   */
  listSaves(tableId: string): Promise<SaveList> {
    return this.request('GET', `/api/tables/${enc(tableId)}/saves`);
  }

  /**
   * Saves the game.
   *
   * @param tableId - The table ID.
   * @param label - An optional label.
   */
  createSave(tableId: string, label?: string): Promise<SaveEntry> {
    return this.request('POST', `/api/tables/${enc(tableId)}/saves`, {
      body: label === undefined ? {} : { label },
    });
  }

  /**
   * Relabels a save.
   *
   * @param tableId - The table ID.
   * @param saveId - The save ID.
   * @param label - The new label, or `null` to remove it.
   */
  renameSave(tableId: string, saveId: string, label: string | null): Promise<SaveEntry> {
    return this.request('PATCH', `/api/tables/${enc(tableId)}/saves/${enc(saveId)}`, { body: { label } });
  }

  /**
   * Deletes a save.
   *
   * @param tableId - The table ID.
   * @param saveId - The save ID.
   */
  async deleteSave(tableId: string, saveId: string): Promise<void> {
    await this.request('DELETE', `/api/tables/${enc(tableId)}/saves/${enc(saveId)}`);
  }

  /**
   * Restores a save into a new session and moves the table to it. Referee only. In a game with no referee, use
   * {@link askToRestore}.
   *
   * @param tableId - The table ID.
   * @param saveId - The save ID.
   */
  restoreSave(tableId: string, saveId: string): Promise<GameState> {
    return this.request('POST', `/api/tables/${enc(tableId)}/saves/${enc(saveId)}/restore`, {
      query: this.orderFor(tableId),
    });
  }

  /**
   * Restores a save of a game with no referee, or asks the others who are here to agree to it.
   *
   * @param tableId - The game's table ID.
   * @param saveId - The save ID.
   * @returns The restored `game`, or the open `question`.
   */
  askToRestore(tableId: string, saveId: string): Promise<RestoreAnswer> {
    return this.request('POST', `/api/tables/${enc(tableId)}/saves/${enc(saveId)}/restore`, {
      query: this.orderFor(tableId),
    });
  }

  /**
   * Answers the open question about restoring a save, or takes it back.
   *
   * @param tableId - The game's table ID.
   * @param questionId - The question's ID.
   * @param answer - `agree` or `refuse`, or `withdraw` from the person who asked.
   */
  answerRestore(
    tableId: string,
    questionId: string,
    answer: AnswerRestoreRequest['answer'],
  ): Promise<RestoreQuestionResponse> {
    return this.request('POST', `/api/tables/${enc(tableId)}/restore-question/${enc(questionId)}/answer`, {
      body: { answer },
    });
  }

  /**
   * Checks what the party would pay for an order in a game with no referee.
   *
   * @param tableId - The game's table ID.
   * @param command - The purchase or use.
   * @param expectedRevision - The revision of the state the user acted on.
   */
  previewPayment(tableId: string, command: Command, expectedRevision?: number): Promise<PaymentPreview> {
    return this.request('POST', `/api/tables/${enc(tableId)}/game/payment/preview`, {
      body: { command, expected_revision: expectedRevision, ...this.orderFor(tableId) },
    });
  }

  /**
   * Asks a friend in a game with no referee to have their character talk or search.
   *
   * @param tableId - The game's table ID.
   * @param command - The order, which names the friend's character.
   * @param expectedRevision - The revision of the state the user acted on.
   * @returns The open question, which takes the place of the user's last one.
   */
  askOrder(tableId: string, command: AskedOrder, expectedRevision?: number): Promise<AskOrderResponse> {
    return this.request('POST', `/api/tables/${enc(tableId)}/order-questions`, {
      body: { command, expected_revision: expectedRevision, ...this.orderFor(tableId) },
    });
  }

  /**
   * Answers a friend's question about an order, or takes back the user's own.
   *
   * @param tableId - The game's table ID.
   * @param questionId - The question's ID.
   * @param answer - `agree` to give the order, `pay` to pay your share, `refuse` for either or `withdraw` if you asked.
   * @returns The result if you agree to talk or search. For a payment the buyer receives it in `order_questions`.
   */
  answerOrder(
    tableId: string,
    questionId: string,
    answer: AnswerOrderRequest['answer'],
  ): Promise<AnswerOrderResponse> {
    return this.request('POST', `/api/tables/${enc(tableId)}/order-questions/${enc(questionId)}/answer`, {
      body: { answer },
    });
  }

  /**
   * Reads bxapi's save document, for export. Referee only.
   *
   * @param tableId - The table ID.
   * @param saveId - The save ID.
   */
  exportSave<T = Record<string, unknown>>(tableId: string, saveId: string): Promise<T> {
    return this.request('GET', `/api/tables/${enc(tableId)}/saves/${enc(saveId)}/document`);
  }

  // Feed.

  /**
   * Reads a page of the feed.
   *
   * @param tableId - The table ID.
   * @param query - `after` to catch up, or `before` to scroll back, and `limit`.
   */
  getFeed(tableId: string, query: FeedQuery = {}): Promise<FeedPage> {
    return this.request('GET', `/api/tables/${enc(tableId)}/feed`, { query });
  }

  /**
   * Posts a chat message, a whisper, or a `/roll` command.
   *
   * @param tableId - The table ID.
   * @param body - The text, and optional recipients or secret flag.
   */
  postFeed(tableId: string, body: PostFeedRequest): Promise<FeedEntry> {
    return this.request('POST', `/api/tables/${enc(tableId)}/feed`, { body });
  }

  // Annotations.

  /**
   * Reads the annotations on one level.
   *
   * @param tableId - The table ID.
   * @param level - The dungeon and level number.
   */
  getAnnotations(tableId: string, level: LevelRef): Promise<LevelAnnotations> {
    return this.request('GET', `/api/tables/${enc(tableId)}/annotations`, { query: level });
  }

  /**
   * Adds a stroke or a pin.
   *
   * @param tableId - The table ID.
   * @param body - The annotation.
   */
  createAnnotation(tableId: string, body: CreateAnnotationRequest): Promise<Annotation> {
    return this.request('POST', `/api/tables/${enc(tableId)}/annotations`, { body });
  }

  /**
   * Erases an annotation. Its author or a referee may.
   *
   * @param tableId - The table ID.
   * @param annotationId - The annotation ID.
   */
  async deleteAnnotation(tableId: string, annotationId: string): Promise<void> {
    await this.request('DELETE', `/api/tables/${enc(tableId)}/annotations/${enc(annotationId)}`);
  }

  /**
   * Erases every annotation on a level. Referee only.
   *
   * @param tableId - The table ID.
   * @param level - The dungeon and level number.
   */
  async clearAnnotations(tableId: string, level: LevelRef): Promise<void> {
    await this.request('POST', `/api/tables/${enc(tableId)}/annotations/clear`, { body: level });
  }

  // Notes.

  /**
   * Reads a notes document.
   *
   * @param tableId - The table ID.
   * @param kind - `party` or `referee`.
   */
  getNotes(tableId: string, kind: NotesKind): Promise<Notes> {
    return this.request('GET', `/api/tables/${enc(tableId)}/notes/${kind}`);
  }

  /**
   * Replaces a notes document.
   *
   * @param tableId - The table ID.
   * @param kind - `party` or `referee`.
   * @param text - The new text.
   * @param version - The version the edit started from.
   */
  updateNotes(tableId: string, kind: NotesKind, text: string, version: number): Promise<Notes> {
    return this.request('PUT', `/api/tables/${enc(tableId)}/notes/${kind}`, { body: { text, version } });
  }
}

/** The page's location in a browser, or `undefined` in Node. */
export function pageLocation(): { href: string; protocol: string; host: string } | undefined {
  return (globalThis as { location?: { href: string; protocol: string; host: string } }).location;
}

/** Encodes one path segment. */
function enc(segment: string): string {
  return encodeURIComponent(segment);
}

/** Parses a response body, empty as `null`, without throwing. */
function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  if (text === '') return { ok: true, value: null };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

/** The problem code for an error status whose body isn't a problem document. */
// 401 isn't here. The server says in a problem document that a sign-in ended, so a bare 401 is from a proxy in front of it,
// and a browser that read it as `unauthorized` would forget a sign-in that still works.
const FALLBACK_CODES: Record<number, ProblemCode> = {
  400: 'bad_request',
  403: 'forbidden',
  404: 'not_found',
  405: 'method_not_allowed',
  413: 'content_too_large',
  415: 'unsupported_media_type',
  429: 'rate_limited',
  502: 'server_unavailable',
  503: 'server_unavailable',
  504: 'server_unavailable',
};

/**
 * Turns an error response body into a problem document, inventing one when the body isn't a problem: for
 * example the HTML page a proxy sends when the bxvtt server is down, which becomes `server_unavailable`.
 */
function toProblem(body: unknown, status: number): Problem {
  if (typeof body === 'object' && body !== null && 'code' in body && typeof body.code === 'string') {
    return body as Problem;
  }
  const code = FALLBACK_CODES[status] ?? (status >= 500 ? 'internal_error' : 'bad_request');
  return {
    type: 'about:blank',
    title: 'Error',
    status,
    code,
    detail:
      code === 'server_unavailable'
        ? `The server isn't responding (HTTP ${status}). It may be starting or restarting.`
        : `The server returned an unexpected error (HTTP ${status}).`,
  };
}
