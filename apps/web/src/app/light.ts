/**
 * The party's light, in the words the map's light chip and the party panel both use: "The party has no light."
 * when dark, and "Brenna's torch, about 6 turns left" for each light that burns.
 *
 * ```tsx
 * const light = usePartyLight();
 * <span className={light.lit ? undefined : styles.dark}>{light.text}</span>
 * ```
 */
import type { MemberView, PlayerView } from '@bxvtt/shared/bxapi';
import { ROUNDS_PER_TURN } from '@bxvtt/shared/text';
import { useMemo } from 'react';
import { useShownGame } from './shownGame';

/** What the party panel and the map say when no light burns. */
export const NO_LIGHT_TEXT = 'The party has no light.';
/**
 * The badge the light chip and the top bar will show while daylight lights the party (T-12). Unused until the player
 * view states whether the party is lit (osrlib-python#699); then it replaces the `isDaylit` test for the warnings.
 */
export const DAYLIGHT_BADGE_TEXT = 'Daylight';
/** What they say when magical darkness is on a member. */
export const DARKNESS_TEXT = 'Magical darkness covers the party.';

/** One light that burns on a member. */
export interface MemberLight {
  memberId: string;
  name: string;
  /** What gives the light, as a noun for "Brenna's torch": `torch`, `lantern`, `magical light`, or `light`. */
  noun: string;
  /** Rounds left, or `null` for a light that doesn't go out. */
  remainingRounds: number | null;
  /** The light in words: "Brenna's torch, about 6 turns left". */
  text: string;
}

export interface PartyLight {
  /** Each member's light, the longest-lasting one for a member with several, in marching order. */
  lights: MemberLight[];
  /** Whether magical darkness is on a member, which puts out the party's light. */
  darkness: boolean;
  /** Whether the party can see: some light burns and no darkness covers it. */
  lit: boolean;
  /** The summary: {@link NO_LIGHT_TEXT}, {@link DARKNESS_TEXT}, or each light's text, joined with ". ". */
  text: string;
}

/**
 * How long a light has left, short enough for a status line: "about 6 turns" while a turn or more is left, and
 * the rounds after that. A turn is 60 rounds.
 *
 * @param rounds - Rounds left, or `null` for a light that doesn't go out.
 */
export function lightTimeLeft(rounds: number | null): string | null {
  if (rounds === null) return null;
  if (rounds >= ROUNDS_PER_TURN) {
    const turns = Math.round(rounds / ROUNDS_PER_TURN);
    return turns === 1 ? 'about 1 turn' : `about ${turns} turns`;
  }
  return rounds === 1 ? '1 round' : `${rounds} rounds`;
}

/**
 * One light in words: "Brenna's torch, about 6 turns left", or "Brenna's magical light" for one that lasts.
 *
 * @param name - The member's name.
 * @param noun - What gives the light.
 * @param remainingRounds - Rounds left, or `null`.
 */
export function lightLine(name: string, noun: string, remainingRounds: number | null): string {
  const left = lightTimeLeft(remainingRounds);
  return left ? `${name}'s ${noun}, ${left} left` : `${name}'s ${noun}`;
}

const SOURCE_NOUNS: Record<string, string> = {
  torch: 'torch',
  lantern: 'lantern',
  sword: 'glowing sword',
};

/**
 * One effect of the player view. `light_source` (osrlib 2.19) says what gives a light: `torch`, `lantern`, or `sword`,
 * or `null` for a spell's or a potion's light. A view from an older engine leaves it out.
 */
type LightEffect = Pick<PlayerView['effects'][number], 'kind' | 'character_id' | 'remaining_rounds'> &
  Partial<Pick<PlayerView['effects'][number], 'light_source'>>;

/** What gives a light, as a noun: the item that burns, or `magical light` for a spell's or a potion's. */
function lightNoun(effect: LightEffect): string {
  if (effect.light_source === undefined) return 'light';
  if (effect.light_source === null) return 'magical light';
  return SOURCE_NOUNS[effect.light_source] ?? 'light';
}

/**
 * The effects that can light or darken the party. A dead member's torch stays in the view's `effects` until it goes out,
 * but bxapi counts only the effects on living members, so an act that needs light is refused while it burns.
 */
export function effectsOnLiving<T extends { character_id: string }>(
  effects: readonly T[],
  party: readonly MemberView[],
): T[] {
  const dead = new Set(party.filter((member) => member.conditions.includes('dead')).map(({ id }) => id));
  return effects.filter((effect) => !dead.has(effect.character_id));
}

/** Builds the party's light from the player view's effects, each named by its `light_source`. */
export function partyLightFrom(effects: readonly LightEffect[], party: readonly MemberView[]): PartyLight {
  const burning = new Map<string, LightEffect>();
  let darkness = false;
  for (const effect of effectsOnLiving(effects, party)) {
    if (effect.kind === 'darkness' || effect.kind === 'continual_darkness') darkness = true;
    if (effect.kind !== 'light' && effect.kind !== 'continual_light') continue;
    const existing = burning.get(effect.character_id);
    // The light that lasts longest, or one that never goes out.
    if (
      existing === undefined ||
      (existing.remaining_rounds !== null &&
        (effect.remaining_rounds === null || effect.remaining_rounds > existing.remaining_rounds))
    )
      burning.set(effect.character_id, effect);
  }
  const lights: MemberLight[] = [];
  for (const member of party) {
    const effect = burning.get(member.id);
    if (effect === undefined) continue;
    const noun = lightNoun(effect);
    lights.push({
      memberId: member.id,
      name: member.name,
      noun,
      remainingRounds: effect.remaining_rounds,
      text: lightLine(member.name, noun, effect.remaining_rounds),
    });
  }
  const lit = lights.length > 0 && !darkness;
  const text = darkness
    ? DARKNESS_TEXT
    : lights.length === 0
      ? NO_LIGHT_TEXT
      : lights.map((l) => l.text).join('. ');
  return { lights, darkness, lit, text };
}

/**
 * Whether the party stands in the dark for want of a light: none burns on a living member, and no daylight lights the
 * level. The map's light chip says "No light" then, and the top bar calls what the party carries spare. Magical darkness has a text of
 * its own.
 *
 * @param light - The party's light.
 * @param daylit - Whether daylight lights the party's level.
 */
export function isUnlit(light: Pick<PartyLight, 'lights' | 'darkness'>, daylit: boolean): boolean {
  return light.lights.length === 0 && !light.darkness && !daylit;
}

/**
 * The party's light, in the words the map and the party panel share. While a round plays, it's the light from before the
 * round, so a torch that burns out in it doesn't go dark early.
 */
export function usePartyLight(): PartyLight {
  const { view } = useShownGame();
  return useMemo(() => partyLightFrom(view?.effects ?? [], view?.party ?? []), [view?.effects, view?.party]);
}

/** How a level is lit, from `ExploredLevelView.light`. */
export type LevelLight = 'dark' | 'daylight' | 'open_sky';

/**
 * How a level is lit, from the view's `light`: `daylight` for a place lit by day at every hour, `open_sky` for one lit
 * by day while it is day, and `dark` for a dungeon. A value the client doesn't know, or none on a stored view, reads
 * as `dark`.
 */
export function levelLight(value: unknown): LevelLight {
  return value === 'daylight' || value === 'open_sky' ? value : 'dark';
}

/** The light of one level on the party's map, or `dark` for a level the view doesn't list. */
export function viewLevelLight(
  view: Pick<PlayerView, 'explored'>,
  dungeonId: string,
  levelNumber: number,
): LevelLight {
  const level = view.explored.find(
    (entry) => entry.dungeon_id === dungeonId && entry.level_number === levelNumber,
  );
  return levelLight(level?.light);
}

/**
 * Whether daylight lights a level: a `daylight` level, or an `open_sky` level while the view's `daytime` is true,
 * when no darkness effect is in the view's `effects`. The engine doesn't state whether the party is lit
 * (osrlib-python#699), so the map draws the level's light and no text claims the party is lit.
 */
export function isDaylit(
  light: LevelLight,
  daytime: boolean | null | undefined,
  effects: readonly { kind: string }[],
): boolean {
  if (effects.some((effect) => effect.kind === 'darkness' || effect.kind === 'continual_darkness'))
    return false;
  return light === 'daylight' || (light === 'open_sky' && daytime === true);
}

/**
 * Whether daylight lights the party's level, or its hex by day. `false` in town, and on a stored view of a dungeon.
 *
 * @param view - The player view.
 * @param daytime - Whether it is day, when the moment shown isn't the view's own, such as during a battle's
 *   playback. Defaults to the view's `daytime`.
 */
export function partyLevelDaylit(
  view: PlayerView,
  daytime: boolean | null | undefined = view.daytime,
): boolean {
  const location = view.location;
  const effects = effectsOnLiving(view.effects, view.party);
  // A hex lies under the open sky.
  if (location.kind === 'wilderness') return isDaylit('open_sky', daytime, effects);
  if (location.kind !== 'dungeon' || location.dungeon_id == null || location.level_number == null)
    return false;
  return isDaylit(viewLevelLight(view, location.dungeon_id, location.level_number), daytime, effects);
}

/**
 * Whether daylight lights the party's level or hex, for the light warnings. It reads the view that the screen shows, so the
 * light of a hex changes when a playback reaches the dusk.
 *
 * @param daytime - Whether it is day at the moment shown, such as the moment a battle's playback shows, or `null`
 *   or absent to read the view's own `daytime`.
 */
export function usePartyDaylit(daytime?: boolean | null): boolean {
  const { view } = useShownGame();
  return useMemo(
    () => (view === null ? false : partyLevelDaylit(view, daytime ?? view.daytime)),
    [view, daytime],
  );
}
