import type { AskedOrder, GameState, OrderQuestion } from '@bxvtt/shared/protocol';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ShortcutLayer, useCameBack } from '@/app';
import { fixtureSnapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { Dialog } from '@/ui';
import { RejoinPrompt } from './RejoinPrompt';

function request(id: string, userId: string, name: string) {
  return {
    id,
    table_id: 'tbl_x',
    user_id: userId,
    name,
    color: '#3fa7d6' as const,
    role: 'player' as const,
    created_at: '2026-11-22T05:00:00Z',
    expires_at: '2026-11-22T05:05:00Z',
  };
}

describe('RejoinPrompt', () => {
  it('asks the referee to approve a returning member, and approves the request', async () => {
    const snapshot = fixtureSnapshot('lobby', 'referee');
    const api = createFakeApi();
    api.approveRejoin.mockResolvedValue({ items: [] });
    const { user, store } = renderWithTable(<RejoinPrompt />, {
      snapshot,
      api,
      data: { rejoinRequests: [request('rjq_1', 'usr_sam', 'Sam'), request('rjq_2', 'usr_ann', 'Ann')] },
    });
    expect(screen.getByRole('region', { name: 'Rejoin requests' })).toHaveTextContent(
      'Someone asked to rejoin as Sam',
    );
    expect(screen.getByText(/1 more request is waiting/)).toBeInTheDocument();
    expect(screen.getByText("Approve only if Sam has told you it's them.")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    expect(api.approveRejoin).toHaveBeenCalledWith(store.getState().tableId, 'rjq_1');
    expect(screen.queryByRole('region', { name: 'Rejoin requests' })).not.toBeInTheDocument();
  });

  it("tells a referee they can't approve their own request", () => {
    const snapshot = fixtureSnapshot('lobby', 'referee');
    const me = snapshot.user.id;
    renderWithTable(<RejoinPrompt />, { snapshot, data: { rejoinRequests: [request('rjq_1', me, 'Ruth')] } });
    expect(screen.getByText('Someone asked to rejoin as you')).toBeInTheDocument();
    expect(screen.getByText('Another referee has to answer.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });

  it('asks a friend in a game with no referee, and lets the person in', async () => {
    const snapshot = gameLobby();
    const api = createFakeApi();
    api.approveRejoin.mockResolvedValue({ items: [] });
    const { user, store } = renderWithTable(<RejoinPrompt />, {
      snapshot,
      api,
      data: { rejoinRequests: [request('rjq_1', 'usr_sam', 'Sam'), request('rjq_2', 'usr_ann', 'Ann')] },
    });
    const card = screen.getByRole('region', { name: 'People asking to come back' });
    expect(card).toHaveTextContent('Someone wants to come back as Sam.');
    expect(card).toHaveTextContent("They take over Sam's place in this game.");
    expect(card).toHaveTextContent('1 more person is asking.');
    await user.click(screen.getByRole('button', { name: 'Let Sam in' }));
    expect(api.approveRejoin).toHaveBeenCalledWith(store.getState().tableId, 'rjq_1');
    expect(screen.queryByRole('region', { name: 'People asking to come back' })).toBeNull();
  });

  it('offers no answer to the person whom the request names', () => {
    const snapshot = gameLobby();
    renderWithTable(<RejoinPrompt />, {
      snapshot,
      data: { rejoinRequests: [request('rjq_1', snapshot.user.id, 'Ruth')] },
    });
    expect(screen.getByText(/^Someone else has to answer/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('tells a friend who came back about their other games, until they close it', async () => {
    const snapshot = gameLobby();
    useCameBack.getState().note(snapshot.table.id);
    const { user } = renderWithTable(<RejoinPrompt />, { snapshot });
    expect(
      screen.getByText(/^Your other games and characters are in your other browser/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByText(/^Your other games and characters are in your other browser/)).toBeNull();
  });
});

describe("a friend's question about an order", () => {
  const OSRIC = 'character-0003';
  /** Sam's game with Ruth, who asks for a search by one of Sam's characters. */
  function asked(command: AskedOrder, mode: 'exploring' | 'encounter' | 'town' = 'exploring') {
    const snapshot = fixtureSnapshot(mode, 'player');
    const ruth = snapshot.table.members.find((member) => member.user_id !== snapshot.user.id)?.user_id ?? '';
    const question: OrderQuestion = {
      id: 'orq_1',
      user_id: ruth,
      player_id: snapshot.user.id,
      command,
      asked_at: '2026-12-23T12:00:00Z',
    };
    return {
      snapshot: { ...snapshot, table: { ...snapshot.table, kind: 'no_referee' as const } },
      question,
      ruth,
    };
  }
  const SEARCH: AskedOrder = { command_type: 'search', character_id: OSRIC, kind: 'secret_doors' };

  it('names the treatment the buyer chose when a temple spell has several uses', () => {
    const { snapshot, question } = asked(SEARCH, 'town');
    if (!snapshot.game) throw new Error('No game.');
    snapshot.game.view.town_healing_mode_names = {
      cure_light_wounds: { heal: 'Heal a living subject', cure_paralysis: 'Cure paralysis' },
    };
    const charge: OrderQuestion = {
      ...question,
      command: {
        command_type: 'purchase_healing',
        character_id: 'character-0002',
        service: 'cure_light_wounds',
        spell_mode: 'cure_paralysis',
      },
      payment: { payers: [OSRIC], payments_cp: [500], item_ids: [[]], rejections: [] },
    };
    renderWithTable(<RejoinPrompt />, { snapshot, data: { orderQuestions: [charge] } });
    expect(screen.getByRole('group')).toHaveTextContent(
      'Ruth wants to buy cure paralysis for Wren. Osric pays 5 gp.',
    );
  });

  it('asks for the price in coins and goods and sends only the answer', async () => {
    const { snapshot, question } = asked(SEARCH);
    const api = createFakeApi();
    api.answerOrder.mockResolvedValue({ result: null });
    const charge: OrderQuestion = {
      ...question,
      command: { command_type: 'use_feature', feature_id: 'shrine', use_id: 'offering' },
      payment: { payers: [OSRIC], payments_cp: [105], item_ids: [['torch', 'torch']], rejections: [] },
    };
    const { user, store } = renderWithTable(<RejoinPrompt />, {
      snapshot,
      api,
      data: { orderQuestions: [charge] },
    });
    const asks = 'Ruth wants to pay the price. Osric pays 1 gp, 5 cp, and 2 torches.';
    await user.click(screen.getByRole('button', { name: `Pay. ${asks}` }));
    expect(api.answerOrder).toHaveBeenCalledWith(store.getState().tableId, charge.id, 'pay');
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('names the goods, the buyer and the payer when a friend asks for a purchase', async () => {
    const { snapshot, question } = asked(SEARCH);
    const api = createFakeApi();
    api.answerOrder.mockResolvedValue({ result: null });
    const charge: OrderQuestion = {
      ...question,
      command: { command_type: 'purchase_equipment', character_id: 'character-0001', item_ids: ['sword'] },
      payment: { payers: [OSRIC], payments_cp: [500], item_ids: [[]], rejections: [] },
    };
    const { user, store } = renderWithTable(<RejoinPrompt />, {
      snapshot,
      api,
      data: { orderQuestions: [charge] },
    });
    const asks = 'Ruth wants to buy a sword for Brenna. Osric pays 5 gp.';
    await user.click(screen.getByRole('button', { name: `Not now. ${asks}` }));
    expect(api.answerOrder).toHaveBeenCalledWith(store.getState().tableId, charge.id, 'refuse');
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('names the order, and gives it as the person asked', async () => {
    const { snapshot, question } = asked(SEARCH);
    const api = createFakeApi();
    api.answerOrder.mockResolvedValue({
      result: {
        accepted: true,
        revision: 1,
        rejections: [],
        events: [],
        messages: [],
        mode: 'exploring',
        ended: false,
        game: snapshot.game as GameState,
      },
    });
    const { user, store } = renderWithTable(<RejoinPrompt />, {
      snapshot,
      api,
      data: { orderQuestions: [question] },
    });
    expect(screen.getByRole('group')).toHaveTextContent('Ruth wants Osric to search for secret doors.');
    // The page can have a button of the same name, so each answer says whose question it answers.
    const asks = 'Ruth wants Osric to search for secret doors.';
    expect(screen.getByRole('group', { name: asks })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Not now. ${asks}` })).toHaveTextContent('Not now');
    await user.click(screen.getByRole('button', { name: `Search. ${asks}` }));
    expect(api.answerOrder).toHaveBeenCalledWith(store.getState().tableId, 'orq_1', 'agree');
    expect(api.sendCommand).not.toHaveBeenCalled();
  });

  it('has a key that moves focus to its first answer from anywhere but a text field, and never takes focus', async () => {
    const { snapshot, question } = asked(SEARCH);
    const { user, store, container, api } = renderWithTable(
      <>
        <ShortcutLayer />
        <button>Elsewhere</button>
        <input aria-label="Message" />
        <RejoinPrompt />
      </>,
      { snapshot },
    );
    await user.click(screen.getByRole('button', { name: 'Elsewhere' }));
    act(() => store.setState({ orderQuestions: [question] }));
    expect(screen.getByRole('button', { name: 'Elsewhere' })).toHaveFocus();
    const search = screen.getByRole('button', { name: /^Search/ });
    expect(container.querySelector('[role="group"] kbd')).toHaveAttribute('data-key', 'Q');
    expect(search).toHaveAttribute('aria-keyshortcuts', 'Q');
    await user.click(screen.getByRole('textbox', { name: 'Message' }));
    await user.keyboard('q');
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('q');
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveFocus();
    act(() => (document.activeElement as HTMLElement).blur());
    await user.keyboard('q');
    expect(search).toHaveFocus();
    // The key goes to the question and doesn't answer it.
    expect(api.answerOrder).not.toHaveBeenCalled();
    // With a modifier it's the browser's.
    act(() => (document.activeElement as HTMLElement).blur());
    await user.keyboard('{Control>}q{/Control}{Meta>}q{/Meta}{Alt>}q{/Alt}{Shift>}Q{/Shift}');
    expect(search).not.toHaveFocus();
  });

  it('takes the key only while a question shows, because on some keyboards it is another letter', () => {
    const { snapshot, question } = asked(SEARCH);
    const { store } = renderWithTable(
      <>
        <ShortcutLayer />
        <RejoinPrompt />
      </>,
      { snapshot },
    );
    // `fireEvent` answers `false` when a shortcut took the key.
    const press = () => fireEvent.keyDown(document.body, { key: 'a', code: 'KeyQ' });
    expect(press()).toBe(true);
    act(() => store.setState({ orderQuestions: [question] }));
    expect(press()).toBe(false);
  });

  it('leaves the focus in a dialog that is open over the card', async () => {
    const { snapshot, question } = asked(SEARCH);
    const { user, store } = renderWithTable(
      <>
        <ShortcutLayer />
        <Dialog open onOpenChange={() => {}} title="Set out">
          <button>Inside</button>
        </Dialog>
        <RejoinPrompt />
      </>,
      { snapshot },
    );
    act(() => store.setState({ orderQuestions: [question] }));
    const inside = screen.getByRole('button', { name: 'Inside' });
    act(() => inside.focus());
    await user.keyboard('q');
    expect(inside).toHaveFocus();
  });

  it('names whom the character talks to, and takes no for an answer', async () => {
    const { snapshot, question } = asked({ command_type: 'parley', character_id: OSRIC }, 'encounter');
    const api = createFakeApi();
    api.answerOrder.mockResolvedValue({ result: null });
    const { user, store } = renderWithTable(<RejoinPrompt />, {
      snapshot,
      api,
      data: { orderQuestions: [question] },
    });
    expect(screen.getByRole('group')).toHaveTextContent('Ruth wants Osric to talk to the goblins.');
    expect(screen.queryByRole('button', { name: 'Talk' })).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Talk. Ruth wants Osric to talk to the goblins.' }),
    ).toHaveTextContent('Talk');
    await user.click(screen.getByRole('button', { name: /^Not now/ }));
    expect(api.answerOrder).toHaveBeenCalledWith(store.getState().tableId, 'orq_1', 'refuse');
  });

  it('gives the keyboard back to the page when it ends while it has focus', async () => {
    const { snapshot, question } = asked(SEARCH);
    const { store } = renderWithTable(
      <main tabIndex={-1}>
        <RejoinPrompt />
      </main>,
      { snapshot, data: { orderQuestions: [question] } },
    );
    act(() => screen.getByRole('button', { name: /^Search/ }).focus());
    act(() => store.setState({ orderQuestions: [] }));
    expect(screen.queryByRole('group')).toBeNull();
    await waitFor(() => expect(screen.getByRole('main')).toHaveFocus());
  });

  it('waits behind a person who wants to come back, and shows nothing to the person who asked', () => {
    const { snapshot, question, ruth } = asked(SEARCH);
    const first = renderWithTable(<RejoinPrompt />, {
      snapshot,
      data: { orderQuestions: [question], rejoinRequests: [request('rjq_1', 'usr_ann', 'Ann')] },
    });
    expect(screen.getByText('Someone wants to come back as Ann.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Search/ })).toBeNull();
    first.unmount();
    renderWithTable(<RejoinPrompt />, {
      snapshot,
      data: { orderQuestions: [{ ...question, user_id: snapshot.user.id, player_id: ruth }] },
    });
    expect(screen.queryByRole('group')).toBeNull();
  });
});

function gameLobby() {
  const snapshot = fixtureSnapshot('lobby', 'player');
  return { ...snapshot, table: { ...snapshot.table, kind: 'no_referee' as const } };
}
