import { render, screen } from '@testing-library/react';
import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { Drawer, KitProvider } from '@/ui';
import { useActionLine } from '../actionLine';
import { fixtureSnapshot } from '../testing/fixtures';
import { announceNotice, dropHeldNotice } from './session';

it('names who restored a save in one line, and says only that it was restored to someone alone', async () => {
  render(<KitProvider>{null}</KitProvider>);
  act(() => announceNotice('game_restored', { noReferee: true, detail: 'Bob restored a save.' }));
  expect((await screen.findAllByText('Bob restored a save.')).length).toBeGreaterThan(0);
  expect(screen.queryByText('Save restored')).toBeNull();
  act(() => announceNotice('game_restored', { noReferee: true, detail: 'Save restored' }));
  expect((await screen.findAllByText('Save restored')).length).toBeGreaterThan(0);
});

it('shows no notice when a game starts, because the town is on the screen', async () => {
  render(<KitProvider>{null}</KitProvider>);
  act(() => {
    announceNotice('game_started');
    announceNotice('game_ended');
  });
  expect((await screen.findAllByText('The referee ended the game.')).length).toBeGreaterThan(0);
  expect(screen.queryByText(/started/)).toBeNull();
});

it('says who acted first over a sheet that covers the line beside the actions, and in the line without one', async () => {
  useActionLine.getState().setOnScreen(true);
  const page = (open: boolean) => (
    <KitProvider>
      <Drawer open={open} title="Wren">
        Sheet
      </Drawer>
    </KitProvider>
  );
  const { rerender } = render(page(true));
  act(() => announceNotice('table_changed', { noReferee: true, actedFirst: 'Bob acted first.' }));
  expect((await screen.findAllByText('Bob acted first.')).length).toBeGreaterThan(0);
  expect(useActionLine.getState().notice).toBeNull();
  rerender(page(false));
  act(() => announceNotice('table_changed', { noReferee: true, actedFirst: 'Bob moved the party first.' }));
  expect(useActionLine.getState().notice).toBe('Bob moved the party first.');
  useActionLine.getState().setOnScreen(false);
});

it('says that an act came too late also right after an act that went through', () => {
  vi.useFakeTimers();
  try {
    // Past the time in which the last test's named sentence holds off this one.
    vi.advanceTimersByTime(60_000);
    useActionLine.getState().setOnScreen(true);
    dropHeldNotice();
    announceNotice('table_changed', { noReferee: true });
    expect(useActionLine.getState().notice).toBe('The game changed before you acted.');
    useActionLine.getState().setOnScreen(false);
  } finally {
    vi.useRealTimers();
  }
});

it('tells the server of the last input before a reload, unless the clock was set back since', async () => {
  interface Report {
    page?: string;
    input?: string;
    idle_ms?: number | null;
  }
  const sent: ({ type: string; report?: Report } & Report)[] = [];
  class FakeSocket extends EventTarget {
    static last: FakeSocket;
    constructor() {
      super();
      FakeSocket.last = this;
    }
    send(text: string): void {
      sent.push(JSON.parse(text) as (typeof sent)[number]);
    }
    close(): void {
      this.dispatchEvent(new CloseEvent('close'));
    }
  }
  vi.stubGlobal('WebSocket', FakeSocket);
  /** Loads the app's module afresh, as a page does, and connects it. */
  const loadPage = async () => {
    vi.resetModules();
    const { acquireTableSession } = await import('./session');
    const { connection } = acquireTableSession('tbl_reload', 'token');
    FakeSocket.last.dispatchEvent(new Event('open'));
    FakeSocket.last.dispatchEvent(
      new MessageEvent('message', { data: JSON.stringify(fixtureSnapshot('town', 'player')) }),
    );
    return connection;
  };
  const reports = () =>
    sent.flatMap((message) => message.report ?? (message.type === 'heartbeat' ? message : []));
  const now = vi.spyOn(Date, 'now');
  try {
    now.mockReturnValue(1_000_000);
    const first = await loadPage();
    expect(reports()).toMatchObject([{ idle_ms: null }]);
    window.dispatchEvent(new Event('pointermove'));
    window.dispatchEvent(new Event('pagehide'));
    first.close();
    now.mockReturnValue(1_002_000);
    const second = await loadPage();
    // The input has the ID that the first page told the server.
    const [, told] = reports();
    expect(told?.input).toMatch(/^[0-9a-f]{32}$/);
    expect(reports().at(-1)).toMatchObject({ idle_ms: 2000, input: told?.input });
    window.dispatchEvent(new Event('pagehide'));
    second.close();
    now.mockReturnValue(400_000);
    const third = await loadPage();
    expect(reports().at(-1)).toMatchObject({ idle_ms: null });
    window.dispatchEvent(new Event('pagehide'));
    third.close();
    // The time is gone for good, also once the clock has passed it.
    now.mockReturnValue(1_003_000);
    const fourth = await loadPage();
    expect(reports().at(-1)).toMatchObject({ idle_ms: null });
    fourth.close();
    // Each page had the ID of the one it replaced. A copy of the tab, whose original didn't unload, has its own.
    expect(new Set(reports().map(({ page }) => page)).size).toBe(1);
    const copy = await loadPage();
    expect(reports().at(-1)?.page).toMatch(/^[0-9a-f]{32}$/);
    expect(new Set(reports().map(({ page }) => page)).size).toBe(2);
    copy.close();
  } finally {
    now.mockRestore();
    vi.unstubAllGlobals();
    sessionStorage.clear();
  }
});
