/**
 * The order strip across the top of the stage: the round's label, and under individual initiative the combatants
 * in the order they act, or under side initiative the party and the monsters, with the phases of the party's turn
 * when the table plays them. The places wrap onto more lines, up to three, and scroll beyond them. In the compact layout
 * they stay on one line that scrolls sideways. Either way, the acting place stays in view.
 */
import type { TacticalView } from '@bxvtt/shared/bxapi';
import type { RefereeState } from '@bxvtt/shared/protocol';
import { creatureNames, memberName } from '@bxvtt/shared/text';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTextContext } from '@/app';
import { Badge, Icon, useReducedMotion } from '@/ui';
import { useCompactBattle } from './BattleSheet';
import { useDelayResult, type ScrollTarget } from './delayResult';
import { useFrame } from './frame';
import { useSideTurns } from './frameHooks';
import { useShownGame, useIndividualInitiative, useShownEncounter } from './hooks';
import {
  buildStrip,
  clipOf,
  cutsName,
  lineScroll,
  lineTail,
  NOT_CLIPPED,
  numberedName,
  type Clip,
  PHASE_NAMES,
  placeName,
  placesHeight,
  stripLabel,
  type OrderEntry,
  type PlaceState,
  type Segment,
  type Strip,
  type StripLine,
  viewSoFar,
} from './order';
import { refereeMonsterName, unseenMonsters } from './tokens';
import styles from './frame.module.css';

/** Makes the strip's scroller as tall as its wrapped places, up to the most lines the strip shows. */
function fitPlaces(scroller: HTMLElement): void {
  scroller.style.height = '';
  const list = scroller.querySelector<HTMLElement>('[data-strip-places]');
  if (!list) return;
  const places = Array.from(list.children, (place) => {
    const { top, bottom } = place.getBoundingClientRect();
    return { top: Math.round(top), bottom };
  });
  const { paddingTop, paddingBottom } = getComputedStyle(scroller);
  const padding = (Number.parseFloat(paddingTop) || 0) + (Number.parseFloat(paddingBottom) || 0);
  const label = scroller.querySelector<HTMLElement>('[data-strip-label]')?.offsetHeight ?? 0;
  const height = Math.max(label, placesHeight(places));
  if (height > 0) scroller.style.height = `${Math.ceil(height + padding)}px`;
}

/**
 * Fixes the height of the wrapped places when a round's order shows, so the board never changes its height while combatants fall.
 * The height changes within a round only with the strip's width. Monsters that the lens adds can take more lines, and the
 * strip then scrolls.
 *
 * @param host - The strip's scroller.
 * @param wraps - Whether the places wrap. Where they don't, the strip is one line high.
 * @param round - The last round whose order has shown, or 0 before the first.
 */
function useRoundHeight(host: React.RefObject<HTMLDivElement | null>, wraps: boolean, round: number): void {
  useLayoutEffect(() => {
    const element = host.current;
    if (!element || !wraps) return;
    let width = -1;
    const measure = () => fitPlaces(element);
    const observer = new ResizeObserver(() => {
      if (element.offsetWidth === width) return;
      width = element.offsetWidth;
      measure();
    });
    width = element.offsetWidth;
    measure();
    observer.observe(element);
    // The names take their own font once it has loaded, which can come after the first measure. By then the strip can have
    // scrolled to the acting place, and measuring scrolls it back to its top.
    let gone = false;
    if ('fonts' in document)
      void document.fonts.ready.then(() => {
        if (gone) return;
        measure();
        showActing(element, true, 'auto');
      });
    return () => {
      gone = true;
      observer.disconnect();
      element.style.removeProperty('height');
    };
  }, [host, wraps, round]);
}

/** The names of a strip: the combatants, or the sides with the phases inside them. */
const placesOf = (element: HTMLElement) =>
  Array.from(element.querySelectorAll<HTMLElement>('[data-strip-places] li'));

/** Measures a strip of one line, and gives it the space after its last name that {@link lineTail} asks for. */
function measureLine(element: HTMLElement): StripLine {
  const list = element.querySelector<HTMLElement>('[data-strip-places]');
  const tail = Number.parseFloat(list?.style.marginInlineEnd ?? '') || 0;
  const origin = element.getBoundingClientRect().left - element.scrollLeft;
  const boxes = placesOf(element).map((place) => place.getBoundingClientRect());
  const line: StripLine = {
    room: element.clientWidth,
    content: element.scrollWidth - tail,
    label: element.querySelector<HTMLElement>('[data-strip-label]')?.offsetWidth ?? 0,
    // The party's own name ends where its first phase starts.
    names: boxes.map(({ left, right }, at) => ({
      left: left - origin,
      right: Math.min(right, boxes[at + 1]?.left ?? right) - origin,
    })),
  };
  const next = lineTail(line);
  // The strip's own width comes in whole pixels, so a smaller change is only rounding.
  if (list && Math.abs(next - tail) >= 1) list.style.marginInlineEnd = next === 0 ? '' : `${next}px`;
  return line;
}

/** The scroll that puts the acting place of a strip that wraps in the middle of what shows, or `null` for none. */
function centredTop(element: HTMLElement): number | null {
  const steps = element.querySelectorAll<HTMLElement>('[aria-current="step"]');
  const now = steps.item(steps.length - 1);
  if (!now || element.scrollHeight <= element.clientHeight) return null;
  const at = now.getBoundingClientRect().top - element.getBoundingClientRect().top;
  return Math.max(0, element.scrollTop + at - (element.clientHeight - now.offsetHeight) / 2);
}

/** Where the scroll to the acting place goes in a strip of one line, or in one that wraps. */
function lineTarget(element: HTMLElement): ScrollTarget | null {
  // The innermost step is the phase when a phase is current, otherwise the combatant or the side.
  const acting = placesOf(element).findLastIndex((place) => place.getAttribute('aria-current') === 'step');
  const fade = element.parentElement
    ? Number.parseFloat(getComputedStyle(element.parentElement, '::after').width)
    : 0;
  const left = lineScroll(measureLine(element), acting, fade || 0);
  return left === null ? null : { left };
}
function wrappedTarget(element: HTMLElement): ScrollTarget | null {
  const top = centredTop(element);
  return top === null ? null : { top };
}

/** Scrolls the strip itself, and nothing around it, so that the acting place is near the middle of what shows. */
function showActing(element: HTMLElement, wraps: boolean, behavior: ScrollBehavior): void {
  const target = wraps ? wrappedTarget(element) : lineTarget(element);
  if (target !== null) element.scrollTo({ ...target, behavior });
}

/**
 * Keeps the acting place in view when the turn passes and when the places reflow, and reports where the strip is clipped
 * so the strip can fade those edges. The scroll to the next turn is smooth unless the person asked for reduced motion.
 */
function useKeepInView(host: React.RefObject<HTMLDivElement | null>, wraps: boolean, key: string): Clip {
  const [clip, setClip] = useState<Clip>(NOT_CLIPPED);
  const reduced = useReducedMotion();
  /** The size of the strip and its places when they were last measured. */
  const size = useRef('');
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const measure = () => {
      let next: Clip;
      if (wraps) {
        element.querySelector<HTMLElement>('[data-strip-places]')?.style.removeProperty('margin-inline-end');
        next = clipOf(element.scrollTop, element.clientHeight, element.scrollHeight);
      } else {
        const line = measureLine(element);
        const { scrollLeft } = element;
        next = clipOf(scrollLeft, line.room, element.scrollWidth, line.label, cutsName(line, scrollLeft));
      }
      setClip((was) =>
        was.scrolls === next.scrolls &&
        was.start === next.start &&
        was.end === next.end &&
        was.cut === next.cut &&
        was.labelWidth === next.labelWidth
          ? was
          : next,
      );
    };
    measure();
    const observer = new ResizeObserver(() => {
      const { clientWidth, clientHeight, scrollWidth, scrollHeight } = element;
      const now = [wraps, clientWidth, clientHeight, scrollWidth, scrollHeight].join();
      // The observer also reports once when it starts, and then nothing has moved.
      if (size.current !== '' && size.current !== now) showActing(element, wraps, 'auto');
      size.current = now;
      measure();
    });
    observer.observe(element);
    for (const child of Array.from(element.children)) observer.observe(child);
    element.addEventListener('scroll', measure, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener('scroll', measure);
    };
  }, [host, wraps, key]);
  useEffect(() => {
    if (host.current) showActing(host.current, wraps, reduced ? 'auto' : 'smooth');
  }, [host, wraps, key, reduced]);
  return clip;
}

function stateClass(state: PlaceState): string | undefined {
  return state === 'acting' ? styles.now : state === 'waiting' ? undefined : styles.past;
}

function Entry({ entry, name }: { entry: OrderEntry; name: string }) {
  const { words, number } = numberedName(name);
  const classes = [styles.place, styles[entry.side], stateClass(entry.state), entry.unseen && styles.unseen];
  return (
    <li
      className={classes.filter(Boolean).join(' ')}
      aria-label={
        entry.unseen
          ? `${placeName(name, entry.state)}, the party can't see it`
          : placeName(name, entry.state)
      }
      aria-current={entry.state === 'acting' ? 'step' : undefined}
      data-place={entry.id}
    >
      <span aria-hidden="true" className={styles.name} data-name={name}>
        <span className={styles.nameLine}>
          <span className={styles.words}>{words}</span>
          {number && (
            <span className={styles.number} data-number="">
              {number}
            </span>
          )}
        </span>
      </span>
      {entry.unseen && <Icon name="eye-off" size={12} />}
    </li>
  );
}

function SegmentPlace({ segment, free }: { segment: Segment; free: boolean }) {
  const name = segment.side === 'party' ? 'Party' : 'Enemy';
  const classes = [
    styles.place,
    styles.segment,
    styles[segment.side],
    segment.state === null ? undefined : stateClass(segment.state),
  ];
  return (
    <li
      className={classes.filter(Boolean).join(' ')}
      aria-label={segment.state === null ? name : placeName(name, segment.state)}
      aria-current={segment.state === 'acting' ? 'step' : undefined}
    >
      <span aria-hidden="true" className={styles.name} data-name={name}>
        {name}
      </span>
      {free && <Badge tone="info">Free round</Badge>}
      {segment.phases && (
        <ol className={styles.phases} aria-label="Phases of the party's turn">
          {segment.phases.map((step) => (
            <li
              key={step.phase}
              className={
                step.state === 'current' ? styles.phaseNow : step.state === 'past' ? styles.past : ''
              }
              aria-current={step.state === 'current' ? 'step' : undefined}
            >
              {PHASE_NAMES[step.phase]}
            </li>
          ))}
        </ol>
      )}
    </li>
  );
}

/**
 * The strip for the scene on the board.
 *
 * @param props.view - The tactical view the board shows.
 * @param props.referee - The referee's state, for a referee with the lens on, and `null` for everyone else.
 */
export function OrderStrip({ view: shown, referee }: { view: TacticalView; referee: RefereeState | null }) {
  const wilderness = useShownGame()?.view.location.kind === 'wilderness';
  const played = useFrame((s) => (s.before === null ? null : s.played));
  const view = useMemo(() => viewSoFar(shown, played), [shown, played]);
  const ctx = useTextContext();
  const encounter = useShownEncounter();
  const groups = encounter?.groups;
  const individual = useIndividualInitiative();
  const phases = useSideTurns() === 'phases';
  const playing = useFrame((s) => s.playingTurn);
  const host = useRef<HTMLDivElement>(null);
  const grid = referee?.battle?.grid ?? null;

  const present = useMemo(() => new Set(view.combatants.map((combatant) => combatant.id)), [view.combatants]);
  const unseen = useMemo(
    () => new Set(unseenMonsters(grid, referee?.monsters, present).map((entry) => entry.instance.id)),
    [grid, referee?.monsters, present],
  );
  const names = useMemo(
    () => new Map(creatureNames(groups).map((creature) => [creature.id, creature.name])),
    [groups],
  );
  const nameOf = (id: string): string => {
    if (id.startsWith('character-')) return memberName(id, ctx);
    const known = names.get(id);
    if (known) return known;
    return refereeMonsterName(referee, id) ?? 'Monster';
  };

  const strip: Strip = useMemo(
    () =>
      buildStrip({
        view,
        // The referee's own order is the one from before a round that has just opened on the board.
        grid: view.round === shown.round ? grid : null,
        unseen,
        individual,
        phases,
        playing,
      }),
    [view, shown.round, grid, unseen, individual, phases, playing],
  );

  const acting =
    strip.kind === 'order'
      ? strip.entries.find((entry) => entry.state === 'acting')?.id
      : strip.kind === 'sides'
        ? strip.segments.find((segment) => segment.state === 'acting')?.side
        : undefined;
  const free = encounter?.party_free_round === true;
  const { label } = strip;
  const freeBadge = free && strip.kind === 'order';
  const wraps = !useCompactBattle();
  // The strip takes the height of a round once its order shows, and keeps it until the next order does, so the board
  // stays in place between rounds and while the initiative rolls.
  const [ordered, setOrdered] = useState(0);
  if (strip.kind !== 'none' && ordered !== view.round) setOrdered(view.round);
  useRoundHeight(host, wraps, ordered);
  const clip = useKeepInView(host, wraps, `${label}:${acting ?? ''}:${view.phase ?? ''}`);
  useDelayResult(host, view, wraps ? wrappedTarget : lineTarget);

  return (
    <div
      className={styles.strip}
      data-wraps={wraps || undefined}
      data-fade-start={clip.start || undefined}
      data-fade-end={clip.end || undefined}
      data-cut={clip.cut || undefined}
      style={{ '--strip-label': `${clip.labelWidth}px` } as React.CSSProperties}
    >
      <div ref={host} className={styles.scroller} tabIndex={clip.scrolls ? 0 : undefined}>
        <span className={styles.label} data-strip-label>
          {label}
          {freeBadge && <Badge tone="info">Free round</Badge>}
        </span>
        {strip.kind === 'order' && (
          <ol
            className={styles.places}
            data-strip-places
            aria-label={wilderness ? 'Order of turns' : `Turn order, round ${view.round}`}
          >
            {strip.entries.map((entry) => (
              <Entry key={entry.id} entry={entry} name={nameOf(entry.id)} />
            ))}
          </ol>
        )}
        {strip.kind === 'sides' && (
          <ol
            className={styles.places}
            data-strip-places
            aria-label={wilderness ? 'Order of turns' : `Turn order, round ${view.round}`}
          >
            {strip.segments.map((segment) => (
              <SegmentPlace key={segment.side} segment={segment} free={free && segment.side === 'party'} />
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

export { stripLabel };
