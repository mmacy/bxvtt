import { memberName } from '@bxvtt/shared/text';
import {
  formatShortcut,
  useAction,
  type ActionDefinition,
  useCanResolveRound,
  useCompany,
  useDeclarations,
  useEncounter,
  useNoReferee,
  useParty,
  useSendDeclaration,
  useShownMode,
  useTableSettings,
  useTextContext,
} from '@/app';
import type { ReactNode } from 'react';
import { ActionBarDivider, ActionBarItem, Button } from '@/ui';
import {
  battleOnly,
  offerIcon,
  quickTooltip,
  declareAllTooltip,
  readyOffers,
  useBattleQuickActions,
  useDeclareAll,
} from './BattleBoard';
import { EncounterItems } from './EncounterItems';
import { engageReason, fleeReasons, sharedFleeReason } from './EncounterPanel';
import { blockedNote, blockedReason, blockingMembers, ROUND_REFUSED_REASON } from './model';
import { whoTakeOrders, useCombatPeople } from './people';
import { useBoardOpen } from './phoneView';
import { useCombatUi } from './state';
import { NO_SPEAKER, useEncounterCommands } from './useEncounterCommands';
import styles from './combat.module.css';
import { useBattleShortcut } from './useBattleShortcut';
import { useRoundWaitLine, useWaitingFor, waitingSentence } from './waiting';

/**
 * The action bar in `encounter` and `battle` modes: the few primary actions, each with a shortcut. While the last
 * round of a battle that has ended, or moved to the grid, plays back, the screen still shows the battle, and the bar offers only
 * **Skip playback**.
 */
export function CombatActions() {
  const mode = useShownMode();
  const encounter = useEncounter();
  if (mode === 'battle' && battleOnly(encounter) === null) return <EndedBattleActions />;
  return mode === 'battle' ? <BattleActions /> : <EncounterActions />;
}

/** The bar while the last round of a battle that has ended plays back: only Skip playback, and no other shortcut. */
function EndedBattleActions() {
  const playing = useCombatUi((s) => s.playing);
  const skip = useCombatUi((s) => s.skip);
  const onBoard = useBoardOpen();
  const noReferee = useNoReferee();
  if (!playing || !skip || (noReferee && onBoard)) return null;
  return <ActionButton label="Skip playback" keys="escape" icon="skip-forward" onClick={skip} />;
}

function ActionButton({
  label,
  keys,
  onClick,
  disabled,
  reason,
  icon,
  primary,
  loading,
  tooltip,
  keepLabel,
  shortLabel,
  briefLabel,
}: {
  label: string;
  /** Whether the bar hides this label only after every other one, for an action whose icon doesn't say it. */
  keepLabel?: boolean;
  /** What the button shows in place of its label when the bar runs out of room. */
  shortLabel?: string;
  /** What the button shows in place of its label while that leaves room for every other button. */
  briefLabel?: string;
  /** What the action does, for the tooltip, when the label doesn't say it all. */
  tooltip?: ReactNode;
  keys: string;
  onClick: () => void;
  disabled?: boolean;
  /** Why the action is unavailable while `disabled`, or `null` while a request is on its way. */
  reason?: string | null;
  icon: Parameters<typeof Button>[0]['icon'];
  primary?: boolean;
  loading?: boolean;
}) {
  return (
    <ActionBarItem keepLabel={keepLabel} shortLabel={shortLabel} briefLabel={briefLabel}>
      <Button
        size="sm"
        variant={primary ? 'secondary' : 'ghost'}
        icon={icon}
        disabled={disabled}
        disabledReason={reason}
        loading={loading}
        tooltip={tooltip}
        shortcut={formatShortcut(keys)}
        aria-keyshortcuts={keys}
        onClick={onClick}
      >
        {label}
      </Button>
    </ActionBarItem>
  );
}

/**
 * Why the battle's "Resolve round" is unavailable, or `null` when it is available or waits for a request.
 *
 * @param facts.canResolve - Whether the user may resolve the round once everyone has declared.
 * @param facts.canResolveEarly - Whether the user may resolve it sooner, which only a referee may.
 * @param facts.auto - Whether the table resolves each round by itself once everyone has declared.
 * @param facts.waiting - The characters who haven't declared yet.
 * @param facts.refused - The names of the characters whose actions won't work, from {@link blockingMembers}.
 */
export function resolveRoundReason(facts: {
  canResolve: { allowed: boolean; reason: string | null };
  canResolveEarly: { allowed: boolean; reason: string | null };
  auto: boolean;
  waiting: readonly string[];
  refused?: readonly string[];
  /** Whether bxapi refused the round as a whole and no action has changed since. */
  roundRefused?: boolean;
}): string | null {
  const { canResolve, canResolveEarly, auto, waiting, refused = [], roundRefused = false } = facts;
  if (!canResolve.allowed) return canResolve.reason;
  if (refused.length > 0) return blockedReason(refused);
  if (roundRefused) return ROUND_REFUSED_REASON;
  if (waiting.length === 0) return null;
  if (!auto && !canResolveEarly.allowed) return canResolveEarly.reason;
  return 'Not everyone has declared.';
}

/** Register the same encounter choice in the shortcut list and the command palette. */
function EncounterKey({ shortcut, ...choice }: ActionDefinition & { shortcut: string }) {
  const definition = { ...choice, group: 'Encounter' };
  useBattleShortcut({ ...definition, keys: shortcut, onPage: true, enabled: !choice.disabled });
  useAction({ ...definition, shortcut });
  return null;
}

/**
 * The item actions of an encounter, and the keys of the party's choices, which are buttons in the encounter panel. A key
 * whose choice has a list opens the list, which is on the card over the map while the page column is folded.
 */
function EncounterActions() {
  const commands = useEncounterCommands();
  const encounter = useEncounter();
  const party = useParty();
  const ctx = useTextContext();
  // While this person's flight is on its way, or a chase plays for the first time, nothing for the next round shows.
  const chasePlays = useCombatUi((s) => s.fresh || s.flight);
  const allowed = (type: string) =>
    !chasePlays && commands.legal(type) && commands.can(type).allowed && !commands.pending;
  // `canSendCommand` explains a command that isn't legal now too, from the command catalog. While a command is on
  // its way, the buttons wait without a reason.
  const reason = (type: string) => commands.can(type).reason;
  const requestTalkMenu = useCombatUi((s) => s.requestTalkMenu);
  const fleeing = encounter ? fleeReasons(encounter, ctx) : null;
  const fleeReason = reason('evade') ?? (fleeing && sharedFleeReason(fleeing));
  const requestFleeMenu = useCombatUi((s) => s.requestFleeMenu);
  const fightReason = reason('engage_battle') ?? (encounter ? engageReason(encounter, ctx) : null);
  const talkReason = reason('parley') ?? (commands.speakers.length === 0 ? NO_SPEAKER : null);
  if (encounter === null || chasePlays) return null;
  return (
    <>
      {!commands.pursuit && (
        <>
          <EncounterKey
            id="combat.talk"
            label="Talk"
            icon="message"
            shortcut="t"
            run={requestTalkMenu}
            disabled={!allowed('parley') || talkReason !== null}
            disabledReason={talkReason}
          />
          <EncounterKey
            id="combat.flee"
            label="Flee"
            icon="footprints"
            shortcut="shift+f"
            run={requestFleeMenu}
            disabled={!allowed('evade') || fleeReason !== null}
            disabledReason={fleeReason}
          />
        </>
      )}
      <EncounterKey
        id="combat.fight"
        label="Fight"
        icon="battle"
        shortcut="f"
        run={commands.fight}
        disabled={!allowed('engage_battle') || fightReason !== null}
        disabledReason={fightReason}
      />
      <EncounterKey
        id="combat.wait"
        label={commands.pursuit ? 'Keep running' : 'Wait'}
        icon="hourglass"
        shortcut="w"
        run={commands.wait}
        disabled={!allowed('wait')}
        disabledReason={reason('wait')}
      />
      <EncounterItems encounter={encounter} party={whoTakeOrders(party)} commands={commands} ctx={ctx} />
    </>
  );
}

function BattleActions() {
  const encounter = useEncounter();
  const company = useCompany();
  const declarations = useDeclarations();
  const ctx = useTextContext();
  const people = useCombatPeople();
  const settings = useTableSettings();
  const canResolve = useCanResolveRound();
  const canResolveEarly = useCanResolveRound({ early: true });
  const { declare, resolve, pending } = useSendDeclaration();
  const playing = useCombatUi((s) => s.playing);
  // While a round plays for the first time, nothing for the next round shows, so nothing runs ahead of it (N-2).
  const fresh = useCombatUi((s) => s.fresh);
  const skip = useCombatUi((s) => s.skip);
  const setComposing = useCombatUi((s) => s.setComposing);
  // While a member's choices are open, the bar steps aside, so A never declares something other than what the
  // player is looking at.
  const composing = useCombatUi((s) => s.composing);
  const setCollapsed = useCombatUi((s) => s.setCollapsed);
  const declarers = declarations?.declarers ?? encounter?.declarers ?? [];
  const declared = declarations?.declared ?? [];
  const mine = declarers.filter((id) => people.isMine(id));
  const next = mine.find((id) => !declared.includes(id)) ?? null;
  const nextMember = company.find((person) => person.id === next) ?? null;
  // While a round plays back, the bar offers nothing to declare yet. It shares the board's answer for the round.
  const quicks = useBattleQuickActions(true);
  const quick = nextMember && !playing ? (quicks.actions?.[nextMember.id] ?? null) : null;
  const all = useDeclareAll();
  const offers = readyOffers(
    quicks,
    mine.filter((id) => !declared.includes(id)),
  );
  const everyone = declarers.length > 0 && declarers.every((id) => declared.includes(id));
  const waiting = declarers.filter((id) => !declared.includes(id));
  const waitingFor = useWaitingFor(waiting, people);
  const noReferee = useNoReferee();
  const waitLine = useRoundWaitLine(waiting, people);
  const boardOpen = useBoardOpen();
  // With no referee, the open board has every control of the round, and the bar keeps only their keys. The strip on the
  // board has Skip at every width, but a phone's map covers it.
  const onBoard = noReferee && boardOpen;
  // After the server failed to resolve the round, it waits for someone to, as at a table that resolves by hand.
  const failed = declarations?.resolve_failed != null;
  const auto = (settings?.auto_resolve ?? true) && !failed;
  const resolveLabel = failed && !noReferee ? 'Resolve now' : 'Resolve round';
  const showResolve = canResolve.allowed && !auto;
  const refused = blockingMembers(declarations?.refusals ?? [], declarers).map((id) => memberName(id, ctx));
  const roundRefused = (declarations?.refusals ?? []).some((refusal) => refusal.member_id === null);
  const resolveReason = resolveRoundReason({
    canResolve,
    canResolveEarly,
    auto,
    waiting,
    refused,
    roundRefused,
  });

  // The bar offers the same choice as the member's row: it declares it, or opens the Cast tab. With no offer, it
  // opens the member's choices.
  const attack = () => {
    if (!next || playing) return;
    if (!quick) {
      openComposer(next);
      return;
    }
    // While bxapi's answer for the current state is out, the button shows the previous choice and waits.
    if (quicks.pending || quick.refused) return;
    if (quick.body) void declare(next, quick.body);
    else openComposer(next);
  };
  const declareAll = () => {
    if (fresh || quicks.pending) return;
    if (offers.length > 1) void all.declareAll(offers);
    // With no actions to declare together, as in round 1, the key starts with the next member, as A does.
    else if (composing === null) attack();
  };
  // The round can't resolve while a declared action won't work, so the bar's button and the command palette's
  // action are unavailable then, with the reason, like the board's button.
  const resolvable = showResolve && everyone && refused.length === 0 && !roundRefused;
  const resolveRound = () => {
    if (resolvable) void resolve();
  };
  const group = 'Battle';
  useBattleShortcut({
    id: 'combat.quick',
    keys: 'a',
    label: "Declare or choose your next character's action",
    group,
    enabled: composing === null,
    run: attack,
  });
  useBattleShortcut({
    id: 'combat.all',
    keys: 'shift+a',
    label: 'Declare all',
    group,
    run: declareAll,
  });
  useBattleShortcut({
    id: 'combat.resolve',
    keys: 'mod+enter',
    label: resolveLabel,
    group,
    enabled: showResolve,
    run: resolveRound,
  });
  const openComposer = (id: string) => {
    setCollapsed(false);
    setComposing(id);
  };
  useAction({
    id: 'combat.resolve',
    label: resolveLabel,
    group,
    icon: 'play',
    shortcut: 'mod+enter',
    run: resolveRound,
    disabled: !resolvable,
    disabledReason: resolveReason,
  });

  // With automatic resolution, a round that everyone has declared for plays, so there is nothing to say.
  const barNote = noReferee
    ? (blockedNote(refused) ?? waitLine)
    : (waitingSentence(waitingFor) ??
      blockedNote(refused) ??
      (auto ? null : 'The caller or the referee resolves the round.'));

  return (
    <>
      {mine.slice(0, 9).map((id, index) => (
        <MemberKey
          key={id}
          slot={index + 1}
          memberId={id}
          name={company.find((person) => person.id === id)?.name ?? ''}
          onOpen={openComposer}
        />
      ))}
      {!onBoard && composing === null && nextMember && quick && (
        <ActionButton
          label={
            quick.body
              ? `Declare for ${nextMember.name}: ${quick.label}`
              : `${nextMember.name}: ${quick.label}`
          }
          briefLabel={quick.label}
          keys="a"
          icon={offerIcon(quick)}
          onClick={attack}
          loading={pending || quicks.pending}
          disabled={Boolean(quick.refused)}
          reason={quick.refused ?? null}
          tooltip={quickTooltip(quick, nextMember.name)}
        />
      )}
      {!onBoard && composing === null && nextMember && !quick && !playing && (
        <ActionButton
          label={`Actions for ${nextMember.name}`}
          shortLabel="Actions"
          keys="a"
          icon="chevron-down"
          onClick={attack}
        />
      )}
      {!onBoard && offers.length > 1 && !fresh && (
        <ActionButton
          label={`Declare all ${offers.length}`}
          keepLabel
          keys="shift+a"
          icon="check"
          onClick={declareAll}
          loading={all.busy || quicks.pending}
          tooltip={declareAllTooltip(offers, ctx)}
        />
      )}
      {!onBoard && playing && skip && (
        <ActionButton label="Skip playback" keys="escape" icon="skip-forward" onClick={skip} />
      )}
      {!onBoard && showResolve && (
        <>
          <ActionBarDivider />
          <ActionButton
            label={resolveLabel}
            keys="mod+enter"
            icon="play"
            primary
            onClick={resolveRound}
            disabled={!resolvable || pending}
            reason={resolveReason}
          />
        </>
      )}
      {/* The open board's footer says the same. */}
      {!showResolve && !boardOpen && next === null && declarers.length > 0 && barNote !== null && (
        <span className={styles.barNote}>{barNote}</span>
      )}
    </>
  );
}

/** Registers a number key that opens one of the user's members' composer. Renders nothing. */
function MemberKey({
  slot,
  memberId,
  name,
  onOpen,
}: {
  slot: number;
  memberId: string;
  name: string;
  onOpen: (memberId: string) => void;
}) {
  useBattleShortcut({
    id: `combat.member.${slot}`,
    keys: String(slot),
    label: `Choose ${name}'s action`,
    group: 'Battle',
    run: () => onOpen(memberId),
  });
  return null;
}
