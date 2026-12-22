/**
 * What the referee can run by hand after placing the party in an area. A placement that brings the party in from
 * somewhere else fires the area's triggers and moves its quests, as walking in does. The keyed monsters and the room's
 * trap wait for the party's first step inside. A placement within the same area runs nothing. Each follow-up sends the
 * commands the adventure wrote.
 */
import type { TextContext } from '@bxvtt/shared/text';
import { useRef, useState, type RefObject } from 'react';
import type { GameCommand } from '@/app';
import { Button, ConfirmDialog } from '@/ui';
import {
  findLevel,
  areaRef,
  partyAreaRef,
  type Adventure,
  type AreaSpec,
  type CharacterSheet,
  type KeyedEncounter,
  type QuestSpec,
  type TriggerClause,
  type TriggerSpec,
} from '../model/adventure';
import { areaInSentence, encounterText, patternText } from '../model/describe';
import { PACK_COMMANDS, useRefereeMembers, type RefereeMember } from '../members';
import { carriedItems } from '../pickers';
import { CommandOutcome, useRefereeCommand } from '../RefereeCommand';
import { useCommandReason } from '../useCommandReason';
import type { RefereeData } from '../useReferee';
import styles from './sections.module.css';

/** How far away the keyed monsters appear when the referee spawns them. */
const SPAWN_FEET = 20;

/** The spawn commands for an area's keyed monsters, one per group, as the key writes them. */
export function keyedSpawns(encounter: KeyedEncounter): GameCommand[] {
  return encounter.monsters.map((m) => {
    const command: GameCommand = {
      command_type: 'spawn_monsters',
      template_id: m.template_id,
      distance_feet: SPAWN_FEET,
    };
    if (m.count_fixed !== null && m.count_fixed !== undefined) command.count_fixed = m.count_fixed;
    else if (m.count_dice) command.count_dice = m.count_dice;
    else command.count_fixed = 1;
    return command;
  });
}

/** What the selectors read of each member, in marching order. */
type Party = readonly Pick<RefereeMember, 'id' | 'current_hp' | 'packHidden' | 'checksLoyalty'>[];

/**
 * The member a `@carrier` removal names, as the interpreter picks one: the first living member in marching order
 * who carries the removal's `quantity` of the item, counting the pack and what is equipped.
 *
 * @param command - The authored `remove_item`, with its `item_id` and its `quantity` (1 when unset).
 * @param standing - The living members, in marching order.
 * @param sheets - The referee state's full sheets, which list what each member carries.
 * @param ctx - The text context, which `carriedItems` names items with.
 * @returns The member's ID, or `null` when no living member carries enough.
 */
export function carrierOf(
  command: Readonly<Record<string, unknown>>,
  standing: Party,
  sheets: readonly CharacterSheet[],
  ctx: TextContext,
): string | null {
  const itemId = command.item_id;
  const quantity = typeof command.quantity === 'number' ? command.quantity : 1;
  const carrier = standing.find((member) =>
    carriedItems(
      sheets.find((sheet) => sheet.id === member.id),
      ctx,
    ).some((item) => item.id === itemId && item.quantity >= quantity),
  );
  return carrier?.id ?? null;
}

/**
 * The living members whom `@party` and `@first` stand for. As the interpreter does, a command about goods passes by a
 * companion the referee runs, because the players don't see that pack.
 */
export function livingFor<M extends Party[number]>(commandType: string, party: readonly M[]): M[] {
  const hidden = PACK_COMMANDS.has(commandType);
  return party.filter((member) => member.current_hp > 0 && !(hidden && member.packHidden));
}

/**
 * An adventure's command made into the commands that bxapi's interpreter would run. A selector (`@party`, `@first`,
 * `@carrier`, or `@retainers`) becomes a command for each member it stands for. During an encounter, a companion who
 * joins or leaves does so when it ends.
 */
export function forMembers(
  command: Record<string, unknown> & { command_type: string },
  party: Party,
  sheets: readonly CharacterSheet[],
  ctx: TextContext,
  inEncounter = false,
): GameCommand[] {
  if (command.command_type === 'check_loyalty' && command.member_id === '@retainers')
    return party.filter((m) => m.checksLoyalty).map((m) => ({ ...command, member_id: m.id }));
  if (inEncounter && (command.command_type === 'join_party' || command.command_type === 'leave_party'))
    return [{ command_type: 'hold_until_encounter_ends', command }];
  const selector = command.character_id;
  const standing = livingFor(command.command_type, party);
  if (selector === '@party') return standing.map((m) => ({ ...command, character_id: m.id }));
  if (selector === '@first') return standing[0] ? [{ ...command, character_id: standing[0].id }] : [];
  if (selector === '@carrier') {
    const carrier = carrierOf(
      command,
      party.filter((m) => m.current_hp > 0),
      sheets,
      ctx,
    );
    return carrier !== null ? [{ ...command, character_id: carrier }] : [];
  }
  return [command];
}

/** The commands that firing a trigger by hand sends: what it does, its journal line, and the record that it fired. */
export function triggerCommands(
  trigger: TriggerSpec,
  party: Party,
  sheets: readonly CharacterSheet[],
  ctx: TextContext,
  inEncounter = false,
): GameCommand[] {
  const source = `trigger:${trigger.id}`;
  // A trigger that spawns monsters opens an encounter, which what comes after it then happens in.
  const spawns = trigger.consequences.findIndex((c) => c.command_type === 'spawn_monsters');
  const commands: GameCommand[] = trigger.consequences.flatMap((c, index) =>
    forMembers(
      { ...(c as unknown as Record<string, unknown> & { command_type: string }), source },
      party,
      sheets,
      ctx,
      inEncounter || (spawns !== -1 && index > spawns),
    ),
  );
  // The speaker and the name travel as they do when the game fires the trigger: the players read the speaker with
  // the journal line, and the referee's record titles the firing by the name.
  const speaker = trigger.narrative?.speaker;
  const journal = trigger.narrative?.journal;
  if (journal) {
    const entry: GameCommand = { command_type: 'add_journal_entry', text: journal, source };
    if (speaker) entry.speaker = speaker;
    commands.push(entry);
  }
  const fired: GameCommand = { command_type: 'mark_trigger_fired', trigger_id: trigger.id };
  if (trigger.narrative?.fired) fired.narrative = trigger.narrative.fired;
  if (speaker) fired.speaker = speaker;
  if (trigger.name) fired.name = trigger.name;
  commands.push(fired);
  return commands;
}

/** The area whose monsters **Clear room** sends away. */
export interface ClearRoomTarget {
  dungeonId: string;
  levelNumber: number;
  area: AreaSpec;
}

/**
 * The buttons for an area's keyed monsters: **Spawn**, which brings them in, and **Clear room**, which sends them
 * away for good and marks the area resolved. Clearing asks first, because no command brings the monsters back.
 */
export function SpawnKeyedButton({
  encounter,
  adventure,
  spawn = true,
  clearRoom,
  resolved = false,
}: {
  encounter: KeyedEncounter;
  adventure: Adventure;
  /** Whether to offer **Spawn**. It is off while an encounter is open, which a spawn would join. */
  spawn?: boolean;
  /** Offers **Clear room** for this area. */
  clearRoom?: ClearRoomTarget;
  /**
   * Whether the area is resolved. The buttons go, and what the last command said stays, so the referee reads the
   * line for the clearing that resolved the area.
   */
  resolved?: boolean;
}) {
  const { available, reason } = useCommandReason('spawn_monsters');
  const clearing = useCommandReason('resolve_area');
  const spawned = useRefereeCommand();
  const cleared = useRefereeCommand();
  const [asking, setAsking] = useState(false);
  if (resolved && spawned.outcome === null && cleared.outcome === null) return null;
  return (
    <div className={styles.followUp}>
      {spawn && !resolved && (
        <Button
          size="sm"
          variant="secondary"
          icon="skull"
          disabled={spawned.busy || !available}
          disabledReason={reason}
          onClick={() => void spawned.runAll(keyedSpawns(encounter))}
        >
          Spawn {encounterText(encounter, adventure)}
        </Button>
      )}
      {clearRoom && !resolved && (
        <>
          <Button
            size="sm"
            variant="secondary"
            loading={cleared.busy}
            disabled={!clearing.available}
            disabledReason={clearing.reason}
            onClick={() => setAsking(true)}
          >
            Clear room
          </Button>
          <ConfirmDialog
            open={asking}
            onOpenChange={setAsking}
            title={`Clear ${areaInSentence(clearRoom.area.name)} of monsters?`}
            description="The monsters leave for good, and the party won't meet them here."
            confirmLabel="Clear room"
            tone="danger"
            onConfirm={async () => {
              await cleared.run({
                command_type: 'resolve_area',
                dungeon_id: clearRoom.dungeonId,
                level_number: clearRoom.levelNumber,
                area_id: clearRoom.area.id,
              });
            }}
          />
        </>
      )}
      {spawn && !resolved && (
        <span className={styles.secondary}>
          {available
            ? `Up to ${SPAWN_FEET} feet away. The room keeps its own monsters until you clear it.`
            : reason}
        </span>
      )}
      <CommandOutcome outcome={spawned.outcome} onDismiss={spawned.clear} />
      <CommandOutcome outcome={cleared.outcome} onDismiss={cleared.clear} />
    </div>
  );
}

/**
 * A button that fires a trigger by hand: it sends what the trigger does and records that it fired. As in the game, a
 * part that bxapi refuses doesn't stop the rest.
 */
export function RunTriggerButton({ trigger, data }: { trigger: TriggerSpec; data: RefereeData }) {
  const party = useRefereeMembers();
  const { runAll, busy, outcome, clear } = useRefereeCommand();
  const fired = data.state?.fired_triggers.includes(trigger.id) ?? false;
  // What the trigger did, and what bxapi refused, stays once the button has gone.
  if (fired && !trigger.repeatable) return <CommandOutcome outcome={outcome} onDismiss={clear} />;
  return (
    <div className={styles.followUp}>
      <Button
        size="sm"
        variant="secondary"
        icon="flag"
        loading={busy}
        onClick={() =>
          void runAll(
            triggerCommands(
              trigger,
              party,
              data.state?.party.members ?? [],
              data.ctx,
              data.state?.encounter != null,
            ),
            { pastRefusals: true },
          )
        }
      >
        Fire trigger
      </Button>
      <span className={styles.secondary}>Applies what the trigger does and marks it fired.</span>
      <CommandOutcome outcome={outcome} onDismiss={clear} />
    </div>
  );
}

function entersArea(
  clause: TriggerClause | null | undefined,
  dungeonId: string,
  levelNumber: number,
  areaId: string,
) {
  const p = clause?.pattern;
  return (
    p?.pattern_type === 'area_entered' &&
    p.dungeon_id === dungeonId &&
    p.level_number === levelNumber &&
    p.area_id === areaId &&
    (clause?.conditions ?? []).length === 0
  );
}

/** Asks before a quest fails, because nothing brings a failed quest back. */
export function FailQuestDialog({
  quest,
  open,
  onOpenChange,
  onConfirm,
  returnFocus,
}: {
  quest: QuestSpec;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void>;
  /** Takes focus once the quest has failed and the button that asked has gone. */
  returnFocus: RefObject<HTMLElement | null>;
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Fail “${quest.name}”?`}
      description={`The party can't complete it after this, and it pays nothing.${
        quest.concludes_adventure ? ' The adventure goes on.' : ''
      }`}
      confirmLabel="Fail quest"
      tone="danger"
      onConfirm={onConfirm}
      returnFocus={returnFocus}
    />
  );
}

/** The step that fails a quest whose author has it fail when the party enters the area. */
function FailQuestStep({
  quest,
  returnFocus,
}: {
  quest: QuestSpec;
  returnFocus: RefObject<HTMLElement | null>;
}) {
  const { run, busy, outcome, clear } = useRefereeCommand();
  const [asking, setAsking] = useState(false);
  return (
    <div className={styles.followUp}>
      <Button size="sm" variant="secondary" icon="flag" disabled={busy} onClick={() => setAsking(true)}>
        {`Fail “${quest.name}”`}
      </Button>
      <FailQuestDialog
        quest={quest}
        open={asking}
        onOpenChange={setAsking}
        returnFocus={returnFocus}
        onConfirm={async () => {
          await run({ command_type: 'fail_quest', quest_id: quest.id });
        }}
      />
      <CommandOutcome outcome={outcome} onDismiss={clear} />
    </div>
  );
}

/** One quest step that entering the area would take. */
function QuestStep({ command, label }: { command: GameCommand; label: string }) {
  const { run, busy, outcome, clear } = useRefereeCommand();
  return (
    <div className={styles.followUp}>
      <Button size="sm" variant="secondary" icon="flag" disabled={busy} onClick={() => void run(command)}>
        {label}
      </Button>
      <CommandOutcome outcome={outcome} onDismiss={clear} />
    </div>
  );
}

/**
 * The follow-ups for an area the party was placed in. When the party came from outside the area, its triggers and quests
 * have already run, so only the monsters are left to offer, until the party meets them or leaves. When the party was
 * already in the area, nothing ran, and everything is on offer.
 */
export function ArrivalFollowUps({
  data,
  dungeonId,
  levelNumber,
  area,
  wasInside,
}: {
  data: RefereeData;
  dungeonId: string;
  levelNumber: number;
  area: AreaSpec;
  /** Whether the party was already in the area when the referee placed it there. */
  wasInside: boolean;
}) {
  const adventure = data.adventure;
  const record = data.record;
  const group = useRef<HTMLDivElement>(null);
  if (!adventure || !record) return null;
  const level = findLevel(adventure, dungeonId, levelNumber);
  if (!level) return null;
  const encounter = area.encounter;
  const ref = areaRef(dungeonId, levelNumber, area.id);
  const hasMonsters = encounter !== null && encounter !== undefined && !record.resolvedEncounters.has(ref);
  if (!wasInside) {
    const met = data.state?.dungeon_state.entry_checked_area === ref;
    if (!hasMonsters || met || partyAreaRef(adventure, data.state) !== ref) return null;
    return (
      <div className={styles.arrival} role="group" aria-label="Arrival actions">
        <p className={styles.prose}>
          The party is in {areaInSentence(area.name)}. Its monsters appear when the party moves inside the
          room, or when you spawn them.
        </p>
        <SpawnKeyedButton encounter={encounter} adventure={adventure} />
      </div>
    );
  }
  const triggers = adventure.triggers.filter(
    (t) =>
      t.when.pattern_type === 'area_entered' &&
      t.when.area_id === area.id &&
      t.when.level_number === levelNumber &&
      t.when.dungeon_id === dungeonId,
  );
  const quests = data.state?.quests ?? {};
  const steps: Array<
    { key: string; command: GameCommand; label: string } | { key: string; fails: QuestSpec }
  > = [];
  for (const quest of adventure.quests) {
    const state = quests[quest.id];
    const status = state?.status ?? 'inactive';
    if (status === 'inactive' && entersArea(quest.activation, dungeonId, levelNumber, area.id)) {
      steps.push({
        key: `a:${quest.id}`,
        command: { command_type: 'activate_quest', quest_id: quest.id },
        label: `Start “${quest.name}”`,
      });
    }
    if (status !== 'active') continue;
    for (const objective of quest.objectives) {
      const o = state?.objectives[objective.id];
      if (!o?.revealed && entersArea(objective.reveal_when, dungeonId, levelNumber, area.id)) {
        steps.push({
          key: `r:${objective.id}`,
          command: { command_type: 'reveal_objective', quest_id: quest.id, objective_id: objective.id },
          label: `Reveal “${objective.name}”`,
        });
      }
      if (!o?.complete && entersArea(objective.when, dungeonId, levelNumber, area.id)) {
        steps.push({
          key: `c:${objective.id}`,
          command: { command_type: 'complete_objective', quest_id: quest.id, objective_id: objective.id },
          label: `Complete “${objective.name}”`,
        });
      }
    }
    if (entersArea(quest.failure, dungeonId, levelNumber, area.id))
      steps.push({ key: `f:${quest.id}`, fails: quest });
  }
  const nothing = !hasMonsters && triggers.length === 0 && steps.length === 0;
  return (
    <div ref={group} tabIndex={-1} className={styles.arrival} role="group" aria-label="Arrival actions">
      <p className={styles.prose}>
        The party was already in {areaInSentence(area.name)}, so nothing happened on arrival.
        {!nothing && ' Run any of these now:'}
      </p>
      {hasMonsters && <SpawnKeyedButton encounter={encounter} adventure={adventure} />}
      {triggers.map((t) => (
        <div key={t.id} className={styles.followUpGroup}>
          <span className={styles.secondary}>
            {t.narrative?.fired ?? patternText(t.when, data.ctx, adventure)}
          </span>
          <RunTriggerButton trigger={t} data={data} />
        </div>
      ))}
      {steps.map((step) =>
        'fails' in step ? (
          <FailQuestStep key={step.key} quest={step.fails} returnFocus={group} />
        ) : (
          <QuestStep key={step.key} command={step.command} label={step.label} />
        ),
      )}
    </div>
  );
}
