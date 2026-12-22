/**
 * The story: every quest with every objective (hidden ones too), every flag with the values the adventure uses,
 * every gate, and every trigger, each with its controls and its author's text. One search finds a part by name,
 * key, or text, and a name inside one part links to the part it names.
 *
 * Everything here reads the referee state and the adventure document, which only a referee's browser receives.
 */
import {
  adventureGates,
  gateCell,
  triggerTitle,
  triggerTitles,
  type AdventureGate,
  type TextContext,
} from '@bxvtt/shared/text';
import {
  createContext,
  useCallback,
  useContext,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  memo,
  type ReactNode,
} from 'react';
import { partyFullReason, scopedStorage, useGame, useMapBus, useRefereeState } from '@/app';
import {
  Accordion,
  Badge,
  Button,
  EmptyState,
  Icon,
  LinkButton,
  Literal,
  NumberInput,
  Panel,
  SearchInput,
  SectionLabel,
  Select,
  Skeleton,
  useCloseDock,
} from '@/ui';
import {
  doorNow,
  edgeRef,
  findLevel,
  type Adventure,
  type CharacterSheet,
  type Consequence,
  type DoorState,
  type ObjectiveSpec,
  type QuestSpec,
  type TriggerSpec,
} from '../model/adventure';
import {
  asClauseRich,
  clauseRich,
  conditionRich,
  conditionsRich,
  consequenceRich,
  consequenceText,
  isFlagValue,
  patternRich,
  plainFlagValue,
  plainText,
  valuePart,
  type Rich,
} from '../model/describe';
import {
  flagAge,
  flagCatalog,
  matchesNoAuthoredValue,
  flagUseKey,
  narrativeText,
  queryWords,
  SearchIndex,
  type FlagEntry,
  type FlagUse,
  type StoryTarget,
} from '../model/story';
import { useRefereeMembers } from '../members';
import { questStatusLabel } from '../pickers';
import { IdMark } from '../details';
import { CommandOutcome, useRefereeCommand } from '../RefereeCommand';
import { knownFlagKeys } from '../schema/fields';
import { integerLimits, rangeSentence, useCommandSpecs } from '../schema/useFieldSpecs';
import { CommandForm } from '../schema/CommandForm';
import { useCommandReason } from '../useCommandReason';
import type { RefereeData } from '../useReferee';
import { FailQuestDialog, RunTriggerButton, carrierOf, forMembers, livingFor } from './FollowUps';
import { useButtons } from './formParts';
import { RichText } from './RichText';
import { PlayerBeats, RefereeText } from './StoryText';
import styles from './sections.module.css';
import { useShowMap } from '../book/pane';

type QuestStates = NonNullable<RefereeData['state']>['quests'];
type Kind = StoryTarget['kind'];

const storage = scopedStorage('referee');

/** What a part inside the Story tab needs to link to another part. */
interface StoryLinks {
  go: (target: StoryTarget) => void;
  anchor: (target: StoryTarget) => string;
  /** Moves keyboard focus to a part's header, for a part whose action removed the button that had it. */
  focusHeader: (target: StoryTarget) => void;
}

const LinksContext = createContext<StoryLinks>({ go: () => {}, anchor: () => '', focusHeader: () => {} });

function useLinks(): StoryLinks {
  return useContext(LinksContext);
}

/** The latest referee data, for the parts that are open and need more of it than their list passes down. */
const DataContext = createContext<RefereeData | null>(null);

function useStoryData(): RefereeData {
  const data = useContext(DataContext);
  if (data === null) throw new Error('A Story tab part needs the Story tab around it.');
  return data;
}

/**
 * The value you gave the first time, until a later value differs in what it holds. The referee data comes back as new
 * objects on every game update, so a list that compares its props would redraw all of its rows for a change it
 * doesn't show. A list that gets its values through this hook redraws only when one of them really changes.
 */
function useSame<T>(value: T): T {
  const [kept, setKept] = useState(value);
  if (kept === value) return kept;
  if (JSON.stringify(kept) === JSON.stringify(value)) return kept;
  setKept(value);
  return value;
}

/**
 * The first list you gave, until a later list holds different items. A search that narrows nothing, such as the first
 * letter typed, builds a new list of the same parts, and the section that shows them has nothing to redraw.
 */
function useSameItems<T>(list: readonly T[]): readonly T[] {
  const [kept, setKept] = useState(list);
  if (kept === list) return kept;
  if (kept.length === list.length && kept.every((item, index) => item === list[index])) return kept;
  setKept(list);
  return list;
}

/** How long after the referee pressed a button its part may take focus back when the press removes the button. */
const FOCUS_WINDOW_MS = 5000;

/**
 * Keeps keyboard focus in a part when a button the referee pressed leaves the page: `changed` is the value whose
 * change removes it, such as whether a trigger has fired. When the change leaves focus on the page, focus moves to
 * the part's header, so the next Tab starts from there and not from the top of a tab that may be 26,000 px long.
 *
 * @param kind - The kind of the part whose header takes focus.
 * @param id - The ID of that part.
 * @param changed - The value whose change removes the button.
 * @returns Props for the element that holds the part's buttons.
 */
function useFocusAfterAction(kind: Kind, id: string, changed: unknown): { onClickCapture: () => void } {
  const { focusHeader } = useLinks();
  const pressed = useRef(0);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const recent = Date.now() - pressed.current < FOCUS_WINDOW_MS;
    const active = document.activeElement;
    if (recent && (active === null || active === document.body)) focusHeader({ kind, id });
  }, [changed, focusHeader, kind, id]);
  return {
    onClickCapture: () => {
      pressed.current = Date.now();
    },
  };
}

/** A sentence whose flag keys link to the flag's row. */
function LinkedRich({ parts }: { parts: Rich }) {
  const { go } = useLinks();
  return <RichText parts={parts} onFlag={(key) => go({ kind: 'flag', id: key })} />;
}

/** A part's title in an accordion header, with the anchor a link moves focus to. */
function Anchored({ target, children }: { target: StoryTarget; children: ReactNode }) {
  const { anchor } = useLinks();
  return (
    <span id={anchor(target)} className={styles.storyTitle}>
      {children}
    </span>
  );
}

function ObjectiveRow({
  quest,
  objective,
  state,
  questActive,
  ctx,
  adventure,
}: {
  quest: QuestSpec;
  objective: ObjectiveSpec;
  state: { revealed: boolean; complete: boolean } | undefined;
  questActive: boolean;
  ctx: TextContext;
  adventure: Adventure;
}) {
  const { run, busy, outcome, clear } = useRefereeCommand();
  const revealed = state?.revealed ?? !objective.hidden;
  const complete = state?.complete ?? false;
  const buttons = useButtons(busy);
  const send = (type: 'reveal_objective' | 'complete_objective') =>
    buttons.press(type, () => run({ command_type: type, quest_id: quest.id, objective_id: objective.id }));
  const keepFocus = useFocusAfterAction('quest', quest.id, `${revealed}/${complete}`);
  return (
    <li className={styles.objective} data-complete={complete || undefined} {...keepFocus}>
      <div className={styles.rowHead}>
        <Icon
          name={complete ? 'success' : revealed ? 'eye' : 'eye-off'}
          size={16}
          className={complete ? styles.goodIcon : styles.rowIcon}
        />
        <span className={styles.rowTitle}>
          {objective.name}
          <IdMark className={styles.idMark}> {objective.id}</IdMark>
        </span>
        {complete ? (
          <Badge tone="success">Complete</Badge>
        ) : revealed ? (
          <Badge tone="info">Revealed</Badge>
        ) : (
          <Badge tone="referee">Hidden</Badge>
        )}
      </div>
      <p className={styles.secondaryLine}>
        <strong>Done when: </strong>
        <LinkedRich parts={asClauseRich(clauseRich(objective.when, ctx, adventure))} />
      </p>
      {!revealed && objective.reveal_when && (
        <p className={styles.secondaryLine}>
          <strong>Shown when: </strong>
          <LinkedRich parts={asClauseRich(clauseRich(objective.reveal_when, ctx, adventure))} />
        </p>
      )}
      <RefereeText label="Narration notes" text={objective.narrative?.guidance} lines={4} />
      <PlayerBeats
        beats={[
          { label: 'Reveal', text: objective.narrative?.offer },
          { label: 'Progress', text: objective.narrative?.progress },
        ]}
      />
      {questActive && !complete && (
        <div className={styles.rowActions}>
          {!revealed && (
            <Button
              size="sm"
              variant="secondary"
              {...buttons.state('reveal_objective')}
              tooltip="Show this objective to the players"
              onClick={() => void send('reveal_objective')}
            >
              Reveal
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            {...buttons.state('complete_objective')}
            onClick={() => void send('complete_objective')}
          >
            Mark complete
          </Button>
        </div>
      )}
      <CommandOutcome outcome={outcome} onDismiss={clear} />
    </li>
  );
}

const EVERYONE = '__everyone__';

/**
 * One quest reward with the commands to give it. A reward written for the party names its receiver with a
 * selector (`@party`, `@first`, or `@carrier`), because the adventure can't know member IDs. The row starts
 * with the member the selector points at and lets the referee choose another.
 */
function RewardRow({
  questId,
  reward,
  ctx,
  adventure,
  sheets,
}: {
  questId: string;
  reward: Consequence;
  ctx: TextContext;
  adventure: Adventure;
  sheets: readonly CharacterSheet[];
}) {
  const party = useRefereeMembers();
  const fields = reward as unknown as Record<string, unknown> & { command_type: string };
  const selector = typeof fields.character_id === 'string' ? fields.character_id : null;
  const standing = livingFor(reward.command_type, party);
  const inEncounter = useRefereeState()?.encounter != null;
  const initial = useMemo(() => {
    if (selector === '@party') return EVERYONE;
    if (selector === '@carrier')
      return carrierOf(
        fields,
        party.filter((m) => m.current_hp > 0),
        sheets,
        ctx,
      );
    if (selector === '@first') return standing[0]?.id ?? null;
    return selector;
  }, [selector, fields, sheets, ctx, party, standing]);
  const [who, setWho] = useState<string | null>(null);
  const target = who ?? initial;
  const { runAll, busy, outcome, clear } = useRefereeCommand();
  const nobodyStanding = selector !== null && target === EVERYONE && standing.length === 0;
  const game = useGame();
  const full = reward.command_type === 'join_party' && game !== null ? partyFullReason(game) : null;
  const give = () => {
    const { source: _source, ...rest } = fields;
    const base = { ...rest, source: `quest:${questId}` };
    if (selector === null) return void runAll(forMembers(base, party, sheets, ctx, inEncounter));
    const ids = target === EVERYONE ? standing.map((m) => m.id) : target ? [target] : [];
    if (ids.length > 0) void runAll(ids.map((id) => ({ ...base, character_id: id })));
  };
  return (
    <li className={styles.reward}>
      <span className={styles.prose}>
        <LinkedRich parts={consequenceRich(reward, ctx, adventure)} />
      </span>
      <div className={styles.inlineForm}>
        {selector !== null && (
          <Select
            size="sm"
            aria-label={`Who receives: ${consequenceText(reward, ctx, adventure)}`}
            value={target ?? undefined}
            placeholder="Choose a member"
            onValueChange={setWho}
            options={[
              ...(selector === '@party' ? [{ value: EVERYONE, label: 'Every living member' }] : []),
              ...party.map((m) => ({ value: m.id, label: m.name })),
            ]}
          />
        )}
        <Button
          size="sm"
          variant="secondary"
          loading={busy}
          disabled={(selector !== null && !target) || nobodyStanding || full !== null}
          disabledReason={
            nobodyStanding
              ? 'No one in the party is alive.'
              : selector !== null && !target
                ? 'Choose who receives this reward.'
                : full
          }
          onClick={give}
        >
          Give
        </Button>
      </div>
      <CommandOutcome outcome={outcome} onDismiss={clear} />
    </li>
  );
}

function QuestBody({
  quest,
  states,
  ctx,
  adventure,
  sheets,
}: {
  quest: QuestSpec;
  states: QuestStates;
  ctx: TextContext;
  adventure: Adventure;
  sheets: readonly CharacterSheet[];
}) {
  const state = states[quest.id];
  const status = state?.status ?? 'inactive';
  const { run, busy, outcome, clear } = useRefereeCommand();
  const buttons = useButtons(busy);
  const keepFocus = useFocusAfterAction('quest', quest.id, status);
  const { anchor } = useLinks();
  const [failing, setFailing] = useState(false);
  const header = useRef<HTMLElement | null>(null);
  const narrative = quest.narrative;
  const done = quest.objectives.filter((o) => state?.objectives[o.id]?.complete).length;
  // The game completes a quest from its own rules. When the referee marks the objectives done instead, the
  // quest waits for the referee to complete it, so the panel says so.
  const ready =
    status === 'active' &&
    quest.objectives.length > 0 &&
    (quest.completion === 'any' ? done > 0 : done === quest.objectives.length);
  return (
    <div className={styles.questBody} {...keepFocus}>
      {quest.activation && status === 'inactive' && (
        <p className={styles.secondaryLine}>
          <strong>Starts when: </strong>
          <LinkedRich parts={asClauseRich(clauseRich(quest.activation, ctx, adventure))} />
        </p>
      )}
      <RefereeText label="Narration notes" text={narrative?.guidance} />
      <PlayerBeats
        beats={[
          { label: 'Offer', text: narrative?.offer, caption: narrative?.speaker },
          { label: 'Completion', text: narrative?.completion },
          { label: 'Failure', text: narrative?.failure },
        ]}
      />
      <ul className={styles.objectiveList} aria-label="Objectives">
        {quest.objectives.map((objective) => (
          <ObjectiveRow
            key={objective.id}
            quest={quest}
            objective={objective}
            state={state?.objectives[objective.id]}
            questActive={status === 'active'}
            ctx={ctx}
            adventure={adventure}
          />
        ))}
      </ul>
      {status !== 'failed' && (
        <p className={styles.secondaryLine}>
          {quest.completion === 'any'
            ? 'Completes when any objective is done.'
            : 'Completes when every objective is done.'}
          {quest.concludes_adventure ? ' Completing it ends the adventure.' : ''}
        </p>
      )}
      {quest.failure && (status === 'inactive' || status === 'active') && (
        <p className={styles.secondaryLine}>
          <strong>Fails when: </strong>
          <LinkedRich parts={asClauseRich(clauseRich(quest.failure, ctx, adventure))} />
        </p>
      )}
      {quest.rewards.length > 0 && status !== 'failed' && (
        <div className={styles.rewards}>
          <h5 className={styles.minorHead}>Rewards</h5>
          <p className={styles.secondaryLine}>
            Completing a quest doesn't grant rewards automatically. Grant each reward below when the party
            earns it.
          </p>
          <ul className={styles.rewardList}>
            {quest.rewards.map((reward, index) => (
              <RewardRow
                key={index}
                questId={quest.id}
                reward={reward}
                ctx={ctx}
                adventure={adventure}
                sheets={sheets}
              />
            ))}
          </ul>
        </div>
      )}
      {ready && (
        <p className={styles.readyLine}>
          {quest.completion === 'any' ? 'An objective is done.' : 'Every objective is done.'} Mark the quest
          complete{quest.concludes_adventure ? ' to end the adventure' : ''}, then grant its rewards.
        </p>
      )}
      <div className={styles.rowActions}>
        {status === 'inactive' && (
          <Button
            size="sm"
            variant="secondary"
            {...buttons.state('activate')}
            onClick={() =>
              void buttons.press('activate', () =>
                run({ command_type: 'activate_quest', quest_id: quest.id }),
              )
            }
          >
            Activate quest
          </Button>
        )}
        {status === 'active' && (
          <Button
            size="sm"
            variant={ready ? 'primary' : 'secondary'}
            {...buttons.state('complete')}
            onClick={() =>
              void buttons.press('complete', () =>
                run({ command_type: 'complete_quest', quest_id: quest.id }),
              )
            }
          >
            Complete quest
          </Button>
        )}
        {status === 'active' && (
          <Button
            size="sm"
            variant="ghost"
            {...buttons.state('fail')}
            onClick={() => {
              header.current =
                document.getElementById(anchor({ kind: 'quest', id: quest.id }))?.closest('button') ?? null;
              setFailing(true);
            }}
          >
            Fail quest
          </Button>
        )}
      </div>
      <FailQuestDialog
        quest={quest}
        open={failing}
        onOpenChange={setFailing}
        returnFocus={header}
        onConfirm={() => buttons.press('fail', () => run({ command_type: 'fail_quest', quest_id: quest.id }))}
      />
      <CommandOutcome outcome={outcome} onDismiss={clear} />
    </div>
  );
}

const STATUS_TONE = { inactive: 'neutral', active: 'info', completed: 'success', failed: 'danger' } as const;

const Quests = memo(function Quests({
  adventure,
  states,
  ctx,
  sheets,
  shown,
  expanded,
  onExpandedChange,
}: {
  adventure: Adventure;
  states: QuestStates;
  ctx: TextContext;
  sheets: readonly CharacterSheet[];
  shown: readonly QuestSpec[];
  expanded: string[];
  onExpandedChange: (value: string[]) => void;
}) {
  if (adventure.quests.length === 0)
    return <p className={styles.secondaryLine}>This adventure has no quests.</p>;
  if (shown.length === 0) return <p className={styles.secondaryLine}>No matching quests.</p>;
  return (
    <Accordion
      type="multiple"
      value={expanded}
      onValueChange={onExpandedChange}
      items={shown.map((quest) => {
        const state = states[quest.id];
        const status = state?.status ?? 'inactive';
        const hidden = quest.objectives.filter(
          (o) => !(state?.objectives[o.id]?.revealed ?? !o.hidden),
        ).length;
        const done = quest.objectives.filter((o) => state?.objectives[o.id]?.complete).length;
        return {
          value: quest.id,
          title: (
            <Anchored target={{ kind: 'quest', id: quest.id }}>
              {quest.name}
              <IdMark className={styles.idMark}> {quest.id}</IdMark>
            </Anchored>
          ),
          meta: (
            <span className={styles.metaRow}>
              <span className={styles.num}>
                {done}/{quest.objectives.length}
              </span>
              {hidden > 0 && <Badge tone="referee">{hidden} hidden</Badge>}
              <Badge tone={STATUS_TONE[status]}>{questStatusLabel(status)}</Badge>
            </span>
          ),
          content: (
            <QuestBody quest={quest} states={states} ctx={ctx} adventure={adventure} sheets={sheets} />
          ),
        };
      })}
    />
  );
});

/** The most uses a value lists before "Show {n} more". */
const USES_SHOWN = 5;

function UseLines({ uses }: { uses: readonly FlagUse[] }) {
  const { go } = useLinks();
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const shown = all ? uses : uses.slice(0, USES_SHOWN);
  const more = uses.length - shown.length;
  // Show more removes its own button, so focus moves to the first use it revealed.
  const revealed = useRef(false);
  useEffect(() => {
    if (!all || !revealed.current) return;
    revealed.current = false;
    list.current?.querySelectorAll('li')[USES_SHOWN]?.querySelector('button')?.focus();
  }, [all]);
  return (
    <>
      <ul ref={list} className={styles.useList}>
        {shown.map((use) => (
          <li key={flagUseKey(use)} className={styles.secondary}>
            {use.before}
            <LinkButton onClick={() => go(use.target)}>{use.label}</LinkButton>
            {use.after}
          </li>
        ))}
      </ul>
      {more > 0 && (
        <LinkButton
          className={styles.clampToggle}
          onClick={() => {
            revealed.current = true;
            setAll(true);
          }}
        >
          Show {more} more
        </LinkButton>
      )}
    </>
  );
}

/** A flag's current value in its header, as written. */
function CurrentValue({
  entry,
  value,
  adventure,
  age,
}: {
  entry: FlagEntry;
  value: unknown;
  adventure: Adventure;
  /** How long ago the flag was written, such as `Set 3 turns ago`, or `null` when the game didn't record it. */
  age: string | null;
}) {
  if (value === undefined) return <Badge tone="neutral">Not set</Badge>;
  return (
    <span className={styles.metaRow}>
      {isFlagValue(value) ? (
        <RichText parts={[valuePart(entry.key, value, adventure)]} />
      ) : (
        <Literal>{JSON.stringify(value)}</Literal>
      )}
      {matchesNoAuthoredValue(entry, value) && <Badge tone="warning">No match</Badge>}
      {age !== null && <span className={styles.secondary}>{age}</span>}
    </span>
  );
}

/** A counted flag's row under its values: how much to add, and the button that adds it. */
function AddToCount({
  flagKey,
  command,
  buttons,
}: {
  flagKey: string;
  command: ReturnType<typeof useRefereeCommand>;
  buttons: ReturnType<typeof useButtons>;
}) {
  const [amount, setAmount] = useState<number | null>(1);
  const state = useCommandSpecs('increment_flag');
  const limits = integerLimits(state.status === 'ready' ? state.specs.increment_flag?.get('by') : undefined);
  const outside =
    amount === null ||
    (limits.min !== undefined && amount < limits.min) ||
    (limits.max !== undefined && amount > limits.max);
  const reason = useCommandReason('increment_flag');
  return (
    <div className={styles.countRow}>
      <NumberInput
        size="sm"
        aria-label={`Amount to add to ${flagKey}`}
        value={amount}
        min={limits.min}
        max={limits.max}
        width={8}
        onChange={setAmount}
      />
      <Button
        size="sm"
        variant="secondary"
        {...buttons.state('add')}
        disabled={buttons.state('add').disabled || outside || !reason.available}
        disabledReason={outside ? rangeSentence(limits) : reason.reason}
        onClick={() => {
          if (amount === null) return;
          void buttons.press('add', () =>
            command.run({ command_type: 'increment_flag', key: flagKey, by: amount }),
          );
        }}
      >
        Add
      </Button>
    </div>
  );
}

function FlagBody({
  entry,
  current,
  adventure,
}: {
  entry: FlagEntry;
  current: unknown;
  adventure: Adventure;
}) {
  const command = useRefereeCommand();
  const buttons = useButtons(command.busy);
  const [other, setOther] = useState(false);
  const used = entry.values.length > 0 || entry.anyUses.length > 0;
  return (
    <div className={styles.questBody}>
      {used || entry.counted ? (
        <div>
          <SectionLabel level={4}>Values</SectionLabel>
          <ul className={styles.valueList}>
            {entry.values.map(({ value, uses }) => (
              <li key={`${typeof value}:${String(value)}`} className={styles.valueItem}>
                <div className={styles.valueRow}>
                  <span className={styles.prose}>
                    <RichText parts={[valuePart(entry.key, value, adventure)]} />
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    {...buttons.state(`${typeof value}:${String(value)}`)}
                    aria-label={`Set ${entry.key} to ${plainFlagValue(value)}`}
                    onClick={() =>
                      void buttons.press(`${typeof value}:${String(value)}`, () =>
                        command.run({ command_type: 'set_flag', key: entry.key, value }),
                      )
                    }
                  >
                    Set
                  </Button>
                </div>
                <UseLines uses={uses} />
              </li>
            ))}
            {entry.anyUses.length > 0 && (
              <li className={styles.valueItem}>
                <span className={styles.valueAny}>Any value</span>
                <UseLines uses={entry.anyUses} />
              </li>
            )}
          </ul>
          {entry.counted && <AddToCount flagKey={entry.key} command={command} buttons={buttons} />}
        </div>
      ) : (
        <p className={styles.secondaryLine}>Nothing in this adventure sets or checks this flag.</p>
      )}
      <div>
        <Button size="sm" variant="ghost" aria-expanded={other} onClick={() => setOther(!other)}>
          Set another value
        </Button>
      </div>
      {other && (
        <CommandForm
          commandType="set_flag"
          fixed={{ key: entry.key }}
          initial={current !== undefined ? { value: current } : { value: '' }}
          submitLabel="Set flag"
          command={command}
        />
      )}
      <CommandOutcome outcome={command.outcome} onDismiss={command.clear} />
    </div>
  );
}

const Flags = memo(function Flags({
  adventure,
  entries,
  shown,
  flags,
  flagRounds,
  clockRounds,
  expanded,
  onExpandedChange,
}: {
  adventure: Adventure;
  entries: readonly FlagEntry[];
  shown: readonly FlagEntry[];
  flags: Readonly<Record<string, unknown>>;
  /** The round of each flag's latest write, from the referee view's `flag_rounds`. */
  flagRounds: Readonly<Record<string, number>>;
  /** The game clock in rounds. */
  clockRounds: number;
  expanded: string[];
  onExpandedChange: (value: string[]) => void;
}) {
  const [adding, setAdding] = useState(false);
  return (
    <div className={styles.form}>
      {entries.length === 0 ? (
        <p className={styles.secondaryLine}>
          No flags yet. Adventure triggers and gates can depend on the flags you set.
        </p>
      ) : shown.length === 0 ? (
        <p className={styles.secondaryLine}>No matching flags.</p>
      ) : (
        <Accordion
          type="multiple"
          value={expanded}
          onValueChange={onExpandedChange}
          items={shown.map((entry) => {
            const current = Object.hasOwn(flags, entry.key) ? flags[entry.key] : undefined;
            return {
              value: entry.key,
              title: (
                <Anchored target={{ kind: 'flag', id: entry.key }}>
                  <Literal>{entry.key}</Literal>
                </Anchored>
              ),
              meta: (
                <CurrentValue
                  entry={entry}
                  value={current}
                  adventure={adventure}
                  age={flagAge(
                    Object.hasOwn(flagRounds, entry.key) ? flagRounds[entry.key] : undefined,
                    clockRounds,
                  )}
                />
              ),
              content: <FlagBody entry={entry} current={current} adventure={adventure} />,
            };
          })}
        />
      )}
      {adding ? (
        <CommandForm commandType="set_flag" submitLabel="Set flag" initial={{ value: '' }} />
      ) : (
        <div>
          <Button size="sm" variant="ghost" icon="plus" onClick={() => setAdding(true)}>
            Set new flag
          </Button>
        </div>
      )}
    </div>
  );
});

function GateBody({
  gate,
  ctx,
  flags,
  adventure,
}: {
  gate: AdventureGate;
  ctx: TextContext;
  flags: Readonly<Record<string, unknown>>;
  adventure: Adventure;
}) {
  const { run, busy, outcome, clear } = useRefereeCommand();
  const requestFocus = useMapBus((s) => s.requestFocus);
  const closeDock = useCloseDock();
  const showMap = useShowMap();
  const condition = gate.requires.condition;
  const narrative = gate.requires.narrative;
  const flag = condition.condition_type === 'flag_equals' ? condition : null;
  const now = flag && Object.hasOwn(flags, flag.key) ? flags[flag.key] : undefined;
  return (
    <div className={styles.questBody}>
      <div>
        <p className={styles.prose}>
          Needs: <LinkedRich parts={conditionRich(condition, ctx, adventure)} />.
        </p>
        {flag &&
          (now !== undefined && isFlagValue(now) ? (
            <p className={styles.secondaryLine}>
              Now: <RichText parts={[valuePart(flag.key, now, adventure)]} />.
            </p>
          ) : (
            <p className={styles.secondaryLine}>Now: not set.</p>
          ))}
      </div>
      <div className={styles.rowActions}>
        <Button
          size="sm"
          variant="ghost"
          icon="target"
          onClick={() => {
            showMap();
            requestFocus({
              kind: 'cell',
              dungeon_id: gate.dungeonId,
              level_number: gate.levelNumber,
              x: gate.cell[0],
              y: gate.cell[1],
            });
            closeDock();
          }}
        >
          Show on map
        </Button>
        {flag && (
          <Button
            size="sm"
            variant="secondary"
            loading={busy}
            onClick={() => void run({ command_type: 'set_flag', key: flag.key, value: flag.value })}
          >
            {`Set ${flag.key} to ${plainFlagValue(flag.value)}`}
          </Button>
        )}
      </div>
      <RefereeText label="Narration notes" text={narrative?.guidance} />
      <PlayerBeats
        beats={[
          { label: 'Refusal', text: narrative?.refusal },
          { label: 'Success', text: narrative?.success },
        ]}
      />
      <CommandOutcome outcome={outcome} onDismiss={clear} />
    </div>
  );
}

const Gates = memo(function Gates({
  adventure,
  gates,
  shown,
  doors,
  flags,
  ctx,
  expanded,
  onExpandedChange,
}: {
  adventure: Adventure;
  gates: readonly AdventureGate[];
  shown: readonly AdventureGate[];
  doors: Readonly<Record<string, DoorState>>;
  flags: Readonly<Record<string, unknown>>;
  ctx: TextContext;
  expanded: string[];
  onExpandedChange: (value: string[]) => void;
}) {
  if (gates.length === 0) return <p className={styles.secondaryLine}>This adventure has no gates.</p>;
  if (shown.length === 0) return <p className={styles.secondaryLine}>No matching gates.</p>;
  return (
    <Accordion
      type="multiple"
      value={expanded}
      onValueChange={onExpandedChange}
      items={shown.map((gate) => {
        let open = false;
        if (gate.kind === 'door' && gate.edgeKey && gate.direction) {
          const spec = findLevel(adventure, gate.dungeonId, gate.levelNumber)?.edges[gate.edgeKey]?.door;
          const ref = edgeRef(gate.dungeonId, gate.levelNumber, gate.cell[0], gate.cell[1], gate.direction);
          if (spec) open = doorNow({ spec, state: doors[ref] ?? null }).open;
        }
        // A title that two gates share already carries the cell, so the mark would say it twice.
        const cell = gateCell(gate);
        return {
          value: gate.id,
          title: (
            <span className={styles.triggerTitle}>
              <Anchored target={{ kind: 'gate', id: gate.id }}>
                {gate.title}
                {!gate.title.endsWith(`(${cell})`) && <IdMark className={styles.idMark}> {cell}</IdMark>}
              </Anchored>
              <span className={styles.secondary}>{gate.place}</span>
            </span>
          ),
          meta: open ? <Badge tone="success">Open</Badge> : undefined,
          content: <GateBody gate={gate} ctx={ctx} flags={flags} adventure={adventure} />,
        };
      })}
    />
  );
});

function TriggerBody({
  trigger,
  fired,
  adventure,
}: {
  trigger: TriggerSpec;
  fired: boolean;
  adventure: Adventure;
}) {
  const data = useStoryData();
  const { run, busy, outcome, clear } = useRefereeCommand();
  const ctx = data.ctx;
  const narrative = trigger.narrative;
  const spent = fired && !trigger.repeatable;
  // Firing a trigger that fires once removes its buttons, so focus moves to its header.
  const keepFocus = useFocusAfterAction('trigger', trigger.id, spent);
  const when: Rich = [
    ...asClauseRich(patternRich(trigger.when, ctx, adventure)),
    ...(trigger.conditions.length > 0
      ? [', while ', ...conditionsRich(trigger.conditions, ctx, adventure)]
      : []),
    trigger.repeatable ? '. Fires every time.' : '. Fires once.',
  ];
  return (
    <div className={styles.questBody} {...keepFocus}>
      <div className={styles.triggerActions}>
        <RunTriggerButton trigger={trigger} data={data} />
        {!spent && (
          <div className={styles.followUp}>
            <Button
              size="sm"
              variant="ghost"
              loading={busy}
              tooltip="Record it as fired without running what it does"
              onClick={() =>
                run({
                  command_type: 'mark_trigger_fired',
                  trigger_id: trigger.id,
                  ...(trigger.name ? { name: trigger.name } : {}),
                })
              }
            >
              Mark fired
            </Button>
            <CommandOutcome outcome={outcome} onDismiss={clear} />
          </div>
        )}
      </div>
      <p className={styles.prose}>
        <strong>When: </strong>
        <LinkedRich parts={when} />
      </p>
      {trigger.consequences.length > 0 && (
        <div>
          <h5 className={styles.minorHead}>Then</h5>
          <ul className={styles.bullets}>
            {trigger.consequences.map((c, index) => (
              <li key={index}>
                <LinkedRich parts={consequenceRich(c, ctx, adventure)} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <RefereeText label="When it fires" text={narrative?.fired} />
      <RefereeText label="Narration notes" text={narrative?.guidance} />
      <PlayerBeats beats={[{ label: 'Journal entry', text: narrative?.journal }]} />
    </div>
  );
}

/** A trigger's header: its title, and what fires it under the title. It redraws only when its own parts change. */
const TriggerHeader = memo(function TriggerHeader({
  trigger,
  title,
  ctx,
  adventure,
}: {
  trigger: TriggerSpec;
  title: string;
  ctx: TextContext;
  adventure: Adventure;
}) {
  return (
    <span className={styles.triggerTitle}>
      <Anchored target={{ kind: 'trigger', id: trigger.id }}>
        {title}
        {/* A title that two triggers share already carries the ID, so the mark would say it twice. */}
        {title === triggerTitle(trigger) && <IdMark className={styles.idMark}> {trigger.id}</IdMark>}
      </Anchored>
      <span className={styles.patternLine}>
        <RichText parts={patternRich(trigger.when, ctx, adventure)} />
      </span>
    </span>
  );
});

const Triggers = memo(function Triggers({
  adventure,
  shown,
  fired,
  ctx,
  expanded,
  onExpandedChange,
}: {
  adventure: Adventure;
  shown: readonly TriggerSpec[];
  fired: readonly string[];
  ctx: TextContext;
  expanded: string[];
  onExpandedChange: (value: string[]) => void;
}) {
  const titles = useMemo(() => triggerTitles(adventure.triggers), [adventure]);
  const extra = fired.filter((id) => !adventure.triggers.some((t) => t.id === id));
  if (adventure.triggers.length === 0 && extra.length === 0) {
    return <p className={styles.secondaryLine}>This adventure has no triggers.</p>;
  }
  return (
    <>
      {adventure.triggers.length > 0 && shown.length === 0 ? (
        <p className={styles.secondaryLine}>No matching triggers.</p>
      ) : (
        <Accordion
          type="multiple"
          value={expanded}
          onValueChange={onExpandedChange}
          items={shown.map((trigger) => {
            const hasFired = fired.includes(trigger.id);
            return {
              value: trigger.id,
              title: (
                <TriggerHeader
                  trigger={trigger}
                  title={titles.get(trigger.id) ?? triggerTitle(trigger)}
                  ctx={ctx}
                  adventure={adventure}
                />
              ),
              meta: <Badge tone={hasFired ? 'success' : 'neutral'}>{hasFired ? 'Fired' : 'Waiting'}</Badge>,
              content: <TriggerBody trigger={trigger} fired={hasFired} adventure={adventure} />,
            };
          })}
        />
      )}
      {extra.length > 0 && (
        <p className={styles.secondaryLine}>
          Marked fired from outside this adventure:{' '}
          {extra.map((id, index) => (
            <span key={id}>
              {index > 0 ? ', ' : ''}
              <span className={styles.quoted}>“{id}”</span>
            </span>
          ))}
        </p>
      )}
    </>
  );
});

const SECTION_ORDER: readonly Kind[] = ['quest', 'flag', 'gate', 'trigger'];
type OpenSections = Record<Kind, boolean>;

function readOpenSections(): OpenSections {
  const stored = storage.read('storySections');
  const open: OpenSections = { quest: true, flag: true, gate: true, trigger: true };
  if (typeof stored === 'object' && stored !== null && !Array.isArray(stored)) {
    for (const kind of SECTION_ORDER) {
      const value = (stored as Record<string, unknown>)[kind];
      if (typeof value === 'boolean') open[kind] = value;
    }
  }
  return open;
}

/** The section meta: the count, or "{m} of {n}" during a search. */
function countMeta(shown: number, total: number, searching: boolean): string {
  return searching ? `${shown} of ${total}` : String(total);
}

const NO_QUESTS: QuestStates = {};
const NO_FLAGS: Readonly<Record<string, unknown>> = {};
const NO_FLAG_ROUNDS: Readonly<Record<string, number>> = {};
const NO_FIRED: readonly string[] = [];
const NO_MEMBERS: readonly CharacterSheet[] = [];
const NO_DOORS: Readonly<Record<string, DoorState>> = {};

/**
 * What each part is searched by: its names, its text, and what it does, as lower-case text without accents. The text
 * of a part is built the first time a search reads it, so a tab with no search, and a game update, build none.
 */
function useSearch(
  adventure: Adventure,
  flags: readonly FlagEntry[],
  gates: readonly AdventureGate[],
  ctx: TextContext,
): (target: StoryTarget, words: readonly string[]) => boolean {
  return useMemo(() => {
    const quests = new Map(adventure.quests.map((q) => [q.id, q]));
    const flagsByKey = new Map(flags.map((f) => [f.key, f]));
    const gatesById = new Map(gates.map((g) => [g.id, g]));
    const triggers = new Map(adventure.triggers.map((t) => [t.id, t]));
    const titles = triggerTitles(adventure.triggers);
    const build = (target: StoryTarget): string => {
      switch (target.kind) {
        case 'quest': {
          const q = quests.get(target.id);
          if (!q) return '';
          return [
            q.name,
            q.id,
            narrativeText(q.narrative),
            ...q.objectives.flatMap((o) => [o.name, o.id, narrativeText(o.narrative)]),
          ].join(' ');
        }
        case 'flag': {
          const entry = flagsByKey.get(target.id);
          if (!entry) return '';
          const uses = [...entry.values.flatMap((v) => v.uses), ...entry.anyUses];
          return [entry.key, ...entry.values.map((v) => String(v.value)), ...uses.map((u) => u.label)].join(
            ' ',
          );
        }
        case 'gate': {
          const g = gatesById.get(target.id);
          if (!g) return '';
          return [
            g.title,
            plainText(conditionRich(g.requires.condition, ctx, adventure)),
            narrativeText(g.requires.narrative),
          ].join(' ');
        }
        case 'trigger': {
          const t = triggers.get(target.id);
          if (!t) return '';
          return [
            titles.get(t.id) ?? triggerTitle(t),
            t.id,
            plainText(patternRich(t.when, ctx, adventure)),
            plainText(conditionsRich(t.conditions, ctx, adventure)),
            ...t.consequences.map((c) => consequenceText(c, ctx, adventure)),
            narrativeText(t.narrative),
          ].join(' ');
        }
      }
    };
    const index = new SearchIndex(build);
    return (target: StoryTarget, words: readonly string[]): boolean => index.matches(target, words);
  }, [adventure, flags, gates, ctx]);
}

/**
 * Brings a part's header to the top of the view once everything that is opening has stopped moving, so the part
 * lands where a referee looks and not where the content was a moment ago.
 */
function scrollWhenSettled(root: Element | null, header: Element): void {
  const scroll = () => header.scrollIntoView({ block: 'start' });
  if (typeof header.scrollIntoView !== 'function') return;
  const moving =
    root !== null && typeof root.getAnimations === 'function'
      ? root.getAnimations({ subtree: true }).filter((a) => a.effect?.getTiming().iterations !== Infinity)
      : [];
  if (moving.length === 0) scroll();
  else void Promise.allSettled(moving.map((a) => a.finished)).then(scroll);
}

/** Scrolls the nearest ancestor that scrolls back to its top. */
function scrollToTop(from: HTMLElement | null): void {
  let scroller = from?.parentElement ?? null;
  while (scroller && scroller.scrollHeight <= scroller.clientHeight) scroller = scroller.parentElement;
  if (scroller) scroller.scrollTop = 0;
}

function StoryBody({ data, adventure }: { data: RefereeData; adventure: Adventure }) {
  const prefix = useId();
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query);
  const words = useMemo(() => queryWords(deferred), [deferred]);
  const wordsKey = words.join(' ');
  const searching = words.length > 0;
  const [open, setOpenState] = useState<OpenSections>(readOpenSections);
  const setOpen = useCallback((kind: Kind, value: boolean) => {
    setOpenState((current) => {
      const next = { ...current, [kind]: value };
      storage.write('storySections', next);
      return next;
    });
  }, []);
  // A search opens each section that has a match, so a flag found by its key is on screen. A referee can still
  // close a section during the search. That choice lasts as long as the search words, and isn't saved.
  const [duringSearch, setDuringSearch] = useState<{ words: string; open: Partial<Record<Kind, boolean>> }>({
    words: '',
    open: {},
  });
  const searchChoices = duringSearch.words === wordsKey ? duringSearch.open : NO_CHOICES;
  const setSectionOpen = (kind: Kind, value: boolean) => {
    if (searching) setDuringSearch({ words: wordsKey, open: { ...searchChoices, [kind]: value } });
    else setOpen(kind, value);
  };
  const [expanded, setExpanded] = useState<Record<Kind, string[]>>(() => ({
    quest: adventure.quests.filter((q) => data.state?.quests[q.id]?.status === 'active').map((q) => q.id),
    flag: [],
    gate: [],
    trigger: [],
  }));
  const onQuestsChange = useCallback((value: string[]) => setExpanded((c) => ({ ...c, quest: value })), []);
  const onFlagsChange = useCallback((value: string[]) => setExpanded((c) => ({ ...c, flag: value })), []);
  const onGatesChange = useCallback((value: string[]) => setExpanded((c) => ({ ...c, gate: value })), []);
  const onTriggersChange = useCallback(
    (value: string[]) => setExpanded((c) => ({ ...c, trigger: value })),
    [],
  );
  // The part a link asked for, until it is on screen. `followed` counts links, so following the same one twice
  // still runs the effect that brings it into view.
  const pending = useRef<StoryTarget | null>(null);
  const [followed, setFollowed] = useState(0);

  // Each game update hands over new objects, so the lists below take these, which keep their identity until their
  // content changes.
  const ctx = useSame(data.ctx);
  const questStates = useSame(data.state?.quests ?? NO_QUESTS);
  const flagValues = useSame(data.state?.flags ?? NO_FLAGS);
  const flagRounds = useSame(data.state?.flag_rounds ?? NO_FLAG_ROUNDS);
  const fired = useSame(data.state?.fired_triggers ?? NO_FIRED);
  const members = useSame(data.state?.party.members ?? NO_MEMBERS);
  const doors = useSame(data.record?.doors ?? NO_DOORS);

  const gates = useMemo(() => adventureGates(adventure), [adventure]);
  const keys = useSame(useMemo(() => knownFlagKeys(flagValues, adventure), [flagValues, adventure]));
  const flags = useMemo(() => flagCatalog(adventure, gates, keys), [adventure, gates, keys]);
  const matches = useSearch(adventure, flags, gates, ctx);

  const shownQuests = useSameItems(
    useMemo(
      () => adventure.quests.filter((q) => matches({ kind: 'quest', id: q.id }, words)),
      [adventure, matches, words],
    ),
  );
  const shownFlags = useSameItems(
    useMemo(() => flags.filter((f) => matches({ kind: 'flag', id: f.key }, words)), [flags, matches, words]),
  );
  const shownGates = useSameItems(
    useMemo(() => gates.filter((g) => matches({ kind: 'gate', id: g.id }, words)), [gates, matches, words]),
  );
  const shownTriggers = useSameItems(
    useMemo(
      () => adventure.triggers.filter((t) => matches({ kind: 'trigger', id: t.id }, words)),
      [adventure, matches, words],
    ),
  );
  const sectionOpen = (kind: Kind, matched: number): boolean =>
    searching ? (searchChoices[kind] ?? (open[kind] || matched > 0)) : open[kind];

  const anchor = useCallback((target: StoryTarget) => `${prefix}-${target.kind}-${target.id}`, [prefix]);
  const focusHeader = useCallback(
    (target: StoryTarget) => {
      document.getElementById(anchor(target))?.closest('button')?.focus();
    },
    [anchor],
  );
  const go = useCallback(
    (target: StoryTarget) => {
      if (!matches(target, queryWords(query))) setQuery('');
      setOpen(target.kind, true);
      setDuringSearch((current) => ({
        ...current,
        open: { ...current.open, [target.kind]: true },
      }));
      setExpanded((current) =>
        current[target.kind].includes(target.id)
          ? current
          : { ...current, [target.kind]: [...current[target.kind], target.id] },
      );
      pending.current = target;
      setFollowed((n) => n + 1);
    },
    [matches, query, setOpen],
  );

  // Once the target is on screen, move focus to its header, and bring the header to the top when what is opening
  // has stopped moving.
  const storyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const target = pending.current;
    if (target === null) return;
    const title = document.getElementById(anchor(target));
    const button = title?.closest('button');
    if (!button) return;
    button.focus({ preventScroll: true });
    scrollWhenSettled(storyRef.current, button.parentElement ?? button);
    pending.current = null;
  }, [followed, anchor, deferred, expanded, open, duringSearch]);

  // A new search starts its results at the top of the tab, so a match is on screen without scrolling.
  const searched = useRef(deferred);
  useEffect(() => {
    if (searched.current === deferred) return;
    searched.current = deferred;
    scrollToTop(storyRef.current);
  }, [deferred]);

  const links = useMemo(() => ({ go, anchor, focusHeader }), [go, anchor, focusHeader]);

  return (
    <DataContext.Provider value={data}>
      <LinksContext.Provider value={links}>
        <div ref={storyRef} className={styles.story}>
          <div className={styles.storySearch}>
            <SearchInput
              value={query}
              onValueChange={setQuery}
              placeholder="Search names, flags, and text"
              aria-label="Search quests, flags, gates, and triggers"
            />
          </div>
          <Panel
            title="Quests"
            meta={countMeta(shownQuests.length, adventure.quests.length, searching)}
            collapsible
            headingLevel={3}
            open={sectionOpen('quest', shownQuests.length)}
            onOpenChange={(value) => setSectionOpen('quest', value)}
          >
            <Quests
              adventure={adventure}
              states={questStates}
              ctx={ctx}
              sheets={members}
              shown={shownQuests}
              expanded={expanded.quest}
              onExpandedChange={onQuestsChange}
            />
          </Panel>
          <Panel
            title="Flags"
            meta={countMeta(shownFlags.length, flags.length, searching)}
            collapsible
            headingLevel={3}
            open={sectionOpen('flag', shownFlags.length)}
            onOpenChange={(value) => setSectionOpen('flag', value)}
          >
            <Flags
              adventure={adventure}
              entries={flags}
              shown={shownFlags}
              flags={flagValues}
              flagRounds={flagRounds}
              clockRounds={data.state?.clock_rounds ?? 0}
              expanded={expanded.flag}
              onExpandedChange={onFlagsChange}
            />
          </Panel>
          <Panel
            title="Gates"
            meta={countMeta(shownGates.length, gates.length, searching)}
            collapsible
            headingLevel={3}
            open={sectionOpen('gate', shownGates.length)}
            onOpenChange={(value) => setSectionOpen('gate', value)}
          >
            <Gates
              adventure={adventure}
              gates={gates}
              shown={shownGates}
              doors={doors}
              flags={flagValues}
              ctx={ctx}
              expanded={expanded.gate}
              onExpandedChange={onGatesChange}
            />
          </Panel>
          <Panel
            title="Triggers"
            meta={countMeta(shownTriggers.length, adventure.triggers.length, searching)}
            collapsible
            headingLevel={3}
            open={sectionOpen('trigger', shownTriggers.length)}
            onOpenChange={(value) => setSectionOpen('trigger', value)}
          >
            <Triggers
              adventure={adventure}
              shown={shownTriggers}
              fired={fired}
              ctx={ctx}
              expanded={expanded.trigger}
              onExpandedChange={onTriggersChange}
            />
          </Panel>
        </div>
      </LinksContext.Provider>
    </DataContext.Provider>
  );
}

const NO_CHOICES: Partial<Record<Kind, boolean>> = {};

/** Quests, flags, gates, and triggers. */
export function StoryState({ data }: { data: RefereeData }) {
  const adventure = data.adventure;
  if (!data.state) return null;
  if (!adventure) {
    if (data.adventureError)
      return (
        <EmptyState
          icon="warning"
          size="compact"
          title="Couldn't load adventure"
          description={data.adventureError.detail}
        />
      );
    return <Skeleton lines={6} />;
  }
  return <StoryBody data={data} adventure={adventure} />;
}
