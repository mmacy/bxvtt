/** The characters who stayed in town, whom the party can bring back while it's there. */
import type { AwayView } from '@bxvtt/shared/bxapi';
import type { GameState } from '@bxvtt/shared/protocol';
import { classInSentence, conditionLabel } from '@bxvtt/shared/text';
import { useEffect, useRef, useState } from 'react';
import {
  canSendCommand,
  mayBringBack,
  memberClassName,
  useFocusRescue,
  useGame,
  useMySeats,
  usePermissionContext,
  useSendCommand,
  useShownMode,
  useTableUser,
} from '@/app';
import { Banner, Button, ConditionChip, SectionLabel } from '@/ui';
import { focusWhenSettled, marchingOrderHeading, memberRowButton } from './focusAfter';
import { hasNoLivingCharacter } from './joinGame';
import { uniqueConditions } from './model';
import { conditionTone } from './SheetSections';
import { WaitingPerson } from './WaitingToJoin';
import party from './party.module.css';
import styles from './waiting.module.css';

/** Whether the viewer has no living character in the party, and one of their own stayed in town. */
export function useOwnInTown(): boolean {
  const game = useGame();
  const me = useTableUser()?.id ?? null;
  const mySeats = useMySeats();
  if (game === null || me === null) return false;
  const own = (game.waiting ?? []).some((seat) => seat.user_id === me);
  return own && hasNoLivingCharacter(mySeats, game.view.party);
}

/** What someone in town is: their class, after the word for a retainer or a companion. */
function personLine(person: AwayView): string {
  const name = memberClassName(person);
  if (person.kind === 'player_character') return name;
  return `${person.kind === 'retainer' ? 'Retainer' : 'Companion'}, ${classInSentence(name)}`;
}

/** Everything that can decide whether someone may come back, as text. A refusal holds only while it stays the same. */
function standing(game: GameState | null): string {
  if (game === null) return '';
  const { party, away, expedition_open, party_fallen } = game.view;
  const people = [...party, ...(away ?? [])].map(({ id, kind, conditions }) => [id, kind, conditions]);
  return JSON.stringify([game.session_id, game.mode, expedition_open, party_fallen, party.length, people]);
}

/** Where focus goes from the button of someone whom another person brought back: to them, or to the party they're not in. */
function followPerson(lost: Element): HTMLElement | null {
  const id = lost.getAttribute('data-bring-back');
  if (id === null) return null;
  const others = document.querySelector('[data-bring-back]') !== null;
  return memberRowButton(id) ?? (others ? null : marchingOrderHeading());
}

/**
 * Who stayed in town, in the order they left, with the button that brings each one back. The button shows in town, to
 * whoever may bring that character back. The game says why it refuses one only after the press, so the reason goes under
 * their row.
 *
 * @param withButtons - Whether the rows have the button. The list beside a battle has none.
 * @param own - Whether the viewer's own character here is the one they would play, so its button is the main one.
 */
export function InTown({ withButtons = true, own = false }: { withButtons?: boolean; own?: boolean }) {
  const game = useGame();
  const shownMode = useShownMode();
  const permissions = usePermissionContext();
  const me = useTableUser()?.id ?? null;
  const rescue = useFocusRescue(followPerson);
  const { send } = useSendCommand();
  const [busy, setBusy] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<{ id: string; sentence: string; standing: string } | null>(null);
  const now = standing(game);
  const latest = useRef(now);
  useEffect(() => {
    latest.current = now;
  }, [now]);
  // The answer that a change made old stays gone, also when the change is undone.
  if (refusal !== null && refusal.standing !== now) setRefusal(null);
  const away = game?.view.away ?? [];
  // The host stays when the last row goes, so focus on its button has somewhere to go.
  if (game === null || away.length === 0) return <div ref={rescue} className={styles.host} />;
  const inTown = withButtons && shownMode === 'town' && game.mode === 'town';
  const changed = away.some((person) => !person.dead && person.conditions.length > 0);

  const bringBack = async (person: AwayView) => {
    const asked = now;
    setBusy(person.id);
    setRefusal(null);
    const result = await send({ command_type: 'rejoin', character_id: person.id }, { display: 'inline' });
    setBusy(null);
    if (result.status === 'accepted') focusWhenSettled(() => memberRowButton(person.id));
    // With no reason, another notice has said why. A refusal of how things stood before says nothing about now.
    else if (result.message !== null && !(result.status === 'refused' && latest.current !== asked))
      setRefusal({ id: person.id, sentence: result.message, standing: latest.current });
  };

  return (
    <div ref={rescue} className={styles.host}>
      <section className={styles.section}>
        <SectionLabel>Waiting in town</SectionLabel>
        {changed && <p className={styles.empty}>Conditions at departure</p>}
        <ul className={styles.list} aria-label="Waiting in town">
          {away.map((person) => {
            const player = game.waiting?.find((seat) => seat.member_id === person.id)?.user_id ?? null;
            const permission = canSendCommand(permissions, 'rejoin', person.id);
            const conditions = person.dead ? [] : uniqueConditions(person.conditions);
            return (
              <li key={person.id} className={styles.row}>
                <WaitingPerson
                  name={person.name}
                  classId={person.class_id}
                  userId={player}
                  line={personLine(person)}
                >
                  {(person.dead || conditions.length > 0) && (
                    <span className={party.chips}>
                      {person.dead && <ConditionChip label="Dead" tone="harm" icon="skull" />}
                      {conditions.map((condition) => (
                        <ConditionChip
                          key={condition}
                          label={conditionLabel(condition)}
                          tone={conditionTone(condition)}
                        />
                      ))}
                    </span>
                  )}
                </WaitingPerson>
                {inTown && mayBringBack(permissions, person.id) && (
                  <span className={styles.actions}>
                    <Button
                      size="sm"
                      variant={own && player !== null && player === me ? 'primary' : 'secondary'}
                      aria-label={`Bring back ${person.name}`}
                      data-bring-back={person.id}
                      loading={busy === person.id}
                      disabled={!permission.allowed}
                      disabledReason={permission.reason}
                      onClick={() => void bringBack(person)}
                    >
                      Bring back
                    </Button>
                  </span>
                )}
                {refusal?.id === person.id && (
                  <Banner tone="warning" className={styles.refusal} onDismiss={() => setRefusal(null)}>
                    {refusal.sentence}
                  </Banner>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
