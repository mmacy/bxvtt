/**
 * Test helpers for the referee tools: a fake API that serves The Drowned Bell's adventure document, the real
 * referee command schemas captured from bxapi, and empty catalogs, and a command result built from a snapshot.
 */
import type { CommandResult, GameState, Rejection } from '@bxvtt/shared/protocol';
import { vi } from 'vitest';
import bell from '../../../../../../adventures/the-drowned-bell.json';
import type { Snapshot } from '@/app/testing/fixtures';
import { createFakeApi, type FakeApi } from '@/app/testing/renderWithTable';
import schemas from './commandSchemas.json';

/** A fake API with the adventure, the command schemas, and empty catalogs stubbed. */
export function refereeApi(): FakeApi {
  const api = createFakeApi();
  api.getAdventureDocument.mockResolvedValue(
    structuredClone(bell.payload) as unknown as Record<string, unknown>,
  );
  api.fullCatalog.mockRejectedValue(new Error('The referee tests use the summary catalogs.'));
  api.rules.mockImplementation((path: string) => {
    const match = /^commands\/(.+)$/.exec(path);
    if (match) {
      const schema = (schemas as Record<string, unknown>)[match[1] ?? ''];
      return schema
        ? Promise.resolve(structuredClone(schema))
        : Promise.reject(new Error(`no schema ${path}`));
    }
    if (path === 'commands') {
      return Promise.resolve({
        items: Object.values(schemas),
        total: Object.keys(schemas).length,
        limit: 200,
        offset: 0,
      });
    }
    return Promise.resolve({ items: [], total: 0, limit: 200, offset: 0 });
  });
  return api;
}

/** An accepted or refused command result for a snapshot's game. */
export function commandResult(
  snapshot: Snapshot,
  options: { accepted?: boolean; rejections?: Rejection[]; events?: CommandResult['events'] } = {},
): CommandResult {
  const game = snapshot.game;
  if (!game) throw new Error('The snapshot has no game.');
  return {
    accepted: options.accepted ?? true,
    rejections: options.rejections ?? [],
    events: options.events ?? [],
    messages: [],
    mode: game.mode,
    ended: false,
    revision: game.revision + 1,
    game: { ...game, revision: game.revision + 1 },
  };
}

/** The game that a restored save puts in the place of `game`: the same state, with a new ID and number. */
export function restored(game: GameState): GameState {
  return {
    ...game,
    session_id: `${game.session_id}-restored`,
    game_number: (game.game_number ?? 0) + 1,
    revision: 0,
  };
}

/**
 * Offers a referee commands that the captured snapshots predate. bxapi offers every referee command in every mode,
 * so the test adds the ones its form sends, as the snapshot's own list would have them.
 */
export function withCommands(snapshot: Snapshot, ...types: string[]): Snapshot {
  const offered = snapshot.game?.commands;
  if (!offered) throw new Error('The snapshot has no game.');
  for (const type of types) {
    if (!offered.some((c) => c.command_type === type))
      offered.push({ command_type: type, kind: 'referee', class: 'referee', member_field: null });
  }
  return snapshot;
}

/**
 * Gives an author's text a layout in jsdom, which lays nothing out: each line of the text gets a 20 px line, and
 * paragraphs sit 12 px apart, as in the kit's own tests of the clamp. Undo it with `vi.restoreAllMocks()` and
 * `Reflect.deleteProperty(Range.prototype, 'getClientRects')`.
 */
export function fakeProseLayout(): void {
  const LINE = 20;
  const GAP = 12;
  const layout = (range: Range): DOMRect[] => {
    const node = range.startContainer;
    const root = node.parentElement?.closest('[data-variant]');
    if (!root) return [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let top = 0;
    let paragraph: Element | null = null;
    for (let current = walker.nextNode(); current !== null; current = walker.nextNode()) {
      const p = current.parentElement?.closest('p') ?? null;
      if (paragraph !== null) top += p === paragraph ? LINE : LINE + GAP;
      paragraph = p;
      if (current === node) return [new DOMRect(0, top + 2, 100, LINE - 4)];
    }
    return [];
  };
  Range.prototype.getClientRects = function (this: Range) {
    const rects = layout(this);
    return Object.assign(rects, { item: (index: number) => rects[index] ?? null }) as unknown as DOMRectList;
  };
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
    const style = real(element);
    return element instanceof HTMLElement && element.dataset.variant !== undefined
      ? ({ ...style, lineHeight: `${LINE}px`, fontSize: '14px' } as CSSStyleDeclaration)
      : style;
  });
}
