import { act, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { GameCommand } from '@/app';
import { renderWithTable } from '@/app/testing/renderWithTable';
import { CommandOutcome, useRefereeCommand, type RunOptions } from './RefereeCommand';
import { RevealGuardProvider } from './revealGuard';
import { commandResult, withCommands } from './testing/helpers';
import { BRENNA, HILD, MIREL, peopleApi, peopleSnapshot, WREN } from './testing/people';

/** A form that sends its commands, as the All tab's forms and every other form of the panel do. */
function Sender({ commands, options }: { commands: readonly GameCommand[]; options?: RunOptions }) {
  const { runAll, outcome } = useRefereeCommand();
  return (
    <>
      <button type="button" onClick={() => void runAll(commands, options)}>
        Send
      </button>
      <CommandOutcome outcome={outcome} />
    </>
  );
}

let games = 0;

function setup(
  commands: readonly GameCommand[],
  { playersControl = false, options = {} as RunOptions } = {},
) {
  const snapshot = withCommands(
    peopleSnapshot({ playersControl }),
    'complete_quest',
    'hold_until_encounter_ends',
    'mark_trigger_fired',
  );
  // The client keeps one adventure document per game, and this one has its own.
  if (snapshot.game) snapshot.game.session_id = `reveal-guard-${(games += 1)}`;
  const api = peopleApi((adventure) => {
    const quest = adventure.quests[0];
    if (quest === undefined) throw new Error('No quest.');
    quest.rewards = [{ command_type: 'join_party', source: null, character_ref: 'toll-clerk' }];
  });
  api.sendCommand.mockResolvedValue(commandResult(snapshot));
  const rendered = renderWithTable(
    <RevealGuardProvider>
      <Sender commands={commands} options={options} />
    </RevealGuardProvider>,
    { snapshot, api },
  );
  const sent = () => api.sendCommand.mock.calls.map((call) => call[1]);
  return { ...rendered, sent };
}

const JOIN = { command_type: 'join_party', character_ref: 'toll-clerk' };

describe('A command that shows a hidden class', () => {
  it.each([
    { command_type: 'grant_control', member_id: MIREL, character_id: WREN },
    { command_type: 'set_retainer', member_id: MIREL, employer_id: BRENNA },
    { command_type: 'make_player_character', member_id: MIREL },
  ])('asks before $command_type, whichever form sends it', async (command) => {
    const { user, sent } = setup([command]);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    const dialog = await screen.findByRole('alertdialog', { name: "Show Mirel's true class?" });
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(sent()).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await user.click(await screen.findByRole('button', { name: 'Show class' }));
    await waitFor(() => expect(sent()).toEqual([command]));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it.each([
    ['a character who joins', JOIN],
    ['one who joins when the encounter ends', { command_type: 'hold_until_encounter_ends', command: JOIN }],
    [
      'one whom a quest’s reward adds',
      { command_type: 'complete_quest', quest_id: 'red_thumbs', grant_rewards: true },
    ],
  ])('asks about %s when players control companions', async (_who, command) => {
    const { user, sent, api } = setup([command], { playersControl: true });
    // The adventure's document says who hides their class.
    await waitFor(() => expect(api.getAdventureDocument).toHaveBeenCalled());
    await act(async () => {
      await api.getAdventureDocument.mock.results[0]?.value;
    });
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByRole('alertdialog', { name: "Show Odo Pell's true class?" });
    expect(sent()).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Show class' }));
    await waitFor(() => expect(sent()).toEqual([command]));
  });

  it('asks nothing when the command shows nothing new, or the referee has agreed', async () => {
    const quiet = [JOIN, { command_type: 'grant_control', member_id: HILD, character_id: BRENNA }];
    const first = setup(quiet);
    await act(async () => {});
    await first.user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(first.sent()).toEqual(quiet));
    first.unmount();
    const make = { command_type: 'make_player_character', member_id: MIREL };
    const agreed = setup([make], { options: { revealed: true } });
    await agreed.user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(agreed.sent()).toEqual([make]));
  });

  it('drops the question, and the command, once the players see the class another way', async () => {
    const { user, sent, store } = setup([
      { command_type: 'grant_control', member_id: MIREL, character_id: WREN },
    ]);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByRole('alertdialog');
    act(() => store.setState({ game: peopleSnapshot({ mirelRunBy: BRENNA }).game }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    // The question doesn't come back when the referee takes the orders again, which hides the class.
    act(() => store.setState({ game: peopleSnapshot().game }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(sent()).toEqual([]);
  });
});

describe('A run that goes on past refusals', () => {
  const commands = [JOIN, { command_type: 'mark_trigger_fired', trigger_id: 'gashnak_falls' }];
  const refusal = commandResult(peopleSnapshot(), {
    accepted: false,
    rejections: [{ code: 'party.join.already_joined', params: { character_ref: 'toll-clerk' } }],
  });

  it('sends the rest, and shows the result and each refusal', async () => {
    const { user, sent, api } = setup(commands, { options: { pastRefusals: true } });
    api.sendCommand.mockResolvedValueOnce(refusal);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Action not allowed')).toBeVisible();
    expect(screen.getByText('Odo Pell has already joined the party once.')).toBeVisible();
    expect(screen.getByRole('status')).toBeVisible();
    expect(sent()).toEqual(commands);
  });

  it('shows only the refusal when nothing went through', async () => {
    const { user, api } = setup(commands, { options: { pastRefusals: true } });
    api.sendCommand.mockResolvedValue(refusal);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Odo Pell has already joined the party once.')).toBeVisible();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('stops at the first refusal otherwise', async () => {
    const { user, sent, api } = setup(commands);
    api.sendCommand.mockResolvedValueOnce(refusal);
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText('Odo Pell has already joined the party once.');
    expect(sent()).toEqual([JOIN]);
  });
});
