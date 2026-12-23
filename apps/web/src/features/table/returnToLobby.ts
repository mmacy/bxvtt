/**
 * The confirm for "Return to lobby", which ends the game. The table menu and the screen for a
 * game that can't be loaded show the same one.
 */
export const RETURN_TO_LOBBY_CONFIRM = {
  title: 'Return to lobby?',
  description:
    'This ends the game for everyone. A new game returns characters to the sheets they were made with.',
  confirmLabel: 'Return to lobby',
} as const;
