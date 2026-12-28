import type { AdventureInfo, AdventureListing, RosterEntry, TableDetail } from '@bxvtt/shared/protocol';
import { joinList } from '@bxvtt/shared/text';
import { useId, useState } from 'react';
import { describeProblem, getApi, useGiveOrder, useTableStoreApi, type ProblemMessage } from '@/app';
import { Badge, Banner, Button, FullMessage, Icon } from '@/ui';
import { levelsText, sizeText } from './partyLine';
import { CHANGEABLE_RULES, hasStandardPlayRules } from './rules';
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
 * @param adventure - The adventure. Only its party recommendation counts.
 * @param roster - The party.
 */
export function sizeWarnings(
  { party }: Pick<AdventureInfo, 'party'>,
  roster: readonly Pick<RosterEntry, 'name' | 'level'>[],
): string[] {
  if (party === null || roster.length === 0) return [];
  const warnings: string[] = [];
  const min = party.min_size ?? null;
  const max = party.max_size ?? null;
  const few = min !== null && roster.length < min;
  const many = max !== null && roster.length > max;
  if (few || many) warnings.push(`Written for ${sizeText(min, max)}.`);
  if (roster.some((entry) => entry.level < party.min_level || entry.level > party.max_level)) {
    warnings.push(`Written for ${levelsText(party)}.`);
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
  const state = table.phase === 'between' ? table.campaign : undefined;
  const roster = state?.party?.members ?? table.roster;
  if (!state && roster.length === 0) blockers.push('Add at least one character to the party.');
  if (adventure === null) blockers.push('Choose an adventure.');
  if (adventure !== null) warnings.push(...sizeWarnings(adventure.info, roster));
  const owners = new Set(
    state
      ? [...(state.party?.members ?? []), ...(state.waiting ?? [])].map((m) => m.user_id)
      : table.roster.map((entry) => entry.owner_user_id),
  );
  const without = table.members
    .filter((m) => m.role === 'player' && !owners.has(m.user_id))
    .map((m) => m.name);
  if (without.length > 0) {
    warnings.push(
      `${joinList(without)} ${without.length === 1 ? 'has no character' : 'have no characters'}.${state ? '' : ' You can seat them later.'}`,
    );
  }
  return { blockers, warnings };
}

export interface StartGamePanelProps {
  table: TableDetail;
  adventure: AdventureListing | null;
}

/**
 * The referee's start button, with the checks that keep it off and the warnings. The game plays by
 * the table's stored rules, so the summary names them and the request sends none.
 */
export function StartGamePanel({ table, adventure }: StartGamePanelProps) {
  const store = useTableStoreApi();
  const blockersId = useId();
  const order = useGiveOrder();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ProblemMessage | null>(null);
  const { blockers, warnings } = startChecks(table, adventure);
  const starting = useStartingRulesets();
  const campaign = table.phase === 'between' ? table.campaign : undefined;
  const choice = campaign?.adventures.find((a) => a.listing.id === adventure?.id);
  const count = campaign?.party?.members.length ?? table.roster.length;
  const hintId = useId();
  const hint = choice && !choice.opened;
  const resume = choice && choice.status !== 'new' && !choice.starts_over;
  // Only the rules of play reach the game, so only they name the rules here.
  const standard = !starting.items?.some((item) => item.id === 'standard')
    ? undefined
    : hasStandardPlayRules(table.settings.ruleset, starting.items, campaign ? CHANGEABLE_RULES : undefined);

  const start = async () => {
    if (adventure === null || (campaign && !choice)) return;
    setBusy(true);
    setProblem(null);
    try {
      if (campaign && choice) {
        const result = await order(() =>
          getApi().request<TableDetail>(
            'POST',
            `/api/tables/${encodeURIComponent(table.id)}/campaign/visits`,
            {
              body: { game_number: campaign.game_number, adventure: adventure.id, version: choice.version },
            },
          ),
        );
        store.getState().receiveTable(result);
        setBusy(false);
        return;
      }
      const game = await order((api) => api.startGame(table.id, { adventure_id: adventure.id }));
      store.getState().receiveGame(game);
    } catch (error) {
      setProblem(describeProblem(error));
      setBusy(false);
    }
  };

  return (
    <div className={styles.start}>
      <div className={styles.startSummary}>
        {(adventure || !campaign) && (
          <p className={styles.startAdventure}>{adventure?.info.name ?? 'No adventure chosen'}</p>
        )}
        <p className={styles.metaLine}>
          <span>
            {count === 1 ? '1 character' : `${count} characters`}
            {standard !== undefined && <span className="visually-hidden-inline">,</span>}
          </span>
          {standard !== undefined &&
            (campaign ? (
              <span>
                Other rules <Badge>{standard ? 'Default' : 'Custom'}</Badge>
              </span>
            ) : (
              <span>{standard ? 'Default rules' : 'Custom rules'}</span>
            ))}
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
        <ul className={styles.checks} aria-label="Warnings">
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
        aria-describedby={blockers.length > 0 ? blockersId : hint ? hintId : undefined}
        onClick={() => void start()}
      >
        {resume ? 'Resume adventure' : 'Start game'}
      </Button>
      {hint && (
        <p id={hintId} className={styles.note}>
          {campaign?.map
            ? "Once you start, you can't move this adventure or take it off the players' list."
            : "Once you start, this adventure stays on the players' list."}
        </p>
      )}
    </div>
  );
}
