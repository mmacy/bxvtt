import type { MemberView, Rejection } from '@bxvtt/shared/bxapi';
import { emptyContext } from '@bxvtt/shared/text';
import { describe, expect, it } from 'vitest';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { offerFor, type MemberAction, type RejectionMap } from './refusals';

/** Brenna and Tamsin are fighters, Wren is a thief, and Osric is a cleric. */
const party: MemberView[] = (() => {
  const game = fixtureSnapshot('exploring', 'referee').game;
  if (game === null) throw new Error('The fixture has no game.');
  return game.view.party;
})();

const [brenna, wren, osric, tamsin] = party;
if (!brenna || !wren || !osric || !tamsin) throw new Error('The fixture party changed.');

const text = emptyContext();
const reject = (code: string): Rejection => ({ code, params: {} });

/** A map where each member has the codes given, and an empty entry otherwise. */
function mapOf(codes: Record<string, string[]>): RejectionMap {
  return Object.fromEntries(party.map((member) => [member.id, (codes[member.id] ?? []).map(reject)]));
}

const LISTEN: MemberAction = { kind: 'listen' };
const SEARCH: MemberAction = { kind: 'search', searchKind: 'secret_doors' };
const PICK: MemberAction = { kind: 'pick_lock' };

function reason(
  action: MemberAction,
  map: RejectionMap,
  considered: readonly MemberView[] = party,
): string | null {
  const offer = offerFor(action, considered, party, map, text);
  return offer.kind === 'refused' ? offer.reason : null;
}

describe('offerFor, from the rejection maps', () => {
  it('leaves out a member whose entry names a rejection, and keeps the others in party order', () => {
    const offer = offerFor(
      LISTEN,
      party,
      party,
      mapOf({ [brenna.id]: ['exploration.listen.already_tried'] }),
      text,
    );
    expect(offer).toEqual({ kind: 'offered', members: [wren, osric, tamsin] });
  });

  it('offers a member whose entry is empty, whatever the other members did', () => {
    const everyoneButOsric = Object.fromEntries(
      [brenna, wren, tamsin].map((member) => [member.id, ['exploration.listen.already_tried']]),
    );
    expect(offerFor(LISTEN, party, party, mapOf(everyoneButOsric), text)).toEqual({
      kind: 'offered',
      members: [osric],
    });
  });

  it('offers a member the map does not list, such as one who joined after the view was built', () => {
    const map = { [brenna.id]: [reject('exploration.listen.already_tried')] };
    expect(offerFor(LISTEN, party, party, map, text)).toEqual({
      kind: 'offered',
      members: [wren, osric, tamsin],
    });
  });

  it('says "Everyone" when every living member already listened', () => {
    const everyone = Object.fromEntries(party.map((m) => [m.id, ['exploration.listen.already_tried']]));
    expect(reason(LISTEN, mapOf(everyone))).toBe('Everyone has already listened at this door.');
  });

  it('names two members who both tried, and keeps "Everyone" for the whole living party', () => {
    const tried = Object.fromEntries(
      [brenna, wren].map((member) => [member.id, ['exploration.listen.already_tried']]),
    );
    expect(reason(LISTEN, mapOf(tried), [brenna, wren])).toBe(
      'Brenna and Wren have already listened at this door.',
    );
  });

  it('names one member with "has"', () => {
    expect(reason(LISTEN, mapOf({ [osric.id]: ['exploration.listen.already_tried'] }), [osric])).toBe(
      'Osric has already listened at this door.',
    );
  });

  it('words darkness first and an attempt already made second, each for the members with that cause', () => {
    const map = mapOf({
      [brenna.id]: ['exploration.action.requires_light'],
      [wren.id]: ['exploration.action.requires_light'],
      [osric.id]: ['exploration.action.requires_light'],
      [tamsin.id]: ['exploration.search.already_tried'],
    });
    expect(reason(SEARCH, map)).toBe(
      "It's too dark for Brenna, Wren, and Osric to search. Tamsin has already searched here for secret doors.",
    );
  });

  it('says "anyone" after "for" when the dark keeps the whole party from acting', () => {
    const dark = Object.fromEntries(party.map((m) => [m.id, ['exploration.action.requires_light']]));
    expect(reason(SEARCH, mapOf(dark))).toBe("It's too dark for anyone to search.");
    expect(reason(LISTEN, mapOf(dark), [wren])).toBe("It's too dark for Wren to listen.");
  });

  it('names at most two causes, in the order dark, already tried, cannot act', () => {
    const map = mapOf({
      [brenna.id]: ['exploration.action.requires_light'],
      [wren.id]: ['exploration.listen.already_tried'],
      [osric.id]: ['session.command.member_incapacitated'],
      [tamsin.id]: ['session.command.member_incapacitated'],
    });
    expect(reason(LISTEN, map)).toBe(
      "It's too dark for Brenna to listen. Wren has already listened at this door.",
    );
    const noDark = mapOf({
      [wren.id]: ['exploration.listen.already_tried'],
      [osric.id]: ['session.command.member_incapacitated'],
    });
    expect(reason(LISTEN, noDark, [wren, osric])).toBe(
      "Wren has already listened at this door. Osric can't act right now.",
    );
  });

  it('counts a member with two codes under each cause', () => {
    const map = mapOf({
      [wren.id]: ['exploration.action.requires_light', 'exploration.listen.already_tried'],
    });
    expect(reason(LISTEN, map, [wren])).toBe(
      "It's too dark for Wren to listen. Wren has already listened at this door.",
    );
  });

  it('words each kind of search', () => {
    const tried = Object.fromEntries(party.map((m) => [m.id, ['exploration.search.already_tried']]));
    expect(reason({ kind: 'search', searchKind: 'room_traps' }, mapOf(tried))).toBe(
      'Everyone has already searched here for room traps.',
    );
    expect(reason({ kind: 'search', searchKind: 'construction' }, mapOf(tried))).toBe(
      'Everyone has already searched here for construction tricks.',
    );
  });

  it('words a lock the thief cannot try again, and a thief with no tools', () => {
    expect(
      reason(
        PICK,
        mapOf({
          [wren.id]: ['exploration.lock.locked_out'],
          [brenna.id]: ['exploration.lock.not_a_thief'],
          [osric.id]: ['exploration.lock.not_a_thief'],
          [tamsin.id]: ['exploration.lock.not_a_thief'],
        }),
      ),
    ).toBe("Wren can't try this lock again until they gain a level.");
    expect(reason(PICK, mapOf({ [wren.id]: ['exploration.lock.no_tools'] }), [wren])).toBe(
      "Wren has no thieves' tools.",
    );
  });

  it('never names a member who could never pick a lock, and hides the action when no one could', () => {
    const notThieves = Object.fromEntries(party.map((m) => [m.id, ['exploration.lock.not_a_thief']]));
    expect(offerFor(PICK, party, party, mapOf(notThieves), text)).toEqual({ kind: 'hidden' });
    const dark = {
      ...notThieves,
      [wren.id]: ['exploration.action.requires_light'],
    };
    expect(reason(PICK, mapOf(dark))).toBe("It's too dark for Wren to pick the lock.");
  });

  it('leaves Pick lock out of the menu once a thief learned the door has no lock', () => {
    const map = mapOf({
      [wren.id]: ['exploration.lock.not_locked'],
      [brenna.id]: ['exploration.lock.not_a_thief'],
    });
    expect(offerFor(PICK, party, party, map, text)).toEqual({ kind: 'hidden' });
  });

  it('leaves Pick lock out of the menu once every thief meets a wizard lock the party knows of', () => {
    const map = mapOf({
      [wren.id]: ['exploration.lock.wizard_locked'],
      [brenna.id]: ['exploration.lock.not_a_thief'],
      [osric.id]: ['exploration.lock.not_a_thief'],
      [tamsin.id]: ['exploration.lock.not_a_thief'],
    });
    expect(offerFor(PICK, party, party, map, text)).toEqual({ kind: 'hidden' });
  });

  it('words Check for traps and Disarm trap, and never names a code the menu cannot reach', () => {
    const inspect: MemberAction = { kind: 'inspect' };
    const remove: MemberAction = { kind: 'remove_trap' };
    expect(reason(inspect, mapOf({ [wren.id]: ['exploration.search.already_tried'] }), [wren])).toBe(
      'Wren has already checked this treasure for traps.',
    );
    expect(reason(remove, mapOf({ [wren.id]: ['exploration.search.already_tried'] }), [wren])).toBe(
      'Wren has already tried to disarm this trap.',
    );
    expect(reason(remove, mapOf({ [wren.id]: ['exploration.action.requires_light'] }), [wren])).toBe(
      "It's too dark for Wren to disarm the trap.",
    );
    const unreachable = mapOf({
      [wren.id]: ['exploration.feature.unknown'],
      [brenna.id]: ['exploration.trap.not_a_thief'],
    });
    expect(offerFor(remove, [wren, brenna], party, unreachable, text)).toEqual({ kind: 'hidden' });
    const resolved = mapOf({ [wren.id]: ['exploration.trap.already_resolved'] });
    expect(offerFor(remove, [wren], party, resolved, text)).toEqual({ kind: 'hidden' });
  });

  it("uses bxapi's own words for a code it does not word, such as one bxapi adds later", () => {
    const map = mapOf({ [wren.id]: ['exploration.door.locked'] });
    expect(reason(LISTEN, map, [wren])).toBe(
      'The door is locked. Have a thief pick the lock, or find another way.',
    );
  });
});

describe('offerFor, for a member who cannot act', () => {
  const incapacitated = 'session.command.member_incapacitated';
  const notAThief = (action: string) => `exploration.${action}.not_a_thief`;

  it('leaves out a sleeping member the engine says is not a thief, and names a thief who cannot act', () => {
    // From osrlib 2.15 the engine checks the class before whether a member can act, so a sleeping fighter gets
    // not_a_thief and a sleeping thief gets member_incapacitated.
    const map = mapOf({
      [brenna.id]: [notAThief('lock')],
      [wren.id]: [incapacitated],
      [osric.id]: [notAThief('lock')],
      [tamsin.id]: [notAThief('lock')],
    });
    expect(offerFor(PICK, party, party, map, text)).toEqual({
      kind: 'refused',
      reason: "Wren can't act right now.",
    });
    const traps = mapOf({
      [brenna.id]: [notAThief('trap')],
      [osric.id]: [notAThief('trap')],
      [tamsin.id]: [notAThief('trap')],
    });
    expect(offerFor({ kind: 'inspect' }, [brenna, osric, tamsin], party, traps, text)).toEqual({
      kind: 'hidden',
    });
    expect(offerFor({ kind: 'remove_trap' }, [brenna, osric, tamsin], party, traps, text)).toEqual({
      kind: 'hidden',
    });
  });

  it('still names a sleeping member for an action anyone can take', () => {
    const map = mapOf({ [brenna.id]: [incapacitated], [wren.id]: [incapacitated] });
    expect(offerFor(LISTEN, [brenna, wren], party, map, text)).toEqual({
      kind: 'refused',
      reason: "Brenna and Wren can't act right now.",
    });
  });
});

describe('offerFor, for a view from a stored game', () => {
  it('offers every considered member when the view has no map, or an empty one', () => {
    expect(offerFor(LISTEN, party, party, undefined, text)).toEqual({ kind: 'offered', members: party });
    expect(offerFor(LISTEN, party, party, {}, text)).toEqual({ kind: 'offered', members: party });
    expect(offerFor(SEARCH, [], party, {}, text)).toEqual({ kind: 'hidden' });
  });

  it("keeps today's thief filter for an action only a thief can take", () => {
    const thief = (member: MemberView) => member.id === wren.id;
    expect(offerFor(PICK, party, party, {}, text, thief)).toEqual({ kind: 'offered', members: [wren] });
    expect(offerFor(PICK, [brenna, osric], party, undefined, text, thief)).toEqual({ kind: 'hidden' });
  });

  it('does not use the filter once the view has the map, because the map says who could never take it', () => {
    const map = mapOf({ [brenna.id]: ['exploration.lock.not_a_thief'] });
    const noOne = () => false;
    expect(offerFor(PICK, party, party, map, text, noOne)).toEqual({
      kind: 'offered',
      members: [wren, osric, tamsin],
    });
  });
});
