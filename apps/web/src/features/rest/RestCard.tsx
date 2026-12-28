import { partyMovesAbout } from '@bxvtt/shared/protocol';
import { formatClockReading } from '@bxvtt/shared/text';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { matchesShortcut, useCanSend, useCommandSchema, useGame, useShortcut, useShownMode } from '@/app';
import { mapCanvas, useExploreSend } from '@/features/explore';
import { Banner, Button, cx, NumberInput, Panel, RadioGroup } from '@/ui';
import { previewRest, restKinds, restLabel, type RestKind } from './restPreview';
import { useRestUi } from './restUi';
import { SpellsAndGear } from './SpellsAndGear';
import { restCommand, useRest, useTellOutcome } from './useRest';
import styles from './rest.module.css';

/** The button in the bar that opens the rest card. It takes the focus back in town. */
const OPENER = '[data-rest-open]';

/** What the days field takes. */
const DIGITS = /^\d+$/;

/** Moves focus into the card. A menu that opened the card gives focus back to its button as it goes, so this waits for it. */
function focusOnce(target: () => HTMLElement | null, tries = 0): void {
  if (tries < 60 && document.querySelector('[role="menu"]') !== null) {
    requestAnimationFrame(() => focusOnce(target, tries + 1));
    return;
  }
  if (tries === 0) target()?.focus();
  else setTimeout(() => target()?.focus());
}

/**
 * A card over the stage. It takes focus when it opens, `Escape` closes it, and when it goes with the focus in it, focus
 * moves to the map, or in town to the bar's **Rest**, unless something else took it.
 *
 * @param focus - Finds what takes focus in the card.
 */
function StageCard({
  title,
  focus,
  className,
  children,
}: {
  title: string;
  focus: (card: HTMLElement) => HTMLElement | null;
  className?: string | undefined;
  children: ReactNode;
}) {
  const close = useRestUi((s) => s.close);
  const inTown = useShownMode() === 'town';
  const card = useRef<HTMLElement>(null);
  const find = useRef(focus);
  useLayoutEffect(() => {
    const element = card.current;
    if (element === null) return;
    focusOnce(() => (element.isConnected ? find.current(element) : null));
    return () => {
      if (!element.contains(document.activeElement)) return;
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (active !== null && active !== document.body) return;
        (mapCanvas() ?? document.querySelector<HTMLElement>(OPENER))?.focus({ preventScroll: true });
      });
    };
  }, []);
  useShortcut({
    id: 'rest.close',
    keys: 'escape',
    label: 'Close',
    allowInInputs: true,
    unlisted: true,
    run: close,
  });
  return (
    <section
      ref={card}
      aria-label={title}
      className={cx(styles.card, className)}
      data-rest-card=""
      // A click on the card's text keeps the focus in the card, so `Escape` still closes it.
      tabIndex={-1}
      onKeyDown={(event) => {
        // The town's own key closes the card too, also from the days field, where a shortcut doesn't run.
        const closes = event.key === 'Escape' || (inTown && matchesShortcut('shift+r', event.nativeEvent));
        if (!closes || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
    >
      <Panel
        title={title}
        className={styles.panel}
        actions={
          <Button size="sm" variant="ghost" icon="close" onClick={close}>
            Close
          </Button>
        }
      >
        {children}
      </Panel>
    </section>
  );
}

/**
 * The most days that bxapi accepts for one rest, from the command's schema. It's one day until the schema has loaded, so the
 * card never shows a length that the game refuses.
 */
function useMostDays(): number {
  const properties = useCommandSchema('rest').data?.json_schema['properties'];
  const days = (properties as Record<string, { maximum?: unknown }> | undefined)?.['days'];
  return typeof days?.maximum === 'number' ? days.maximum : 1;
}

/** A label with its value. A time or a count follows a dot. */
function Row({ label, dot = false, children }: { label: string; dot?: boolean; children: ReactNode }) {
  return (
    <div className={styles.row}>
      <dt>
        {label}
        {dot && <span aria-hidden="true"> ·</span>}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

/**
 * How long the party rests, when the rest ends, and what it restores, from the player view, before anyone commits to it. It
 * opens with a night chosen in town and one turn in a dungeon, and its button has the focus.
 */
function RestChoice() {
  const game = useGame();
  const { allowed, reason } = useCanSend('rest');
  const town = useRest();
  const explore = useExploreSend();
  const tellOutcome = useTellOutcome();
  const close = useRestUi((s) => s.close);
  const show = useRestUi((s) => s.show);
  const mostDays = useMostDays();
  const view = game?.view ?? null;
  const inTown = view?.location.kind === 'town';
  const kinds = view === null ? [] : restKinds(view);
  const [chosen, setChosen] = useState<RestKind>(inTown ? 'night' : 'turn');
  const [days, setDays] = useState(1);
  const [refusal, setRefusal] = useState<string | null>(null);
  const baseId = useId();
  const kind = kinds.includes(chosen) ? chosen : (kinds[0] ?? chosen);
  const preview =
    view === null ? null : previewRest(view, kind, days, game?.ruleset?.deprivation_penalties === true);
  if (preview === null) return null;

  const rest = async () => {
    setRefusal(null);
    if (inTown) {
      const result = await town.rest(kind, days);
      if (result.ok) {
        close();
        tellOutcome(result.outcome);
      } else setRefusal(result.message);
      return;
    }
    const result = await explore.send(restCommand(kind, days), { feedback: 'inline' });
    if (result.status === 'accepted') close();
    else setRefusal(result.message);
  };
  // The field brings a number outside the limits back to them when it is left, so the card counts with that number.
  const chooseDays = (value: number | null) => {
    if (value === null) return;
    setDays(Math.max(1, Math.min(value, mostDays)));
    setRefusal(null);
  };

  return (
    <StageCard title="Rest" focus={(card) => card.querySelector<HTMLElement>('[data-rest-now]')}>
      <div className={styles.body}>
        <div className={styles.length}>
          <RadioGroup
            aria-label="How long"
            orientation="horizontal"
            value={kind}
            onValueChange={(value) => {
              const next = kinds.find((other) => other === value);
              if (next === undefined) return;
              setChosen(next);
              setRefusal(null);
            }}
            options={kinds.map((value) => ({
              value,
              label: restLabel(view?.rests ?? [], value),
            }))}
          />
          {kind === 'day' && (
            // The card says when the rest ends as the number is typed. The field itself waits until it is left.
            <div
              onInput={(event) => {
                if (event.target instanceof HTMLInputElement && DIGITS.test(event.target.value))
                  chooseDays(Number(event.target.value));
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || !allowed) return;
                if (event.target instanceof HTMLInputElement && DIGITS.test(event.target.value)) void rest();
              }}
            >
              <NumberInput
                aria-label="Days"
                size="sm"
                value={days}
                min={1}
                max={mostDays}
                onChange={chooseDays}
              />
            </div>
          )}
        </div>
        <div id={`${baseId}-facts`} className={styles.facts} aria-live="polite">
          <dl className={styles.rows}>
            <Row dot label="Ends">
              {formatClockReading(preview.endsClockRounds, { startHour: game?.start_hour ?? null })}
            </Row>
            {preview.heals !== null && <Row label="Heals">{preview.heals}</Row>}
            {preview.lifts !== null && <Row label="Lifts">{preview.lifts}</Row>}
            {preview.meals > 0 && (
              <Row dot label="Meals">
                {preview.meals}
              </Row>
            )}
            {preview.marchingDays !== null && (
              <Row dot label="Marching days since rest">
                {preview.marchingDays}
              </Row>
            )}
          </dl>
          {preview.notes.map((note) => (
            <p key={note} className={styles.note}>
              {note}
            </p>
          ))}
        </div>
        {refusal !== null && <Banner tone="warning">{refusal}</Banner>}
        <div className={styles.actions}>
          <Button
            variant="primary"
            icon="moon"
            data-rest-now=""
            loading={explore.pendingType === 'rest'}
            disabled={!allowed}
            disabledReason={reason}
            aria-describedby={`${baseId}-facts`}
            onClick={() => void rest()}
          >
            Rest
          </Button>
          {inTown && (
            <Button variant="ghost" icon="book" onClick={() => show('gear')}>
              Spells and gear
            </Button>
          )}
        </div>
      </div>
    </StageCard>
  );
}

/** Whether a card about resting is on the stage. The party rests wherever it moves about. */
export function useRestCardShown(): boolean {
  const open = useRestUi((s) => s.card !== null);
  const mode = useShownMode();
  const rests = useGame()?.view.rests.length ?? 0;
  return open && rests > 0 && partyMovesAbout(mode);
}

/** The rest card, or the card with each member's spells and gear, over the stage. Mount it for the whole game. */
export function RestCard() {
  const card = useRestUi((s) => s.card);
  const shown = useRestCardShown();
  const mode = useShownMode();
  const session = useGame()?.session_id ?? null;
  // The schema has the most days, so it loads before anyone opens the card.
  useMostDays();
  // The card belongs to the place where it opened. A departure, an encounter, or a restored save closes it for good.
  useEffect(() => () => useRestUi.getState().close(), [mode, session]);
  if (!shown) return null;
  if (card === 'gear' && mode === 'town')
    return (
      <StageCard
        title="Spells and gear"
        focus={(element) => {
          const heading = element.querySelector<HTMLElement>('h2');
          if (heading !== null) heading.tabIndex = -1;
          return heading;
        }}
      >
        <SpellsAndGear />
      </StageCard>
    );
  return card === 'rest' ? <RestChoice key={session} /> : null;
}
