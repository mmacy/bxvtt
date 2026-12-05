import { describe, expect, it } from 'vitest';
import { fixture, fixtureLevel } from '../fixtures/fixtures';
import { fromRefereeView } from '../model';
import { Scene } from '../scene';
import { blueprint } from '../themes';
import { drawLabels, type FrameView } from './overlay';
import type { Ctx2D } from './util';

/** A 2D context that does nothing but record the text it fills. Every character is 6 pixels wide at 10 px. */
function recordingContext(): { ctx: Ctx2D; filled: string[] } {
  const filled: string[] = [];
  const state = { font: '10px sans-serif' };
  const target = {
    fillText: (text: string) => filled.push(text),
    measureText: (text: string) => {
      const px = Number(/(\d+(?:\.\d+)?)px/.exec(state.font)?.[1] ?? 10);
      return { width: text.length * px * 0.6 };
    },
  };
  const ctx = new Proxy(target, {
    get: (object, key) => {
      if (key === 'font') return state.font;
      if (key in object) return object[key as keyof typeof object];
      return () => undefined;
    },
    set: (_object, key, value) => {
      if (key === 'font' && typeof value === 'string') state.font = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as Ctx2D, filled };
}

/** A view of the level at a zoom close enough for a referee label's name. */
function closeView(zoom: number): FrameView {
  return {
    zoom,
    dpr: 1,
    scale: zoom,
    width: 4000,
    height: 4000,
    toDevice: (x, y) => ({ x: x * zoom, y: y * zoom }),
  };
}

describe('referee area labels', () => {
  it("draws a rolled room's key number once when its name is the same number", () => {
    const explored = fixture('showcase-explored');
    const level = fromRefereeView(fixtureLevel(explored, 'vault', 1), explored.referee.dungeon_state, {
      dungeonId: 'vault',
    });
    const [first, second] = level.areas;
    if (!first || !second) throw new Error('The fixture has fewer than two areas.');
    first.name = first.label;
    const { ctx, filled } = recordingContext();
    drawLabels(ctx, closeView(40), new Scene(level), blueprint, false);
    expect(filled.filter((text) => text === first.label)).toHaveLength(1);
    // A room whose name differs from its number still shows both.
    expect(filled).toContain(second.label);
    // Its name may wrap onto two lines, so the lines drawn after its number join to the name.
    const after = filled.slice(filled.indexOf(second.label) + 1, filled.indexOf(second.label) + 3);
    expect([after[0], after.join(' ')]).toContain(second.name);
  });
});
