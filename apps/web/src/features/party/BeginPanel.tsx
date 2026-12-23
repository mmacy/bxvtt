import type { PlayableAdventure, TableDetail } from '@bxvtt/shared/protocol';
import { useId, useState, type Ref } from 'react';
import {
  describeProblem,
  getApi,
  usePresence,
  useTableStoreApi,
  useTableUi,
  useTableUser,
  type ProblemMessage,
} from '@/app';
import { hasStandardGameRules, sizeWarnings, useStartingRulesets } from '@/features/lobby';
import { Banner, Button, Card, ConfirmDialog, Icon } from '@/ui';
import { beginBlock, friendsWithoutCharacter, refusalOf } from './party';
import styles from './party.module.css';

/** What the panel and the bar on a phone share: the start, and what it asks first. */
export interface Begin {
  /** Why the person can't begin, or `null`. */
  block: string | null;
  busy: boolean;
  problem: ProblemMessage | null;
  /** The question about friends with no character, while it's open. */
  asking: string | null;
  /** Begins, or asks about the friends who are here with no character. */
  press: () => void;
  confirm: () => Promise<void>;
  cancel: () => void;
}

/**
 * Begins the game's adventure.
 *
 * @param table - The game.
 */
export function useBegin(table: TableDetail): Begin {
  const store = useTableStoreApi();
  const me = useTableUser()?.id ?? null;
  const here = usePresence();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ProblemMessage | null>(null);
  const [asking, setAsking] = useState<string | null>(null);

  const begin = async () => {
    const adventureId = table.adventure_id ?? null;
    if (adventureId === null) return;
    setBusy(true);
    setProblem(null);
    try {
      store.getState().receiveGame(await getApi().startGame(table.id, { adventure_id: adventureId }));
    } catch (error) {
      setProblem(refusalOf(describeProblem(error)));
      setBusy(false);
    }
  };

  return {
    block: beginBlock(table.roster, me),
    busy,
    problem,
    asking,
    press: () => {
      const question = friendsWithoutCharacter(table, here, me);
      if (question === null) void begin();
      else setAsking(question);
    },
    confirm: async () => {
      setAsking(null);
      await begin();
    },
    cancel: () => setAsking(null),
  };
}

/** The page's one primary button once the person has a character in the party. */
export function BeginButton({
  begin,
  rolling,
  describedBy,
  buttonRef,
}: {
  begin: Begin;
  /** Whether the person is rolling characters. A roll that fails partway leaves a party that they haven't seen yet. */
  rolling: boolean;
  describedBy?: string;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <Button
      ref={buttonRef}
      variant="primary"
      size="lg"
      icon="play"
      block
      loading={begin.busy}
      disabled={begin.block !== null || rolling}
      aria-describedby={describedBy}
      onClick={begin.press}
    >
      Begin the adventure
    </Button>
  );
}

/** The start of the adventure: what is outside its recommendation, the button, and the game's rules. */
export function BeginPanel({
  table,
  adventure,
  begin,
  rolling,
  filling,
  buttonElsewhere,
  buttonRef,
}: {
  table: TableDetail;
  adventure: PlayableAdventure | null;
  begin: Begin;
  /** Whether the person is rolling characters. */
  rolling: boolean;
  /** Whether the game is still rolling the party, so its size says nothing yet. */
  filling: boolean;
  /** Whether the button is in the bar at the bottom of a phone, so the panel has none. */
  buttonElsewhere: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  const starting = useStartingRulesets();
  const openRules = useTableUi((s) => s.setSettingsOpen);
  const reasonId = useId();
  const warnings = adventure === null || filling ? [] : sizeWarnings(adventure, table.roster);
  const { block, problem, asking } = begin;
  return (
    <Card padding="lg" className={styles.begin}>
      {warnings.length > 0 && (
        <ul className={styles.warnings}>
          {warnings.map((text) => (
            <li key={text}>
              <Icon name="warning" size={16} className={styles.warningIcon} />
              {text}
            </li>
          ))}
        </ul>
      )}
      {problem !== null && (
        <Banner tone="danger" title={problem.title}>
          {problem.detail === '' ? undefined : problem.detail}
        </Banner>
      )}
      {!buttonElsewhere && (
        <BeginButton
          begin={begin}
          rolling={rolling}
          buttonRef={buttonRef}
          describedBy={block === null ? undefined : reasonId}
        />
      )}
      {block !== null && (
        <p id={reasonId} className={styles.reason}>
          {block}
        </p>
      )}
      <div className={styles.rules}>
        {starting.items !== null && (
          <p className={styles.muted}>
            {hasStandardGameRules(table.settings, starting.items) ? 'Standard B/X rules' : 'Custom rules'}
          </p>
        )}
        <Button size="sm" variant="ghost" onClick={() => openRules(true, 'characters')}>
          Change rules
        </Button>
      </div>
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(open) => !open && begin.cancel()}
        title="Begin the adventure?"
        description={asking ?? ''}
        confirmLabel="Begin"
        onConfirm={begin.confirm}
      />
    </Card>
  );
}
