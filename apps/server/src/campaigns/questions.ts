import type { FastifyInstance } from 'fastify';
import {
  GoOnRequest,
  QuestionAnswer,
  RetryActRequest,
  type CampaignState,
  type CampaignQuestion,
  type CampaignMessage,
  type CampaignAdventure,
  type User,
} from '@bxvtt/shared/protocol';
import type { Context } from '../context';
import { json, num, str } from '../db';
import { ApiError, parseBody } from '../errors';
import { BUSY, CHANGED_BEFORE, NOT_OFFERED, inGame } from '../game-words';
import { personName } from '../game/authority';
import { QUESTION_MS } from '../game/restores';
import type { LiveGame } from '../game/service';
import { newId, now } from '../ids';
import { CampaignCleanup } from './cleanup';
import { Offers, mayAsk, type FileChoice } from './offers';
import { changed, membership, requireIdle, unresolved } from './record';
import { goOn } from './go-on';

interface Open {
  id: string;
  user: string;
  askedAs: string;
  number: number;
  ended: boolean;
  choice: CampaignAdventure;
  expires: number;
  confirmed: boolean;
  agreed: Map<string, string>;
  since: Map<string, number>;
}
type End = NonNullable<CampaignMessage['ended']>;
function forbidden() {
  return new ApiError('forbidden', NOT_OFFERED);
}
export class TableQuestions {
  private readonly open = new Map<string, Open>();
  private readonly offers = new Map<string, Offers>();
  private readonly queued = new Set<string>();
  private readonly sent = new Map<string, string>();
  readonly cleanup: CampaignCleanup;
  readonly close: () => void;
  constructor(private readonly ctx: Context) {
    this.cleanup = new CampaignCleanup(ctx);
    this.close = ctx.config.clock.every(1000, () => {
      for (const table of this.open.keys()) this.changed(table);
    });
  }
  private time() {
    return this.ctx.config.clock.now();
  }
  private waiting(table: string, q: Open) {
    const here = this.ctx.away.here(table);
    const ids = here.filter(
      (user) => user !== q.user && q.agreed.get(user) !== membership(this.ctx, table, user),
    );
    if (!q.confirmed) return [];
    return ids;
  }
  unanswered(table: string): [string, number][] {
    return [...(this.open.get(table)?.since ?? [])];
  }
  private card(table: string, user: string): CampaignQuestion | null {
    const q = this.open.get(table);
    if (!q || !this.ctx.away.here(table).includes(user) || membership(this.ctx, table, q.user) !== q.askedAs)
      return null;
    const own = user === q.user;
    if (!own && !q.confirmed) return null;
    const { listing, version, losses, added_by } = q.choice;
    return {
      id: q.id,
      kind: 'go_on',
      asker: personName(this.ctx, q.user) ?? '',
      ends_at: now(q.expires),
      waiting: this.waiting(table, q).map((id) => personName(this.ctx, id) ?? ''),
      title: listing.name,
      added_by: added_by?.name ?? null,
      version,
      losses,
      ...(own
        ? { adventure: listing.id, confirmed: q.confirmed }
        : { agreed: q.agreed.get(user) === membership(this.ctx, table, user) }),
    };
  }
  state(table: string, user: string): CampaignState {
    const ctx = this.ctx;
    const live = ctx.game.held(table);
    const eligible = mayAsk(ctx, table, live);
    const may = eligible.includes(user);
    const record = unresolved(ctx, table);
    const asker = record ? str(record, 'asked_by') : '';
    const mine = record && membership(ctx, table, user) === record.asked_as;
    const canRetry = may || (!ctx.tables.isRefereed(table) && !!mine && ctx.away.here(table).includes(user));
    const visible = record && (mine || ctx.away.here(table).includes(user));
    const act: CampaignState['act'] = visible
      ? {
          id: str(record, 'id'),
          kind: 'go_on',
          attempt: num(record, 'attempt'),
          asker: personName(ctx, asker) ?? '',
          title: json<{ destination: FileChoice }>(record, 'subject_json').destination.listing.name,
          status: record.status === 'pending' ? 'pending' : 'failed',
          cause: record.cause ? NOT_OFFERED : null,
          may_retry: record.status === 'failed' && canRetry,
        }
      : null;
    return {
      game_number: ctx.tables.gameNumber(table),
      ...(this.offers.get(table) ?? new Offers(ctx, table)).forUser(user, live),
      may_ask: may,
      asker: may || !eligible[0] ? null : personName(ctx, eligible[0]),
      question: this.card(table, user),
      act,
      carry_on: null,
    };
  }
  private push(table: string, ended?: End, q?: Open) {
    this.ctx.hub.send(table, ({ userId }) => {
      const tell =
        q &&
        this.ctx.away.here(table).includes(userId) &&
        (q.user === userId ||
          (q.confirmed &&
            (ended?.reason !== 'failed' || q.agreed.get(userId) === membership(this.ctx, table, userId))));
      const campaign = this.state(table, userId);
      const key = table + '/' + userId;
      const text = JSON.stringify(campaign);
      if (!tell && this.sent.get(key) === text) return null;
      this.sent.set(key, text);
      return { type: 'campaign', campaign, ...(tell ? { ended } : {}) };
    });
  }
  private end(table: string, q: Open, reason: End['reason'], detail?: string) {
    this.open.delete(table);
    this.push(table, { id: q.id, reason, detail }, q);
  }
  requireFree(table: string) {
    requireIdle(this.ctx, table);
    if (this.open.has(table)) throw new ApiError('question_pending', BUSY.game);
  }
  forget(table: string) {
    this.open.delete(table);
    this.offers.delete(table);
    for (const key of this.sent.keys()) if (key.startsWith(table + '/')) this.sent.delete(key);
  }
  filesChanged(user: string) {
    for (const table of this.ctx.hub.tables()) if (this.ctx.tables.roleOf(table, user)) this.changed(table);
  }
  changed(table: string) {
    if (this.queued.has(table) || !this.ctx.tables.row(table)) return;
    this.queued.add(table);
    void this.ctx.game
      .locked(table, async () => {
        this.queued.delete(table);
        if (!this.ctx.tables.row(table)) return;
        const q = this.open.get(table);
        if (q) await this.review(table, q);
        else await this.refresh(table, this.ctx.game.held(table), true);
      })
      .catch((err: unknown) => this.ctx.log.warn({ err, table }, 'could not update campaign'));
  }
  async refresh(table: string, live: LiveGame | null, push = false) {
    const offers = new Offers(this.ctx, table);
    try {
      await offers.read(live);
      this.offers.set(table, offers);
      if (push) {
        if (this.open.has(table)) this.changed(table);
        else this.push(table);
      }
    } catch (err) {
      this.ctx.log.warn({ table, err }, 'could not read campaign');
      this.offers.delete(table);
    }
  }
  private async inspect(table: string, live: LiveGame, user: string, id: string) {
    const offers = new Offers(this.ctx, table);
    await offers.read(live, id);
    this.offers.set(table, offers);
    const state = offers.forUser(user, live);
    const choice = state.adventures.find((a) => a.listing.id === id && !a.current);
    const source = offers.origin(),
      destination = offers.file(id);
    if (!source || !destination || !choice || state.lasting || !state.going_on?.can) throw changed();
    return { choice, source, destination, leave: state.going_on.leave };
  }
  async ask(table: string, user: string, body: GoOnRequest) {
    const { ctx } = this;
    if (ctx.tables.isRefereed(table)) throw forbidden();
    requireIdle(ctx, table);
    const prior = this.open.get(table);
    if (
      ctx.game.restores.question(table) ||
      (prior && (prior.user !== user || prior.confirmed || prior.choice.listing.id !== body.adventure))
    )
      throw new ApiError('question_pending', BUSY.game);
    if (ctx.tables.gameNumber(table) !== body.game_number) throw changed();
    const live = await ctx.game.require(table);
    if (live.number !== body.game_number) throw changed();
    const askedAs = membership(ctx, table, user);
    if (!askedAs || !mayAsk(ctx, table, live).includes(user)) throw forbidden();
    const { choice, leave } = await this.inspect(table, live, user, body.adventure);
    if (choice.version !== body.version) return;
    if (leave.length) throw new ApiError('campaign_refused', leave.join(' '));
    const q: Open = {
      id: newId('ask'),
      user,
      askedAs,
      number: live.number,
      ended: live.ended,
      choice,
      expires: this.time() + QUESTION_MS,
      confirmed: true,
      agreed: new Map(),
      since: new Map(),
    };
    this.open.set(table, q);
    await this.review(table, q);
  }
  async answer(table: string, user: string, id: string, body: QuestionAnswer) {
    const q = this.open.get(table);
    requireIdle(this.ctx, table);
    if (!q || q.id !== id || q.choice.version !== body.version) throw changed();
    if (this.time() >= q.expires) {
      this.end(table, q, 'lapsed');
      throw changed();
    }
    const member = membership(this.ctx, table, user);
    if (!member || !this.ctx.away.here(table).includes(user)) throw forbidden();
    if (body.answer === 'withdraw') {
      if (q.askedAs !== member) throw forbidden();
      this.end(table, q, 'withdrawn');
      return;
    }
    if (!q.confirmed || user === q.user) throw forbidden();
    if (body.answer === 'refuse') {
      this.end(table, q, 'refused');
      return;
    }
    q.agreed.set(user, member);
    await this.review(table, q, true);
  }
  private async review(table: string, q: Open, answer = false) {
    const ctx = this.ctx;
    const live = ctx.game.held(table);
    if (this.open.get(table) !== q || unresolved(ctx, table)) throw changed();
    if (!live || live.number !== q.number || live.ended !== q.ended || live.view.party_fallen) {
      this.end(table, q, 'changed', CHANGED_BEFORE);
      if (answer) throw changed();
      return;
    }
    if (this.time() >= q.expires) {
      this.end(table, q, 'lapsed');
      return;
    }
    const valid = () =>
      membership(ctx, table, q.user) === q.askedAs && mayAsk(ctx, table, live).includes(q.user);
    if (!valid()) {
      this.end(table, q, 'withdrawn');
      return;
    }
    try {
      const { source, destination, choice, leave } = await this.inspect(
        table,
        live,
        q.user,
        q.choice.listing.id,
      );
      if (choice.version !== q.choice.version || leave.length) {
        q.confirmed = false;
        q.choice = choice;
        q.agreed.clear();
        q.since.clear();
        this.push(table);
        if (answer) throw changed();
        return;
      }
      if (!valid()) {
        this.end(table, q, 'withdrawn');
        return;
      }
      const waiting = () => this.waiting(table, q);
      const update = () => {
        const ids = waiting();
        q.since = new Map(ids.map((id) => [id, q.since.get(id) ?? this.time()]));
        this.push(table);
      };
      if (!q.confirmed || waiting().length) {
        update();
        return;
      }
      if (destination.listing.id.startsWith('sample:')) {
        const resolved = await ctx.adventures.resolve(table, destination.listing.id);
        if (
          !ctx.db.get(
            'SELECT 1 FROM samples WHERE content_hash=? AND adventure_id=?',
            destination.hash,
            resolved.bxapiId,
          )
        )
          throw changed();
        destination.bxapiId = resolved.bxapiId;
      }
      if (!destination.bxapiId) throw changed();
      if (!valid()) {
        this.end(table, q, 'withdrawn');
        return;
      }
      if (this.time() >= q.expires) {
        this.end(table, q, 'lapsed');
        return;
      }
      if (waiting().length) {
        update();
        return;
      }
      const people = [...q.agreed].filter(([id, as]) => as === membership(ctx, table, id)).map(([id]) => id);
      await goOn(
        ctx,
        live,
        {
          user: q.user,
          membershipId: q.askedAs,
          version: choice.version,
          authority: people.length
            ? { kind: 'agreement', id: q.id, version: choice.version, people: [q.user, ...people] }
            : { kind: 'member' },
          source,
          destination,
        },
        () => {
          this.open.delete(table);
          this.push(table);
        },
      );
    } catch (e) {
      if (!q.confirmed && answer) throw e;
      const error = e instanceof ApiError ? inGame(e) : new ApiError('bxapi_error', NOT_OFFERED);
      this.end(table, q, error.code === 'revision_conflict' ? 'changed' : 'failed', error.message);
      throw error;
    }
  }
}

export function registerCampaignRoutes(app: FastifyInstance, ctx: Context, questions: TableQuestions) {
  const base = '/api/tables/:tableId';
  const locked = (table: string, user: User, work: () => Promise<void>) =>
    ctx.game.locked(table, async () => {
      ctx.tables.requireMember(table, user);
      await work();
      return ctx.tables.detailFor(table, user.id);
    });
  app.post(base + '/campaign/go-on', async (request) => {
    const { tableId } = request.params as { tableId: string };
    const user = ctx.auth.user(request);
    return locked(tableId, user, () => questions.ask(tableId, user.id, parseBody(GoOnRequest, request)));
  });
  app.post(base + '/questions/:questionId/answers', async (request) => {
    const { tableId, questionId } = request.params as { tableId: string; questionId: string };
    const user = ctx.auth.user(request);
    return locked(tableId, user, () =>
      questions.answer(tableId, user.id, questionId, parseBody(QuestionAnswer, request)),
    );
  });
  app.post(base + '/acts/:actId/retry', async (request) => {
    const { tableId, actId } = request.params as { tableId: string; actId: string };
    const user = ctx.auth.user(request);
    return locked(tableId, user, async () => {
      const body = parseBody(RetryActRequest, request);
      const act = ctx.db.get('SELECT status,attempt FROM acts WHERE table_id=? AND id=?', tableId, actId);
      if (!act) throw new ApiError('not_found', NOT_OFFERED);
      if (body.game_number !== ctx.tables.gameNumber(tableId)) throw changed();
      if (act.status === 'pending') throw new ApiError('session_busy', BUSY.game);
      if (act.status !== 'failed' || act.attempt !== body.attempt) return;
      if (!questions.state(tableId, user.id).act?.may_retry) throw forbidden();
      // A first visit commits the game and ends the act together. It has no later step to retry.
      throw new ApiError('session_busy', BUSY.game);
    });
  });
}
