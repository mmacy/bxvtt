import { pendingVictory } from '@bxvtt/shared/protocol';
import { victoryRequirement } from '@bxvtt/shared/text';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAdventureDocument, useGame, useShownGame } from '@/app';
import { Badge, EmptyState, Icon, Prose, SectionLabel, cx } from '@/ui';
import {
  adventureQuests,
  buildQuestLog,
  questChange,
  snapshotQuests,
  type QuestCard,
  type SeenQuests,
} from './model/quests';
import { readSeenQuests, writeSeenQuests } from './model/storage';
import { useQuestHistory } from './useQuestHistory';
import styles from './journal.module.css';

const QUEST_ICONS = { active: 'flag', failed: 'close', completed: 'check', inactive: 'eye-off' } as const;

/** What a screen reader hears before an objective's name. A quest that's over leaves nothing to do. */
function objectiveState(complete: boolean, status: QuestCard['status']): string {
  if (complete) return 'Done: ';
  return status === 'failed' || status === 'completed' ? 'Not done: ' : 'To do: ';
}

/** A quest's offer shows this many lines in the list, so the list stays quick to scan. */
const NARRATIVE_LINES = 3;

function QuestItem({ quest, seen }: { quest: QuestCard; seen: SeenQuests | null }) {
  const { change, objectives: changed } = questChange(quest, seen);
  const headingId = `quest-${quest.id}`;
  const done = quest.objectives.filter((o) => o.complete && !o.hidden).length;
  const shown = quest.objectives.filter((o) => !o.hidden).length;
  const ending = quest.completion ?? quest.failure;
  return (
    <article
      className={cx(
        styles.quest,
        quest.status === 'completed' && styles.questDone,
        quest.status === 'failed' && styles.questFailed,
        quest.status === 'inactive' && styles.questHidden,
        change !== null && styles.questChanged,
      )}
      aria-labelledby={headingId}
    >
      <header className={styles.questHeader}>
        <span className={styles.questIcon} aria-hidden="true">
          <Icon name={QUEST_ICONS[quest.status]} size={14} />
        </span>
        <h3 id={headingId} className={styles.questName}>
          {quest.name}
        </h3>
        {change === 'new' && (
          <Badge tone="info" appearance="solid">
            New
          </Badge>
        )}
        {change === 'updated' && <Badge tone="info">Updated</Badge>}
        {change === 'completed' && (
          <Badge tone="success" icon="check">
            Completed
          </Badge>
        )}
        {quest.status === 'inactive' && <Badge tone="referee">Not offered</Badge>}
      </header>
      {quest.speaker !== '' && <p className={styles.speaker}>From {quest.speaker}</p>}
      {quest.narrative !== '' && (
        <Prose
          text={quest.narrative}
          variant="journal"
          clampLines={NARRATIVE_LINES}
          className={styles.narrative}
        />
      )}
      {quest.objectives.length > 0 && (
        <>
          {quest.status === 'active' && shown > 0 && (
            <p className={styles.progress}>
              {done} of {shown} {shown === 1 ? 'objective' : 'objectives'} done
            </p>
          )}
          <ul className={styles.objectives} aria-label={`Objectives of ${quest.name}`}>
            {quest.objectives.map((objective) => (
              <li
                key={objective.id}
                className={cx(
                  styles.objective,
                  objective.complete && styles.objectiveDone,
                  objective.hidden && styles.objectiveHidden,
                  changed.has(objective.id) && styles.objectiveChanged,
                )}
              >
                <span className={styles.objectiveMark} aria-hidden="true">
                  {(objective.hidden || objective.complete) && (
                    <Icon name={objective.hidden ? 'eye-off' : 'check'} size={12} />
                  )}
                </span>
                <span className={styles.objectiveName}>
                  <span className="visually-hidden">{objectiveState(objective.complete, quest.status)}</span>
                  {objective.name}
                </span>
                {objective.hidden && <span className={styles.hiddenNote}>Hidden from players</span>}
                {changed.has(objective.id) && !objective.hidden && (
                  <span className={styles.changedNote}>{objective.complete ? 'Just done' : 'New'}</span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {ending !== null && ending !== '' && (
        <div className={styles.completion}>
          <Prose text={ending} variant="journal" />
        </div>
      )}
    </article>
  );
}

/** The quest log: active quests, then failed and finished ones, and for a referee with the lens on, the ones not offered yet. */
export function Quests() {
  const { view, referee } = useShownGame();
  const game = useGame();
  const adventure = useAdventureDocument().data;
  const history = useQuestHistory();
  const log = useMemo(
    () =>
      buildQuestLog({
        quests: view?.quests ?? [],
        history,
        referee,
        adventure: adventureQuests(adventure),
      }),
    [view?.quests, history, referee, adventure],
  );
  const sessionId = game?.session_id ?? null;
  // Changes are marked against what the reader saw last time, or on a first visit, against the log as it opened.
  const [firstVisit] = useState(() => sessionId !== null && readSeenQuests(sessionId) === null);
  const [seen] = useState<SeenQuests | null>(() =>
    sessionId === null ? null : (readSeenQuests(sessionId) ?? snapshotQuests(log.active)),
  );
  const latest = useRef<SeenQuests>({});
  useEffect(() => {
    latest.current = snapshotQuests([...log.active, ...log.failed, ...log.completed]);
    // The first visit marks nothing as changed and records what the log shows.
    if (firstVisit && sessionId !== null) writeSeenQuests(sessionId, latest.current);
  }, [log, firstVisit, sessionId]);

  // Remember what the reader saw when they leave, so the next visit marks only what changed since.
  useEffect(() => {
    if (sessionId === null) return;
    const saved = latest;
    return () => writeSeenQuests(sessionId, saved.current);
  }, [sessionId]);

  if (view === null) {
    return <EmptyState icon="flag" size="compact" title="No active game" />;
  }
  const pending = pendingVictory(view, game?.ruleset);
  if (
    !pending &&
    log.active.length === 0 &&
    log.failed.length === 0 &&
    log.completed.length === 0 &&
    log.notOffered.length === 0
  ) {
    return <EmptyState icon="flag" size="compact" title="No quests" />;
  }
  return (
    <div className={styles.questLog}>
      {pending && (
        <div className={styles.quest}>
          <div className={styles.questHeader}>
            <span className={styles.questIcon} aria-hidden="true">
              <Icon name="flag" size={14} />
            </span>
            <p className={styles.partyQuestName}>{victoryRequirement(pending)}</p>
          </div>
        </div>
      )}
      {(!pending || log.active.length > 0) && (
        <section aria-label="Active quests">
          <SectionLabel level={2} count={log.active.length}>
            Active quests
          </SectionLabel>
          {log.active.length === 0 ? (
            <p className={styles.quiet}>No active quests</p>
          ) : (
            log.active.map((quest) => <QuestItem key={quest.id} quest={quest} seen={seen} />)
          )}
        </section>
      )}
      {log.failed.length > 0 && (
        <section aria-label="Failed quests">
          <SectionLabel level={2} count={log.failed.length}>
            Failed
          </SectionLabel>
          {log.failed.map((quest) => (
            <QuestItem key={quest.id} quest={quest} seen={seen} />
          ))}
        </section>
      )}
      {log.completed.length > 0 && (
        <section aria-label="Completed quests">
          <SectionLabel level={2} count={log.completed.length}>
            Completed
          </SectionLabel>
          {log.completed.map((quest) => (
            <QuestItem key={quest.id} quest={quest} seen={seen} />
          ))}
        </section>
      )}
      {log.notOffered.length > 0 && (
        <section aria-label="Quests not offered" className={styles.refereeSection}>
          <SectionLabel level={2} count={log.notOffered.length}>
            Not offered
          </SectionLabel>
          {log.notOffered.map((quest) => (
            <QuestItem key={quest.id} quest={quest} seen={null} />
          ))}
        </section>
      )}
    </div>
  );
}
