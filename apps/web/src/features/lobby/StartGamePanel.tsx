import type { AdventureInfo, AdventureListing, RosterEntry, TableDetail } from '@bxvtt/shared/protocol';
import { joinList } from '@bxvtt/shared/text';
import { useId, useState } from 'react';
import { describeProblem, getApi, useTableStoreApi, type ProblemMessage } from '@/app';
import { Banner, Button, FullMessage, Icon } from '@/ui';
import { levelsText } from './partyLine';
import { hasStandardPlayRules } from './rules';
import { useStartingRulesets } from './startingRulesets';
import styles from './lobby.module.css';

/** What stops the game from starting, and what the referee should know first. */
export interface StartChecks {
  /** Problems that keep the start button off, one sentence each. */
  blockers: string[];
  /** Things worth a look that don't stop the start, one sentence each. */
  warnings: string[];
}

/**
 * What about a party is outside what its adventure is written for, one sentence each. An empty party has none.
 *
 * @param adventure - The adventure's name and the party that it recommends, or `null` when it recommends none.
 * @param roster - The party.
 */
export function sizeWarnings(
  { name, party }: Pick<AdventureInfo, 'name' | 'party'>,
  roster: readonly Pick<RosterEntry, 'name' | 'level'>[],
): string[] {
  if (party === null || roster.length === 0) return [];
  const warnings: string[] = [];
  const min = party.min_size ?? null;
  const max = party.max_size ?? null;
  if (min !== null && roster.length < min) {
    warnings.push(`${name} is written for at least ${min} characters, but the party has ${roster.length}.`);
  }
  if (max !== null && roster.length > max) {
    warnings.push(`${name} is written for at most ${max} characters, but the party has ${roster.length}.`);
  }
  const outside = roster.filter((entry) => entry.level < party.min_level || entry.level > party.max_level);
  if (outside.length > 0) {
    warnings.push(
      `${name} is written for ${levelsText(party)}, while ${joinList(outside.map((e) => `${e.name} is level ${e.level}`))}.`,
    );
  }
  return warnings;
}

/**
 * Checks a lobby before the game starts. It reads only the lobby and the adventure's stated recommendation, and
 * leaves every rule to bxapi, which refuses a party that can't play.
 *
 * @param table - The table.
 * @param adventure - The chosen adventure, or `null`.
 */
export function startChecks(table: TableDetail, adventure: AdventureListing | null): StartChecks {
  const blockers: string[] = [];
  const warnings: string[] = [];
  const roster = table.roster;
  if (roster.length === 0) blockers.push('Add at least one character to the party.');
  if (adventure === null) blockers.push('Choose an adventure.');
  if (adventure !== null) warnings.push(...sizeWarnings(adventure.info, roster));
  const owners = new Set(roster.map((entry) => entry.owner_user_id));
  const without = table.members
    .filter((m) => m.role === 'player' && !owners.has(m.user_id))
    .map((m) => m.name);
  if (without.length > 0) {
    warnings.push(
      `${joinList(without)} ${without.length === 1 ? "hasn't" : "haven't"} added a character yet. You can seat them later.`,
    );
  }
  return { blockers, warnings };
}

export interface StartGamePanelProps {
  table: TableDetail;
  adventure: AdventureListing | null;
}

/**
 * The referee's start button, with the checks that keep it off and the warnings worth a look. The game plays by
 * the table's stored rules, so the summary names them and the request sends none.
 */
export function StartGamePanel({ table, adventure }: StartGamePanelProps) {
  const store = useTableStoreApi();
  const blockersId = useId();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ProblemMessage | null>(null);
  const { blockers, warnings } = startChecks(table, adventure);
  const starting = useStartingRulesets();
  // Only the rules of play reach the game, so only they name the rules here.
  const standard =
    starting.items === null ? undefined : hasStandardPlayRules(table.settings.ruleset, starting.items);

  const start = async () => {
    if (adventure === null) return;
    setBusy(true);
    setProblem(null);
    try {
      const game = await getApi().startGame(table.id, { adventure_id: adventure.id });
      store.getState().receiveGame(game);
    } catch (error) {
      setProblem(describeProblem(error));
      setBusy(false);
    }
  };

  return (
    <div className={styles.start}>
      <div className={styles.startSummary}>
        <p className={styles.startAdventure}>{adventure?.info.name ?? 'No adventure chosen'}</p>
        <p className={styles.metaLine}>
          <span>
            {table.roster.length === 1 ? '1 character' : `${table.roster.length} characters`}
            {standard !== undefined && <span className="visually-hidden-inline">,</span>}
          </span>
          {standard !== undefined && <span>{standard ? 'Standard B/X' : 'Custom rules'}</span>}
        </p>
      </div>
      {blockers.length > 0 && (
        <ul id={blockersId} className={styles.checks} aria-label="Before you start">
          {blockers.map((text) => (
            <li key={text} className={styles.check}>
              <Icon name="info" size={16} className={styles.checkIcon} />
              {text}
            </li>
          ))}
        </ul>
      )}
      {warnings.length > 0 && (
        <ul className={styles.checks} aria-label="Worth a look">
          {warnings.map((text) => (
            <li key={text} className={styles.check}>
              <Icon name="warning" size={16} className={styles.warnIcon} />
              {text}
            </li>
          ))}
        </ul>
      )}
      {problem !== null && (
        <Banner tone="danger" title={problem.title}>
          <p className={styles.bannerLine}>{problem.detail}</p>
          {problem.engineDetail !== undefined && <FullMessage message={problem.engineDetail} />}
        </Banner>
      )}
      <Button
        variant="primary"
        size="lg"
        icon="play"
        block
        loading={busy}
        disabled={blockers.length > 0}
        // The list above says what is missing, so the button gives no second reason. A screen reader still
        // reads the list as the button's description.
        aria-describedby={blockers.length > 0 ? blockersId : undefined}
        onClick={() => void start()}
      >
        Start game
      </Button>
    </div>
  );
}
