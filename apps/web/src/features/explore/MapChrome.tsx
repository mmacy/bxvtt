/**
 * The quiet controls around the map: the level switcher, the **Map** menu, the referee layer badge, the zoom
 * and camera buttons, the compass, the scale note, and the small map.
 */
import { directionLabel } from '@bxvtt/shared/text';
import { useLayoutEffect, useState, type Ref, type RefObject } from 'react';
import type { LevelLight, MapThemeName } from '@/app';
import { Minimap, type Direction, type DungeonMapHandle, type LevelMap } from '@/map';
import {
  Badge,
  Button,
  DropdownMenu,
  Icon,
  IconButton,
  Tooltip,
  cx,
  type MenuMark,
  type MenuEntry,
} from '@/ui';
import type { LevelOption } from './levels';
import { qualifiedLevelLabel, switcherEntries, type LevelNames } from './levelNames';
import styles from './explore.module.css';

const THEMES: ReadonlyArray<{ value: MapThemeName; label: string }> = [
  { value: 'torchlit', label: 'Torchlit' },
  { value: 'blueprint', label: 'Blueprint' },
  { value: 'parchment', label: 'Parchment' },
];

/**
 * The icon for how a level is lit: the sun or the moon on an open-sky level, by the view's `daytime`, and the sun on a
 * daylight level. A dark level, and an open-sky level on a view with no `daytime`, get none.
 */
export function levelLightMark(light: LevelLight, daytime: boolean | null | undefined): MenuMark | null {
  if (light === 'daylight') return { icon: 'sun', label: 'Daylight' };
  if (light !== 'open_sky' || daytime === null || daytime === undefined) return null;
  return daytime ? { icon: 'sun', label: 'Open sky, day' } : { icon: 'moon', label: 'Open sky, night' };
}

/** A level's light icon beside its chip, named by its tooltip. */
export function LevelLightIcon({ mark }: { mark: MenuMark | null }) {
  if (mark === null) return null;
  return (
    <Tooltip content={mark.label} describe={false}>
      <span className={styles.levelLight} tabIndex={0}>
        <Icon name={mark.icon} size={14} label={mark.label} />
      </span>
    </Tooltip>
  );
}

/** Whether an element's text is cut off at its width, so CSS shows an ellipsis. */
export function isTextCut(element: HTMLElement | null): boolean {
  return element !== null && element.scrollWidth > element.clientWidth + 1;
}

/** The label of a kit `Button`. */
function buttonLabel(button: HTMLElement): HTMLElement | null {
  return button.querySelector<HTMLElement>('[data-button-label]');
}

/** The element itself. */
function itself(element: HTMLElement): HTMLElement {
  return element;
}

/**
 * Whether a label is cut off, measured from the element and kept current as the element resizes and as the label
 * changes.
 *
 * @param text - The label, so a new label is measured again.
 * @param find - The element whose text to measure, from the element `ref` is on.
 */
function useTextCut(
  text: string,
  find: (element: HTMLElement) => HTMLElement | null,
): { ref: (element: HTMLElement | null) => void; cut: boolean } {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    if (element === null) return;
    const measure = () => setCut(isTextCut(find(element)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [element, text, find]);
  return { ref: setElement, cut };
}

/**
 * The level's label when the viewer can see one level, with its light. The label gives way first when the toolbar
 * runs out of room, and while it is cut off, hovering it shows the whole label.
 */
export function LevelChip({ label, light }: { label: string; light: MenuMark | null }) {
  const { ref, cut } = useTextCut(label, itself);
  const [open, setOpen] = useState(false);
  return (
    <span className={styles.levelChip}>
      <Tooltip content={label} describe={false} open={open && cut} onOpenChange={setOpen}>
        <span ref={ref} className={styles.levelName}>
          {label}
        </span>
      </Tooltip>
      <LevelLightIcon mark={light} />
    </span>
  );
}

export interface LevelSwitcherProps {
  levels: readonly LevelOption[];
  viewedKey: string | null;
  /** The names the labels read. */
  names: LevelNames;
  /** The icon for how a level is lit, or `null` for none. */
  lightMark?: (option: LevelOption) => MenuMark | null;
  /** Whether a level is one the party hasn't reached and the menu marks it so. Only a referee's lens sets it. */
  unvisited?: (option: LevelOption) => boolean;
  onSelect: (option: LevelOption) => void;
}

/**
 * Picks the level the map shows, from every level the viewer may see. The button names the level shown, and the
 * menu groups the levels by dungeon. The button's label gives way first when the toolbar runs out of room.
 */
export function LevelSwitcher({
  levels,
  viewedKey,
  names,
  lightMark = () => null,
  unvisited = () => false,
  onSelect,
}: LevelSwitcherProps) {
  const current = levels.find((level) => level.key === viewedKey) ?? levels[0];
  const label = current ? qualifiedLevelLabel(names, current) : '';
  const { ref, cut } = useTextCut(label, buttonLabel);
  if (!current) return null;
  const items = switcherEntries(levels, names, { viewedKey: current.key, lightMark, unvisited, onSelect });
  return (
    <span className={styles.levelChip}>
      <DropdownMenu
        align="end"
        items={items}
        trigger={
          <Button
            ref={ref}
            size="sm"
            variant="ghost"
            icon="stairs"
            iconEnd="chevron-down"
            className={styles.levelButton}
            // While the label is cut off, the tooltip shows all of it.
            tooltip={cut ? label : undefined}
          >
            {label}
          </Button>
        }
      />
      <LevelLightIcon mark={lightMark(current)} />
    </span>
  );
}

export interface MapOptionsProps {
  theme: MapThemeName;
  onThemeChange: (theme: MapThemeName) => void;
  /** The map of the country, in a game that has one: its name, and what opens it. */
  chart?: { name: string; onOpen: () => void } | undefined;
  /** Opens the pins list, which the map draws beside its controls. */
  onOpenPins: () => void;
  /**
   * Pins a note to the party's square, and why it can't. Leave it out where the tool rail has the pin tool, as it does at
   * a table with a referee.
   */
  addPin?: { run: () => void; unavailable: string | null };
  /** Whether the small map is open, or `null` while the bottom of the stage has no room for it. */
  smallMap: boolean | null;
  onSmallMapChange: (open: boolean) => void;
  /** Shows everything the viewer knows of the level. */
  onFit: () => void;
  /** The button, so the pins list can return focus to it. */
  ref?: Ref<HTMLButtonElement>;
}

/** The **Map** menu on the map's bar: the map of the country, the map's style, the pins, the small map, and the whole level at once. */
export function MapOptions({
  theme,
  onThemeChange,
  chart,
  onOpenPins,
  addPin,
  smallMap,
  onSmallMapChange,
  onFit,
  ref,
}: MapOptionsProps) {
  const items: MenuEntry[] = [
    ...(chart === undefined
      ? []
      : [
          { label: chart.name, icon: 'map' as const, onSelect: chart.onOpen },
          { type: 'separator' as const },
        ]),
    ...THEMES.map((option) => ({
      type: 'radio' as const,
      id: option.value,
      label: option.label,
      checked: option.value === theme,
      onSelect: () => onThemeChange(option.value),
    })),
    { type: 'separator' },
    { label: 'Pins', icon: 'flag', onSelect: onOpenPins },
    ...(addPin === undefined
      ? []
      : [
          {
            label: 'Add a pin',
            icon: 'plus' as const,
            disabled: addPin.unavailable !== null,
            disabledReason: addPin.unavailable ?? undefined,
            onSelect: addPin.run,
          },
        ]),
    ...(smallMap === null
      ? []
      : [
          {
            type: 'checkbox' as const,
            label: 'Small map',
            checked: smallMap,
            onCheckedChange: onSmallMapChange,
          },
        ]),
    { label: 'Fit the map', icon: 'maximize', shortcut: '0', onSelect: onFit },
  ];
  return (
    <DropdownMenu
      align="end"
      items={items}
      trigger={
        <Button ref={ref} size="sm" variant="ghost" iconEnd="chevron-down">
          Map
        </Button>
      }
    />
  );
}

export interface CameraControlsProps {
  map: RefObject<DungeonMapHandle | null>;
  follow: boolean;
  onFollowChange: (follow: boolean) => void;
  /** Whether the party stands on the level shown. */
  partyShown: boolean;
  /** Why the party buttons are unavailable while the party is off the level shown. */
  partyReason: string;
  /** The controls' element, which the map measures to take them out of reach under a tall scene panel. */
  ref?: Ref<HTMLDivElement>;
  /** Takes the controls out of the tab order and the accessibility tree, while a tall panel covers them. */
  inert?: boolean;
}

/** Zoom, center on the party, and follow. */
export function CameraControls({
  map,
  follow,
  onFollowChange,
  partyShown,
  partyReason,
  ref,
  inert,
}: CameraControlsProps) {
  return (
    <div ref={ref} inert={inert} className={styles.cameraControls} role="group" aria-label="Map view">
      <IconButton
        icon="zoom-in"
        label="Zoom in"
        size="sm"
        shortcut="+"
        tooltipSide="left"
        onClick={() => map.current?.zoomIn()}
      />
      <IconButton
        icon="zoom-out"
        label="Zoom out"
        size="sm"
        shortcut="−"
        tooltipSide="left"
        onClick={() => map.current?.zoomOut()}
      />
      <span className={styles.controlDivider} aria-hidden="true" />
      <IconButton
        icon="target"
        label="Centre on the party"
        size="sm"
        shortcut="C"
        tooltipSide="left"
        disabled={!partyShown}
        disabledReason={partyReason}
        onClick={() => map.current?.centerOnParty()}
      />
      <IconButton
        icon="footprints"
        label="Follow the party"
        size="sm"
        shortcut="F"
        tooltipSide="left"
        pressed={follow}
        disabled={!partyShown}
        disabledReason={partyReason}
        onClick={() => onFollowChange(!follow)}
      />
    </div>
  );
}

export interface CompassProps {
  /** The party's facing, when it stands on the level shown. */
  facing: Direction | null;
}

/** North is always up. The needle's notch shows the way the party faces. */
export function Compass({ facing }: CompassProps) {
  const angle = { north: 0, east: 90, south: 180, west: 270 }[facing ?? 'north'];
  return (
    <div className={styles.compass}>
      <svg viewBox="-20 -20 40 40" width="36" height="36" aria-hidden="true">
        <circle r="17" className={styles.compassRing} />
        <path d="M0 -13 L4 0 L0 13 L-4 0 Z" className={styles.compassBody} />
        <path d="M0 -13 L4 0 L-4 0 Z" className={styles.compassNorth} />
        {facing && (
          <path d="M0 -19 L3 -15 L-3 -15 Z" transform={`rotate(${angle})`} className={styles.compassFacing} />
        )}
      </svg>
      <span className={styles.compassText}>
        <span className={styles.compassN}>N</span>
        {facing ? <span>Facing {directionLabel(facing).toLowerCase()}</span> : null}
      </span>
    </div>
  );
}

export interface MinimapCardProps {
  map: LevelMap | null;
  target: RefObject<DungeonMapHandle | null>;
  theme: MapThemeName;
  facing: Direction | null;
}

/** The small map with the compass and the scale. The **Map** menu opens and closes it. */
export function MinimapCard({ map, target, theme, facing }: MinimapCardProps) {
  return (
    <div className={styles.minimapCard}>
      <div className={styles.minimapFrame}>
        <Minimap
          map={map}
          target={target}
          theme={theme}
          width={184}
          height={128}
          ariaLabel="Small map"
          className={styles.minimap}
        />
      </div>
      <div className={styles.minimapFooter}>
        <Compass facing={facing} />
        <span className={styles.scaleNote}>
          <span className={styles.scaleBar} aria-hidden="true" />1 square is 10 feet
        </span>
      </div>
    </div>
  );
}

export interface LightIndicatorProps {
  /** The full sentence: "The party has no light." or "Brenna's torch, about 6 turns left". */
  text: string;
  /** The short form on the button: "6 turns", "Lit", or "No light". */
  short: string;
  lit: boolean;
  /** The light actions the viewer may take. */
  menu: MenuEntry[];
}

/**
 * The party's light as a compact indicator in the map's toolbar: a torch with the time left, or a clear "no light"
 * state, with the light actions on click. The full sentence is a status for screen readers.
 */
export function LightIndicator({ text, short, lit, menu }: LightIndicatorProps) {
  const look = cx(styles.lightIndicator, !lit && styles.lightOut);
  return (
    <>
      {menu.length > 0 ? (
        <DropdownMenu
          align="end"
          items={[{ type: 'label', label: text }, { type: 'separator' }, ...menu]}
          trigger={
            <Button
              size="sm"
              variant="ghost"
              icon={lit ? 'torch' : 'moon'}
              className={look}
              aria-label={`Light: ${text}`}
            >
              {short}
            </Button>
          }
        />
      ) : (
        <Tooltip content={text}>
          <span className={cx(look, styles.lightStatic)} tabIndex={0}>
            <Icon name={lit ? 'torch' : 'moon'} size={14} />
            {short}
          </span>
        </Tooltip>
      )}
      <span className={styles.srOnly} role="status">
        {text}
      </span>
    </>
  );
}

export interface LayerBadgeProps {
  layer: 'referee' | 'player';
}

/** Tells a referee which map they see: the whole keyed map, or what the players see. */
export function LayerBadge({ layer }: LayerBadgeProps) {
  return layer === 'referee' ? (
    <Badge tone="referee" icon="referee">
      Referee map
    </Badge>
  ) : (
    <Badge tone="neutral" icon="eye">
      Player view
    </Badge>
  );
}
