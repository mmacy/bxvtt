import type { Consent } from './act';
import type { FastifyInstance } from 'fastify';
import {
  GoOnRequest,
  VisitRequest,
  UndoRequest,
  CarryPreviewRequest,
  CarryRequest,
  QuestionAnswer,
  RetryActRequest,
  type CampaignState,
  type CampaignQuestion,
  type CampaignMessage,
  type CampaignAdventure,
  type User,
} from '@bxvtt/shared/protocol';
import { BxapiUnreachable, toApiError } from '../bxapi';
import type { Context } from '../context';
import { json, num, str } from '../db';
import { ApiError, parseBody } from '../errors';
import { BUSY, CHANGED_BEFORE, NOT_OFFERED, inGame } from '../game-words';
import { personName } from '../game/authority';
import { QUESTION_MS } from '../game/restores';
import type { LiveGame } from '../game/service';
import { newId, now } from '../ids';
import { CampaignCleanup } from './cleanup';
import { AdventureMaps } from './maps';
import { Offers, mayAsk, type FileChoice } from './offers';
import { changed, membership, requireIdle, unresolved } from './record';
import { between, reconcile } from './party';
import { recoverVisit, visit } from './visits';
import { lookup, selection, leaving } from './carry';
import { goOn } from './go-on';

type Action = 'go_on' | 'visit' | 'undo' | 'carry_on';
type Order = GoOnRequest & { name?: string; seed?: number; character_ids?: string[]; revision?: number };
interface Open {
  kind: Action;
  body: Order;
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
  lastCheck: string;
}
interface Inspection {
  choice: CampaignAdventure;
  source: FileChoice;
  destination: FileChoice;
  leave: string[];
}
type End = NonNullable<CampaignMessage['ended']>;
function leavingFor(ctx: Context, table: string) {
  const live = ctx.game.held(table);
  return live ? leaving(live) : [];
}
function forbidden() {
  return new ApiError('forbidden', NOT_OFFERED);
}
function campaignError(error: unknown) {
  const problem = toApiError(error, { campaign: true });
  if (!(problem instanceof ApiError)) return new ApiError('bxapi_error', NOT_OFFERED);
  if (problem.code === 'bxapi_storage_full' || problem.code === 'bxapi_unavailable')
    return new ApiError(problem.code, problem.message, { ...problem.extras, act: 'go_on' });
  return problem;
}
function readError(error: unknown) {
  if (error instanceof ApiError && (error.code === 'bxapi_storage_full' || error.code === 'content_invalid'))
    return new ApiError(error.code, error.message);
  if (
    error instanceof BxapiUnreachable ||
    (error instanceof ApiError && error.cause instanceof BxapiUnreachable)
  )
    return campaignError(error);
  return new ApiError('campaign_busy', BUSY.campaign);
}

export class TableQuestions {
  readonly maps: AdventureMaps;
  private readonly open = new Map<string, Open>();
  private readonly offers = new Map<string, Offers>();
  private readonly queued = new Set<string>();
  private readonly sent = new Map<string, string>();
  readonly cleanup: CampaignCleanup;
  readonly close: () => void;
  constructor(private readonly ctx: Context) {
    this.maps = new AdventureMaps(ctx);
    this.cleanup = new CampaignCleanup(ctx);
    this.close = ctx.config.clock.every(1000, () => {
      for (const [table, q] of this.open) {
        if (this.time() >= q.expires) this.changed(table);
        else this.ctx.away.update(table);
      }
    });
  }
  private time() {
    return this.ctx.config.clock.now();
  }
  private waiting(table: string, q: Open, here = this.ctx.away.here(table)) {
    const ids = here.filter(
      (user) => user !== q.user && q.agreed.get(user) !== membership(this.ctx, table, user),
    );
    if (!q.confirmed) return [];
    return ids;
  }
  unanswered(table: string): [string, number][] {
    return [...(this.open.get(table)?.since ?? [])];
  }
  private card(table: string, user: string, here: string[]): CampaignQuestion | null {
    const q = this.open.get(table);
    if (!q || !here.includes(user) || membership(this.ctx, table, q.user) !== q.askedAs) return null;
    const own = user === q.user;
    if (!own && !q.confirmed) return null;
    const { listing, version, losses, added_by } = q.choice;
    return {
      id: q.id,
      kind: q.kind,
      ...(q.kind === 'go_on' && !q.body.adventure ? { departure_only: true as const } : {}),
      ...(q.kind === 'visit' ? { resumes: !q.choice.starts_over && q.choice.status !== 'new' } : {}),
      ...(q.body.character_ids
        ? {
            character_ids: q.body.character_ids,
            names: q.body.character_ids.map(
              (id) => this.ctx.game.held(table)?.view.away.find((m) => m.id === id)?.name ?? '',
            ),
            leaving: this.ctx.game.held(table) ? leavingFor(this.ctx, table) : [],
          }
        : {}),
      ...(q.kind === 'undo'
        ? { entry: this.offers.get(table)?.forUser(user, this.ctx.game.held(table)).visit?.entry }
        : {}),
      asker: personName(this.ctx, q.user) ?? '',
      ends_at: now(q.expires),
      waiting: this.waiting(table, q, here).map((id) => personName(this.ctx, id) ?? ''),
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
    const row = ctx.tables.row(table);
    const game_number = ctx.tables.gameNumber(table);
    if (!row?.session_id && !row?.campaign_id)
      return {
        game_number,
        lasting: false,
        visit: null,
        going_on: null,
        may_ask: false,
        asker: null,
        question: null,
        act: null,
        carry_on: null,
        adventures: [],
      };
    const live = ctx.game.held(table);
    const here = ctx.away.present(table);
    const eligible = mayAsk(ctx, table, live, here);
    const may = eligible.includes(user);
    const record = unresolved(ctx, table);
    const asker = record ? str(record, 'asked_by') : '';
    const mine = record && membership(ctx, table, user) === record.asked_as;
    const canRetry = may || (!ctx.tables.isRefereed(table) && !!mine && here.includes(user));
    const visible = record && (ctx.tables.isRefereed(table) ? may : mine || here.includes(user));
    const act: CampaignState['act'] = visible
      ? {
          id: str(record, 'id'),
          kind: str(record, 'kind') as Action,
          ...(record.kind === 'go_on' && !record.adventure_id ? { departure_only: true as const } : {}),
          attempt: num(record, 'attempt'),
          asker: personName(ctx, asker) ?? '',
          title:
            json<{ destination?: FileChoice }>(record, 'subject_json').destination?.listing.name ??
            ctx.tables.game(table)?.record.adventure_name ??
            '',
          status: record.status === 'pending' ? 'pending' : 'failed',
          cause:
            record.cause === 'no_reply'
              ? 'No answer came back.'
              : record.cause
                ? 'The result is unknown.'
                : null,
          may_retry: record.status === 'failed' && canRetry,
        }
      : null;
    const saved = this.offers.get(table);
    const current = saved?.number === game_number ? saved : undefined;
    const offers = (current ?? new Offers(ctx, table, this.maps)).forUser(user, live);
    const question = this.card(table, user, here);
    // Only mark a listing the reader already has. Other voters never get a private file's ID.
    if (question?.kind === 'go_on' || question?.kind === 'visit') {
      const id = this.open.get(table)?.body.adventure;
      offers.adventures = offers.adventures.map((a) => (a.listing.id === id ? { ...a, proposed: true } : a));
    }
    return {
      ...(row?.campaign_id && !row.session_id ? between(ctx, str(row, 'campaign_id')) : {}),
      game_number,
      ...offers,
      may_ask: may,
      asker: may || !eligible[0] ? null : personName(ctx, eligible[0]),
      question,
      act,
      carry_on: ctx.tables.game(table)?.record.carry_on?.answer ?? null,
    };
  }
  private push(table: string, { ended, q, only }: { ended?: End; q?: Open; only?: string } = {}) {
    this.ctx.hub.send(
      table,
      ({ userId }) => {
        const tell =
          q &&
          !this.ctx.away.isAway(table, userId) &&
          (q.user === userId ||
            (q.confirmed &&
              (ended?.reason !== 'failed' || q.agreed.get(userId) === membership(this.ctx, table, userId))));
        const campaign = this.state(table, userId);
        const key = table + '/' + userId;
        const text = JSON.stringify(campaign);
        if (!ended && this.sent.get(key) === text) return null;
        this.sent.set(key, text);
        return { type: 'campaign', campaign, ...(tell ? { ended } : {}) };
      },
      only,
    );
  }
  private async end(table: string, q: Open, reason: End['reason'], detail?: string) {
    this.open.delete(table);
    // The clock can end a question without a read from bxapi.
    if (reason !== 'lapsed') await this.rebuild(table, this.ctx.game.held(table));
    this.push(table, { ended: { id: q.id, reason, detail }, q });
  }
  private pending(user: string, asker: string, q?: Open) {
    const who = user === asker ? 'You' : personName(this.ctx, asker);
    const action = !q
      ? 'restore a save'
      : q.kind === 'visit'
        ? q.choice.starts_over || q.choice.status === 'new'
          ? 'begin an adventure'
          : 'resume an adventure'
        : q.kind === 'undo'
          ? 'undo this visit'
          : q.kind === 'carry_on'
            ? 'carry on'
            : 'go on';
    return new ApiError('question_pending', who ? `${who} already asked to ${action}.` : BUSY.campaign);
  }
  requireFree(table: string, user: string) {
    requireIdle(this.ctx, table);
    const q = this.open.get(table);
    if (q) throw this.pending(user, q.user, q);
  }
  partyLost(table: string) {
    const q = this.open.get(table);
    this.forget(table);
    if (q) this.push(table, { q, ended: { id: q.id, reason: 'changed', detail: CHANGED_BEFORE } });
  }
  forget(table: string) {
    this.open.delete(table);
    this.offers.delete(table);
    for (const key of this.sent.keys()) if (key.startsWith(table + '/')) this.sent.delete(key);
  }
  filesChanged(user: string) {
    for (const table of this.ctx.tables.tableIdsOf(user)) {
      if (this.ctx.tables.isRefereed(table) || !this.offers.get(table)?.hasList(this.ctx.game.held(table)))
        continue;
      void this.ctx.game
        .locked(table, async () => {
          if (!this.ctx.tables.roleOf(table, user)) return;
          const q = this.open.get(table);
          if (
            q?.user === user &&
            q.choice.private &&
            !this.ctx.personalAdventures.owned(user, q.choice.listing.id)
          ) {
            await this.end(table, q, 'changed', CHANGED_BEFORE);
            return;
          }
          await this.rebuild(table, this.ctx.game.held(table));
          this.push(table, { only: user });
        })
        .catch((err: unknown) => this.ctx.log.warn({ err, table }, 'could not update adventure list'));
    }
  }
  // Presence and table broadcasts also arrive when nothing about the question changed.
  private inputs(table: string, live: LiveGame, q: Open) {
    const { db, away } = this.ctx;
    return JSON.stringify([
      live.sessionId,
      live.revision,
      away.here(table),
      db.all('SELECT membership_id,user_id FROM members WHERE table_id=? ORDER BY rowid', table),
      db.all(
        'SELECT member_id,user_id FROM seats WHERE table_id=? AND session_id=? ORDER BY position',
        table,
        live.sessionId,
      ),
      db.all('SELECT id FROM saves WHERE table_id=? ORDER BY seq', table),
      q.choice.private &&
        db.get(
          'SELECT content_hash FROM personal_adventures WHERE id=? AND owner_user_id=? AND removed_at IS NULL',
          q.choice.listing.id,
          q.user,
        ),
    ]);
  }
  changed(table: string) {
    const row = this.ctx.tables.row(table);
    if (this.queued.has(table) || !row || (!row.session_id && !row.campaign_id && !this.open.has(table)))
      return;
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
  async recover(table: string) {
    const pending = unresolved(this.ctx, table);
    if (pending?.status === 'pending' && pending.campaign_id && !pending.recovered) {
      try {
        await recoverVisit(this.ctx, pending);
      } catch (err) {
        this.ctx.log.warn({ err, table }, 'visit recovery stopped');
      }
    }
    await reconcile(this.ctx, table);
  }
  async load(table: string, listFor?: string) {
    if (this.ctx.tables.phase(table) === 'lobby') return;
    if (this.ctx.tables.row(table)?.campaign_id) await this.recover(table);
    const live = await this.ctx.game.current(table).catch(() => null);
    await this.prepare(table, live, listFor !== undefined);
    // The HTTP list replaces the last socket update in this member's browser.
    if (listFor !== undefined) this.sent.delete(table + '/' + listFor);
  }
  async prepare(table: string, live: LiveGame | null, list = false) {
    if (live) await lookup(this.ctx, live, true);
    if (this.open.has(table)) return;
    if (list || !this.offers.get(table)?.hasList(live)) await this.rebuild(table, live, list);
  }
  async refresh(table: string, live: LiveGame | null, push = false) {
    if (this.open.has(table)) {
      if (push) this.changed(table);
      return;
    }
    if (live) await lookup(this.ctx, live, false);
    if (!live && this.ctx.tables.phase(table) === 'between') await reconcile(this.ctx, table);
    await this.rebuild(table, live);
    if (push) this.push(table);
  }
  private async rebuild(table: string, live: LiveGame | null, requested = false) {
    if (this.ctx.tables.phase(table) === 'lobby') {
      this.offers.delete(table);
      return;
    }
    const offers = new Offers(this.ctx, table, this.maps);
    try {
      await offers.read(live, undefined, requested || !!this.offers.get(table)?.hasList(live));
      this.offers.set(table, offers);
    } catch (err) {
      if (requested) throw readError(err);
      this.ctx.log.warn({ table, err }, 'could not read campaign');
    }
  }
  private async inspect(
    table: string,
    live: LiveGame | null,
    user: string,
    kind: Action,
    body: Order,
  ): Promise<Inspection | null> {
    const offers = new Offers(this.ctx, table, this.maps);
    try {
      await offers.read(live, body.adventure);
    } catch (error) {
      throw readError(error);
    }
    this.offers.set(table, offers);
    const state = offers.forUser(user, live);
    const origin = offers.origin();
    if (kind === 'visit' || body.adventure) {
      const choice = state.adventures.find(
        (a) => a.listing.id === body.adventure && !a.current && a.fits !== false,
      );
      const destination = choice && offers.file(choice.listing.id);
      if (!choice || !destination) return null;
      if (kind === 'visit') {
        if (!state.lasting || state.unavailable || this.ctx.tables.phase(table) !== 'between') return null;
        return { choice, source: destination, destination, leave: [] };
      }
      if (!live || !origin || !state.going_on) return null;
      return {
        choice,
        source: origin,
        destination,
        leave: [...new Set([...state.going_on.leave, ...(choice.leave ?? [])])],
      };
    }
    if (!origin) return null;
    const base = {
      listing: origin.listing,
      current: true,
      status: 'new' as const,
      added_by: null,
      private: false,
      journal: false,
      starts_over: false,
    };
    const files = { source: origin, destination: origin, leave: [] };
    if (kind === 'undo') {
      if (!state.visit?.may_undo) return null;
      return { ...files, choice: { ...base, losses: state.visit.losses, version: state.visit.version } };
    }
    if (!live) return null;
    if (kind === 'carry_on' && body.character_ids && body.revision !== undefined) {
      const answer = await selection(this.ctx, live, offers, body.character_ids, body.revision);
      if (!answer.version || !answer.losses)
        throw new ApiError('campaign_refused', answer.rejections.join(' ') || NOT_OFFERED);
      return { ...files, choice: { ...base, version: answer.version, losses: answer.losses } };
    }
    if (!state.going_on?.can) return null;
    return { ...files, choice: { ...base, ...state.going_on }, leave: state.going_on.leave };
  }
  async ask(table: string, user: string, body: Order, kind: Action = 'go_on') {
    const { ctx } = this;
    const referee = ctx.tables.isRefereed(table);
    if (referee && ctx.tables.roleOf(table, user) !== 'referee') throw forbidden();
    if (
      kind === 'go_on' &&
      (referee ? !!body.adventure : !body.adventure && !ctx.tables.row(table)?.campaign_id)
    )
      throw forbidden();
    if (!referee && (body.name || (!ctx.config.allowGameSeeds && body.seed !== undefined))) throw forbidden();
    requireIdle(ctx, table);
    const prior = this.open.get(table);
    const restore = ctx.game.restores.question(table);
    if (restore) throw this.pending(user, restore.user_id);
    if (
      prior &&
      (prior.user !== user ||
        prior.confirmed ||
        prior.body.adventure !== body.adventure ||
        prior.kind !== kind)
    )
      throw this.pending(user, prior.user, prior);
    if (ctx.tables.gameNumber(table) !== body.game_number) throw changed();
    const live =
      kind === 'visit' || kind === 'undo'
        ? ctx.game.held(table)
        : await ctx.game.require(table).catch((error: unknown) => {
            if (
              error instanceof ApiError &&
              !['bxapi_error', 'bxapi_unavailable', 'session_busy'].includes(error.code)
            )
              throw error;
            throw readError(error);
          });
    if (live && live.number !== body.game_number) throw changed();
    const askedAs = membership(ctx, table, user);
    if (!askedAs || !mayAsk(ctx, table, live).includes(user)) throw forbidden();
    const facts = await this.inspect(table, live, user, kind, body);
    if (!facts) throw changed();
    const { choice, leave } = facts;
    if (choice.version !== body.version)
      return kind === 'carry_on'
        ? {
            character_ids: body.character_ids,
            revision: body.revision,
            rejections: [],
            version: choice.version,
            losses: choice.losses,
          }
        : undefined;
    if (leave.length) throw new ApiError('campaign_refused', leave.join(' '));
    const q: Open = {
      id: newId('ask'),
      user,
      askedAs,
      kind,
      body,
      number: body.game_number,
      ended: live?.ended ?? false,
      choice,
      expires: this.time() + QUESTION_MS,
      confirmed: true,
      agreed: new Map(),
      since: new Map(),
      lastCheck: '',
    };
    if (referee) {
      await this.run(table, q, live, facts, []);
      return;
    }
    this.open.set(table, q);
    await this.review(table, q, { facts });
  }
  async answer(table: string, user: string, id: string, body: QuestionAnswer) {
    const q = this.open.get(table);
    requireIdle(this.ctx, table);
    if (
      this.ctx.tables.gameNumber(table) !== body.game_number ||
      !q ||
      q.id !== id ||
      q.choice.version !== body.version
    )
      throw changed();
    if (this.time() >= q.expires) {
      await this.end(table, q, 'lapsed');
      throw changed();
    }
    const member = membership(this.ctx, table, user);
    if (!member || !this.ctx.away.here(table).includes(user)) throw forbidden();
    if (body.answer === 'withdraw') {
      if (q.askedAs !== member) throw forbidden();
      await this.end(table, q, 'withdrawn');
      return;
    }
    if (!q.confirmed) throw changed();
    if (user === q.user) throw forbidden();
    if (body.answer === 'refuse') {
      const name = personName(this.ctx, user);
      await this.end(table, q, 'refused', name ? `${name} declines.` : undefined);
      return;
    }
    await this.review(table, q, { answer: { user, member } });
  }
  private async review(
    table: string,
    q: Open,
    {
      facts,
      answer,
    }: {
      facts?: Inspection;
      answer?: { user: string; member: string };
    } = {},
  ) {
    const ctx = this.ctx;
    const live = ctx.game.held(table);
    if (this.open.get(table) !== q || unresolved(ctx, table)) throw changed();
    if (
      ctx.tables.gameNumber(table) !== q.number ||
      (q.kind !== 'undo' &&
        q.kind !== 'visit' &&
        (!live || live.ended !== q.ended || live.view.party_fallen !== (q.kind === 'carry_on')))
    ) {
      await this.end(table, q, 'changed', CHANGED_BEFORE);
      if (answer) throw changed();
      return;
    }
    if (this.time() >= q.expires) {
      await this.end(table, q, 'lapsed');
      return;
    }
    const inputs = live ? this.inputs(table, live, q) : '';
    if (live && !facts && !answer && q.lastCheck === inputs) return;
    q.lastCheck = inputs;
    const valid = () =>
      membership(ctx, table, q.user) === q.askedAs && mayAsk(ctx, table, live).includes(q.user);
    if (!valid()) {
      await this.end(table, q, 'withdrawn');
      return;
    }
    // A failed read leaves the question and every earlier answer intact.
    const checked = facts ?? (await this.inspect(table, live, q.user, q.kind, q.body));
    try {
      if (!checked) throw changed();
      const { destination, choice, leave } = checked;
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
        await this.end(table, q, 'withdrawn');
        return;
      }
      if (answer) q.agreed.set(answer.user, answer.member);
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
      if (q.body.adventure && !destination.stored && destination.listing.id.startsWith('sample:')) {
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
      if (q.body.adventure && !destination.stored?.key && !destination.bxapiId) throw changed();
      if (!valid()) {
        await this.end(table, q, 'withdrawn');
        return;
      }
      if (this.time() >= q.expires) {
        await this.end(table, q, 'lapsed');
        return;
      }
      if (waiting().length) {
        update();
        return;
      }
      const people = [...q.agreed].filter(([id, as]) => as === membership(ctx, table, id)).map(([id]) => id);
      await this.run(table, q, live, checked, people);
    } catch (e) {
      if (!q.confirmed && answer) throw e;
      const error = inGame(campaignError(e));
      await this.end(table, q, error.code === 'revision_conflict' ? 'changed' : 'failed', error.message);
      throw error;
    }
  }
  private async run(
    table: string,
    q: Open,
    live: LiveGame | null,
    { choice, source, destination }: Inspection,
    people: string[],
  ) {
    const ctx = this.ctx;
    const who: Consent = {
      user: q.user,
      membershipId: q.askedAs,
      authority: ctx.tables.isRefereed(table)
        ? { kind: 'referee' }
        : people.length
          ? { kind: 'agreement', id: q.id, version: choice.version, people: [q.user, ...people] }
          : { kind: 'member' },
    };
    const start = () => {
      this.open.delete(table);
      this.push(table);
    };
    const { seed, name, character_ids, adventure } = q.body;
    if (ctx.tables.row(table)?.campaign_id) {
      await visit(
        ctx,
        table,
        live,
        who,
        q.kind,
        {
          destination: adventure ? destination : undefined,
          version: choice.version,
          seed,
          name,
          character_ids,
        },
        start,
      );
    } else {
      if (!live || q.kind === 'undo' || q.kind === 'visit') throw changed();
      await goOn(
        ctx,
        live,
        { ...who, source, destination, stop: !adventure, character_ids, version: choice.version },
        start,
      );
    }
    await this.refresh(table, ctx.game.held(table), true);
  }
}

export function registerCampaignRoutes(app: FastifyInstance, ctx: Context, questions: TableQuestions) {
  const base = '/api/tables/:tableId';
  const locked = (table: string, user: User, work: () => Promise<unknown>) =>
    ctx.game.locked(table, async () => {
      ctx.tables.requireMember(table, user);
      const response = await work();
      return response ?? ctx.tables.detailFor(table, user.id);
    });
  app.post(base + '/campaign/go-on', async (request) => {
    const { tableId } = request.params as { tableId: string };
    const user = ctx.auth.user(request);
    return locked(tableId, user, () => questions.ask(tableId, user.id, parseBody(GoOnRequest, request)));
  });
  for (const [path, kind, schema] of [
    ['visits', 'visit', VisitRequest],
    ['undo', 'undo', UndoRequest],
    ['carry-on', 'carry_on', CarryRequest],
  ] as const) {
    app.post(base + '/campaign/' + path, async (request) => {
      const { tableId } = request.params as { tableId: string };
      const user = ctx.auth.user(request);
      return locked(tableId, user, () => questions.ask(tableId, user.id, parseBody(schema, request), kind));
    });
  }
  app.get(base + '/campaign/carry-on', async (request) => {
    const { tableId } = request.params as { tableId: string };
    const user = ctx.auth.user(request);
    return ctx.game.locked(tableId, async () => {
      ctx.tables.requireMember(tableId, user);
      return lookup(ctx, await ctx.game.require(tableId), true);
    });
  });
  app.post(base + '/campaign/carry-on/preview', async (request) => {
    const { tableId } = request.params as { tableId: string };
    const user = ctx.auth.user(request);
    return locked(tableId, user, async () => {
      const body = parseBody(CarryPreviewRequest, request);
      requireIdle(ctx, tableId);
      if (ctx.tables.isRefereed(tableId)) ctx.tables.requireReferee(tableId, user);
      ctx.game.checkNumber(tableId, body.game_number);
      const live = await ctx.game.require(tableId);
      const offers = new Offers(ctx, tableId, questions.maps);
      await offers.read(live);
      return selection(ctx, live, offers, body.character_ids, body.revision);
    });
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
      if (act.status === 'pending') throw new ApiError('campaign_busy', BUSY.campaign);
      if (act.status !== 'failed' || act.attempt !== body.attempt) return;
      if (!questions.state(tableId, user.id).act?.may_retry) throw forbidden();
      const current = unresolved(ctx, tableId);
      if (!current || current.id !== actId) throw changed();
      await recoverVisit(ctx, current);
      await questions.load(tableId);
    });
  });
}
