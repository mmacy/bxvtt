/**
 * Four battle rounds that bxapi 0.11.0 (osrlib 2.21.0) played with seed 7, as a player's browser received them: the
 * feed entry's events, and the player view before and after the round. The party members' inventories are left out.
 *
 * - `wake`: Wren shakes Flarg awake after Mazpar's *sleep* put him to sleep.
 * - `reveal`: two of three doppelgängers that look like goblins die and revert to their true form.
 * - `sunlight`: one of two vampires on a daylit level fails its save and crumbles to dust.
 * - `curse`: five of six sprites curse Flarg together, and he fails his save.
 */
import type { EncounterView, MemberView } from '@bxvtt/shared/bxapi';
import { z } from 'zod';
import type { AnyEvent } from './playback';
import raw from './beats.fixtures.json';

const Side = z.object({
  encounter: z.custom<EncounterView | null>(),
  party: z.array(z.custom<MemberView>()),
});

const BeatCase = z.object({
  note: z.string(),
  events: z.array(z.custom<AnyEvent>()),
  before: Side,
  after: Side,
});

/** One of the engine's rounds. */
export type BeatCase = z.infer<typeof BeatCase>;

/**
 * One of the engine's rounds. Each call returns a fresh copy, so a test can change it.
 *
 * @param name - Which round.
 */
export function beatCase(name: 'wake' | 'reveal' | 'sunlight' | 'curse'): BeatCase {
  return BeatCase.parse(structuredClone(raw[name]));
}
