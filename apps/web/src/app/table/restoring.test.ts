import type { RestoreQuestion, RestoreQuestionEnd } from '@bxvtt/shared/protocol';
import { describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '../testing/fixtures';
import { restoreEndNotice } from './restoring';

const snapshot = fixtureSnapshot('exploring', 'player');
const [first] = snapshot.table.members;
if (first === undefined) throw new Error('The fixture has nobody in it.');
const person = (user_id: string, name: string) => ({ ...first, user_id, name });
const table = {
  ...snapshot.table,
  members: [person('ana', 'Ana'), person('ben', 'Ben'), person('cy', 'Cy')],
};
const lost = { ...table, game: table.game && { ...table.game, missing: true } };

const question = { id: 'q', user_id: 'ana', waiting: ['cy'], agreed: ['ben'] } as unknown as RestoreQuestion;
const end = (over: Partial<RestoreQuestionEnd>): RestoreQuestionEnd => ({
  id: 'q',
  user_id: 'ana',
  reason: 'refused',
  by_user_id: null,
  unanswered: [],
  problem: null,
  ...over,
});
const title = (ended: RestoreQuestionEnd, userId: string, at = table) =>
  restoreEndNotice(ended, question, at, userId)?.title ?? null;

describe('restoreEndNotice', () => {
  it('tells only the person who asked of a refusal, and says less when there is no play to go on with', () => {
    const refused = end({ by_user_id: 'cy' });
    expect(title(refused, 'ana')).toBe('Cy wants to keep playing.');
    expect(title(refused, 'ana', lost)).toBe("Cy doesn't want to restore this save.");
    expect(title(refused, 'ben')).toBeNull();
    expect(title(refused, 'cy')).toBeNull();
  });

  it('names everyone who did not answer', () => {
    const lapsed = end({ reason: 'lapsed', unanswered: ['ben', 'cy'] });
    expect(title(lapsed, 'ana')).toBe("Ben and Cy didn't answer, so play goes on.");
    expect(title(lapsed, 'ana', lost)).toBe("Ben and Cy didn't answer, so nothing was restored.");
    expect(title(lapsed, 'ben')).toBeNull();
  });

  it('tells the person who asked and those who agreed why a restore failed, but not who deleted the save', () => {
    const problem = { code: 'not_found', detail: "Cy deleted the save, so it can't be restored." };
    const deleted = end({ reason: 'failed', by_user_id: 'cy', problem: problem as never });
    for (const id of ['ana', 'ben']) expect(title(deleted, id)).toBe(problem.detail);
    expect(title(deleted, 'cy')).toBeNull();
    const unsaved = { code: 'restore_not_saved', detail: 'It went wrong.' };
    expect(
      restoreEndNotice(end({ reason: 'failed', problem: unsaved as never }), question, table, 'ben'),
    ).toEqual({ title: "Couldn't restore the save", detail: 'It went wrong.' });
    const old = { code: 'save_unreadable', detail: "This save can't be restored. The game was updated." };
    expect(
      restoreEndNotice(end({ reason: 'failed', problem: old as never }), question, table, 'ana')?.detail,
    ).toBe('The game was updated.');
  });

  it('says nothing when the save is restored or the question is taken back', () => {
    for (const reason of ['restored', 'withdrawn'] as const) expect(title(end({ reason }), 'ana')).toBeNull();
  });
});
