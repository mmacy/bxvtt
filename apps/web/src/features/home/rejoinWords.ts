import type { RejoinCancelReason } from '@bxvtt/shared/protocol';

/** A banner's title and its detail. */
export interface RejoinText {
  title: string;
  detail: string;
}

/** What a visitor reads while they ask to come back in as someone, at one kind of table. */
export interface RejoinWords {
  title: string;
  lead: string;
  /** The name of the list of people, for a screen reader. */
  list: string;
  /** What a person's button says before their name. */
  as: string;
  waiting: (name: string) => string;
  asking: string;
  stopping: string;
  /** The wait while someone who can answer is there, and while nobody is. */
  someone: string;
  nobody: string;
  until: (time: string) => string;
  stop: string;
  /** Why the server cancelled the request, by the cause it gave. */
  cancelled: (reason: RejoinCancelReason | null | undefined, name: string) => RejoinText;
  declined: (name: string) => RejoinText;
  expired: RejoinText;
  used: RejoinText;
  /** The page didn't check in for a while, so the server ended the request. */
  asleep: RejoinText;
  /** The browser left the page while waiting and then came back to it. */
  left: RejoinText;
}

/** The words at a table with a referee, who answers. */
export const TABLE_WORDS: RejoinWords = {
  title: "I've played at this table before",
  lead: 'If you played here in another browser or session, select your name to send a rejoin request. Once a referee approves it, you keep your characters and your seat.',
  list: 'Members who can rejoin',
  as: 'Rejoin as',
  waiting: (name) => `Waiting to rejoin as ${name}`,
  asking: 'Sending your rejoin request.',
  stopping: 'Cancelling your rejoin request.',
  someone:
    "A referee is online now. Let them know it's you by voice or message so they can approve your rejoin request.",
  nobody: 'No referee is online right now. They will see your rejoin request when they open the table.',
  until: (time) => `Your rejoin request expires at ${time}. Keep this page open.`,
  stop: 'Stop waiting',
  cancelled: (reason, name) => {
    switch (reason) {
      case 'member_returned':
        return {
          title: `${name} is back at the table`,
          detail: `If you're signed in as ${name} in another browser, keep playing there.`,
        };
      case 'member_left':
        return {
          title: `${name} is no longer at the table`,
          detail: 'Enter a new name above to join as a new member.',
        };
      case 'no_referee':
        return {
          title: 'No referee can let you in',
          detail: 'Send a new request when a referee is at the table.',
        };
      default:
        return {
          title: 'Your rejoin request ended',
          detail: `${name} came back to the table or left it, or no referee is left to let you in.`,
        };
    }
  },
  declined: (name) => ({
    title: `The referee declined your request to rejoin as ${name}`,
    detail:
      'Ask the referee if that was a mistake and try again, or enter a new name above to join as a new member.',
  }),
  expired: {
    title: 'Your rejoin request expired',
    detail: 'Rejoin requests last 5 minutes. Send a new request when a referee is at the table.',
  },
  used: {
    title: 'This rejoin request was already used',
    detail: 'Keep playing in the browser where you rejoined, or send a new rejoin request here.',
  },
  asleep: {
    title: 'Your rejoin request timed out',
    detail:
      'Your browser stopped checking in, for example while your device was asleep. Send a new rejoin request to try again.',
  },
  left: {
    title: 'Your rejoin request ended when you left this page',
    detail: 'Send a new rejoin request, and keep this page open while you wait.',
  },
};

/** The words in a game with no referee, where any friend who is playing answers. */
export const GAME_WORDS: RejoinWords = {
  title: "I'm already in",
  lead: 'A friend who is playing lets you in to this game, with your characters in it.',
  list: 'People in this game',
  as: 'Come back as',
  waiting: (name) => `Waiting to come back as ${name}`,
  asking: 'Asking your friends.',
  stopping: 'Cancelling.',
  someone: "A friend is playing now. Tell them it's you, so they can let you in.",
  nobody: 'Nobody is playing right now. Ask again when a friend is in the game, or open your return link.',
  until: (time) => `Your request lasts until ${time}. Keep this page open.`,
  stop: 'Cancel',
  cancelled: (reason, name) => {
    switch (reason) {
      case 'member_returned':
        return {
          title: `${name} is back in the game`,
          detail: "If that's you in another browser, keep playing there.",
        };
      case 'member_left':
        return {
          title: `${name} is no longer in the game`,
          detail: 'Enter a new name above to join as someone new.',
        };
      case 'no_referee':
        return { title: 'Nobody is here to let you in', detail: 'Ask again when a friend is playing.' };
      default:
        return {
          title: 'Your request ended',
          detail: `${name} came back or left the game, or nobody is here to let you in.`,
        };
    }
  },
  declined: (name) => ({
    title: `Your friends didn't let you in as ${name}`,
    detail: 'If that was a mistake, ask again, or enter a new name above to join as someone new.',
  }),
  expired: { title: 'Nobody answered in time', detail: 'Ask again when a friend is playing.' },
  used: {
    title: 'You already came back in another browser',
    detail: 'Keep playing there, or ask again here.',
  },
  asleep: {
    title: 'Your request ended while this page was asleep',
    detail: 'Ask again, and keep this page open while you wait.',
  },
  left: {
    title: 'Your request ended when you left this page',
    detail: 'Ask again, and keep this page open while you wait.',
  },
};
