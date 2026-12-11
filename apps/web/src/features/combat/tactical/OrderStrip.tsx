/**
 * The order strip across the top of the stage: the round's label, and under individual initiative the combatants
 * in the order they act, or under side initiative the party and the monsters, with the phases of the party's turn
 * when the table plays them. At narrow widths it scrolls sideways and keeps the acting place in view.
 */
import type { TacticalView } from '@bxvtt/shared/bxapi';
import type { RefereeState } from '@bxvtt/shared/protocol';
import { creatureNames, memberName } from '@bxvtt/shared/text';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useEncounter, useTextContext } from '@/app';
import { Badge, Icon } from '@/ui';
import { useFrame } from './frame';
import { useSideTurns } from './frameHooks';
import { useIndividualInitiative } from './hooks';
import {
  buildStrip,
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

/** Keeps the acting place in view by scrolling the strip itself and nothing around it. */
function useKeepInView(host: React.RefObject<HTMLDivElement | null>, key: string): boolean {
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const measure = () => setScrolls(element.scrollWidth > element.clientWidth + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [host]);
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
    element.scrollTo({ left: Math.max(0, left), behavior: 'auto' });
  }, [host, key]);
  return scrolls;
}

function stateClass(state: PlaceState): string | undefined {
  return state === 'acting' ? styles.now : state === 'waiting' ? undefined : styles.past;
}

function Entry({ entry, name }: { entry: OrderEntry; name: string }) {
  const classes = [styles.place, styles[entry.side], stateClass(entry.state), entry.unseen && styles.unseen];
  return (
    <li
      className={classes.filter(Boolean).join(' ')}
      aria-label={placeName(name, entry.state)}
      aria-current={entry.state === 'acting' ? 'step' : undefined}
    >
      <span aria-hidden="true">{name}</span>
      {entry.unseen && <Icon name="eye-off" size={12} />}
    </li>
  );
}

function SegmentPlace({ segment, free }: { segment: Segment; free: boolean }) {
  const name = segment.side === 'party' ? 'Party' : 'Monsters';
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

/**
 * The strip for the scene on the board.
 *
 * @param props.view - The tactical view the board shows.
 * @param props.referee - The referee's state, for a referee with the lens on, and `null` for everyone else.
 */
export function OrderStrip({ view, referee }: { view: TacticalView; referee: RefereeState | null }) {
  const ctx = useTextContext();
  const encounter = useEncounter();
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
    () => new Map(creatureNames(encounter?.groups).map((creature) => [creature.id, creature.name])),
    [encounter?.groups],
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
  const scrolls = useKeepInView(host, `${strip.label}:${acting ?? ''}:${view.phase ?? ''}`);
  const free = encounter?.party_free_round === true;

  return (
    <div className={styles.strip}>
      <div ref={host} className={styles.scroller} tabIndex={scrolls ? 0 : undefined}>
        <span className={styles.label} data-strip-label>
          {strip.label}
          {free && strip.kind === 'order' && <Badge tone="info">Free round</Badge>}
        </span>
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
