import type { GameState, TacticalState } from '@bxvtt/shared/protocol';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShortcutLayer } from '@/app';
import { fixtureSnapshot, type Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, renderWithTable } from '@/app/testing/renderWithTable';
import { ActionBar } from '@/ui';
import { BattleTab } from './BattleTab';
import { installCanvas } from './board/testSupport';
import { resetFrame } from './frame';
import { resetPickState, usePickState, type Pick } from './pick';
import { resetTacticalUi, useTacticalUi } from './state';
import { TacticalActions } from './TacticalActions';
import { TacticalStage } from './TacticalStage';
import { HOLD_GRACE_MS } from './usePlayback';

const [BRENNA, WREN, OSRIC] = ['character-0001', 'character-0002', 'character-0003'];

class QuietObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const scrolled = vi.fn();
let restore: () => void;

beforeEach(() => {
  resetTacticalUi();
  resetPickState();
  resetFrame();
  restore = installCanvas();
  vi.stubGlobal('ResizeObserver', QuietObserver);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
  scrolled.mockReset();
  Element.prototype.scrollIntoView = scrolled;
});

afterEach(() => {
  restore();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

const viewOf = (game: GameState | null) => {
  const view = game?.view.encounter?.tactical;
  if (!view) throw new Error('The fixture has no battle on the grid.');
  return view;
};

/**
 * Sam's screen in a round. Sam plays Brenna and Wren, and Osric is a friend's.
 *
 * @param acting - Who acts. One combatant acts at a time unless `side` is set.
 * @param options.dock - Whether the dock is beside the stage. A phone has the sheet instead.
 */
function show(acting: string[], { side = false, dock = true }: { side?: boolean; dock?: boolean } = {}) {
  const snapshot: Snapshot = fixtureSnapshot('tactical-round', 'player');
  snapshot.table.settings.ruleset.individual_initiative = !side;
  if (snapshot.game) snapshot.game.ruleset = undefined;
  const view = viewOf(snapshot.game);
  view.acting = acting;
  if (!side) view.order = view.combatants.map(({ id }) => id);
  const turns = { ...snapshot.tactical?.turns };
  for (const id of Object.keys(turns)) if (!acting.includes(id)) delete turns[id];
  if (snapshot.tactical) snapshot.tactical.turns = turns;
  const api = createFakeApi();
  // A command stays on its way, so nothing follows it.
  api.sendCommand.mockReturnValue(new Promise(() => undefined));
  const rendered = renderWithTable(
    <>
      <ShortcutLayer />
      <TacticalStage />
      {dock && <BattleTab />}
      <ActionBar aria-label="Party actions">
        <TacticalActions />
      </ActionBar>
    </>,
    { snapshot, api },
  );
  const { store } = rendered;
  /** Another combatant's turn starts, in this round or the next. */
  const pass = (next: string, round = view.round) =>
    act(() => {
      const game = structuredClone(store.getState().game as GameState);
      game.revision += 1;
      Object.assign(viewOf(game), { acting: [next], round });
      store.getState().receiveGame(game);
      store
        .getState()
        .receiveTactical({ ...(store.getState().tactical as TacticalState), revision: game.revision });
    });
  return { ...rendered, api, pass };
}

const party = () => within(screen.getByRole('region', { name: 'Party' }));
const row = (name: string) => party().getByRole('button', { name: new RegExp(`^${name}(,|$)`) });
/** The card under a row, or `null` while it's closed. */
const card = (name: string) => party().queryByRole('group', { name });
const slot = (name: string) => screen.queryByRole('region', { name: `${name}'s turn` });

/** Clicks or taps a figure on the board. */
function clickFigure(id: string, pointerType = 'mouse') {
  const { board } = useTacticalUi.getState();
  const square = board?.tokens.get(id)?.square;
  if (!board || !square) throw new Error('The board has no such figure.');
  act(() => {
    board.setFollow(false);
    board.centreOn(square);
  });
  return act(async () => {
    // A press is read against what the last frame drew.
    await new Promise((done) => setTimeout(done, 50));
    const [clientX, clientY] = board.pointOf(square) ?? [0, 0];
    for (const type of ['pointerdown', 'pointerup']) {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      Object.defineProperty(event, 'pointerType', { value: pointerType });
      board.canvas.dispatchEvent(event);
    }
  });
}

describe("another member's card on your member's turn", () => {
  it('opens under its row and closes with it, and the aim goes on', async () => {
    const { user } = show([BRENNA]);
    act(() =>
      usePickState.setState({
        pick: {
          kind: 'target',
          memberId: BRENNA,
          name: 'Charm Person',
          option: {},
          candidates: [],
          standing: [],
          picks: [],
        } as unknown as Pick,
      }),
    );
    const aiming = usePickState.getState().pick;
    expect(row('Osric')).toHaveAttribute('aria-expanded', 'false');
    await user.click(row('Osric'));
    const open = card('Osric');
    expect(open).toBeInTheDocument();
    expect(row('Osric').closest('li')).toContainElement(open);
    expect(row('Osric')).toHaveAttribute('aria-expanded', 'true');
    expect(row('Osric')).not.toHaveAttribute('aria-pressed');
    expect(row('Brenna')).toHaveAttribute('aria-pressed', 'true');
    // The row names the member, so the card doesn't, and it has nothing to press.
    expect(within(open as HTMLElement).queryByText('Osric')).not.toBeInTheDocument();
    expect(within(open as HTMLElement).queryByRole('button')).not.toBeInTheDocument();
    expect(slot('Brenna')).toBeInTheDocument();
    expect(usePickState.getState().pick).toBe(aiming);
    await user.click(row('Osric'));
    expect(card('Osric')).not.toBeInTheDocument();
    expect(row('Osric')).toHaveAttribute('aria-expanded', 'false');
    expect(usePickState.getState().pick).toBe(aiming);
  });

  it.each(['dead', 'living'])(
    'leaves your member the buttons, the keys, and the board, for a %s one',
    async (how) => {
      const { user, api, store } = show([BRENNA]);
      if (how === 'dead')
        act(() => {
          const game = structuredClone(store.getState().game as GameState);
          const view = viewOf(game);
          view.combatants = view.combatants.filter(({ id }) => id !== WREN);
          const wren = game.view.party.find(({ id }) => id === WREN);
          Object.assign(wren ?? {}, { current_hp: 0, conditions: ['dead'] });
          store.setState({ game });
        });
      await user.click(row('Wren'));
      expect(card('Wren')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^End Brenna's turn/ })).toBeEnabled();
      expect(screen.getByRole('button', { name: /^Act last/ })).toBeEnabled();
      const move = store.getState().tactical?.turns[BRENNA]?.moves[0];
      if (!move) throw new Error('The fixture offers no move.');
      act(() => useTacticalUi.getState().board?.setCursor([move.square[0], move.square[1]]));
      fireEvent.keyDown(screen.getByRole('application'), { key: 'Enter' });
      await waitFor(() => expect(api.sendCommand).toHaveBeenCalledTimes(1));
      expect(api.sendCommand.mock.calls[0]?.[1]).toMatchObject({
        command_type: 'move_combatant',
        character_id: BRENNA,
      });
      expect(card('Wren')).toBeInTheDocument();
    },
  );

  it('opens from the figure, scrolls into sight, and closes with the figure or a new turn', async () => {
    const { pass } = show([BRENNA]);
    await clickFigure(OSRIC);
    expect(card('Osric')).toBeInTheDocument();
    expect(useTacticalUi.getState().selected).toBe(BRENNA);
    expect(scrolled).toHaveBeenCalledWith(expect.objectContaining({ block: 'nearest' }));
    await clickFigure(OSRIC);
    expect(card('Osric')).not.toBeInTheDocument();
    await clickFigure(OSRIC);
    expect(card('Osric')).toBeInTheDocument();
    // The panel and the card wait for the board to show the next turn.
    pass(WREN);
    await waitFor(() => expect(slot('Wren')).toBeInTheDocument(), { timeout: HOLD_GRACE_MS + 1000 });
    expect(card('Osric')).not.toBeInTheDocument();
    // The turn that comes back later in the round is a new one too.
    pass(BRENNA);
    await waitFor(() => expect(slot('Brenna')).toBeInTheDocument(), { timeout: HOLD_GRACE_MS + 1000 });
    expect(card('Osric')).not.toBeInTheDocument();
  });

  it('waits under its row without scrolling to it when the list comes back, such as with an unfolded sheet', () => {
    act(() => useTacticalUi.setState({ selected: BRENNA, card: OSRIC }));
    show([BRENNA]);
    expect(card('Osric')).toBeInTheDocument();
    expect(scrolled).not.toHaveBeenCalled();
  });

  it('waits under its row on a phone, where the folded sheet stays with your member', async () => {
    const wide = window.matchMedia;
    vi.stubGlobal('matchMedia', (query: string) => ({
      ...wide(query),
      matches: query.includes('max-width'),
    }));
    const { user } = show([BRENNA], { dock: false });
    const sheet = within(screen.getByRole('region', { name: 'Battle' }));
    expect(sheet.getByRole('button', { name: 'Expand' })).toBeInTheDocument();
    await clickFigure(OSRIC, 'touch');
    expect(screen.getByTestId('pointer-tip')).toHaveTextContent(/^Osric/);
    expect(sheet.getByRole('button', { name: 'Expand' })).toBeInTheDocument();
    expect(sheet.getByText('Brenna')).toBeInTheDocument();
    expect(sheet.queryByText('Osric')).not.toBeInTheDocument();
    await user.click(sheet.getByRole('button', { name: 'Expand' }));
    expect(card('Osric')).toBeInTheDocument();
    expect(slot('Brenna')).toBeInTheDocument();
  });

  it('gives way to another card, and opens with a number key', async () => {
    const { user } = show([BRENNA]);
    await user.click(row('Osric'));
    await user.keyboard('2');
    expect(card('Osric')).not.toBeInTheDocument();
    expect(card('Wren')).toBeInTheDocument();
    expect(slot('Brenna')).toBeInTheDocument();
  });

  it('is in the one slot when none of your members acts', async () => {
    const { user } = show([OSRIC]);
    await user.click(row('Osric'));
    expect(row('Osric')).toHaveAttribute('aria-pressed', 'true');
    expect(slot('Osric')).toBeInTheDocument();
    expect(card('Osric')).not.toBeInTheDocument();
  });

  it("selects your member who can still act on the side's turn, which closes the card", async () => {
    const { user } = show([BRENNA, WREN], { side: true });
    await user.click(row('Osric'));
    expect(card('Osric')).toBeInTheDocument();
    expect(row('Wren')).toHaveAttribute('aria-pressed', 'false');
    await user.click(row('Wren'));
    expect(slot('Wren')).toBeInTheDocument();
    expect(card('Osric')).not.toBeInTheDocument();
  });
});
