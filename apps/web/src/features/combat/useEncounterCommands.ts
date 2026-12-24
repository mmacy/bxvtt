/**
 * The party's encounter commands, shared by the encounter panel, its keys, and the item actions in the action bar, so
 * all of them have the same permissions.
 */
import { COMMAND_TIME_LIMIT_MS, type FeedEntry, type Member } from '@bxvtt/shared/protocol';
import { useMemo } from 'react';
import {
  useAway,
  useCanActForParty,
  useEncounter,
  playedFeed,
  useFeed,
  useLegalCommands,
  useNoReferee,
  usePermissionContext,
  canSendCommand,
  useSendCommand,
  useAskFriend,
  friendToAsk,
  type Permission,
} from '@/app';
import { useBattlePeople, type BattlePerson } from './people';
import type { AnyEvent } from './playback';
import { useCombatUi } from './state';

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
  const played = playedFeed(feed);
  // The surprise is spent once a round has passed since the meeting, and the story still tells it. An action that takes no
  // time, such as a change to the marching order, spends nothing.
  let clock: number | null | undefined = null;
  let later = false;
  for (let i = played.length - 1; i >= 0; i -= 1) {
    const entry = played[i];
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
      const spent = later && (clock == null || clock !== entry.clock_rounds);
      for (const e of events) if (e.event_type === 'surprise_rolled') refereeEvents.push(e);
      return {
        partySurprised: !spent && started.party_surprised === true,
        monstersSurprised: !spent && started.monsters_surprised === true,
        refereeEvents,
      };
    }
    if (!later) clock = entry.clock_rounds;
    later = true;
  }
  return { partySurprised: false, monstersSurprised: false, refereeEvents };
}

/** Someone who can speak for the party. */
export interface Speaker {
  id: string;
  name: string;
  /** Their reaction modifier, or `null` for a companion whom the referee controls, whose sheet doesn't state it. */
  reaction: number | null;
  /**
   * In a game with no referee, the friend who gives their orders and is here. `null` for the reader's own members and
   * for a member whose player is away or who has no player, whom the reader speaks for too.
   */
  player: Member | null;
  /**
   * Why the reader can neither have them speak nor ask their player, or `null`. It's for someone who stepped away, because
   * the reader asks a friend who is here.
   */
  refusal: string | null;
}

/**
 * The people who can speak for the party, the best reaction modifier first. A deserter never speaks. A companion whom
 * the referee controls speaks only for a referee with the lens on, and comes after everyone whose modifier is known.
 *
 * @param people - The party, with the sheets this user plans from.
 * @param declarers - The members who can act, from `view.encounter.declarers`.
 * @param friendOf - The friend who is here and plays a member, or `null`. Leave it out at a table with a referee.
 * @param refusalOf - Why the reader can neither order a member to speak nor ask for it, or `null`.
 */
export function speakersOf(
  people: readonly BattlePerson[],
  declarers: readonly string[],
  friendOf: (person: BattlePerson['person']) => Member | null = () => null,
  refusalOf: (memberId: string) => string | null = () => null,
): Speaker[] {
  return people
    .filter(({ person, sheet }) => sheet !== null && !person.deserting && declarers.includes(person.id))
    .map(({ person }) => ({
      id: person.id,
      name: person.name,
      reaction: person.member?.npc_reaction_modifier ?? null,
      player: friendOf(person),
      refusal: refusalOf(person.id),
    }))
    .sort((a, b) => (b.reaction ?? -Infinity) - (a.reaction ?? -Infinity) || 0);
}

/**
 * The speakers in groups: the reader's own first, and then each friend's, in the order of the friend's first speaker.
 * With no friend's member in the list there is one group, with `player` `null`.
 */
export function speakerGroups(
  speakers: readonly Speaker[],
): Array<{ player: Member | null; speakers: Speaker[] }> {
  const groups = new Map<string | null, { player: Member | null; speakers: Speaker[] }>();
  const ordered = [
    ...speakers.filter((speaker) => speaker.player === null),
    ...speakers.filter((speaker) => speaker.player !== null),
  ];
  for (const speaker of ordered) {
    const key = speaker.player?.user_id ?? null;
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { player: speaker.player, speakers: [speaker] });
    else group.speakers.push(speaker);
  }
  return [...groups.values()];
}

/** Why Talk is unavailable when nobody in the party can act, so nobody can speak. */
export const NO_SPEAKER = 'No one in the party can act.';

/** How the party flees: what it drops, and the door it closes behind it. */
export interface Evasion {
  drop: 'none' | 'treasure' | 'food';
  through?: string;
  spike?: true;
  door_spell?: string;
  caster_id?: string;
}

/** Runs on until the chase ends, or until something changes that the party may want to answer. */
const RUN_ON = { command_type: 'wait', until_pursuit_ends: true } as const;

/** No choice shows while the party flees, so an answer that never comes gives them back after a while. */
const FLIGHT = { timeLimitMs: COMMAND_TIME_LIMIT_MS } as const;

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
  /** Has a member speak, or asks the friend who plays them. */
  talk: (speakerId: string) => void;
  /** Waits a round, or in a chase runs until it ends or changes. */
  wait: () => void;
  /** Flees, and runs until the chase ends or changes. */
  flee: (evade: Evasion) => void;
  fight: () => void;
  turn: (memberId: string) => void;
  /** Leaves calm monsters be, which ends the encounter. */
  partWays: () => void;
}

export function useEncounterCommands(): EncounterCommands {
  const encounter = useEncounter();
  const people = useBattlePeople();
  const legalCommands = useLegalCommands();
  const ctx = usePermissionContext();
  const partyPermission = useCanActForParty();
  const noReferee = useNoReferee();
  const away = useAway();
  const { send, pending, pendingType } = useSendCommand();
  const ask = useAskFriend();
  const setFlight = useCombatUi((s) => s.setFlight);
  const pursuit = encounter?.pursuit_gap_feet !== null && encounter?.pursuit_gap_feet !== undefined;
  return useMemo(
    () => ({
      pursuit,
      can: (commandType: string, memberId?: string) => canSendCommand(ctx, commandType, memberId),
      legal: (commandType: string) => legalCommands.some((c) => c.command_type === commandType),
      partyPermission,
      pending,
      pendingType,
      speakers: speakersOf(
        people,
        encounter?.declarers ?? [],
        (person) =>
          !noReferee || person.yours || person.orderedBy === null || away.has(person.orderedBy.user_id)
            ? null
            : person.orderedBy,
        (memberId) =>
          !noReferee || friendToAsk(ctx, 'parley', memberId) !== null
            ? null
            : canSendCommand(ctx, 'parley', memberId).reason,
      ),
      talk: (speakerId: string) => {
        const order = { command_type: 'parley', character_id: speakerId } as const;
        if (friendToAsk(ctx, 'parley', speakerId) === null) void send(order);
        else void ask(order);
      },
      wait: () => void (pursuit ? send(RUN_ON, FLIGHT) : send({ command_type: 'wait' })),
      flee: (evasion: Evasion) => {
        const flight = async () => {
          setFlight(true);
          try {
            const fled = await send({ command_type: 'evade', ...evasion }, FLIGHT);
            // A refusal, or a friend who acted first, starts no chase of this person's. Nor does a flight that nobody follows.
            if (fled.status !== 'accepted') return;
            const { mode, view, session_id, revision } = fled.result.game;
            // The running belongs to this flight alone, so it's dropped once a friend has acted or a save is back.
            if (mode === 'encounter' && view.encounter?.pursuit_gap_feet != null)
              await send(RUN_ON, { ...FLIGHT, after: { session_id, revision } });
          } finally {
            setFlight(false);
          }
        };
        void flight();
      },
      fight: () => void send({ command_type: 'engage_battle' }),
      turn: (memberId: string) => void send({ command_type: 'turn_undead', character_id: memberId }),
      partWays: () => void send({ command_type: 'part_ways' }),
    }),
    [
      pursuit,
      ctx,
      legalCommands,
      partyPermission,
      pending,
      pendingType,
      people,
      encounter,
      noReferee,
      away,
      send,
      ask,
      setFlight,
    ],
  );
}
