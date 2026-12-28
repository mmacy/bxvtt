import type {
  CampaignAdventure,
  CampaignLoss,
  CampaignQuestion,
  CampaignState,
} from '@bxvtt/shared/protocol';
import { joinList } from '@bxvtt/shared/text';

export function lossLine(loss: CampaignLoss): string {
  switch (loss.code) {
    case 'leaves':
      return `The party leaves ${loss.adventure}${loss.resumes ? ' and can resume it later' : ''}.`;
    case 'shares':
      return `${loss.adventure} may stay on the party's list for everyone, even if the party never arrives.`;
    case 'goods':
      return 'The party loses everything it carried except what an unfinished adventure needs.';
    case 'award':
      return 'The party loses any XP still due for this expedition.';
    case 'starts_over':
      return `${loss.adventure} starts over if the party returns.`;
    case 'unsold':
      return `The party gives up its chance to sell ${joinList(loss.names)}.`;
    case 'chart':
      return 'The party loses what it has charted in the wilderness.';
    case 'place':
      return loss.next
        ? "The party starts in the next adventure's home town."
        : 'The party loses its place on the map.';
    case 'waiting':
      return `${joinList(loss.characters)} ${loss.characters.length === 1 ? 'stays' : 'stay'} in ${loss.town}.`;
    case 'saves':
      return 'Afterwards, saves from this visit only start separate games.';
    case 'autosaves':
      return "The party loses this visit's autosaves.";
  }
}

export function pendingReason(question: CampaignQuestion | null | undefined) {
  if (question?.kind !== 'go_on') return null;
  return `${question.confirmed === undefined ? question.asker : 'You'} already asked to go on.`;
}

const mapReasons = {
  no_map: 'This party has no map.',
  other_map: 'This adventure is on another map.',
  unplaced: "This adventure has no place on the party's map.",
};

export function blocked(
  state: CampaignState,
  away: boolean,
  pending: string | null,
  choice?: CampaignAdventure,
) {
  if (away) return 'You stepped away.';
  if (!state.may_ask) return 'You have no living character in the party.';
  if (choice?.cause) return mapReasons[choice.cause];
  return state.going_on?.leave[0] ?? choice?.leave?.[0] ?? pending;
}

function group(a: CampaignAdventure) {
  if (a.starts_over || a.status !== 'new') return 0;
  return a.private ? 1 : 2;
}

/** Keep the server's order within each group. Only matching titles need dates. */
export function destinations(adventures: CampaignAdventure[]) {
  const choices = adventures.filter((a) => !a.current).sort((a, b) => group(a) - group(b));
  const dates = new Map<string, (Date | null)[]>();
  for (const { listing, added_by } of adventures) {
    const same = dates.get(listing.name) ?? [];
    same.push(added_by ? new Date(added_by.at) : null);
    dates.set(listing.name, same);
  }
  return choices.map((choice) => {
    const same = dates.get(choice.listing.name) ?? [];
    const when = choice.added_by?.at;
    let date = '';
    if (when && same.length > 1) {
      const day = new Date(when);
      date = day.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
      if (same.filter((other) => other?.toDateString() === day.toDateString()).length > 1) {
        date += ', ' + day.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
      }
    }
    return { choice, date };
  });
}
