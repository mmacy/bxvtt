import Fastify, { LogController } from 'fastify';
import type { FastifyError, FastifyInstance, FastifyReply } from 'fastify';
import websocket from '@fastify/websocket';
import { randomBytes } from 'node:crypto';
import { ZodError } from 'zod';
import { LIMITS, SPELL_ID_MAX } from '@bxvtt/shared/protocol';
import { AdventureCatalog, registerAdventureRoutes } from './adventures';
import { registerAnnotationRoutes } from './annotations';
import { Auth } from './auth';
import { ActivityService } from './activities';
import { AdventureChecks } from './adventure-checks';
import { AwayService, registerAwayRoutes } from './away';
import { registerCatalogRoutes } from './catalogs';
import { BxapiJanitor } from './cleanup';
import { BxapiClient } from './bxapi';
import { CharacterStore, registerCharacterRoutes } from './characters';
import type { Config } from './config';
import type { Context } from './context';
import { Database } from './db';
import { ApiError, sendApiError, toValidationIssues } from './errors';
import { FeedStore, registerFeedRoutes } from './feed';
import { registerBattleRoutes } from './game/battle';
import { registerTacticalRoutes } from './game/tactical';
import { registerGameRoutes } from './game/routes';
import { registerOrderQuestionRoutes } from './game/order-questions';
import { registerRestoreRoutes } from './game/restores';
import { registerSaveRoutes } from './game/saves';
import { GameService } from './game/service';
import { CAMPAIGNS_ENABLED } from './campaigns/switch';
import { registerPartyRoutes } from './campaigns/referee';
import { recover, requireIdle } from './campaigns/record';
import { registerCampaignRoutes, TableQuestions } from './campaigns/questions';
import { registerHealthRoute } from './health';
import { Hub } from './hub';
import { registerNotesRoutes } from './notes';
import { wordedFor } from './game-words';
import { assertNoRefereeData, registerRefereeDataCheck, withoutEngineDetail } from './referee-data';
import { PersonalAdventures, registerPersonalAdventureRoutes } from './personal-adventures';
import { ReadyMadeParties, registerReadyMadeRoutes } from './ready-made';
import { Places, registerPlaceRoutes } from './places';
import { registerRejoinRoutes, RejoinService } from './rejoin';
import { registerProtocolCheck } from './protocol-version';
import { registerReturnLinkRoutes, ReturnLinks } from './return-links';
import { registerRulesRoutes, RulesCache } from './rules';
import { registerRulesetRoutes } from './rulesets';
import { SignIns } from './sign-ins';
import { registerTableRoutes, TableStore } from './tables';
import { registerUserRoutes, TableDefaultsStore, UserStore } from './users';
import { RateLimiter, withoutSecrets } from './util';
import { registerSecurityHeaders, registerWebClient, sendIndex, wantsSpaFallback } from './web';
import { registerWebSocket } from './ws';

/** A built server: the Fastify instance and its services. */
export interface Server {
  app: FastifyInstance;
  ctx: Context;
  /** Every route the server registered, such as `GET /api/tables/:tableId`. */
  routes: string[];
}

/** The Fastify error codes that mean the request body was malformed. */
const BAD_BODY_CODES = new Set([
  'FST_ERR_CTP_EMPTY_JSON_BODY',
  'FST_ERR_CTP_INVALID_JSON_BODY',
  'FST_ERR_CTP_INVALID_CONTENT_LENGTH',
]);

/** The deepest nesting of arrays and objects a JSON body may have. Adventure documents nest about 15 deep. */
const MAX_JSON_DEPTH = 64;

/**
 * Measures how deeply a parsed JSON value nests, without recursion, stopping once it passes the limit.
 *
 * @param value - The parsed value.
 */
function nestingDepth(value: unknown): number {
  let deepest = 0;
  const stack: [unknown, number][] = [[value, 0]];
  while (stack.length > 0) {
    const [current, depth] = stack.pop() ?? [null, 0];
    if (typeof current !== 'object' || current === null) continue;
    const level = depth + 1;
    if (level > deepest) deepest = level;
    if (deepest > MAX_JSON_DEPTH) return deepest;
    for (const child of Object.values(current)) stack.push([child, level]);
  }
  return deepest;
}

/**
 * Builds the bxvtt server: opens the database, creates the services, and registers every route. Call
 * `app.listen` to start it and `app.close` to stop it, which closes the WebSockets and the database.
 *
 * @param config - The server's settings.
 */
export async function createServer(config: Config): Promise<Server> {
  const app = Fastify({
    logger: { level: config.logLevel, redact: ['req.headers.authorization', 'req.headers["x-host-key"]'] },
    bodyLimit: LIMITS.jsonBodyBytes,
    logController: new LogController({ disableRequestLogging: true }),
    requestIdHeader: false,
    genReqId: () => `req_${randomBytes(16).toString('base64url')}`,
    return503OnClosing: true,
    forceCloseConnections: true,
    // The longest ID in a path is a spell's.
    routerOptions: { maxParamLength: SPELL_ID_MAX },
    // A URL that can't be decoded gets a problem document like every other error.
    frameworkErrors: (_error, _request, reply) => {
      // The framework types the reply with the route's generics, which no route has here.
      const plain = reply as unknown as FastifyReply;
      return sendApiError(plain, new ApiError('bad_request', "The request URL isn't valid."));
    },
  });

  // Only JSON bodies are accepted, so a text body gets 415 instead of reaching a route as a string. The JSON
  // parser refuses `__proto__` and `constructor.prototype` keys, and a body nested deeper than any request
  // needs, which would otherwise overflow the stack when the server serializes it.
  app.removeContentTypeParser('text/plain');
  const parseJson = app.getDefaultJsonParser('error', 'error');
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    parseJson(request, typeof body === 'string' ? body : body.toString('utf8'), (error, value) => {
      if (error !== null) {
        done(error, undefined);
        return;
      }
      if (nestingDepth(value) > MAX_JSON_DEPTH) {
        done(new ApiError('bad_request', 'The request JSON is nested too deeply.'), undefined);
        return;
      }
      done(null, value);
    });
  });

  const routes: string[] = [];
  app.addHook('onRoute', ({ method, url }) => {
    for (const name of [method].flat()) if (name !== 'HEAD') routes.push(`${name} ${url}`);
  });

  const db = new Database(config.dataDir);
  const bxapi = new BxapiClient(config.bxapiUrl, config.bxapiKey, config.bxapiTimeoutMs, app.log);
  const signIns = new SignIns(db, config.quotas.signInsPerUser, config.clock);
  const users = new UserStore(db, signIns);
  const partial: Partial<Context> = {
    config,
    log: app.log,
    db,
    bxapi,
    users,
    signIns,
    tableDefaults: new TableDefaultsStore(db),
    auth: new Auth(
      users,
      signIns,
      new RateLimiter(config.rateLimits.failedAuth),
      new RateLimiter(config.rateLimits.userWrites),
      config.trustedProxy,
    ),
    limits: {
      createUser: new RateLimiter(config.rateLimits.createUser),
      join: new RateLimiter(config.rateLimits.join),
      failedHostKey: new RateLimiter(config.rateLimits.failedHostKey),
      userPosts: new RateLimiter(config.rateLimits.userPosts),
      rosterOffers: new RateLimiter(config.rateLimits.rosterOffers),
      characterChecks: new RateLimiter(config.rateLimits.characterChecks),
      rejoin: new RateLimiter(config.rateLimits.rejoin),
      rejoinPolls: new RateLimiter(config.rateLimits.rejoinPolls),
      returnLinks: new RateLimiter(config.rateLimits.returnLinks),
      visitorReads: new RateLimiter(config.rateLimits.visitorReads),
    },
    rules: new RulesCache(bxapi, config.quotas.rulesCacheBytes),
    startedAt: Date.now(),
    engine: { checked: false, version: null, apiVersion: null, tooOld: false, maxPartySize: null },
  };
  // The services refer to each other through the context, so they are created against the same object.
  const ctx = partial as Context;
  ctx.tables = new TableStore(ctx);
  ctx.hub = new Hub(
    (tableId, userId) => ctx.tables.roleOf(tableId, userId),
    (tableId) => {
      ctx.tables.noteConnected(tableId);
      ctx.away.announce(tableId);
    },
    (tableId, message) => {
      if (ctx.tables.isRefereed(tableId)) return true;
      try {
        assertNoRefereeData(message);
        return true;
      } catch (error) {
        app.log.error({ err: error, table: tableId, message: message.type }, 'kept back referee data');
        if (config.throwOnRefereeData) throw error;
        return false;
      }
    },
  );
  ctx.away = new AwayService(ctx);
  app.addHook('onClose', async () => ctx.away.close());
  ctx.activities = new ActivityService(ctx);
  app.addHook('onClose', async () => ctx.activities.close());
  ctx.characters = new CharacterStore(ctx);
  ctx.feed = new FeedStore(ctx);
  ctx.adventures = new AdventureCatalog(ctx);
  ctx.personalAdventures = new PersonalAdventures(ctx);
  ctx.adventureChecks = new AdventureChecks(ctx);
  app.addHook('preClose', async () => ctx.adventureChecks.close());
  ctx.game = new GameService(ctx);
  app.addHook('onClose', async () => ctx.game.restores.close());
  app.addHook('onClose', async () => ctx.game.orderQuestions.close());
  ctx.readyMade = new ReadyMadeParties(ctx);
  ctx.places = new Places(ctx);
  ctx.rejoin = new RejoinService(ctx);
  ctx.returnLinks = new ReturnLinks(ctx);
  ctx.janitor = new BxapiJanitor(ctx);

  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-Request-Id', request.id);
  });
  if (!CAMPAIGNS_ENABLED) {
    app.addHook('onRequest', async (request, reply) => {
      if (
        /^\/api\/tables\/[^/]+\/(campaign(?:\/[^?]*)?|saves\/[^/]+\/new-game|questions\/[^/]+\/answers|acts\/[^/]+\/retry)(?:\?|$)/.test(
          request.url,
        )
      )
        return reply.status(404).send();
    });
  }
  ctx.auth.register(app);
  registerProtocolCheck(app);
  registerSecurityHeaders(app);
  app.addHook('onResponse', async (request, reply) => {
    request.log.info(
      {
        method: request.method,
        // A person may paste a link's secret where a path goes.
        path: withoutSecrets(request.url.split('?')[0] ?? ''),
        status: reply.statusCode,
        ms: Math.round(reply.elapsedTime),
        user: request.user?.id ?? '-',
        ip: request.clientIp,
      },
      'request',
    );
  });

  registerRefereeDataCheck(app, ctx);

  app.setErrorHandler((error: FastifyError | Error, request, reply) => {
    const refuse = (refusal: ApiError) => sendApiError(reply, wordedFor(ctx, request, refusal));
    if (error instanceof ApiError) return refuse(withoutEngineDetail(ctx, request, error));
    if (error instanceof ZodError) {
      return refuse(
        new ApiError('validation_error', 'The request contains invalid fields.', {
          errors: toValidationIssues(error.issues),
        }),
      );
    }
    const code = 'code' in error ? error.code : undefined;
    if (code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
      return refuse(new ApiError('content_too_large', 'The request body is too large.'));
    }
    if (code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') {
      return refuse(new ApiError('unsupported_media_type', 'Send the request body as application/json.'));
    }
    if ((code !== undefined && BAD_BODY_CODES.has(code)) || error instanceof SyntaxError) {
      return refuse(new ApiError('bad_request', "The request body isn't valid JSON."));
    }
    const status = 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 400 && status < 500) {
      return refuse(new ApiError('bad_request', error.message, {}, { status }));
    }
    request.log.error({ err: error }, 'unhandled error');
    return refuse(
      new ApiError(
        'internal_error',
        'Something went wrong on the server. Ask the server host to check its log.',
      ),
    );
  });

  await app.register(websocket, { options: { maxPayload: LIMITS.wsMessageBytes } });
  const webClient = await registerWebClient(app, config);

  app.setNotFoundHandler((request, reply) => {
    if (webClient !== null && wantsSpaFallback(request)) return sendIndex(webClient, request, reply);
    return sendApiError(
      reply,
      new ApiError('not_found', `No route matches ${request.method} ${request.url.split('?')[0] ?? ''}.`),
    );
  });

  if (CAMPAIGNS_ENABLED) {
    recover(ctx);
    const questions = new TableQuestions(ctx);
    ctx.campaigns = questions;
    app.addHook('preClose', async () => {
      questions.close();
      await questions.cleanup.sweep();
    });
    app.addHook('preHandler', async (request) => {
      const url = request.routeOptions.url ?? '';
      const { tableId } = request.params as { tableId?: string };
      if (
        !tableId ||
        !url.startsWith('/api/tables/:tableId') ||
        !request.user ||
        !ctx.tables.roleOf(tableId, request.user.id)
      )
        return;
      if (url.endsWith('/campaign/go-on') || url.endsWith('/retry')) return;
      if (
        request.method !== 'GET' &&
        request.method !== 'HEAD' &&
        (url === '/api/tables/:tableId' ||
          /\/(game|saves|restore-question|order-questions|questions|again)(\/|$)/.test(url))
      )
        requireIdle(ctx, tableId);
    });
    registerCampaignRoutes(app, ctx, questions);
    registerPartyRoutes(app, ctx, questions);
  }
  registerHealthRoute(app, ctx);
  registerUserRoutes(app, ctx);
  registerTableRoutes(app, ctx);
  registerCharacterRoutes(app, ctx);
  registerRulesRoutes(app, ctx);
  registerRulesetRoutes(app, ctx);
  registerCatalogRoutes(app, ctx);
  registerAdventureRoutes(app, ctx);
  registerPersonalAdventureRoutes(app, ctx);
  registerReadyMadeRoutes(app, ctx);
  registerGameRoutes(app, ctx);
  registerBattleRoutes(app, ctx);
  registerTacticalRoutes(app, ctx);
  registerSaveRoutes(app, ctx);
  registerRestoreRoutes(app, ctx);
  registerOrderQuestionRoutes(app, ctx);
  registerFeedRoutes(app, ctx);
  registerAnnotationRoutes(app, ctx);
  registerNotesRoutes(app, ctx);
  registerRejoinRoutes(app, ctx);
  registerPlaceRoutes(app, ctx);
  registerReturnLinkRoutes(app, ctx);
  registerAwayRoutes(app, ctx);
  registerWebSocket(app, ctx);

  // Clean up what bxapi no longer needs, at startup and every hour, without holding up the start.
  const janitorRun = () =>
    void ctx.janitor
      .sweep()
      .then((deleted) => {
        if (deleted > 0) app.log.info({ deleted }, 'deleted bxapi resources that bxvtt no longer needs');
      })
      .catch((error: unknown) => app.log.warn({ err: error }, 'could not clean up bxapi'));
  app.addHook('onReady', async () => janitorRun());
  const janitorTimer = setInterval(janitorRun, 60 * 60_000);
  janitorTimer.unref();
  app.addHook('onClose', async () => clearInterval(janitorTimer));

  app.addHook('preClose', async () => {
    ctx.hub.closeAll();
  });
  app.addHook('onClose', async () => {
    db.close();
  });
  return { app, ctx, routes };
}
