/**
 * How the hex map looks, as plain data: the design system's tokens, and line weights. A canvas can't read a CSS custom
 * property, so {@link chartColours} resolves the tokens on the canvas's element before the map draws.
 */
import type { Terrain } from '@bxvtt/shared/bxapi';

/** The tokens the map draws with. */
const TOKENS = {
  paper: '--color-paper',
  paperRaised: '--color-paper-raised',
  rule: '--color-paper-rule',
  edge: '--color-paper-edge',
  ink: '--color-paper-ink',
  inkMuted: '--color-paper-ink-muted',
  inkSubtle: '--color-paper-ink-subtle',
  rubric: '--color-paper-rubric',
  water: '--palette-blueline-600',
  night: '--palette-blueline-900',
  target: '--palette-brass-600',
  chosen: '--palette-brass-500',
  focus: '--color-focus',
  focusEdge: '--color-bg-app',
  display: '--font-display',
  numeric: '--font-numeric',
  ui: '--font-ui',
} as const;

export type ChartColours = Record<keyof typeof TOKENS, string> & { wash: Record<Terrain, string> };

export interface ChartTheme {
  /** Each terrain's tint: a token, and its opacity over the paper. */
  wash: Record<Terrain, readonly [token: string, opacity: number]>;
  /** How dark the night lies on the sheet, from 0 to 1. */
  night: number;
  /** Line widths as a share of a hex's width, so they keep their weight at every zoom. */
  road: { outer: number; inner: number };
  trail: { width: number; dash: readonly [number, number] };
  river: number;
  shore: { width: number; dash: readonly [number, number] };
  /** The border of the sheet around its hexes, as a share of a hex's width. */
  border: number;
}

/** The players' own sheet of vellum, the map's one theme. */
export const VELLUM: ChartTheme = {
  wash: {
    clear: ['--palette-ochre-300', 0.08],
    grassland: ['--palette-verdigris-400', 0.12],
    settled: ['--palette-ochre-400', 0.16],
    city: ['--palette-gall-700', 0.18],
    forest: ['--palette-verdigris-600', 0.3],
    hills: ['--palette-ochre-600', 0.2],
    barren: ['--palette-gall-500', 0.14],
    desert: ['--palette-ochre-300', 0.3],
    jungle: ['--palette-verdigris-600', 0.42],
    swamp: ['--palette-blueline-600', 0.16],
    mountains: ['--palette-gall-500', 0.3],
    water: ['--palette-blueline-400', 0.5],
  },
  night: 0.34,
  road: { outer: 0.05, inner: 0.0225 },
  trail: { width: 0.0225, dash: [0.05, 0.04] },
  river: 0.045,
  shore: { width: 0.05, dash: [0.06, 0.045] },
  border: 0.1,
};

/**
 * The theme's tokens as the values they have on an element. Call it again when the page's own theme changes. Where a
 * page has no styles, as in jsdom, each colour is black.
 */
export function chartColours(element: Element, theme: ChartTheme = VELLUM): ChartColours {
  const styles = getComputedStyle(element);
  const value = (token: string) => styles.getPropertyValue(token).trim();
  const colours = Object.fromEntries(
    Object.entries(TOKENS).map(([name, token]) => [
      name,
      value(token) || (token.startsWith('--font') ? 'sans-serif' : '#000'),
    ]),
  ) as Record<keyof typeof TOKENS, string>;
  const wash = Object.fromEntries(
    Object.entries(theme.wash).map(([terrain, [token]]) => [terrain, value(token) || '#000']),
  ) as Record<Terrain, string>;
  return { ...colours, wash };
}
