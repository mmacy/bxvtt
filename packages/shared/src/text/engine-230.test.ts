import { describe, expect, it } from 'vitest';
import { describeEvent, describeEvents, emptyContext, type LooseEvent, type TextContext } from './index';

/** A party of three. */
function context(): TextContext {
  const ctx = emptyContext();
  ctx.members['character-0001'] = { name: 'Wren' };
  ctx.members['character-0002'] = { name: 'Osric' };
  ctx.members['character-0003'] = { name: 'Tamsin' };
  return ctx;
}

const event = (fields: Record<string, unknown>) =>
  ({ visibility: 'player', ...fields }) as unknown as LooseEvent;
const texts = (list: LooseEvent[]) => describeEvents(list, context()).map((line) => line.text);
const short = (id: string, kind: 'food' | 'water') => ({
  event_type: 'provisions',
  code: 'exploration.provisions.short',
  character_id: id,
  kind,
  from_id: null,
});
const meal = (id: string, kind: 'food' | 'water', from: string | null = null) => ({
  event_type: 'provisions',
  code: 'exploration.provisions.consumed',
  character_id: id,
  kind,
  from_id: from,
});

describe('osrlib 2.30.0 shared rations in the feed', () => {
  it('names the companion whose ration a member eats, and links both members', () => {
    const shared = describeEvent(event(meal('character-0002', 'food', 'character-0001')), context());
    expect(shared.text).toBe("Osric eats the day's food, shared by Wren.");
    expect(shared.actorIds).toEqual(['character-0002', 'character-0001']);
    expect(describeEvent(event(meal('character-0002', 'food')), context()).text).toBe(
      "Osric eats the day's food.",
    );
    expect(describeEvent(event(meal('character-0002', 'water')), context()).text).toBe(
      "Osric drinks the day's water.",
    );
  });

  it("counts a shared ration in the day's meal line, and adds a line for each giver in marching order", () => {
    const day = [
      meal('character-0001', 'food'),
      meal('character-0001', 'water'),
      meal('character-0002', 'food', 'character-0001'),
      meal('character-0002', 'water'),
      meal('character-0003', 'food', 'character-0001'),
      meal('character-0003', 'water'),
    ].map(event);
    const lines = describeEvents(day, context());
    expect(lines.map((line) => line.text)).toEqual([
      "The party eats and drinks the day's rations.",
      "Wren shares the day's food with Osric and Tamsin.",
    ]);
    expect(lines[1]?.actorIds).toEqual(['character-0001', 'character-0002', 'character-0003']);
  });

  it('names the givers in marching order', () => {
    const day = [
      meal('character-0002', 'food', 'character-0003'),
      meal('character-0002', 'water'),
      meal('character-0003', 'food'),
      meal('character-0003', 'water'),
      meal('character-0001', 'food', 'character-0002'),
      meal('character-0001', 'water'),
    ].map(event);
    expect(texts(day)).toEqual([
      "The party eats and drinks the day's rations.",
      "Osric shares the day's food with Wren.",
      "Tamsin shares the day's food with Osric.",
    ]);
  });

  it('reads a day with no shared ration as one line for the party', () => {
    const day = ['character-0001', 'character-0002', 'character-0003'].flatMap((id) => [
      meal(id, 'food'),
      meal(id, 'water'),
    ]);
    expect(texts(day.map(event))).toEqual(["The party eats and drinks the day's rations."]);
  });
});

describe("a day's meals when a member goes short", () => {
  it('says once what each member got, and keeps the short line bad with its member', () => {
    const day = [
      meal('character-0001', 'food'),
      meal('character-0001', 'water'),
      short('character-0002', 'food'),
      meal('character-0002', 'water'),
      meal('character-0003', 'food', 'character-0001'),
      meal('character-0003', 'water'),
    ].map(event);
    const lines = describeEvents(day, context());
    expect(lines.map((line) => line.text)).toEqual([
      "Wren and Tamsin eat and drink the day's rations.",
      'Osric has no food for the day.',
      "Osric drinks the day's water.",
      "Wren shares the day's food with Tamsin.",
    ]);
    expect(lines[1]).toMatchObject({ tone: 'bad', actorIds: ['character-0002'] });
  });

  it('reads one member short of food among members who eat their own', () => {
    const day = [
      meal('character-0001', 'food'),
      meal('character-0001', 'water'),
      meal('character-0002', 'food'),
      meal('character-0002', 'water'),
      short('character-0003', 'food'),
      meal('character-0003', 'water'),
    ].map(event);
    expect(texts(day)).toEqual([
      "Wren and Osric eat and drink the day's rations.",
      'Tamsin has no food for the day.',
      "Tamsin drinks the day's water.",
    ]);
  });

  it('reads the whole party short of food but watered, and the reverse', () => {
    const hungry = ['character-0001', 'character-0002', 'character-0003'].flatMap((id) => [
      short(id, 'food'),
      meal(id, 'water'),
    ]);
    const lines = describeEvents(hungry.map(event), context());
    expect(lines.map((line) => line.text)).toEqual([
      'The party has no food for the day.',
      "The party drinks the day's water.",
    ]);
    expect(lines[0]).toMatchObject({
      tone: 'bad',
      actorIds: ['character-0001', 'character-0002', 'character-0003'],
    });
    const thirsty = ['character-0001', 'character-0002', 'character-0003'].flatMap((id) => [
      meal(id, 'food'),
      short(id, 'water'),
    ]);
    expect(texts(thirsty.map(event))).toEqual([
      'The party has no water for the day.',
      "The party eats the day's food.",
    ]);
  });

  it('reads a day with no water events, as in town', () => {
    const fed = ['character-0001', 'character-0002', 'character-0003'].map((id) => meal(id, 'food'));
    expect(texts(fed.map(event))).toEqual(["The party eats the day's food."]);
    const day = [
      meal('character-0001', 'food'),
      short('character-0002', 'food'),
      short('character-0003', 'food'),
    ].map(event);
    expect(texts(day)).toEqual(["Wren eats the day's food.", 'Osric and Tamsin have no food for the day.']);
  });
});
