/** Leaving town: the dialog that says who isn't ready, prepares spells, and sends the party on its way. */
import { describeRejectionsText, nameInSentence } from '@bxvtt/shared/text';
import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  canSendCommand,
  useHungerRule,
  useParty,
  usePermissionContext,
  usePlayerView,
  useSendCommand,
  useTableStoreApi,
  useTextContext,
} from '@/app';
import { Banner, Button, Checkbox, Dialog, RadioGroup } from '@/ui';
import { gaps, readinessChecklist } from './checklist';
import { hasSpellAdvice, spellsForChecklist, useSpellAdvice, useSpellPlans } from './SpellAdvice';
import {
  useDungeons,
  useFriendsInPlaces,
  useLeaveAccess,
  useSetOut,
  useTownServices,
  type Dungeon,
  usePlaceInText,
  useTellReason,
} from './hooks';
import { OverloadNotice } from './OverloadNotice';
import { spellPlanText } from './spellPlans';
import { useTownUi } from './townUi';
import { usePreparation } from './usePreparation';
import styles from './Road.module.css';

/** In a game with a map, the party chooses no dungeon as it sets out. */
const NO_DUNGEONS: readonly Dungeon[] = [];

/**
 * Runs a step after the dialog around it has closed and given focus back to the button that opened it, so the step can
 * move focus on.
 */
function AfterClose({ step }: { step: RefObject<(() => void) | null> }) {
  useEffect(
    () => () => {
      const run = step.current;
      step.current = null;
      // The dialog gives focus back in a timer that it sets just before this one.
      if (run !== null) setTimeout(run);
    },
    [step],
  );
  return null;
}

/**
 * The dialog that confirms leaving. It names the dungeon, or lists several to choose from. Then it lists what the checklist
 * lists, the casters who can prepare spells first, and each friend who has a place in town open. **Set out** rests the
 * party and prepares the spells when that option is on, and sends `enter_dungeon`. A refusal of any step appears inside the
 * dialog, and the party stays in town.
 *
 * In a game with a map the party chooses its way on the map, so the dialog names no dungeon and sends `set_out`. A friend can
 * act while the party prepares, which can take a night, so it checks again before it sends.
 */
export function LeaveDialog() {
  const open = useTownUi((s) => s.leaveOpen);
  const setOpen = useTownUi((s) => s.setLeaveOpen);
  const services = useTownServices();
  const setSection = useTownUi((s) => s.setSection);
  const listed = useDungeons();
  const access = useLeaveAccess();
  const party = useParty();
  const { send, pending } = useSendCommand();
  const [choice, setChoice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [skipSpells, setSkipSpells] = useState(false);
  const ctx = useTextContext();
  const friends = useFriendsInPlaces();
  const setOutButton = useRef<HTMLButtonElement>(null);
  const afterClose = useRef<(() => void) | null>(null);
  const { prepare, preparing, dialog } = usePreparation(setOutButton);

  const view = usePlayerView();
  const onMap = view?.travel != null;
  const { dungeons, failed } = onMap ? { dungeons: NO_DUNGEONS, failed: false } : listed;
  const list: readonly Dungeon[] = dungeons ?? NO_DUNGEONS;
  const chosen = list.find((dungeon) => dungeon.id === choice) ?? list[0] ?? null;
  const advice = useSpellAdvice();
  const supplies = view?.supplies ?? null;
  const setOut = useSetOut();
  const store = usePlaceInText('outfitter');
  const table = useTableStoreApi();
  const permissions = usePermissionContext();
  const tellReason = useTellReason();
  const mustSettle =
    (view?.travel?.set_out_rejections ?? view?.town_enter_dungeon_rejections)?.some(
      (rejection) => rejection.code === 'town.retainers.unsettled',
    ) ?? false;
  const hunger = useHungerRule();
  const current = useSpellPlans();
  // The option keeps its lines while its own chain runs, though each caster it prepares leaves the list.
  const [running, setRunning] = useState<typeof current | null>(null);
  const plans = running ?? current;
  const planned = new Set(plans.map(({ member }) => member.id));
  // The option names the casters it prepares, so the list names only the others.
  const others = {
    needRest: advice.needRest.filter((member) => !planned.has(member.id)),
    canPrepare: advice.canPrepare.filter((member) => !planned.has(member.id)),
  };
  const missing = gaps(
    readinessChecklist(party, hasSpellAdvice(others) ? spellsForChecklist(others) : undefined, {
      supplies,
      hunger,
    }),
  );

  const close = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setError(null);
      setChoice(null);
      setSkipSpells(false);
    }
  };

  // The square's banner says whom to settle up with, so the dialog gets out of its way.
  useEffect(() => {
    if (open && mustSettle) setOpen(false);
  }, [open, mustSettle, setOpen]);

  // The button can't take focus while the dungeons load, so it takes it afterwards, unless the person has moved on.
  const loading = open && dungeons === null;
  const waited = useRef(false);
  useEffect(() => {
    if (loading) {
      waited.current = true;
      return;
    }
    if (!waited.current) return;
    waited.current = false;
    const button = setOutButton.current;
    const dialog = button?.closest('[role="dialog"]') ?? null;
    const active = document.activeElement;
    if (dialog !== null && (active === dialog || !dialog.contains(active)))
      button?.focus({ preventScroll: true });
  }, [loading]);

  /**
   * Why the party can't set out any more once its spells are prepared. The night can bring another caller, and the person
   * another part at the table, so it reads the table as it is then and not as it was when the button was pressed.
   */
  const lateRefusal = (): string | null => {
    const { game, role, away, longWaits, table: open } = table.getState();
    const rejections = game?.view.travel?.set_out_rejections ?? [];
    if (rejections.length > 0)
      return describeRejectionsText(rejections.slice(0, 1), ctx, { command: 'set_out' });
    const now = { ...permissions, game, role, away, longWaits, settings: open?.settings ?? null };
    return canSendCommand({ ...now, members: open?.members }, onMap ? 'set_out' : 'enter_dungeon').reason;
  };

  const go = async () => {
    if (chosen === null && !onMap) return;
    setError(null);
    if (current.length > 0 && !skipSpells) {
      setRunning(current);
      const prepared = await prepare(current);
      setRunning(null);
      // The town and its dialog go as the party leaves, so the reason shows outside them.
      if (onMap && table.getState().game?.mode !== 'town') {
        tellReason('The party leaves town.');
        return;
      }
      const late = prepared.ok ? lateRefusal() : null;
      if (!prepared.ok || late !== null) {
        setError(prepared.ok ? late : prepared.message);
        return;
      }
    }
    const result = await send(
      chosen === null || onMap
        ? { command_type: 'set_out' }
        : { command_type: 'enter_dungeon', dungeon_id: chosen.id },
      { display: 'inline' },
    );
    if (result.status === 'accepted') close(false);
    else setError(result.message);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      initialFocus={setOutButton}
      title={
        chosen && !onMap
          ? `Set out for ${chosen.name ? nameInSentence(chosen.name) : 'the dungeon'}?`
          : 'Set out?'
      }
      footer={
        <>
          <Button variant="secondary" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button
            ref={setOutButton}
            variant="primary"
            icon="door"
            loading={pending || preparing}
            disabled={(chosen === null && !onMap) || !setOut.allowed}
            disabledReason={
              chosen !== null || onMap
                ? setOut.reason
                : dungeons === null
                  ? undefined
                  : 'This adventure has no dungeons to enter.'
            }
            onClick={go}
          >
            Set out
          </Button>
        </>
      }
    >
      <div className={styles.dialogBody}>
        {list.length > 1 && (
          <RadioGroup
            aria-label="Dungeon"
            value={chosen?.id ?? ''}
            onValueChange={setChoice}
            options={list.map((dungeon) => ({ value: dungeon.id, label: dungeon.name || 'The dungeon' }))}
          />
        )}
        <OverloadNotice variant="short" />
        {missing.length > 0 && (
          <div className={styles.gaps}>
            <ul className={styles.gapList}>
              {missing.map((line) => (
                <li key={line.key}>{line.gap}</li>
              ))}
            </ul>
            {services.outfitter && missing.some((line) => line.search !== '') && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  afterClose.current = () => setSection('outfitter');
                  close(false);
                }}
              >
                {`Go to ${store}`}
              </Button>
            )}
          </div>
        )}
        {plans.length > 0 && (
          <div className={styles.spells}>
            <Checkbox
              label="Prepare spells first"
              description={
                plans.some(({ member }) => member.needs_sleep_to_prepare)
                  ? 'The party rests overnight.'
                  : undefined
              }
              checked={!skipSpells}
              onCheckedChange={(on) => setSkipSpells(!on)}
            />
            {!skipSpells && (
              <ul className={styles.gapList}>
                {plans.map((plan) => (
                  <li key={plan.member.id}>{spellPlanText(plan, ctx)}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        {friends.map((line) => (
          <p key={line} className={styles.friend}>
            {line}
          </p>
        ))}
        {failed && (
          <Banner
            tone="warning"
            title="Couldn't load destinations"
            actions={
              <Button size="sm" variant="secondary" onClick={listed.retry}>
                Try again
              </Button>
            }
          />
        )}
        {!access.allowed && <Banner tone="info">{access.explanation}</Banner>}
        {/* The button gives its own reason. */}
        {error !== null && error !== setOut.reason && (
          <Banner tone="warning" title={onMap ? undefined : "Can't set out"}>
            {error}
          </Banner>
        )}
        {dialog}
        <AfterClose step={afterClose} />
      </div>
    </Dialog>
  );
}
