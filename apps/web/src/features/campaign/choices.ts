import type {
  CampaignAdventure,
  CampaignLoss,
  CampaignQuestion,
  CampaignState,
} from '@bxvtt/shared/protocol';
import { formatGameClock, joinList } from '@bxvtt/shared/text';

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
      if (loss.cause) return `The party can't return to ${loss.adventure}. ${mapReasons[loss.cause]}`;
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
  if (!question) return null;
  const who = question.confirmed === undefined ? question.asker : 'You';
  switch (question.kind) {
    case 'go_on':
      return `${who} already asked to go on.`;
    case 'visit':
      return `${who} already asked to ${question.resumes ? 'resume' : 'begin'} an adventure.`;
    case 'carry_on':
      return `${who} already asked to carry on.`;
    case 'undo':
      return `${who} already asked to undo this visit.`;
    default:
      return null;
  }
}

export const mapReasons = {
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

export function leavingLine(names: string[]) {
  return `${joinList(names)} ${names.length === 1 ? 'leaves' : 'leave'} the party for good.`;
}

export function undoLine(entry: NonNullable<CampaignQuestion['entry']>) {
  const day =
    entry.start_hour == null
      ? 'the start of the visit'
      : formatGameClock(entry.clock_rounds, { startHour: entry.start_hour }).split(',')[0]?.toLowerCase();
  return `The party loses this visit's progress. The party goes back to ${day} with ${joinList(entry.party)}.`;
}

export function vote(question: CampaignQuestion) {
  const { title, kind, names, resumes, departure_only } = question;
  switch (kind) {
    case 'visit': {
      const action = resumes ? 'Resume' : 'Begin';
      return { action, prompt: `${action} ${title}?` };
    }
    case 'carry_on':
      return { action: 'Carry on', prompt: `Carry on with ${joinList(names ?? [])}?` };
    case 'undo':
      return { action: 'Undo visit', prompt: `Undo this visit to ${title}?` };
    default:
      return { action: 'Go on', prompt: departure_only ? 'Go on with this party?' : `Go on to ${title}?` };
  }
}
