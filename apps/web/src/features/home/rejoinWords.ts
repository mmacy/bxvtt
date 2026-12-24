import type { RejoinCancelReason } from '@bxvtt/shared/protocol';

/** A banner's title and its detail. */
export interface RejoinText {
  title: string;
  detail: string;
}

/** What a visitor reads while they ask to come back in as someone, at one kind of table. */
export interface RejoinWords {
  title: string;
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
  title: "I've played here before",
  list: 'Members who can rejoin',
  as: 'Rejoin as',
  waiting: (name) => `Waiting to rejoin as ${name}`,
  asking: 'Asking the referee.',
  stopping: 'Cancelling.',
  someone: "A referee is online now. Tell them it's you.",
  nobody: 'No referee is online now.',
  until: (time) => `Your request lasts until ${time}. Keep this page open.`,
  stop: 'Cancel',
  cancelled: (reason, name) => {
    switch (reason) {
      case 'member_returned':
        return {
          title: `${name} is back at the table`,
          detail: "If that's you in another browser, keep playing there.",
        };
      case 'member_left':
        return {
          title: `${name} is no longer at the table`,
          detail: 'Enter a name above to join as someone new.',
        };
      case 'no_referee':
        return {
          title: 'No referee is here to let you in',
          detail: 'Ask again when a referee is online.',
        };
      default:
        return {
          title: 'Your request ended',
          detail: '',
        };
    }
  },
  declined: () => ({
    title: 'The referee declined your request',
    detail: '',
  }),
  expired: {
    title: 'No referee answered in time',
    detail: 'Ask again when a referee is online.',
  },
  used: {
    title: 'You already rejoined in another browser',
    detail: 'Keep playing there, or ask again here.',
  },
  asleep: {
    title: 'Your request ended while this page was asleep',
    detail: 'Ask again, and keep this page open.',
  },
  left: {
    title: 'Your request ended when you left this page',
    detail: 'Ask again, and keep this page open.',
  },
};

/** The words in a game with no referee, where any friend who is playing answers. */
export const GAME_WORDS: RejoinWords = {
  title: "I'm already in",
  list: 'People in this game',
  as: 'Come back as',
  waiting: (name) => `Waiting to come back as ${name}`,
  asking: 'Asking your friends.',
  stopping: 'Cancelling.',
  someone: 'A friend in the game has to let you in.',
  nobody: 'Nobody is playing now.',
  until: (time) => `The request ends at ${time}. It also ends when you close this page.`,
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
          detail: 'Enter a name above to join as someone new.',
        };
      case 'no_referee':
        return { title: 'Nobody is here to let you in', detail: 'Ask again when a friend is playing.' };
      default:
        return {
          title: 'Your request ended',
          detail: '',
        };
    }
  },
  declined: (name) => ({
    title: `Your friends didn't let you in as ${name}`,
    detail: '',
  }),
  expired: { title: 'Nobody answered in time', detail: 'Ask again when a friend is playing.' },
  used: {
    title: 'You already came back in another browser',
    detail: 'Keep playing there, or ask again here.',
  },
  asleep: {
    title: 'Your request ended while this page was asleep',
    detail: 'Ask again, and keep this page open.',
  },
  left: {
    title: 'Your request ended when you left this page',
    detail: 'Ask again, and keep this page open.',
  },
};
