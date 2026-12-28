import type { Context } from '../context';
import { newId, now } from '../ids';
import { json, str, type Row } from '../db';
import { changed, finish, membership, perform, requireIdle, type Call, type Made } from './record';
import type { Approval } from './go-on';
import type { FileChoice } from './offers';

export type Consent = Pick<Approval, 'user' | 'authority' | 'membershipId'>;
export type Kind = 'visit' | 'go_on' | 'undo' | 'carry_on' | 'restore' | 'return' | 'new_game' | 'add';
export class Act<T extends object> {
  readonly notices: Array<() => void> = [];
  constructor(
    readonly ctx: Context,
    readonly id: string,
    readonly table: string,
    readonly user: string,
    readonly kind: Kind,
    readonly campaign: string | null,
    readonly calls: Call[],
    readonly subject: T,
    readonly made: Made = {},
    public step = 1,
  ) {}
  static start<T extends object>(
    ctx: Context,
    table: string,
    who: Consent,
    kind: Kind,
    subject: T,
    calls: Call[],
    file?: FileChoice,
  ) {
    const { tables, db } = ctx;
    const row = tables.row(table);
    requireIdle(ctx, table);
    if (
      !row ||
      membership(ctx, table, who.user) !== who.membershipId ||
      (file?.owner && !ctx.personalAdventures.owned(who.user, file.listing.id))
    )
      throw changed();
    const id = newId('act');
    const campaign = row.campaign_id ? str(row, 'campaign_id') : null;
    db.run(
      `INSERT INTO acts(id,kind,table_id,asked_by,asked_as,authority,game_number,campaign_id,run,session_id,revision,adventure_id,subject_json,calls_json,made_json,step,status,created_at)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'{}',1,'pending',?)`,
      id,
      kind,
      table,
      who.user,
      who.membershipId,
      JSON.stringify(who.authority),
      tables.gameNumber(table),
      campaign,
      row.run ?? null,
      row.session_id ?? null,
      ctx.game.held(table)?.revision ?? null,
      file?.listing.id ?? null,
      JSON.stringify(subject),
      JSON.stringify(calls),
      now(ctx.config.clock.now()),
    );
    return new Act(ctx, id, table, who.user, kind, campaign, calls, subject);
  }
  static load<T extends object>(ctx: Context, row: Row) {
    return new Act<T>(
      ctx,
      str(row, 'id'),
      str(row, 'table_id'),
      str(row, 'asked_by'),
      str(row, 'kind') as Kind,
      str(row, 'campaign_id'),
      json(row, 'calls_json'),
      json(row, 'subject_json'),
      json(row, 'made_json'),
      Number(row.step),
    );
  }
  guard() {
    if (
      !this.ctx.db.get(
        `SELECT 1 FROM acts a JOIN tables t ON t.id=a.table_id WHERE a.id=? AND a.status='pending' AND t.game_number=a.game_number AND t.session_id IS a.session_id AND t.campaign_id IS a.campaign_id AND t.run IS a.run`,
        this.id,
      )
    )
      throw changed();
  }
  find(kind: Call['kind']) {
    return this.calls.findLast((c) => c.kind === kind);
  }
  run<R>(c: Call) {
    return perform<R>(this.ctx, this.id, this.calls, c);
  }
  write(step: number, c?: Call, answer?: unknown) {
    if (c) {
      c.result = 'answered';
      c.answer = answer;
    }
    this.step = step;
    this.ctx.db.run(
      'UPDATE acts SET subject_json=?,calls_json=?,made_json=?,step=? WHERE id=?',
      JSON.stringify(this.subject),
      JSON.stringify(this.calls),
      JSON.stringify(this.made),
      step,
      this.id,
    );
  }
  end(status: 'done' | 'refused' | 'superseded' = 'done', cause: string | null = null) {
    finish(this.ctx, this.id, status, cause);
  }
  announce() {
    for (const send of this.notices.splice(0)) send();
  }
}
