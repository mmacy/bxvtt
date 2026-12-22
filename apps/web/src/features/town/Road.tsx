/** Leaving town: the dungeons the party can set out for, and the dialog that confirms the trip. */
import { nameInSentence } from '@bxvtt/shared/text';
import { useEffect, useState } from 'react';
import { useFocusRescue, useHungerRule, useParty, usePlayerView, useSendCommand } from '@/app';
import { Banner, Button, Dialog, EmptyState, Icon, RadioGroup, Skeleton } from '@/ui';
import { gaps, readinessChecklist } from './checklist';
import { SpellActions, hasSpellAdvice, spellsForChecklist, useSpellAdvice } from './SpellAdvice';
import { useDungeons, useLeaveAccess, useSetOut, type Dungeon } from './hooks';
import { OverloadNotice } from './OverloadNotice';
import { useTownUi } from './townUi';
import styles from './Road.module.css';

/** The card on the town square: where the party can go, and who may lead it there. */
export function RoadPanel() {
  const { dungeons, failed, retry } = useDungeons();
  const access = useLeaveAccess();
  const setOut = useSetOut();
  const setLeaveOpen = useTownUi((s) => s.setLeaveOpen);
  const setLeaveDungeonId = useTownUi((s) => s.setLeaveDungeonId);
  // When Lighten purse frees the last member, the notice goes and focus moves to the card's heading.
  const rescue = useFocusRescue();
  return (
    <section ref={rescue} className={styles.road} aria-labelledby="road-title">
      <div className={styles.roadHead}>
        <span className={styles.roadIcon}>
          <Icon name="footprints" size={20} />
        </span>
        <h2 id="road-title" className={styles.roadTitle}>
          Leave town
        </h2>
      </div>
      <OverloadNotice />
      {dungeons === null && !failed && <Skeleton lines={2} />}
      {failed && (
        <Banner
          tone="warning"
          title="Couldn't load destinations"
          actions={
            <Button size="sm" variant="secondary" onClick={retry}>
              Try again
            </Button>
          }
        >
          Check your connection and try again.
        </Banner>
      )}
      {dungeons !== null && dungeons.length === 0 && (
        <EmptyState
          size="compact"
          icon="map"
          title="No destinations available"
          description="This adventure has no dungeons to enter."
        />
      )}
      {dungeons !== null && dungeons.length > 0 && (
        <ul className={styles.destinations}>
          {dungeons.map((dungeon) => (
            <li key={dungeon.id} className={styles.destination}>
              <span className={styles.destinationName}>{dungeon.name || 'The dungeon'}</span>
              <Button
                variant="secondary"
                icon="door"
                disabled={!setOut.allowed}
                disabledReason={setOut.reason}
                onClick={() => {
                  setLeaveDungeonId(dungeon.id);
                  setLeaveOpen(true);
                }}
              >
                Set out
              </Button>
            </li>
          ))}
        </ul>
      )}
      {!access.allowed && <p className={styles.explain}>{access.explanation}</p>}
    </section>
  );
}

/**
 * The dialog that confirms leaving. It lists the checklist's gaps as advice and names the dungeon, then sends
 * `enter_dungeon`. A refusal appears inside the dialog.
 */
export function LeaveDialog() {
  const open = useTownUi((s) => s.leaveOpen);
  const setOpen = useTownUi((s) => s.setLeaveOpen);
  const startedFrom = useTownUi((s) => s.leaveDungeonId);
  const setStartedFrom = useTownUi((s) => s.setLeaveDungeonId);
  const setSection = useTownUi((s) => s.setSection);
  const { dungeons } = useDungeons();
  const access = useLeaveAccess();
  const party = useParty();
  const { send, pending } = useSendCommand();
  const [choice, setChoice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const list: Dungeon[] = dungeons ?? [];
  // The player's choice in the dialog comes first, then the dungeon whose button opened it.
  const chosen =
    list.find((dungeon) => dungeon.id === choice) ??
    list.find((dungeon) => dungeon.id === startedFrom) ??
    list[0] ??
    null;
  const advice = useSpellAdvice();
  const view = usePlayerView();
  const supplies = view?.supplies ?? null;
  const setOut = useSetOut();
  const mustSettle =
    view?.town_enter_dungeon_rejections?.some((rejection) => rejection.code === 'town.retainers.unsettled') ??
    false;
  const hunger = useHungerRule();
  const missing = gaps(readinessChecklist(party, spellsForChecklist(advice), { supplies, hunger }));

  const close = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setError(null);
      setChoice(null);
      setStartedFrom(null);
    }
  };

  // The square's banner says whom to settle up with, so the dialog gets out of its way.
  useEffect(() => {
    if (open && mustSettle) setOpen(false);
  }, [open, mustSettle, setOpen]);

  const go = async () => {
    if (chosen === null) return;
    setError(null);
    const result = await send(
      { command_type: 'enter_dungeon', dungeon_id: chosen.id },
      { display: 'inline' },
    );
    if (result.status === 'accepted') close(false);
    else if (result.status === 'refused' || result.status === 'error') setError(result.message);
    else if (result.status === 'skipped') setError(result.message);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      title={
        chosen ? `Set out for ${chosen.name ? nameInSentence(chosen.name) : 'the dungeon'}?` : 'Set out?'
      }
      description="Your party leaves town together and arrives at the dungeon entrance."
      footer={
        <>
          <Button variant="secondary" onClick={() => close(false)}>
            Stay in town
          </Button>
          <Button
            variant="primary"
            icon="door"
            loading={pending}
            disabled={chosen === null || !setOut.allowed}
            disabledReason={chosen === null ? 'This adventure has no dungeons to enter.' : setOut.reason}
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
        {missing.length > 0 ? (
          <div className={styles.gaps}>
            <p className={styles.gapsTitle}>Suggested before you go:</p>
            <ul className={styles.gapList}>
              {missing.map((line) => (
                <li key={line.key}>{line.key === 'spells' ? line.detail : line.title}</li>
              ))}
            </ul>
            {hasSpellAdvice(advice) && (
              <div className={styles.gapActions}>
                <SpellActions advice={advice} />
              </div>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSection('outfitter', null, null);
                close(false);
              }}
            >
              Go to the outfitter
            </Button>
          </div>
        ) : (
          <p className={styles.ready}>Your party carries light, a tinder box, rations, and rope.</p>
        )}
        {!access.allowed && <Banner tone="info">{access.explanation}</Banner>}
        {error !== null && (
          <Banner tone="warning" title="Can't set out">
            {error}
          </Banner>
        )}
      </div>
    </Dialog>
  );
}
