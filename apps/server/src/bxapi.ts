import type { FastifyBaseLogger } from 'fastify';
import type { PlayableSource, ProblemReason, ValidationIssue } from '@bxvtt/shared/protocol';
import { DiceLimits } from '@bxvtt/shared/protocol';
import { ApiError } from './errors';
import { describeRejectionsText, REJECTION_TEMPLATES } from '@bxvtt/shared/text';
import { BUSY, CHANGED_BEFORE, NOT_OFFERED } from './game-words';
import { KeyedMutex } from './util';

/** Only a visit limit needs a parameter from the referee's answer. */
export function campaignReason(rejections: unknown) {
  if (!Array.isArray(rejections)) return NOT_OFFERED;
  let loggedOnly = false;
  const safe = rejections.flatMap((value: unknown) => {
    if (!value || typeof value !== 'object' || !('code' in value) || typeof value.code !== 'string')
      return [];
    const { code } = value;
    if (
      [
        'session.start.party_fallen',
        'session.hand_off.still_playing',
        'campaign.party.can_carry_on',
        'campaign.ruleset.field_fixed',
        'campaign.run.open',
        'session.hand_off.key_fixed',
        'session.hand_off.key_in_use',
        'session.start.key_in_use',
      ].includes(code)
    ) {
      loggedOnly = true;
      return [];
    }
    if (code === 'campaign.run.mismatch' || code === 'campaign.adventure.unknown') return [];
    if (!Object.hasOwn(REJECTION_TEMPLATES, code)) return [];
    if (
      code === 'campaign.run.limit' &&
      'params' in value &&
      value.params &&
      typeof value.params === 'object' &&
      'limit' in value.params &&
      typeof value.params.limit === 'number'
    )
      return [{ code, params: { limit: value.params.limit } }];
    return code === 'campaign.run.limit' ? [] : [{ code }];
  });
  if (safe.length) return describeRejectionsText(safe);
  return loggedOnly ? '' : NOT_OFFERED;
}

/** A problem document bxapi returned. */
export interface BxapiProblemBody {
  code: string;
  detail: string;
  status: number;
  [member: string]: unknown;
}

/** bxapi answered with an error status. */
export class BxapiProblem extends Error {
  /** The HTTP status. */
  readonly status: number;
  /** The problem document. */
  readonly body: BxapiProblemBody;
  /** The `Retry-After` header in seconds, or `null`. */
  readonly retryAfter: number | null;

  /**
   * @param status - The HTTP status.
   * @param body - The problem document.
   * @param retryAfter - The `Retry-After` header in seconds.
   */
  constructor(status: number, body: BxapiProblemBody, retryAfter: number | null) {
    super(`bxapi ${status} ${body.code}: ${body.detail}`);
    this.name = 'BxapiProblem';
    this.status = status;
    this.body = body;
    this.retryAfter = retryAfter;
  }

  /** The problem code. */
  get code(): string {
    return this.body.code;
  }
}

/**
 * bxvtt couldn't get an answer from bxapi. `maybeApplied` is `true` when the request may have reached bxapi
 * (a timeout or a dropped connection), and `false` when the connection was refused.
 */
export class BxapiUnreachable extends Error {
  /** Whether bxapi may have run the request. */
  readonly maybeApplied: boolean;

  /**
   * @param message - What went wrong.
   * @param maybeApplied - Whether bxapi may have run the request.
   */
  constructor(message: string, maybeApplied: boolean) {
    super(message);
    this.name = 'BxapiUnreachable';
    this.maybeApplied = maybeApplied;
  }
}

/** Options for one bxapi request. */
export interface BxapiRequestOptions {
  body?: unknown;
  /** The serialized body, when the caller must send the same bytes again on a retry. */
  rawBody?: string;
  query?: Record<string, string | number | boolean | undefined>;
  headers?: Record<string, string>;
  idempotencyKey?: string;
  requestId?: string;
}

/** A raw bxapi response, for the proxies that pass headers on. */
export interface BxapiRawResponse {
  status: number;
  headers: Headers;
  body: unknown;
}

/** The bxapi problem codes that describe the user's input, which the server passes to the client unchanged. */
const PASS_THROUGH_CODES = new Set([
  'validation_error',
  'content_invalid',
  'character_invalid',
  'party_invalid',
  'ability_roll_used',
  'version_unsupported',
  'adventure_read_only',
]);

/**
 * The largest body that the client sends while another body is on its way. bxapi can use 1 KB of memory or more for each
 * byte of a body of invalid values, and one person can send a hundred requests at once. Few requests in play are larger.
 */
const SMALL_BODY_BYTES = 4096;

/**
 * A client for bxapi. It's the only code that calls bxapi. It sends the referee key, when one is set, and turns
 * failures into {@link BxapiProblem} and {@link BxapiUnreachable}.
 */
export class BxapiClient {
  /** Sends the bodies larger than {@link SMALL_BODY_BYTES} one at a time, whoever they come from. */
  private readonly largeBodies = new KeyedMutex();

  /**
   * @param baseUrl - bxapi's base URL.
   * @param key - A referee key, or `null` for anonymous mode.
   * @param timeoutMs - How long one request may take.
   * @param log - The logger.
   */
  constructor(
    readonly baseUrl: string,
    private readonly key: string | null,
    private readonly timeoutMs: number,
    private readonly log: FastifyBaseLogger,
  ) {}

  /**
   * Sends a request and returns the raw response, without throwing on an error status.
   *
   * @param method - The HTTP method.
   * @param path - The path, starting with `/v1` or `/health`.
   * @param options - The body, query, and headers.
   * @throws BxapiUnreachable when bxapi doesn't answer.
   */
  async raw(method: string, path: string, options: BxapiRequestOptions = {}): Promise<BxapiRawResponse> {
    const url = new URL(this.baseUrl + path);
    for (const [name, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(name, String(value));
    }
    const headers: Record<string, string> = { Accept: 'application/json', ...options.headers };
    if (this.key !== null) headers.Authorization = `Bearer ${this.key}`;
    if (options.idempotencyKey !== undefined) headers['Idempotency-Key'] = options.idempotencyKey;
    if (options.requestId !== undefined) headers['X-Request-Id'] = options.requestId;
    let body: string | undefined = options.rawBody;
    if (body === undefined && options.body !== undefined) body = JSON.stringify(options.body);
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const send = () => this.send(url, { method, headers, body }, path);
    return body !== undefined && Buffer.byteLength(body) > SMALL_BODY_BYTES
      ? this.largeBodies.run('large', send)
      : send();
  }

  /** Sends a request and reads the whole answer. The time limit starts here, after any wait for other large bodies. */
  private async send(
    url: URL,
    init: { method: string; headers: Record<string, string>; body: string | undefined },
    path: string,
  ): Promise<BxapiRawResponse> {
    let response: Response;
    const started = Date.now();
    try {
      response = await fetch(url, { ...init, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (error) {
      throw toUnreachable(error);
    }
    let parsed: unknown = null;
    try {
      const text = await response.text();
      parsed = text === '' ? null : JSON.parse(text);
    } catch (error) {
      if (response.ok) throw toUnreachable(error);
    }
    this.log.debug(
      { method: init.method, path, status: response.status, ms: Date.now() - started },
      'bxapi request',
    );
    return { status: response.status, headers: response.headers, body: parsed };
  }

  /**
   * Sends a request and returns the parsed body of a 2xx response.
   *
   * @param method - The HTTP method.
   * @param path - The path.
   * @param options - The body, query, and headers.
   * @throws BxapiProblem when bxapi answers with an error status.
   * @throws BxapiUnreachable when bxapi doesn't answer.
   */
  async request<T>(method: string, path: string, options: BxapiRequestOptions = {}): Promise<T> {
    const response = await this.raw(method, path, options);
    if (response.status >= 200 && response.status < 300) return response.body as T;
    throw toProblem(response);
  }

  /**
   * Sends a GET request.
   *
   * @param path - The path.
   * @param query - The query parameters.
   */
  get<T>(path: string, query?: BxapiRequestOptions['query']): Promise<T> {
    return this.request<T>('GET', path, { query });
  }

  /**
   * Sends a POST request with a JSON body.
   *
   * @param path - The path.
   * @param body - The body.
   * @param options - More options.
   */
  post<T>(path: string, body: unknown, options: BxapiRequestOptions = {}): Promise<T> {
    return this.request<T>('POST', path, { ...options, body });
  }
}

/**
 * Whether bxapi has a session but its engine can't load what the session stored, for example after an update. Asking
 * again doesn't help.
 *
 * @param error - What a call about a session threw.
 */
export function isUnreadableSession(error: unknown): boolean {
  return error instanceof BxapiProblem && error.code === 'session_unreadable';
}

/**
 * Whether bxapi answered that it has no session with the ID the request named, so the session is gone for good,
 * for example after bxapi's database was reset. An unreachable bxapi is not this.
 *
 * @param error - The error from a {@link BxapiClient} call.
 */
export function isMissingSession(error: unknown): boolean {
  return error instanceof BxapiProblem && error.code === 'not_found' && error.body.resource === 'session';
}

/** Converts a failed fetch into {@link BxapiUnreachable}. */
function toUnreachable(error: unknown): BxapiUnreachable {
  const cause = error instanceof Error ? (error.cause as { code?: string } | undefined) : undefined;
  const refused = cause?.code === 'ECONNREFUSED' || cause?.code === 'ENOTFOUND';
  const message = error instanceof Error ? error.message : String(error);
  return new BxapiUnreachable(
    refused ? 'bxapi refused the connection.' : `bxapi didn't answer: ${message}`,
    !refused,
  );
}

/** Converts an error response into {@link BxapiProblem}. */
export function toProblem(response: BxapiRawResponse): BxapiProblem {
  const body =
    typeof response.body === 'object' && response.body !== null && 'code' in response.body
      ? (response.body as BxapiProblemBody)
      : { code: 'unknown', detail: `bxapi answered ${response.status}.`, status: response.status };
  const retry = Number(response.headers.get('retry-after'));
  return new BxapiProblem(response.status, body, Number.isFinite(retry) && retry > 0 ? retry : null);
}

/** One entry of a bxapi `validation_error`'s `errors`. */
interface BxapiIssue {
  loc?: unknown[];
  msg?: string;
  type?: string;
  ctx?: unknown;
}

/**
 * Converts one of bxapi's validation errors for the client. It keeps the `type` of an error about dice, and the numbers
 * behind it, so the form can say what's wrong with the dice. The types of other errors stay out.
 */
function toIssue(issue: BxapiIssue): ValidationIssue {
  const converted: ValidationIssue = {
    path: (Array.isArray(issue.loc) ? issue.loc : []).filter(
      (part): part is string | number =>
        part !== 'body' && (typeof part === 'string' || typeof part === 'number'),
    ),
    message: issue.msg ?? '',
  };
  if (issue.type === 'dice_invalid') return { ...converted, type: issue.type };
  const limits = issue.type === 'dice_out_of_range' ? DiceLimits.safeParse(issue.ctx) : null;
  return limits?.success ? { ...converted, type: 'dice_out_of_range', ctx: limits.data } : converted;
}

/**
 * Converts a bxapi failure into the {@link ApiError} that the client receives. Problems about the user's input
 * pass through with their extra members. bxapi being down becomes `bxapi_unavailable`, and a session that stays
 * busy becomes `session_busy`. Anything else becomes `bxapi_error`. A `not_found` passes through only when
 * `passNotFound` is set, because most routes check IDs before they call bxapi.
 *
 * @param error - The error from a {@link BxapiClient} call.
 * @param options - Whether to pass `not_found` through.
 * @returns The error to throw.
 */
export function toApiError(
  error: unknown,
  options: { passNotFound?: boolean; campaign?: boolean } = {},
): unknown {
  if (error instanceof ApiError) return error;
  if (error instanceof BxapiUnreachable) {
    const problem = new ApiError(
      'bxapi_unavailable',
      "The server can't reach the game service. Ask the server host to check that it's running.",
    );
    problem.cause = error;
    return problem;
  }
  if (error instanceof BxapiProblem) {
    const {
      code,
      detail,
      status,
      type: _type,
      title: _title,
      request_id: _requestId,
      ...extras
    } = error.body;
    if (options.campaign) {
      if (code === 'campaign_refused' || code === 'hand_off_refused') {
        return new ApiError(code, campaignReason(extras.rejections));
      }
      if (code === 'campaign_conflict') {
        const reason = extras.reason;
        const known = [
          'state_invalid',
          'key_taken',
          'adventures_full',
          'document_full',
          'no_map',
          'other_map',
          'run_open',
          'already_opened',
          'other_session',
        ];
        return new ApiError(
          code,
          NOT_OFFERED,
          typeof reason === 'string' && known.includes(reason) ? { reason } : {},
        );
      }
      if (code === 'revision_conflict') return new ApiError(code, CHANGED_BEFORE);
      if (code === 'campaign_busy') return new ApiError(code, BUSY.campaign);
      if (code === 'session_in_campaign' || code === 'campaign_unreadable')
        return new ApiError(code, NOT_OFFERED);
    }
    if (PASS_THROUGH_CODES.has(code) || (options.passNotFound === true && code === 'not_found')) {
      if (code === 'validation_error' && Array.isArray(extras.errors)) {
        extras.errors = (extras.errors as BxapiIssue[]).map(toIssue);
      }
      return new ApiError(code as 'validation_error', detail, extras, { status });
    }
    if (code === 'storage_full') {
      // Waiting doesn't free storage, so this isn't a busy bxapi.
      return new ApiError(
        'bxapi_storage_full',
        'Server storage is full, so nobody can play or save. A referee can delete tables and saves, or ask the server host to raise the limit.',
        {
          ...(typeof extras.used_bytes === 'number' ? { used_bytes: extras.used_bytes } : {}),
          ...(typeof extras.max_bytes === 'number' || extras.max_bytes === null
            ? { max_bytes: extras.max_bytes }
            : {}),
        },
      );
    }
    if (code === 'session_busy') {
      // Another request held the session for longer than bxapi waits, and nothing changed.
      return new ApiError('session_busy', BUSY.table);
    }
    if (code === 'rate_limited' || code === 'database_busy') {
      return new ApiError('bxapi_unavailable', 'The server is busy. Wait a moment.');
    }
    return new ApiError(
      'bxapi_error',
      'Something went wrong on the server. Ask the server host to check its log.',
    );
  }
  return error;
}

/** The most characters of bxapi's message that a refused document's problem keeps in `engine_detail`. */
export const ENGINE_DETAIL_MAX_CHARS = 1000;

/**
 * What the server tells a referee when the game service refuses a document, by the kind of document. Each says who
 * fixes the file: the adventure's author, or the server host for a save or an adventure that came with the server.
 */
export const REFUSED_DOCUMENT = {
  /** An adventure file that a referee checks or uploads. */
  adventureFile: "This adventure file isn't valid.",
  /** An adventure file made for a newer version of the game service than the server runs. */
  newerAdventureFile:
    'This adventure file was made for a newer version of the game service. Ask the server host to update it.',
  /** A dungeon that the game rolled for a person who has no table, and then refused. */
  rolledForPerson: "The game rolled a dungeon it can't play.",
  /** A dungeon that a referee rolled and read, which no one wrote as a file. */
  rolledDungeon:
    "The game service can't load this dungeon. Roll another, or ask the server host to update the game service.",
  /** A game that starts from an adventure a referee uploaded. */
  uploadedAdventure:
    "The game service can't load this adventure. Choose another, or ask its author for a copy that works here.",
  /** A game that starts from an adventure that came with the server. */
  serverAdventure:
    "The game service can't load this adventure. Choose another, or ask the server host to update bxvtt.",
  /** A save that a referee restores. */
  save: "The game service can't load this save. Restore another, or ask the server host to update the game service.",
} as const;

/**
 * bxapi's message for a refused document, cut to {@link ENGINE_DETAIL_MAX_CHARS} characters, for the
 * `engine_detail` member of a `content_invalid` problem.
 *
 * @param detail - bxapi's `detail`.
 */
export function engineDetail(detail: string): string {
  return detail.length > ENGINE_DETAIL_MAX_CHARS
    ? `${detail.slice(0, ENGINE_DETAIL_MAX_CHARS - 1)}…`
    : detail;
}

/**
 * Whether bxapi's message for a refused session start is about the characters or the party, and not the adventure.
 * osrlib starts every such message with the kind of document that failed: `character document payload failed
 * validation`, `party document member failed validation`, or `party members need session ids`. A message about the
 * adventure starts `adventure validation failed`, `adventure refers to`, or `adventure bundles`.
 *
 * @param detail - bxapi's `detail`.
 * @param quoted - Whether a message that quotes `'character'` or `'party'` in its first line counts too.
 */
export function pointsAtParty(detail: string, quoted = true): boolean {
  const first = detail.trimStart().split('\n', 1)[0] ?? '';
  return /^(character|party)\b/i.test(first) || (quoted && /'character'|'party'/.test(first));
}

/** Options for {@link toDocumentError} and {@link callBxapiWithDocument}. */
export interface DocumentErrorOptions {
  /** Whether to pass `not_found` through. */
  passNotFound?: boolean;
  /**
   * Whether the sentence applies to bxapi's message. When it returns false, a `content_invalid` converts as
   * {@link toApiError} does, with bxapi's own message. Without it, the sentence applies to every `content_invalid`.
   */
  appliesTo?: (detail: string) => boolean;
  /**
   * Where the adventure of a game with no referee comes from. The refusal then has that game's words and a `reason` in
   * place of the sentence. `null` or absent at a refereed table.
   */
  gameSource?: PlayableSource | null;
}

/** The refusal of a game's adventure in a game with no referee, by where the adventure comes from. */
const REFUSED_GAME: Record<PlayableSource, { reason: ProblemReason; detail: string }> = {
  added: {
    reason: 'adventure_added',
    detail: "This adventure can't be played.",
  },
  rolled: { reason: 'adventure_rolled', detail: "This dungeon can't be played. Roll a new one." },
  included: {
    reason: 'adventure_included',
    detail: "The game service can't load this adventure. Ask the server host to update bxvtt.",
  },
};

/**
 * Converts a bxapi failure on a route that loads a document, such as an adventure or a save. A `content_invalid`
 * from bxapi becomes a `content_invalid` whose `detail` is `sentence` and whose `engine_detail` is bxapi's own
 * message, so the browser never shows the engine's text as the main message. It keeps bxapi's `rejections`, except in a
 * game with no referee. Any other failure converts as
 * {@link toApiError} does.
 *
 * @param error - The error from a {@link BxapiClient} call.
 * @param sentence - What the referee reads, from {@link REFUSED_DOCUMENT}.
 * @param options - Whether to pass `not_found` through, and which messages the sentence applies to.
 */
export function toDocumentError(
  error: unknown,
  sentence: string,
  options: DocumentErrorOptions = {},
): unknown {
  const { appliesTo, gameSource = null, ...rest } = options;
  if (
    error instanceof BxapiProblem &&
    error.code === 'content_invalid' &&
    (appliesTo === undefined || appliesTo(error.body.detail))
  ) {
    if (gameSource !== null) {
      const { reason, detail } = REFUSED_GAME[gameSource];
      return new ApiError('content_invalid', detail, { reason });
    }
    const { rejections } = error.body;
    return new ApiError('content_invalid', sentence, {
      engine_detail: engineDetail(error.body.detail),
      ...(Array.isArray(rejections) ? { rejections } : {}),
    });
  }
  return toApiError(error, rest);
}

/**
 * Runs a bxapi call that loads a document and converts its failures with {@link toDocumentError}.
 *
 * @param fn - The call.
 * @param sentence - What the referee reads when bxapi refuses the document.
 * @param options - Whether to pass `not_found` through, and which messages the sentence applies to.
 */
export async function callBxapiWithDocument<T>(
  fn: () => Promise<T>,
  sentence: string,
  options: DocumentErrorOptions = {},
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    const problem = toDocumentError(error, sentence, options);
    if (problem instanceof ApiError && error instanceof BxapiProblem) problem.cause = error;
    throw problem;
  }
}

/**
 * Runs a bxapi call and converts its failures with {@link toApiError}.
 *
 * @param fn - The call.
 * @param options - Whether to pass `not_found` through.
 */
export async function callBxapi<T>(
  fn: () => Promise<T>,
  options: { passNotFound?: boolean } = {},
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    throw toApiError(error, options);
  }
}
