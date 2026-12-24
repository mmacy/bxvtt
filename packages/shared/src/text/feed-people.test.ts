import { describe, expect, it } from 'vitest';
import {
  creatureNames,
  describeEvent,
  describeEvents,
  describeGameEntry,
  describeRejection,
  describeRoll,
  emptyContext,
  encounterAudience,
  encounterOutcomeSentence,
  contextFromPlayerView,
  extendContextWithReferee,
  isProperLabel,
  type LooseEvent,
  type TextContext,
} from './index';
import type { EntryNames } from '../protocol';

// People in the feed (mmacy/bxvtt#230 and #232): a label that starts with "the", and lines that name the groups
// the party faces instead of "the monsters".

const event = (fields: Record<string, unknown>): LooseEvent =>
  ({ visibility: 'player', ...fields }) as unknown as LooseEvent;

/** Tomas and Osric, facing one warden whose author wrote its label as `The warden`. */
function warden(): TextContext {
  const ctx = emptyContext();
  ctx.members['character-0001'] = { name: 'Tomas' };
  ctx.members['character-0002'] = { name: 'Osric' };
  ctx.groups['group-0001'] = { label: 'The warden', labelPlural: 'The wardens', count: 1, size: 1 };
  ctx.monsters['monster-0001'] = { label: 'The warden', labelPlural: 'The wardens', tableName: 'The warden' };
  return ctx;
}

/** Tomas and Osric, facing 3 goblins. */
function goblins(): TextContext {
  const ctx = emptyContext();
  ctx.members['character-0001'] = { name: 'Tomas' };
  ctx.members['character-0002'] = { name: 'Osric' };
  ctx.groups['group-0001'] = { label: 'goblin', labelPlural: 'goblins', count: 3, size: 3 };
  return ctx;
}

/** Tomas and Osric, facing Mag Corrie alone. */
function magCorrie(): TextContext {
  const ctx = emptyContext();
  ctx.members['character-0001'] = { name: 'Tomas' };
  ctx.members['character-0002'] = { name: 'Osric' };
  ctx.groups['group-0001'] = { label: 'Mag Corrie', labelPlural: 'Mag Corries', count: 1, size: 1 };
  return ctx;
}

const line = (fields: Record<string, unknown>, ctx: TextContext) => describeEvent(event(fields), ctx).text;

describe('a label that starts with "the" (#230)', () => {
  it('is not a proper name, in either case', () => {
    expect(isProperLabel('The warden')).toBe(false);
    expect(isProperLabel('the warden')).toBe(false);
    expect(isProperLabel('Mag Corrie')).toBe(true);
  });

  it('adds no article when the party meets it or it joins', () => {
    for (const label of ['the warden', 'The warden']) {
      expect(
        line(
          {
            event_type: 'encounter_started',
            code: 'encounter.started',
            monster_name: label,
            count: 1,
            distance_feet: 30,
            group_labels: [label],
            group_counts: [1],
          },
          emptyContext(),
        ),
      ).toBe('The party meets the warden, 30 feet away.');
    }
    expect(
      line(
        {
          event_type: 'encounter_group_joined',
          code: 'encounter.group.joined',
          group_id: 'group-0002',
          label: 'the warden',
          label_plural: 'the wardens',
          count: 1,
          distance_feet: 30,
        },
        emptyContext(),
      ),
    ).toBe('The warden joins the encounter, 30 feet away.');
  });

  it('puts a count after the article', () => {
    expect(
      line(
        {
          event_type: 'encounter_started',
          code: 'encounter.started',
          monster_name: 'the warden',
          count: 3,
          distance_feet: 30,
          group_labels: ['the warden'],
          group_labels_plural: ['the wardens'],
          group_counts: [3],
        },
        emptyContext(),
      ),
    ).toBe('The party meets the 3 wardens, 30 feet away.');
  });

  it('names the group, one creature, a defeat, and a true form without another article', () => {
    const ctx = warden();
    expect(
      line(
        {
          event_type: 'parley_answered',
          code: 'encounter.parley.answered',
          character_id: 'character-0002',
          stance: 'hostile',
          changed: false,
        },
        ctx,
      ),
    ).toBe('Osric talks to the warden, who stays hostile.');
    expect(
      line(
        {
          event_type: 'attack_rolled',
          code: 'combat.attack.hit',
          attacker_id: 'monster-0001',
          defender_id: 'character-0001',
          attack_name: 'weapon',
          roll: 15,
          modifier: 0,
          total: 15,
          required: 12,
        },
        ctx,
      ),
    ).toBe('The warden hits Tomas.');
    const defeated = describeEvents(
      [
        event({
          event_type: 'monster_defeated',
          code: 'battle.monster.defeated',
          monster_id: 'monster-0001',
          group_id: 'group-0001',
          outcome: 'slain',
          xp: 35,
        }),
      ],
      ctx,
    );
    expect(defeated.map((l) => l.text)).toEqual([
      'The party defeats the warden, worth 35 experience points.',
    ]);
    const pilgrim = emptyContext();
    pilgrim.monsters['monster-0005'] = { label: 'pilgrim', labelPlural: 'pilgrims', tableName: 'Pilgrim' };
    expect(
      line(
        {
          event_type: 'monster_revealed',
          code: 'battle.monster.revealed',
          monster_id: 'monster-0005',
          group_id: 'group-0003',
          display_name: 'the warden',
        },
        pilgrim,
      ),
    ).toBe('A pilgrim reverts to its true form: the warden.');
  });

  it('takes a singular possessive in the referee log', () => {
    const ctx = warden();
    expect(
      line(
        {
          event_type: 'hit_effect_due',
          code: 'combat.hit_effect.due',
          visibility: 'referee',
          monster_id: 'monster-0001',
          target_id: 'character-0001',
          attack_name: 'curse',
          effect: 'curse',
        },
        ctx,
      ),
    ).toBe("Ruling due: Tomas fails to resist the warden's curse.");
    expect(
      line(
        {
          event_type: 'group_morale_set',
          code: 'referee.group.morale_set',
          visibility: 'referee',
          group_id: 'group-0001',
          score: 7,
        },
        ctx,
      ),
    ).toBe("The referee sets the warden's morale to 7.");
    expect(
      line(
        {
          event_type: 'monsters_spawned',
          code: 'referee.monsters.spawned',
          visibility: 'referee',
          monster_ids: ['monster-0009'],
          template_id: 'warden',
          display_name: 'the warden',
          display_name_plural: 'the wardens',
        },
        emptyContext(),
      ),
    ).toBe('The referee spawns the warden.');
  });

  it('drops the article from a numbered table name', () => {
    const names = creatureNames([
      {
        id: 'group-0001',
        label: 'the guard',
        members: [
          { id: 'monster-0001', status: 'alive' },
          { id: 'monster-0002', status: 'alive' },
        ],
      },
    ]);
    expect(names.map((name) => name.name)).toEqual(['Guard 1', 'Guard 2']);
  });
});

describe('the groups in the feed (#232)', () => {
  const stance = (value: string) => ({
    event_type: 'stance_changed',
    code: 'encounter.stance.changed',
    stance: value,
    cause: 'opened',
  });

  it('names the group in the opening stance, with a verb that agrees', () => {
    expect(line(stance('attacks'), goblins())).toBe('The goblins attack.');
    expect(line(stance('hostile'), magCorrie())).toBe('Mag Corrie is hostile.');
    expect(line(stance('uncertain'), goblins())).toBe('The goblins are uncertain.');
    expect(line(stance('indifferent'), magCorrie())).toBe('Mag Corrie takes no interest in the party.');
    expect(line(stance('friendly'), goblins())).toBe('The goblins are friendly.');
    expect(line(stance('wary'), magCorrie())).toBe('Mag Corrie seems wary.');
  });

  it('builds the reaction roll from the stance sentence, keeping a proper name', () => {
    const roll = (ctx: TextContext) =>
      line(
        {
          event_type: 'reaction_rolled',
          code: 'encounter.reaction.rolled',
          visibility: 'referee',
          result: 'hostile',
          roll: 3,
          modifier: 0,
          total: 3,
        },
        ctx,
      );
    expect(roll(goblins())).toBe('Reaction roll: the goblins are hostile.');
    expect(roll(magCorrie())).toBe('Reaction roll: Mag Corrie is hostile.');
  });

  it('says "they" only right after the name, and repeats one creature\'s name', () => {
    const started = (ctx: TextContext, label: string, n: number) =>
      line(
        {
          event_type: 'encounter_started',
          code: 'encounter.started',
          monster_name: label,
          count: n,
          distance_feet: 60,
          group_labels: [label],
          group_counts: [n],
          party_surprised: false,
          monsters_surprised: true,
        },
        ctx,
      );
    expect(started(goblins(), 'goblin', 3)).toBe(
      'The party meets 3 goblins, 60 feet away. They are surprised.',
    );
    expect(started(warden(), 'The warden', 1)).toBe(
      'The party meets the warden, 60 feet away. The warden is surprised.',
    );
    expect(started(emptyContext(), 'goblin', 1)).toBe(
      'The party meets a goblin, 60 feet away. The goblin is surprised.',
    );
  });

  it('names the side in surprise, initiative, the chase, and a door', () => {
    expect(
      line(
        {
          event_type: 'surprise_rolled',
          code: 'encounter.surprise.rolled',
          side: 'monsters',
          surprised: false,
        },
        magCorrie(),
      ),
    ).toBe('Mag Corrie is not surprised.');
    const initiative = describeEvent(
      event({
        event_type: 'initiative_rolled',
        code: 'battle.initiative.rolled',
        mode: 'side',
        entries: [
          { key: 'party', rolls: [2], modifier: 0, total: 2 },
          { key: 'monsters', rolls: [4], modifier: 0, total: 4 },
        ],
        order: ['group-0001', 'character-0001'],
      }),
      goblins(),
    );
    expect(initiative.text).toBe('The goblins win initiative and act first.');
    expect(initiative.detail).toBe('Party rolled 2. The goblins rolled 4.');
    expect(line({ event_type: 'evasion', code: 'encounter.evasion.failed' }, magCorrie())).toBe(
      'Mag Corrie gives chase.',
    );
    expect(line({ event_type: 'pursuit', code: 'encounter.pursuit.distracted', round: 2 }, goblins())).toBe(
      'The goblins stop for what the party dropped.',
    );
    expect(line({ event_type: 'pursuit', code: 'encounter.pursuit.caught', round: 3 }, magCorrie())).toBe(
      'Mag Corrie catches the party.',
    );
  });

  it('reads the outcome of an encounter with the group', () => {
    const ended = (outcome: string, ctx: TextContext) =>
      describeEvent(event({ event_type: 'encounter_ended', code: 'encounter.ended', outcome }), ctx);
    // A fight's end reads "The encounter ends." with the outcome as its detail.
    expect(ended('victory', goblins())).toMatchObject({
      text: 'The encounter ends.',
      detail: 'The party wins the fight.',
    });
    // An encounter that can end with no battle states its outcome in the line itself, with no detail.
    const told = (outcome: string, ctx: TextContext) => {
      const described = ended(outcome, ctx);
      expect(described.detail).toBeUndefined();
      return described.text;
    };
    expect(told('evaded', goblins())).toBe('The party gets away from the goblins.');
    expect(told('turned', goblins())).toBe('The undead are driven off.');
    expect(told('parley', magCorrie())).toBe('The party and Mag Corrie come to terms.');
    // Creatures who go their own way after a wait leave as much as the party does. After **Part ways** the party leaves.
    expect(told('departed', { ...goblins(), command: 'wait' })).toBe('The party and the goblins part ways.');
    expect(told('departed', magCorrie())).toBe('The party and Mag Corrie part ways.');
    expect(told('departed', { ...magCorrie(), command: 'part_ways' })).toBe('The party leaves Mag Corrie.');
    expect(encounterOutcomeSentence('evaded', { text: 'the monsters', plural: true })).toBe(
      'The party gets away from the monsters.',
    );
  });

  it('reads an evasion that ends the encounter once, as the outcome, and keeps it when nothing follows', () => {
    const slip = event({ event_type: 'evasion', code: 'encounter.evasion.succeeded' });
    const ended = event({ event_type: 'encounter_ended', code: 'encounter.ended', outcome: 'evaded' });
    expect(describeEvents([slip, ended], goblins()).map((described) => described.text)).toEqual([
      'The party gets away from the goblins.',
    ]);
    expect(describeEvents([slip], goblins()).map((described) => described.text)).toEqual([
      'The party slips away.',
    ]);
  });

  it('falls back to "the monsters" only when the context knows no group', () => {
    expect(encounterAudience(emptyContext())).toEqual({ text: 'the monsters', plural: true });
    expect(line(stance('hostile'), emptyContext())).toBe('The monsters are hostile.');
  });
});

describe('a feed entry', () => {
  const names = {
    members: { 'character-0001': 'Tomas' },
    groups: { 'group-0001': { label: 'guard', label_plural: 'guards', count: 2, size: 2 } },
    monsters: {},
    items: {},
  };
  const unanswered = {
    command_type: 'parley',
    actor_id: 'character-0001',
    events: [
      event({
        event_type: 'parley_unanswered',
        code: 'encounter.parley.unanswered',
        character_id: 'character-0001',
      }),
    ],
  };

  it('answers an unanswered parley with the stance it recorded', () => {
    const lines = describeGameEntry(
      { ...unanswered, names: { ...names, stance: 'hostile' } },
      emptyContext(),
    );
    expect(lines.map((l) => l.text)).toEqual(['Tomas talks to the guards, who stay hostile.']);
  });

  it("says the group won't listen when the entry recorded no stance", () => {
    const lines = describeGameEntry({ ...unanswered, names }, emptyContext());
    expect(lines.map((l) => l.text)).toEqual(["Tomas talks to the guards, who won't listen."]);
  });

  it('names only the groups the entry recorded, never those of a later encounter', () => {
    const later = emptyContext();
    later.groups['group-0007'] = { label: 'wolf', labelPlural: 'wolves', count: 4, size: 4 };
    const entry = {
      command_type: 'evade',
      actor_id: null,
      events: [event({ event_type: 'evasion', code: 'encounter.evasion.failed' })],
      names,
    };
    expect(describeGameEntry(entry, later).map((l) => l.text)).toEqual(['The guards give chase.']);
  });

  it('names only the recorded groups in a quiet wait', () => {
    const later = emptyContext();
    later.groups['group-0007'] = { label: 'wolf', labelPlural: 'wolves', count: 4, size: 4 };
    const wait = (entryNames?: EntryNames) =>
      describeGameEntry(
        { command_type: 'wait', actor_id: null, events: [], ...(entryNames ? { names: entryNames } : {}) },
        later,
      ).map((l) => l.text);
    expect(wait(names)).toEqual(['The party waits. The guards hold back.']);
    expect(wait({ ...names, groups: {} })).toEqual(['The party waits.']);
  });

  it('reads a parley from before osrlib 2.29.0 as two lines', () => {
    const lines = describeGameEntry(
      {
        command_type: 'parley',
        actor_id: 'character-0001',
        events: [
          event({ event_type: 'stance_changed', code: 'encounter.stance.changed', stance: 'hostile' }),
        ],
        names,
      },
      emptyContext(),
    );
    expect(lines.map((l) => l.text)).toEqual(['Tomas talks to the guards.', 'The guards are hostile.']);
  });

  it('no longer counts a group whose last creature died earlier in the entry', () => {
    const lines = describeGameEntry(
      {
        command_type: 'evade',
        actor_id: null,
        events: [
          event({ event_type: 'death', code: 'combat.death.died', target_id: 'monster-0003' }),
          event({ event_type: 'evasion', code: 'encounter.evasion.failed' }),
        ],
        names: {
          ...names,
          groups: {
            ...names.groups,
            'group-0002': { label: 'goblin', label_plural: 'goblins', count: 0, size: 1, count_before: 1 },
          },
          monsters: { 'monster-0003': { label: 'goblin', label_plural: 'goblins', group_id: 'group-0002' } },
        },
      },
      emptyContext(),
    );
    expect(lines.map((l) => l.text).at(-1)).toBe('The guards give chase.');
  });
});

describe('an attack by a named person (lead ruling 1)', () => {
  it('leaves the attack out, and keeps "its" for a creature', () => {
    const ctx = magCorrie();
    ctx.monsters['monster-0001'] = {
      label: 'Mag Corrie',
      labelPlural: 'Mag Corries',
      tableName: 'Mag Corrie',
    };
    ctx.monsters['monster-0002'] = { label: 'wolf', labelPlural: 'wolves', tableName: 'Wolf' };
    const attack = (attacker: string, attackName: string) =>
      event({
        event_type: 'attack_rolled',
        code: 'combat.attack.hit',
        attacker_id: attacker,
        defender_id: 'character-0001',
        attack_name: attackName,
      });
    const damage = (attacker: string, amount: number) =>
      event({
        event_type: 'damage_dealt',
        code: 'combat.damage.dealt',
        attacker_id: attacker,
        target_id: 'character-0001',
        amount,
        rolls: [amount],
        keys: [],
      });
    expect(describeEvents([attack('monster-0001', 'dagger'), damage('monster-0001', 3)], ctx)[0]?.text).toBe(
      'Mag Corrie hits Tomas for 3 damage.',
    );
    expect(describeEvents([attack('monster-0002', 'bite')], ctx)[0]?.text).toBe(
      'A wolf hits Tomas with its bite.',
    );
    ctx.monsters['npc-0001'] = { label: 'adventurer', labelPlural: 'adventurers', name: 'Brother Anselm' };
    expect(describeEvents([attack('npc-0001', 'fist')], ctx)[0]?.text).toBe('Brother Anselm hits Tomas.');
  });
});

describe('the other side outside the feed (#237)', () => {
  it('leaves the attack out for an attacker whose label starts with "the"', () => {
    const ctx = warden();
    const attack = event({
      event_type: 'attack_rolled',
      code: 'combat.attack.hit',
      attacker_id: 'monster-0001',
      defender_id: 'character-0001',
      attack_name: 'sword',
    });
    const damage = event({
      event_type: 'damage_dealt',
      code: 'combat.damage.dealt',
      attacker_id: 'monster-0001',
      target_id: 'character-0001',
      amount: 3,
      rolls: [3],
      keys: [],
    });
    expect(describeEvents([attack, damage], ctx)[0]?.text).toBe('The warden hits Tomas for 3 damage.');
  });

  it('names the groups in a refused back-stab, with the verb that agrees', () => {
    const params = { character: 'character-0002' };
    const refusal = { code: 'battle.declaration.back_stab_target_aware', params };
    expect(describeRejection(refusal, goblins())).toBe('The goblins have noticed Osric.');
    expect(describeRejection(refusal, warden())).toBe('The warden has noticed Osric.');
  });

  it('names only the groups still chasing the party when talk is refused', () => {
    const ctx = goblins();
    ctx.groups['group-0001'] = {
      label: 'goblin',
      labelPlural: 'goblins',
      count: 3,
      size: 3,
      pursuing: false,
    };
    ctx.groups['group-0002'] = { label: 'Mag Corrie', labelPlural: 'Mag Corries', count: 1, pursuing: true };
    expect(describeRejection({ code: 'encounter.parley.mid_pursuit' }, ctx)).toBe(
      'Mag Corrie is chasing the party.',
    );
    ctx.groups['group-0001'] = { label: 'goblin', labelPlural: 'goblins', count: 3, size: 3, pursuing: true };
    expect(describeRejection({ code: 'encounter.parley.mid_pursuit' }, ctx)).toBe(
      'The goblins and Mag Corrie are chasing the party.',
    );
  });

  it('names the groups in the surprise roll row', () => {
    const row = describeRoll(
      event({ event_type: 'surprise_rolled', code: 'encounter.surprise.rolled', side: 'monsters', roll: 2 }),
      magCorrie(),
    );
    expect(row?.label).toBe('Surprise for Mag Corrie');
  });

  it('leaves out a group that fled, and keeps the player counts under the referee lens', () => {
    const view = {
      party: [],
      encounter: {
        groups: [
          { id: 'group-0001', label: 'goblin', label_plural: 'goblins', count: 3 },
          { id: 'group-0002', label: 'wolf', label_plural: 'wolves', count: 2, fled: true },
          { id: 'group-0003', label: 'Mag Corrie', label_plural: 'Mag Corries', count: 0 },
        ],
      },
    };
    const ctx = contextFromPlayerView(view);
    expect(encounterAudience(ctx)).toEqual({ text: 'the goblins', plural: true });
    const referee = extendContextWithReferee(ctx, {
      encounter: {
        groups: view.encounter.groups.map(({ id, label, label_plural }) => ({ id, label, label_plural })),
      },
    });
    expect(encounterAudience(referee)).toEqual({ text: 'the goblins', plural: true });
  });
});
