/**
 * The "spells to prepare" advice. A new caster has spells in the book (or a divine caster's slots) and nothing
 * memorized, and bxapi refuses a preparation until the party has slept. This module finds those members, says
 * whether each has to sleep first or can prepare now, and offers the short path: rest for a night and prepare in one step.
 *
 * Everything comes from the view: who has spells to prepare (`preparable_spells`), who has to sleep first
 * (`needs_sleep_to_prepare`), and who can prepare now (`can_prepare_now`). Nothing here decides whether a
 * preparation is legal. bxapi refuses one that isn't, and the sheet shows the reason.
 */
import type { MemberView } from '@bxvtt/shared/bxapi';
import { joinList } from '@bxvtt/shared/text';
import { useMemo, useRef } from 'react';
import { useControllableMembers, useParty, usePlayerView, useTableUi } from '@/app';
import { Banner, Button } from '@/ui';
import { usePartyAccess, useTellReason, useTownServices } from './hooks';
import { memberStatus } from './members';
import { restActionLabel, useRest } from './RestAndPrepare';
import { spellPlan, type SpellPlan } from './spellPlans';
import { usePreparation } from './usePreparation';

/** Members with spells to prepare, split by whether each has to sleep first or can prepare now. */
export interface SpellAdvice {
  /** Casters with nothing memorized who must wait for a night's sleep. */
  needRest: MemberView[];
  /** Casters with nothing memorized who may prepare now. */
  canPrepare: MemberView[];
}

/**
 * Finds the living members who have nothing memorized and spells that bxapi would let them prepare. A 1st-level
 * cleric and a magic-user with an empty book have none to prepare, so they're left out. A member who has to sleep
 * first needs a rest, and one whom bxapi would let prepare now can. A member who can do neither, such as one who
 * can't act, is left out.
 *
 * @param party - The party in marching order.
 */
export function spellAdvice(party: readonly MemberView[]): SpellAdvice {
  const needRest: MemberView[] = [];
  const canPrepare: MemberView[] = [];
  for (const member of party) {
    if (memberStatus(member).dead) continue;
    if (member.memorized_spells.length > 0 || member.preparable_spells.length === 0) continue;
    if (member.needs_sleep_to_prepare) needRest.push(member);
    else if (member.can_prepare_now) canPrepare.push(member);
  }
  return { needRest, canPrepare };
}

/** Whether the advice has anything to say. */
export function hasSpellAdvice(advice: SpellAdvice): boolean {
  return advice.needRest.length + advice.canPrepare.length > 0;
}

/** The advice as sentences, such as "Tamsin needs a night's rest before preparing spells." */
export function spellAdviceText(advice: SpellAdvice): string {
  const sentences: string[] = [];
  if (advice.needRest.length > 0) {
    const names = joinList(advice.needRest.map((member) => member.name));
    sentences.push(
      `${names} ${advice.needRest.length === 1 ? 'needs' : 'need'} a night's rest before preparing spells.`,
    );
  }
  if (advice.canPrepare.length > 0) {
    sentences.push(`${joinList(advice.canPrepare.map((member) => member.name))} can prepare spells now.`);
  }
  return sentences.join(' ');
}

/** What a screen reader hears after "Spells to prepare", such as "Tamsin needs a night's rest". */
export function spellAdviceStatus(advice: SpellAdvice): string {
  const parts: string[] = [];
  if (advice.needRest.length > 0) {
    parts.push(
      `${joinList(advice.needRest.map((member) => member.name))} ${advice.needRest.length === 1 ? 'needs' : 'need'} a night's rest`,
    );
  }
  if (advice.canPrepare.length > 0) {
    parts.push(`${joinList(advice.canPrepare.map((member) => member.name))} can prepare now`);
  }
  return parts.join(', and ');
}

/** The advice for the readiness card, or `undefined` when there is none. */
export function spellsForChecklist(advice: SpellAdvice): { detail: string; status: string } | undefined {
  return hasSpellAdvice(advice)
    ? { detail: spellAdviceText(advice), status: spellAdviceStatus(advice) }
    : undefined;
}

/** The spells-to-prepare advice for the open table. */
export function useSpellAdvice(): SpellAdvice {
  const party = useParty();
  return useMemo(() => spellAdvice(party), [party]);
}

/**
 * The spells that the viewer can have prepared before the party sets out: one plan for each caster the viewer plays who
 * has spells to prepare. A caster who has to sleep first counts only while the viewer may rest the party.
 */
export function useSpellPlans(): SpellPlan[] {
  const advice = useSpellAdvice();
  const controllable = useControllableMembers();
  const levels = usePlayerView()?.spell_levels;
  const access = usePartyAccess('rest');
  const services = useTownServices();
  const canRest = access.allowed && services.rest;
  return useMemo(
    () =>
      [...(canRest ? advice.needRest : []), ...advice.canPrepare]
        .filter((member) => controllable.includes(member.id))
        .map((member) => spellPlan(member, levels ?? {})),
    [advice, controllable, levels, canRest],
  );
}

/**
 * The short path: a button that rests the party for a night and prepares the spells of the viewer's casters, and a button
 * that opens each caster's spells once they have slept. The sentence names every caster, but a player prepares only the
 * spells of the characters they play, so with no such caster the first button only rests. A referee has every caster.
 */
export function SpellActions({ advice }: { advice: SpellAdvice }) {
  const { rest, pending } = useRest();
  const controllable = useControllableMembers();
  const access = usePartyAccess('rest');
  const services = useTownServices();
  const openSheet = useTableUi((s) => s.openCharacterSheet);
  const plans = useSpellPlans();
  const button = useRef<HTMLButtonElement>(null);
  const { prepare, preparing, dialog } = usePreparation(button);
  const tell = useTellReason();
  const restAndPrepare = async () => {
    const result = await (plans.length > 0 ? prepare(plans) : rest('night'));
    if (!result.ok) tell(result.message);
  };
  const waiting = preparing || pending;
  return (
    <>
      {(advice.needRest.length > 0 || preparing) && (
        <Button
          ref={button}
          size="sm"
          variant="secondary"
          icon="moon"
          loading={waiting}
          disabled={!access.allowed || !services.rest}
          disabledReason={access.explanation || services.reasons.rest}
          onClick={() => void restAndPrepare()}
        >
          {plans.length > 0 ? 'Rest and prepare' : restActionLabel('night')}
        </Button>
      )}
      {!preparing &&
        advice.canPrepare
          .filter((member) => controllable.includes(member.id))
          .map((member) => (
            <Button
              key={member.id}
              size="sm"
              variant="secondary"
              icon="spell"
              onClick={() => openSheet(member.id, 'spells')}
            >
              {`Open ${member.name}'s spells`}
            </Button>
          ))}
      {dialog}
    </>
  );
}

/** A reminder at the top of the town square while a caster has spells to prepare. */
export function SpellBanner() {
  const advice = useSpellAdvice();
  if (!hasSpellAdvice(advice)) return null;
  return (
    <Banner tone="info" title="Spells to prepare" actions={<SpellActions advice={advice} />}>
      {spellAdviceText(advice)}
    </Banner>
  );
}
