/**
 * What the combat views remember between renders and between mounts: each member's declaration from earlier
 * rounds (so a round's playback knows which group each member aimed at), which monster group a monster belongs to as the events reveal it, and
 * the encounter as it stood at recent revisions (so a round's playback starts from where everyone stood).
 *
 * It keeps all three for each session, because a restored save is another session of the same game, whose rounds and
 * revisions count again from its own start.
 *
 * It lives at module level because the encounter panel and the battle board mount and unmount as the mode
 * changes, and the playback of a round needs the state from before the round.
 */
import type { CompanionView, EncounterView, MemberView } from '@bxvtt/shared/bxapi';
import type { DeclarationBody, RefereeState } from '@bxvtt/shared/protocol';
import { create } from 'zustand';

/** The encounter, the party with its companions, and the referee state at one game revision. */
export interface CombatSnapshot {
  sessionId: string;
  revision: number;
  encounter: EncounterView | null;
  party: readonly MemberView[];
  /** The companions whom the referee controls, as the players see them. A view from before osrlib 2.35.0 has none. */
  companions?: readonly CompanionView[];
  /** The whole party's IDs in marching order. */
  marching_order?: readonly string[];
  /** The referee state, which only a referee's frame carries, or `null`. */
  referee: RefereeState | null;
}

interface CombatMemory {
  /** The last declaration saved for each member, keyed `session:member`, with the round it was for. */
  declarations: Record<string, { round: number; declaration: DeclarationBody }>;
  /** Monster ID to group ID, keyed `session:monster`, learned from events and the round's declarations. */
  monsterGroups: Record<string, string>;
  /** Recent snapshots, oldest first. */
  snapshots: CombatSnapshot[];
}

/** The newest entry that an encounter's panel has played to the end. */
let playedTo: { tableId: string; seq: number } | null = null;

/**
 * Remembers an entry that an encounter's panel has played, so the next panel doesn't play it again. A window that crosses
 * the phone breakpoint swaps one panel for another, and the new one renders before the old one closes.
 */
export function rememberPlayedTo(tableId: string, seq: number): void {
  if (playedTo?.tableId !== tableId || playedTo.seq < seq) playedTo = { tableId, seq };
}

/** The entry that an encounter's panel plays after: the encounter's start, or the last entry that a panel has played. */
export function playbackStart(tableId: string, modeStartSeq: number): number {
  return playedTo?.tableId === tableId ? Math.max(modeStartSeq, playedTo.seq) : modeStartSeq;
}

const MAX_SNAPSHOTS = 12;

export const useCombatMemory = create<CombatMemory>()(() => ({
  declarations: {},
  monsterGroups: {},
  snapshots: [],
}));

/** Remembers the declarations of a round, so its playback knows which group each member aimed at. */
export function rememberDeclarations(
  sessionId: string,
  round: number,
  declarations: Record<string, DeclarationBody>,
): void {
  const current = useCombatMemory.getState().declarations;
  let changed = false;
  const next = { ...current };
  for (const [memberId, declaration] of Object.entries(declarations)) {
    const key = `${sessionId}:${memberId}`;
    if (current[key]?.declaration === declaration) continue;
    next[key] = { round, declaration };
    changed = true;
  }
  if (changed) useCombatMemory.setState({ declarations: next });
}

/** Records which group each monster belongs to. */
export function learnMonsterGroups(sessionId: string, pairs: ReadonlyArray<[string, string]>): void {
  if (pairs.length === 0) return;
  const current = useCombatMemory.getState().monsterGroups;
  const next = { ...current };
  let changed = false;
  for (const [monsterId, groupId] of pairs) {
    const key = `${sessionId}:${monsterId}`;
    if (next[key] === groupId) continue;
    next[key] = groupId;
    changed = true;
  }
  if (changed) useCombatMemory.setState({ monsterGroups: next });
}

/** Records the encounter at a revision. */
export function recordSnapshot(snapshot: CombatSnapshot): void {
  const list = useCombatMemory.getState().snapshots;
  const last = list.at(-1);
  if (
    last !== undefined &&
    last.sessionId === snapshot.sessionId &&
    last.revision === snapshot.revision &&
    last.encounter === snapshot.encounter &&
    last.party === snapshot.party &&
    last.companions === snapshot.companions &&
    last.referee === snapshot.referee
  )
    return;
  const rest = list.filter((s) => !(s.sessionId === snapshot.sessionId && s.revision === snapshot.revision));
  useCombatMemory.setState({ snapshots: [...rest, snapshot].slice(-MAX_SNAPSHOTS) });
}

/** The latest snapshot of a session from before `revision`, or `null`. */
export function snapshotBefore(sessionId: string, revision: number): CombatSnapshot | null {
  const list = useCombatMemory.getState().snapshots;
  let best: CombatSnapshot | null = null;
  for (const snapshot of list) {
    if (snapshot.sessionId !== sessionId || snapshot.revision >= revision) continue;
    if (best === null || snapshot.revision > best.revision) best = snapshot;
  }
  return best;
}

/** Forgets everything. Tests call it between cases. */
export function resetCombatMemory(): void {
  playedTo = null;
  useCombatMemory.setState({ declarations: {}, monsterGroups: {}, snapshots: [] });
}
