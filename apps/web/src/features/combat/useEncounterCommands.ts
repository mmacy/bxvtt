/**
 * The party's encounter commands, shared by the encounter panel and the action bar so both offer the same
 * choices with the same permissions.
 */
import type { FeedEntry } from '@bxvtt/shared/protocol';
import { useMemo } from 'react';
import {
  useCanActForParty,
  useEncounter,
  useFeed,
  useLegalCommands,
  usePermissionContext,
  canSendCommand,
  useSendCommand,
  type Permission,
} from '@/app';
import { useBattlePeople, type BattlePerson } from './people';
import type { AnyEvent } from './playback';

/** The surprise the encounter opened with, from the newest `encounter_started` event in the feed. */
export function useEncounterOpening(): {
  partySurprised: boolean;
  monstersSurprised: boolean;
  /** Referee-only rolls of the opening: surprise and reaction, in the referee's copy of the feed. */
  refereeEvents: AnyEvent[];
} {
  const feed = useFeed();
  return useMemo(() => openingFrom(feed), [feed]);
}

/** Reads the encounter's opening from the feed. */
export function openingFrom(feed: readonly FeedEntry[]): ReturnType<typeof useEncounterOpening> {
  const refereeEvents: AnyEvent[] = [];
  for (let i = feed.length - 1; i >= 0; i -= 1) {
    const entry = feed[i];
    if (entry?.kind !== 'game') continue;
    const events = entry.events as AnyEvent[];
    const started = events.find((e) => e.event_type === 'encounter_started');
    // Later reaction rolls (after a parley or a wait) matter too, so collect them on the way back.
    for (const e of [...events].reverse())
      if (
        e.event_type === 'reaction_rolled' &&
        !refereeEvents.some((r) => r.event_type === 'reaction_rolled')
      )
        refereeEvents.push(e);
    if (started) {
      for (const e of events) if (e.event_type === 'surprise_rolled') refereeEvents.push(e);
      return {
        partySurprised: started.party_surprised === true,
        monstersSurprised: started.monsters_surprised === true,
        refereeEvents,
      };
    }
  }
  return { partySurprised: false, monstersSurprised: false, refereeEvents };
}

/** Someone who can speak for the party. */
export interface Speaker {
  id: string;
  name: string;
  /** Their reaction modifier, or `null` for a companion whom the referee controls, whose sheet doesn't state it. */
  reaction: number | null;
}

/**
 * The people who can speak for the party, the best reaction modifier first. A deserter never speaks. A companion whom
 * the referee controls speaks only for a referee with the lens on, and comes after everyone whose modifier is known.
 *
 * @param people - The party, with the sheets this user plans from.
 * @param declarers - The members who can act, from `view.encounter.declarers`.
 */
export function speakersOf(people: readonly BattlePerson[], declarers: readonly string[]): Speaker[] {
  return people
    .filter(({ person, sheet }) => sheet !== null && !person.deserting && declarers.includes(person.id))
    .map(({ person }) => ({
      id: person.id,
      name: person.name,
      reaction: person.member?.npc_reaction_modifier ?? null,
    }))
    .sort((a, b) => (b.reaction ?? -Infinity) - (a.reaction ?? -Infinity) || 0);
}

/** Why Talk is unavailable when nobody in the party can act, so nobody can speak. */
export const NO_SPEAKER = 'No one in the party can act, so no one can talk.';

export interface EncounterCommands {
  pursuit: boolean;
  /** Permission for each party command, with a reason to show when it is refused. */
  can: (commandType: string, memberId?: string) => Permission;
  legal: (commandType: string) => boolean;
  partyPermission: Permission;
  pending: boolean;
  pendingType: string | null;
  /** Everyone who can speak for the party, the best first. */
  speakers: readonly Speaker[];
  talk: (speakerId: string) => void;
  wait: () => void;
  flee: (drop: 'none' | 'treasure' | 'food') => void;
  fight: () => void;
  turn: (memberId: string) => void;
}

export function useEncounterCommands(): EncounterCommands {
  const encounter = useEncounter();
  const people = useBattlePeople();
  const legalCommands = useLegalCommands();
  const ctx = usePermissionContext();
  const partyPermission = useCanActForParty();
  const { send, pending, pendingType } = useSendCommand();
  const pursuit = encounter?.pursuit_gap_feet !== null && encounter?.pursuit_gap_feet !== undefined;
  return useMemo(
    () => ({
      pursuit,
      can: (commandType: string, memberId?: string) => canSendCommand(ctx, commandType, memberId),
      legal: (commandType: string) => legalCommands.some((c) => c.command_type === commandType),
      partyPermission,
      pending,
      pendingType,
      speakers: speakersOf(people, encounter?.declarers ?? []),
      talk: (speakerId: string) => void send({ command_type: 'parley', character_id: speakerId }),
      wait: () => void send({ command_type: 'wait' }),
      flee: (drop: 'none' | 'treasure' | 'food') => void send({ command_type: 'evade', drop }),
      fight: () => void send({ command_type: 'engage_battle' }),
      turn: (memberId: string) => void send({ command_type: 'turn_undead', character_id: memberId }),
    }),
    [pursuit, ctx, legalCommands, partyPermission, pending, pendingType, people, encounter, send],
  );
}
