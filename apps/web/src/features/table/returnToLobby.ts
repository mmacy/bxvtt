/**
 * The confirm for "Return to lobby", which ends the game. The table menu and the screen for a
 * game that can't be loaded show the same one.
 */
export const RETURN_TO_LOBBY_CONFIRM = {
  title: 'Return to lobby?',
  description: 'This ends the game for everyone. Characters start a new game with their original sheets.',
  confirmLabel: 'Return to lobby',
} as const;

export function returnToLobbyConfirm(lasting: boolean, ended: boolean) {
  if (!lasting && !ended) return RETURN_TO_LOBBY_CONFIRM;
  return {
    ...RETURN_TO_LOBBY_CONFIRM,
    description: !lasting
      ? 'Characters start a new game with their original sheets.'
      : ended
        ? 'You get a save that brings the party back to this visit.'
        : 'This saves the game and ends it for everyone. You can restore that save to resume this visit.',
  };
}
