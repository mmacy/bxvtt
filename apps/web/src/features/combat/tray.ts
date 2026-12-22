/**
 * The tray at the left end of the range track, for whoever is out of the fight: the fallen, and the deserters who have
 * run so far that the scale would have to shrink the fight to show them. The tray says nothing about where they are,
 * so a deserter there has their distance in numbers.
 */
import type { TrackMember, TrackState } from './playback';

/**
 * How far behind the rearmost member who isn't deserting a deserter still stands on the scale, in feet. It keeps the
 * drawing readable, and no rule of the game has it.
 */
export const LEAVER_SPAN_FT = 30;

/** The standing members, by where the track draws them. */
export interface TrackSides {
  /** Those on the scale. */
  onScale: TrackMember[];
  /** The deserters in the tray, the nearest to the fight first. */
  leavers: TrackMember[];
  /** The farthest back that a deserter's place still fits the scale, in feet from the party line. */
  limit: number;
}

/**
 * Splits the standing members into those on the scale and the deserters in the tray. With only deserters standing, the
 * party line takes the place of the rearmost member.
 */
export function splitLeavers(standing: readonly TrackMember[]): TrackSides {
  const staying = standing.filter((member) => member.deserting !== true);
  const rear = staying.length > 0 ? Math.min(...staying.map((member) => member.advance ?? 0)) : 0;
  const limit = rear - LEAVER_SPAN_FT;
  const left = (member: TrackMember) => member.deserting === true && (member.advance ?? 0) < limit;
  return {
    onScale: standing.filter((member) => !left(member)),
    leavers: standing.filter(left).sort((a, b) => (b.advance ?? 0) - (a.advance ?? 0)),
    limit,
  };
}

/** Vertical room for one deserter in the tray, in pixels: the token, the hit point bar, the distance, and a gap. */
export const LEAVER_ROW = 56;
/** Vertical room for the count of the deserters or the fallen who don't fit. */
export const TRAY_COUNT = 16;
/** Vertical room for one row of two fallen tokens. */
const FALLEN_ROW = 28;
/** The line between the two groups, with its room. */
const TRAY_RULE = 9;

/**
 * How many of each group the tray shows, so that they fit. It shows the 2 nearest deserters, or 1 when the fallen need
 * the room, and with too little room for all the fallen, as many as fit. Counts stand for the rest.
 *
 * @param room - The tray's height inside, in pixels.
 * @param leavers - How many deserters are in the tray.
 * @param fallen - How many have fallen.
 */
export function fitTray(room: number, leavers: number, fallen: number): { leavers: number; fallen: number } {
  if (leavers === 0) return { leavers, fallen };
  const above = (shown: number) => shown * LEAVER_ROW + (leavers > shown ? TRAY_COUNT : 0);
  const below = fallen === 0 ? 0 : TRAY_RULE + Math.ceil(fallen / 2) * FALLEN_ROW;
  for (const shown of [Math.min(2, leavers), 1])
    if (above(shown) + below <= room) return { leavers: shown, fallen };
  const left = room - above(1) - TRAY_RULE;
  // The count takes the place of one token.
  const places = Math.max(1, Math.floor(left / FALLEN_ROW)) * 2;
  return { leavers: 1, fallen: fallen <= places ? fallen : places - 1 };
}

/**
 * The most tokens in one column in any of the states: the longest rank of the standing members, or everyone standing
 * when a state has no ranks.
 */
export function tallestColumn(states: readonly TrackState[]): number {
  return Math.max(
    1,
    ...states.map((state) => {
      const upright = new Set(
        Object.values(state.members)
          .filter((member) => !member.down && member.advance !== null)
          .map((member) => member.id),
      );
      const ranks = state.ranks ?? [];
      if (ranks.length === 0) return upright.size;
      return Math.max(0, ...ranks.map((rank) => rank.filter((id) => upright.has(id)).length));
    }),
  );
}
