/** What the party loses when it scatters its coins or drops its food to run from monsters on the map of the country. */
import type { PlayerView } from '@bxvtt/shared/bxapi';
import { joinList } from '@bxvtt/shared/text';

/** The question before a loss, with the button that takes it. */
export interface FlightLoss {
  title: string;
  sentence: string;
  act: string;
}

/**
 * The question to ask before the party runs with a loss. A living companion whom the referee controls keeps their coins and
 * their food, so the sentence leaves them out by name.
 *
 * @param drop - What the party gives up.
 * @param companions - The companions whom the referee controls, from the player view.
 */
export function flightLoss(drop: 'treasure' | 'food', companions: PlayerView['companions']): FlightLoss {
  const keep = companions.filter((each) => !each.conditions.includes('dead')).map((each) => each.name);
  const names = keep.length === 0 ? null : joinList(keep);
  if (drop === 'treasure')
    return {
      title: 'Scatter coins and run?',
      sentence:
        names === null
          ? 'Each living member loses all their coins.'
          : `Every living member except ${names} loses all their coins.`,
      act: 'Scatter coins',
    };
  return {
    title: 'Drop food and run?',
    sentence:
      names === null
        ? 'Each living member with rations loses one.'
        : `Except for ${names}, each living member with rations loses one.`,
    act: 'Drop food',
  };
}
