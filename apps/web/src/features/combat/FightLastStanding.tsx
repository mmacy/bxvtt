import { joinList, memberName } from '@bxvtt/shared/text';
import { useCombatStage, useGame, useNoReferee, useTextContext } from '@/app';
import { Banner } from '@/ui';

/** The title of every notice about a party with no player character standing. */
export const NO_CHARACTER_STANDS = 'No player character is standing';

/** "Hild still takes orders", or "Hild and Wat still take orders", with no period. */
export function takesOrders(names: readonly string[]): string {
  return `${joinList([...names])} still ${names.length === 1 ? 'takes' : 'take'} orders`;
}

/** "Hild is deserting.", or "Hild and Wat are deserting." */
export function desertingText(names: readonly string[]): string {
  return `${joinList([...names])} ${names.length === 1 ? 'is' : 'are'} deserting.`;
}

/**
 * The banner on the board of a fight that goes on with no player character standing, in a game with no referee. The
 * server says who is left. The banner waits for the round that felled the last one to play, and draws nothing at any
 * other time.
 */
export function FightLastStanding() {
  const noReferee = useNoReferee();
  const last = useGame()?.last_standing ?? null;
  const playing = useCombatStage((s) => s.playing);
  const ctx = useTextContext();
  if (!noReferee || last === null || playing) return null;
  const names = last.member_ids.map((id) => memberName(id, ctx));
  return (
    <Banner tone="danger" icon="skull" announce="status" title={NO_CHARACTER_STANDS}>
      {last.kind === 'deserters' ? desertingText(names) : `${takesOrders(names)}.`}
    </Banner>
  );
}
