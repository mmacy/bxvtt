/**
 * The order strip across the top of the stage: the round's label, and under individual initiative the combatants
 * in the order they act, or under side initiative the party and the monsters, with the phases of the party's turn
 * when the table plays them. At narrow widths it scrolls sideways and keeps the acting place in view.
 */
import type { TacticalView } from '@bxvtt/shared/bxapi';
import type { RefereeState } from '@bxvtt/shared/protocol';
import { creatureNames, memberName } from '@bxvtt/shared/text';
import { useEffect, useMemo, useRef, useState } from 'react';
import { usePreferences, useRefereeLens, useTextContext } from '@/app';
import { Badge, Icon, useReducedMotion } from '@/ui';
import { useCompactBattle } from './BattleSheet';
import { useFrame } from './frame';
import { useSideTurns } from './frameHooks';
import { useIndividualInitiative, useShownEncounter } from './hooks';
import {
  buildStrip,
  clipOf,
  NOT_CLIPPED,
  type Clip,
  greyed,
  PHASE_NAMES,
  placeName,
  stripLabel,
  type OrderEntry,
  type PlaceState,
  type Segment,
  type Strip,
} from './order';
import { refereeMonsterName, unseenMonsters } from './tokens';
import styles from './frame.module.css';

/**
 * Keeps the acting place in view by scrolling the strip itself and nothing around it, and reports where the strip is
 * clipped so the strip can fade those edges. The scroll is smooth unless the person asked for reduced motion.
 */
function useKeepInView(host: React.RefObject<HTMLDivElement | null>, key: string): Clip {
  const [clip, setClip] = useState<Clip>(NOT_CLIPPED);
  const reduced = useReducedMotion();
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const measure = () => {
      const labelWidth = element.querySelector<HTMLElement>('[data-strip-label]')?.offsetWidth ?? 0;
      const next = clipOf(element.scrollLeft, element.clientWidth, element.scrollWidth, labelWidth);
      setClip((was) =>
        was.scrolls === next.scrolls &&
        was.start === next.start &&
        was.end === next.end &&
        was.labelWidth === next.labelWidth
          ? was
          : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const child of Array.from(element.children)) observer.observe(child);
    element.addEventListener('scroll', measure, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener('scroll', measure);
    };
  }, [host, key]);
  useEffect(() => {
    const element = host.current;
    const steps = element?.querySelectorAll<HTMLElement>('[aria-current="step"]');
    // The innermost step is the phase when a phase is current, otherwise the combatant or the side.
    const now = steps?.item(steps.length - 1);
    if (!element || !now || element.scrollWidth <= element.clientWidth) return;
    // The round's label stays at the left edge, so the step is centred in the room beside it.
    const labelWidth = element.querySelector<HTMLElement>('[data-strip-label]')?.offsetWidth ?? 0;
    const room = element.clientWidth - labelWidth;
    const x = now.getBoundingClientRect().left - element.getBoundingClientRect().left;
    const left = element.scrollLeft + x - (labelWidth + (room - now.offsetWidth) / 2);
    element.scrollTo({ left: Math.max(0, left), behavior: reduced ? 'auto' : 'smooth' });
  }, [host, key, reduced]);
  return clip;
}

function stateClass(state: PlaceState): string | undefined {
  return state === 'acting' ? styles.now : state === 'waiting' ? undefined : styles.past;
}

function Entry({ entry, name }: { entry: OrderEntry; name: string }) {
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
    >
      <span aria-hidden="true">{name}</span>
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
      <span aria-hidden="true">{name}</span>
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

/** Whether the dock's Battle tab is open beside the stage, where it names the round in its own heading. */
function usePanelHeading(): boolean {
  const compact = useCompactBattle();
  const collapsed = usePreferences((s) => s.dockCollapsed);
  const tab = usePreferences((s) => s.dockTab);
  const lens = useRefereeLens();
  // A stored Referee tab shows the Battle tab for someone without the lens.
  return !compact && !collapsed && (tab === 'party' || (tab === 'referee' && !lens));
}

/**
 * The strip for the scene on the board.
 *
 * @param props.view - The tactical view the board shows.
 * @param props.referee - The referee's state, for a referee with the lens on, and `null` for everyone else.
 */
export function OrderStrip({ view, referee }: { view: TacticalView; referee: RefereeState | null }) {
  const ctx = useTextContext();
  const encounter = useShownEncounter();
  const groups = encounter?.groups;
  const individual = useIndividualInitiative();
  const phases = useSideTurns() === 'phases';
  const playing = useFrame((s) => s.playingTurn);
  const lastStrip = useFrame((s) => s.lastStrip);
  const setLastStrip = useFrame((s) => s.setLastStrip);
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

  const strip: Strip = useMemo(() => {
    const live = buildStrip({ view, grid, unseen, individual, phases, playing });
    if (live.kind !== 'none') return live;
    // Round 0 has no last round, and a monster the party can't see shows only while the lens is on.
    return lastStrip && view.round > 0 ? greyed(lastStrip, live.label, playing, referee !== null) : live;
  }, [view, grid, unseen, individual, phases, playing, lastStrip, referee]);

  // The round that is open becomes the last round's order when it ends.
  useEffect(() => {
    if (view.round_open) setLastStrip(buildStrip({ view, grid, unseen, individual, phases, playing: null }));
  }, [view, grid, unseen, individual, phases, setLastStrip]);

  const acting =
    strip.kind === 'order'
      ? strip.entries.find((entry) => entry.state === 'acting')?.id
      : strip.kind === 'sides'
        ? strip.segments.find((segment) => segment.state === 'acting')?.side
        : undefined;
  const free = encounter?.party_free_round === true;
  // Between rounds, the dock's Battle tab heads the round when it is open beside the stage, so the strip doesn't.
  const panelHeads = usePanelHeading();
  const label = view.round_open || !panelHeads ? strip.label : '';
  const freeBadge = free && strip.kind === 'order';
  const clip = useKeepInView(host, `${strip.label}:${acting ?? ''}:${view.phase ?? ''}:${label}`);
  const empty = label === '' && !freeBadge && strip.kind === 'none';

  return (
    <div
      className={styles.strip}
      hidden={empty}
      data-fade-start={clip.start || undefined}
      data-fade-end={clip.end || undefined}
      style={{ '--strip-label': `${clip.labelWidth}px` } as React.CSSProperties}
    >
      <div ref={host} className={styles.scroller} tabIndex={clip.scrolls ? 0 : undefined}>
        {(label !== '' || freeBadge) && (
          <span className={styles.label} data-strip-label>
            {label}
            {freeBadge && <Badge tone="info">Free round</Badge>}
          </span>
        )}
        {strip.kind === 'order' && (
          <ol className={styles.places} aria-label={`Turn order, round ${view.round}`}>
            {strip.entries.map((entry) => (
              <Entry key={entry.id} entry={entry} name={nameOf(entry.id)} />
            ))}
          </ol>
        )}
        {strip.kind === 'sides' && (
          <ol className={styles.places} aria-label={`Turn order, round ${view.round}`}>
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
