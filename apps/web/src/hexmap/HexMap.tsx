/**
 * The map of the country: a sheet of vellum with a hexagon for each six-mile hex, blank where the party hasn't been. It
 * draws what it's given and reads nothing else, so the same component draws the party's chart on the play screen, a
 * read-only copy in town, and any other chart a screen has.
 */
import type { HexDirection } from '@bxvtt/shared/bxapi';
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import {
  breakpoints,
  Button,
  cx,
  DropdownMenu,
  IconButton,
  Popover,
  pressOn,
  StageLiveRegion,
  useKitReducedMotion,
  useMediaQuery,
  type MenuEntry,
  type PointerPress,
} from '@/ui';
import { stepCursor, type ArrowKey } from './geometry';
import { HexCanvas } from './hexCanvas';
import { HexDetails } from './HexDetails';
import { chartCorrected } from './marker';
import { actOn, canInspect, cursorSentence, hexTitle, type CursorAct } from './text';
import type { HexChart, HexLayer, HexMove } from './types';
import { NOTHING_COVERED, type MapCover, type MapInset } from './view';
import styles from './HexMap.module.css';

export interface HexMapProps {
  /** The chart to draw, such as the player view's `travel.chart`. */
  chart: HexChart;
  /** The hex with the party's marker, such as `travel.at`. */
  at: string;
  /** How much of that hex the party has crossed, from 0 to 100. */
  crossedPercent?: number;
  /** The six moves of `travel.moves`. Leave them out on a map that only shows. */
  moves?: readonly HexMove[];
  /** The hex that the moves lead from. Defaults to `at`. */
  movesFrom?: string;
  /** The chosen direction. */
  chosen?: HexDirection | null;
  /** A click or Enter on a hex that an open move leads to. */
  onChoose?: (direction: HexDirection) => void;
  /** Whether it is day. Night lies on the sheet, under the marker, the moves, and the names. */
  daytime?: boolean;
  /** Whether the pan tool is in use. A click then does nothing. The keyboard works as ever. */
  panning?: boolean;
  /**
   * Whether the party's last move was a march or a flight, which the marker crosses from hex to hex. Any other change
   * of `at` is a correction of the map: the marker is gone from one hex and there on the next, and the keyboard's cursor
   * goes with it. So is a chart that differs from the last in a hex that both have.
   */
  glides?: boolean;
  /** The strips that something else covers. The map fits the rest. */
  inset?: MapInset;
  /** What a screen adds to the map from outside. Pass the same array while nothing in it changes. */
  layers?: readonly HexLayer[];
  label?: string;
  badge?: ReactNode;
  mapItems?: MenuEntry[];
  /** Takes the next click or Enter, on any hex, ahead of everything else it would do. */
  onPick?: (at: string) => void;
  /** What a card covers in the top right corner. The view moves when the party would be under it. */
  cover?: MapCover | null;
  /** Leaves out the map's name, where the screen around the map has it. */
  untitled?: boolean;
  /** Leaves out the chip with the map's name and the view's buttons, for a small copy. */
  bare?: boolean;
  /**
   * What Enter does on the cursor's hex, or `null` for nothing, and whether the hex has details to inspect. A list of keys
   * or commands takes them from here each time either changes, whether or not the map has focus.
   */
  onCursorAct?: (act: CursorAct | null, readable: boolean) => void;
  /** Takes what the map's buttons do, for a screen that has other ways to them, such as a list of commands. */
  controls?: Ref<HexMapControls>;
  className?: string;
}

/** What the buttons and the keys of the map do. */
export interface HexMapControls {
  zoomIn: () => void;
  zoomOut: () => void;
  fit: () => void;
  centreOnParty: () => void;
  /** Opens the details of the cursor's hex, or does nothing on a hex with none. */
  inspect: () => void;
  /** Opens the menu of the cursor's hex. */
  openMenu: () => void;
}

const NO_MOVES: readonly HexMove[] = [];
const NO_LAYERS: readonly HexLayer[] = [];

/** How long the map waits for the last of a burst of cursor moves before it speaks. */
const SETTLE_MS = 250;
/** How far an arrow with Shift moves the view, in CSS pixels. */
const PAN_STEP = 80;

const ARROWS: ReadonlySet<string> = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
/** The other keys that work with Shift. The underscore is Shift with the minus key, which zooms out only by itself. */
const WITH_SHIFT: ReadonlySet<string> = new Set(['F10', '+']);
const PAN: Record<ArrowKey, readonly [dx: number, dy: number]> = {
  ArrowUp: [0, PAN_STEP],
  ArrowDown: [0, -PAN_STEP],
  ArrowLeft: [PAN_STEP, 0],
  ArrowRight: [-PAN_STEP, 0],
};

/** Added to a sentence said twice in a row, so that the live region's text changes and is read again. */
const NO_BREAK_SPACE = String.fromCharCode(0xa0);

/** A live region that says the last of the sentences given to it in a moment. */
function useSpeech(): [spoken: string, say: (sentence: string) => void] {
  const [spoken, setSpoken] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const say = useCallback((sentence: string) => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      setSpoken((last) => (last === sentence ? `${sentence}${NO_BREAK_SPACE}` : sentence));
    }, SETTLE_MS);
  }, []);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  return [spoken, say];
}

interface CursorPlace {
  /** The hex the cursor is on, or was on when the map last had focus. */
  hex: string;
  /** The party's hex and the chart that the cursor was last placed for. */
  at: string;
  chart: HexChart;
}

/**
 * The keyboard's cursor. It stays where it was while the person is away and the party stands. It goes to the party's hex
 * when the party moved in the meantime, when it was with the party, and when the map is corrected.
 */
function useCursor(at: string, chart: HexChart, focused: boolean, glides: boolean) {
  const [place, setPlace] = useState<CursorPlace>({ hex: at, at, chart });
  let current = place;
  if (place.at !== at || place.chart !== chart) {
    const follows = place.at !== at && (!focused || !glides || place.hex === place.at);
    current = { hex: follows || chartCorrected(place.chart, chart) ? at : place.hex, at, chart };
    setPlace(current);
  }
  const move = useCallback((hex: string) => setPlace((was) => ({ ...was, hex })), []);
  return [current.hex, move] as const;
}

/** Something that opens from a hex. The hex stays known while it closes. */
interface Opened {
  at: string;
  open: boolean;
  /** The press that opened a menu, or `null` for a key. */
  openedBy: PointerPress | null;
}

/** Lays something of the page over a hex, or over the middle of it: what a menu or the details open from, or the party. */
function layOver(button: HTMLElement | null, map: HexCanvas, at: string, middle: boolean) {
  if (button === null) return;
  const { x, y, width, height } = map.boxOf(at);
  button.style.transform = `translate(${x + (middle ? width / 2 : 0)}px, ${y + (middle ? height / 2 : 0)}px)`;
  button.style.width = `${middle ? 1 : width}px`;
  button.style.height = `${middle ? 1 : height}px`;
}

export function HexMap({
  chart,
  at,
  crossedPercent = 0,
  moves = NO_MOVES,
  movesFrom = at,
  chosen = null,
  onChoose,
  daytime = true,
  panning = false,
  glides = false,
  inset = NOTHING_COVERED,
  layers = NO_LAYERS,
  label,
  badge,
  mapItems = [],
  onPick,
  cover = null,
  untitled = false,
  bare = false,
  onCursorAct,
  controls,
  className,
}: HexMapProps) {
  const root = useRef<HTMLDivElement>(null);
  const element = useRef<HTMLCanvasElement>(null);
  const canvas = useRef<HexCanvas | null>(null);
  const menuAnchor = useRef<HTMLButtonElement>(null);
  const detailsAnchor = useRef<HTMLButtonElement>(null);
  const partyMark = useRef<HTMLSpanElement>(null);
  const pressed = useRef(false);
  const keyMenuAt = useRef(-Infinity);
  // The hex to read once the menu that asked for it has closed and given its focus back.
  const next = useRef<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [ring, setRing] = useState(false);
  const [menu, setMenu] = useState<Opened>({ at, open: false, openedBy: null });
  const [details, setDetails] = useState<Omit<Opened, 'openedBy'>>({ at, open: false });
  const [spoken, say] = useSpeech();
  const [cursor, moveCursor] = useCursor(at, chart, focused, glides);
  const reducedMotion = useKitReducedMotion();
  const coarse = useMediaQuery('(pointer: coarse)');
  const phone = useMediaQuery(`(max-width: ${breakpoints.phone - 1}px)`);

  const narrow = useMediaQuery(`(max-width: ${breakpoints.tablet - 1}px)`);

  const party = { at, crossedPercent };
  const picking = onPick !== undefined;
  const actAt = (hex: string) => actOn(hex, { chart, moves, picking });
  const act = actAt(cursor);
  const readable = canInspect(chart, cursor);

  const place = () => {
    const map = canvas.current;
    if (map === null) return;
    layOver(menuAnchor.current, map, menu.at, true);
    layOver(detailsAnchor.current, map, details.at, false);
    layOver(partyMark.current, map, at, false);
  };

  useLayoutEffect(() => {
    if (element.current === null) return;
    const map = new HexCanvas(element.current);
    canvas.current = map;
    return () => {
      map.destroy();
      canvas.current = null;
    };
  }, []);

  const run = (hex: string) => {
    const does = actAt(hex);
    moveCursor(hex);
    if (does === null) return;
    if (does.kind === 'pick') onPick?.(hex);
    else if (does.kind === 'choose') onChoose?.(does.move.direction);
    else if (does.kind === 'inspect') setDetails({ at: hex, open: true });
  };

  const openMenu = (hex: string, openedBy: PointerPress | null) => {
    moveCursor(hex);
    setMenu({ at: hex, open: true, openedBy });
  };

  useLayoutEffect(() => {
    const map = canvas.current;
    if (map === null) return;
    map.handlers = {
      onTap: run,
      onMenu: (hex) => {
        // The menu key also sends the page a press with no pointer, at a place that isn't the cursor's.
        if (performance.now() - keyMenuAt.current < 500) return;
        openMenu(hex, pressOn(root.current));
      },
      onPress: () => {
        pressed.current = true;
        setRing(false);
      },
      onView: place,
      answers: (hex) => actAt(hex) !== null,
    };
    map.update({
      chart,
      at,
      crossedPercent,
      moves,
      movesFrom,
      chosen,
      keycaps: !coarse,
      daytime,
      cursor: ring ? cursor : null,
      layers,
      panning,
      glides,
      reducedMotion,
      inset,
      cover,
      margin: phone ? 20 : 32,
    });
    place();
  });

  const actKey = act === null ? '' : act.kind === 'choose' ? act.move.direction : act.kind;
  const reportAct = useRef(onCursorAct);
  const lastAct = useRef(act);
  useEffect(() => {
    reportAct.current = onCursorAct;
    lastAct.current = act;
  });
  useEffect(() => {
    reportAct.current?.(lastAct.current, readable);
  }, [actKey, readable]);

  const focus = useCallback(() => element.current?.focus({ preventScroll: true }), []);

  const read = (hex: string) =>
    say(
      cursorSentence(
        hex,
        chart,
        party,
        actAt(hex),
        layers.flatMap((layer) => layer.sentence?.(hex) ?? []),
      ),
    );

  const goTo = (hex: string) => {
    moveCursor(hex);
    setRing(true);
    canvas.current?.show(hex);
    read(hex);
  };

  const menuAtCursor = () => {
    keyMenuAt.current = performance.now();
    canvas.current?.show(cursor);
    openMenu(cursor, null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLCanvasElement>) => {
    const map = canvas.current;
    if (map === null || event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key;
    // Shift has a use with an arrow and with F10, and types the plus sign on many keyboards.
    if (event.shiftKey && !ARROWS.has(key) && !WITH_SHIFT.has(key)) return;
    if (ARROWS.has(key)) {
      const arrow = key as ArrowKey;
      if (event.shiftKey) map.pan(...PAN[arrow]);
      else goTo(stepCursor(cursor, arrow, chart));
    } else if (key === 'Enter') {
      if (event.repeat) return;
      run(cursor);
    } else if ((key === 'F10' && event.shiftKey) || key === 'ContextMenu') {
      menuAtCursor();
    } else if (key === 'Escape') {
      // A pick is the screen's to cancel, and a cursor at rest leaves the key to the screen.
      if (picking || cursor === at) return;
      goTo(at);
    } else if (key === '+' || key === '=') map.zoomIn();
    else if (key === '-') map.zoomOut();
    else if (key === '0') map.fit();
    else if (key === 'c' || key === 'C') map.centreOnParty();
    else return;
    event.preventDefault();
  };

  const onFocus = () => {
    setFocused(true);
    if (pressed.current) {
      pressed.current = false;
      return;
    }
    const visible = element.current?.matches(':focus-visible') ?? false;
    setRing(visible);
    if (visible) canvas.current?.show(cursor);
    read(cursor);
  };

  /** The menu and the details give focus back to the button they open from, which hands it to the map. */
  const takeFocusBack = () => {
    const hex = next.current;
    next.current = null;
    if (hex === null) focus();
    else setDetails({ at: hex, open: true });
  };

  const menuItems = (hex: string): MenuEntry[] => {
    const known = canInspect(chart, hex);
    return [
      {
        label: 'Inspect',
        icon: 'info',
        disabled: !known,
        disabledReason: known ? undefined : 'Unknown hex',
        onSelect: () => {
          next.current = hex;
        },
      },
      ...layers.flatMap((layer) => layer.menu?.(hex) ?? []),
    ];
  };

  const inspect = () => {
    if (!readable) return;
    canvas.current?.show(cursor);
    setDetails({ at: cursor, open: true });
  };
  useImperativeHandle(controls, () => ({
    zoomIn: () => canvas.current?.zoomIn(),
    zoomOut: () => canvas.current?.zoomOut(),
    fit: () => canvas.current?.fit(),
    centreOnParty: () => canvas.current?.centreOnParty(),
    inspect,
    openMenu: menuAtCursor,
  }));

  const button = (ref: Ref<HTMLButtonElement>, label: string) => (
    <button
      ref={ref}
      type="button"
      tabIndex={-1}
      aria-label={label}
      className={styles.anchor}
      onFocus={takeFocusBack}
    />
  );

  const extra: ReactNode[] = layers.flatMap((layer) => {
    const part = details.open ? layer.popover?.(details.at) : null;
    return part == null ? [] : [<div key={layer.id}>{part}</div>];
  });

  return (
    <div
      ref={root}
      className={cx(styles.root, className)}
      style={{ '--hexmap-top': `${inset.top}px` } as CSSProperties}
    >
      <canvas
        ref={element}
        className={styles.canvas}
        data-hex-map=""
        role="application"
        aria-roledescription="map"
        aria-label={label ?? `Map of ${chart.name}`}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        onBlur={() => {
          setFocused(false);
          setRing(false);
        }}
        onPointerUp={() => {
          pressed.current = false;
        }}
      />
      {/* The canvas has no parts that a screen reader can find, so the marker has a name of its own over it. */}
      <span ref={partyMark} role="img" aria-label="The party" className={styles.anchor} />
      <StageLiveRegion className="visually-hidden">{spoken}</StageLiveRegion>
      <DropdownMenu
        open={menu.open}
        onOpenChange={(open) => setMenu((was) => ({ ...was, open }))}
        side="bottom"
        align="start"
        openedBy={menu.openedBy}
        items={menuItems(menu.at)}
        trigger={button(menuAnchor, `Hex ${menu.at}`)}
      />
      <Popover
        open={details.open}
        onOpenChange={(open) => setDetails((was) => ({ ...was, open }))}
        // Beside a hex there's no room for the details on a narrow screen, where they would leave it.
        side={narrow ? 'bottom' : 'right'}
        title={<span className={styles.heading}>{hexTitle(chart, details.at)}</span>}
        trigger={button(detailsAnchor, hexTitle(chart, details.at))}
      >
        <IconButton
          icon="close"
          label="Close"
          size="sm"
          className={styles.close}
          onClick={() => setDetails((was) => ({ ...was, open: false }))}
        />
        <HexDetails at={details.at} chart={chart} party={party} moves={moves} extra={extra} />
      </Popover>
      {!bare && (
        <div className={styles.bar}>
          {badge}
          {!untitled && <span className={styles.name}>{chart.name}</span>}
          <DropdownMenu
            align="end"
            items={[
              ...mapItems,
              {
                label: 'Fit the map',
                icon: 'maximize',
                shortcut: '0',
                onSelect: () => canvas.current?.fit(),
              },
            ]}
            trigger={
              <Button size="sm" variant="ghost" iconEnd="chevron-down">
                Map
              </Button>
            }
          />
        </div>
      )}
      {!bare && !phone && (
        <div className={styles.cluster} role="group" aria-label="Map view">
          <IconButton
            icon="info"
            label="Inspect a hex"
            size="sm"
            tooltipSide="left"
            disabled={!readable}
            disabledReason="Unknown hex"
            onClick={inspect}
          />
          <IconButton
            icon="zoom-in"
            label="Zoom in"
            size="sm"
            shortcut="+"
            tooltipSide="left"
            onClick={() => canvas.current?.zoomIn()}
          />
          <IconButton
            icon="zoom-out"
            label="Zoom out"
            size="sm"
            shortcut="−"
            tooltipSide="left"
            onClick={() => canvas.current?.zoomOut()}
          />
          <IconButton
            icon="target"
            label="Centre on the party"
            size="sm"
            shortcut="C"
            tooltipSide="left"
            onClick={() => canvas.current?.centreOnParty()}
          />
        </div>
      )}
    </div>
  );
}
