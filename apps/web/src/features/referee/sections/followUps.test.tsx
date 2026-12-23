import { emptyContext } from '@bxvtt/shared/text';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import bell from '../../../../../../adventures/the-drowned-bell.json';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { asAdventure, findArea, type Adventure, type CharacterSheet } from '../model/adventure';
import type { RefereeMember } from '../members';
import { RefereePanel } from '../RefereePanel';
import { commandResult, refereeApi } from '../testing/helpers';
import { forMembers, keyedSpawns, triggerCommands } from './FollowUps';

const bellAdventure = asAdventure(bell.payload as unknown as Record<string, unknown>) as Adventure;

/** A living player character, with the changes a test needs. */
function person(id: string, changes: Partial<RefereeMember> = {}): RefereeMember {
  return {
    id,
    name: id,
    classLine: 'Level 1 Fighter',
    current_hp: 6,
    max_hp: 6,
    conditions: [],
    packHidden: false,
    sharesAwards: false,
    checksLoyalty: false,
    ...changes,
  };
}

describe('follow-ups for a placed party', () => {
  it('spawns an area’s keyed monsters as the key writes them', () => {
    const warren = findArea(bellAdventure, 'drain_warren')?.area.encounter;
    if (!warren) throw new Error('no keyed encounter');
    expect(keyedSpawns(warren)).toEqual([
      { command_type: 'spawn_monsters', template_id: 'kobold', count_fixed: 6, distance_feet: 20 },
    ]);
  });

  it('fires a trigger by sending what it does, its journal line, and the record that it fired', () => {
    const talk = bellAdventure.triggers.find((t) => t.id === 'drain_folk_talk');
    if (!talk) throw new Error('no trigger');
    const commands = triggerCommands(talk, [], [], {
      members: {},
      groups: {},
      monsters: {},
      items: {},
      spells: {},
      areas: {},
      dungeons: {},
    });
    expect(commands.map((c) => c.command_type)).toEqual(['add_journal_entry', 'mark_trigger_fired']);
    expect(commands[1]).toMatchObject({ trigger_id: 'drain_folk_talk' });
  });

  it('has a companion wait for the end of an encounter that the trigger itself opens', () => {
    const talk = bellAdventure.triggers.find((t) => t.id === 'drain_folk_talk');
    if (!talk) throw new Error('no trigger');
    const join = { command_type: 'join_party', source: null, character_ref: 'osric-penn' } as const;
    const spawn = {
      command_type: 'spawn_monsters',
      source: null,
      template_id: 'goblin',
      count_fixed: 2,
      distance_feet: 30,
    };
    const trigger = { ...talk, consequences: [spawn, join] as unknown as typeof talk.consequences };
    const commands = triggerCommands(trigger, [], [], {
      members: {},
      groups: {},
      monsters: {},
      items: {},
      spells: {},
      areas: {},
      dungeons: {},
    });
    expect(commands[1]).toEqual({
      command_type: 'hold_until_encounter_ends',
      command: { ...join, source: 'trigger:drain_folk_talk' },
    });
  });
});

describe('a removal from whoever carries the item', () => {
  const member = (id: string, dead = false) => person(id, { current_hp: dead ? 0 : 6 });
  const sheet = (id: string, quantity: number) =>
    ({
      id,
      inventory: {
        items: [{ instance_type: 'item', template: { id: 'holy_water', name: 'Holy water' }, quantity }],
        wielded: [],
        rings: [],
        worn_armour: null,
        shield: null,
        valuables: [],
      },
    }) as unknown as CharacterSheet;
  // Alys is dead, Bram carries one vial, and Cora carries two. The sheets come in another order than the party.
  const party = [member('alys', true), member('bram'), member('cora')];
  const sheets = [sheet('cora', 2), sheet('alys', 5), sheet('bram', 1)];
  const removal = (quantity?: number) => ({
    command_type: 'remove_item',
    character_id: '@carrier',
    item_id: 'holy_water',
    ...(quantity === undefined ? {} : { quantity }),
  });

  it('names the first living member in marching order who carries the quantity', () => {
    expect(forMembers(removal(), party, sheets, emptyContext())).toEqual([
      { ...removal(), character_id: 'bram' },
    ]);
    expect(forMembers(removal(2), party, sheets, emptyContext())).toEqual([
      { ...removal(2), character_id: 'cora' },
    ]);
  });

  it('sends nothing when no living member carries enough', () => {
    expect(forMembers(removal(3), party, sheets, emptyContext())).toEqual([]);
  });
});

describe('selectors with retainers and companions', () => {
  const party = [
    person('mirel', { packHidden: true, sharesAwards: true }),
    person('brenna'),
    person('hild', { sharesAwards: true, checksLoyalty: true }),
    person('kael', { sharesAwards: true }),
  ];
  const ids = (command: Record<string, unknown> & { command_type: string }) =>
    forMembers(command, party, [], emptyContext()).map((sent) => sent.character_id ?? sent.member_id);

  it('passes by a companion the referee runs for goods, and counts them for experience', () => {
    expect(ids({ command_type: 'grant_coins', character_id: '@party' })).toEqual(['brenna', 'hild', 'kael']);
    expect(ids({ command_type: 'grant_item', character_id: '@first' })).toEqual(['brenna']);
    expect(ids({ command_type: 'award_xp', character_id: '@party' })).toHaveLength(4);
  });

  it('checks the loyalty of each retainer who can check', () => {
    expect(ids({ command_type: 'check_loyalty', member_id: '@retainers', modifier: -1 })).toEqual(['hild']);
    expect(
      forMembers({ command_type: 'check_loyalty', member_id: '@retainers' }, [], [], emptyContext()),
    ).toEqual([]);
  });

  it('has a companion join when the encounter ends, during one', () => {
    const join = { command_type: 'join_party', character_ref: 'nan-tarry' };
    expect(forMembers(join, party, [], emptyContext())).toEqual([join]);
    expect(forMembers(join, party, [], emptyContext(), true)).toEqual([
      { command_type: 'hold_until_encounter_ends', command: join },
    ]);
  });
});

describe('after the game ends', () => {
  // This test renders the full referee panel and drives a form, which can pass 5 seconds on a busy machine.
  it('asks before a command changes the story, and sends nothing when the referee declines', async () => {
    const api = refereeApi();
    const snapshot = fixtureSnapshot('exploring', 'referee');
    if (!snapshot.game) throw new Error('no game');
    snapshot.game.mode = 'game_over';
    api.sendCommand.mockResolvedValue(commandResult(snapshot));
    const { user } = renderWithTable(<RefereePanel />, { snapshot, api });
    expect(await screen.findByText('The party has fallen.')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Quests, flags, gates, and triggers' }));
    await user.click((await screen.findAllByRole('button', { name: 'Complete quest' }))[0] as HTMLElement);
    expect(
      await screen.findByRole('alertdialog', { name: 'Run “Complete a quest” in a finished game?' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.sendCommand).not.toHaveBeenCalled();
    await user.click((await screen.findAllByRole('button', { name: 'Complete quest' }))[0] as HTMLElement);
    await user.click(await screen.findByRole('button', { name: 'Run' }));
    await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
  }, 15_000);
});
