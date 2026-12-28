import type { CompanionView, EncounterGroupView, EncounterView, PlayerView } from '@bxvtt/shared/bxapi';
import {
  spellSide,
  type CandidateRejection,
  type DeclarationBody,
  type PreviewCandidate,
} from '@bxvtt/shared/protocol';
import {
  conditionLabel,
  formatFeet,
  isProperLabel,
  joinList,
  memberName,
  monsterName,
  spellFormName,
  type TextContext,
} from '@bxvtt/shared/text';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  chosenUsage,
  getApi,
  loadCatalog,
  memberMissileCount,
  targetPlan,
  useDeclarations,
  useMonsterCatalog,
  useNoReferee,
  useRevision,
  usePlayerView,
  useSendDeclaration,
  useRulesEntry,
  useSpellDetail,
  useTextContext,
  usageOptions,
  type ClassDetail,
} from '@/app';
import {
  Badge,
  Banner,
  breakpoints,
  Button,
  Card,
  Checkbox,
  cx,
  DropdownMenu,
  Field,
  Icon,
  RadioGroup,
  SectionLabel,
  SegmentedControl,
  Select,
  Skeleton,
  useMediaQuery,
  type IconName,
  type MenuEntry,
} from '@/ui';
import {
  ammunitionKinds,
  attackManner,
  attackNote,
  attackOptions,
  attackMenuVerb,
  attackVerb,
  backStabCause,
  battleSpells,
  battleUsages,
  carries,
  castBody,
  currentProjection,
  rangeFacts,
  declaredItem,
  indefiniteItem,
  liveGroups,
  memberDistance,
  turningRejections,
  memberGap,
  spellRangeText,
  startingWeapon,
  stealthLists,
  launcherOf,
  putAwayNote,
  readyOptions,
  readyTitle,
  refusalText,
  usableItems,
  weaponAttacks,
  withAmmunition,
  withOtherWeapons,
  withClass,
  type ActingMember,
  type AmmunitionKind,
  type CarriedItem,
  type CatalogAmmunition,
  type MemberGear,
} from './model';
import { CONFUSED, mightNotHappen } from './confusion';
import { candidate, candidateKey, positionBadge, useJudgements, type JudgementLookup } from './judge';
import { withoutPointers } from '../sheet/spellText';
import styles from './combat.module.css';
import { useEncounterCreatures } from './text';
import { useCasting } from './casting';
import { useSpellScene } from './companionSpells';
import { FreeReadyButton, readyingIsFree } from './FreeReady';
import { useAmmunitionCatalog } from './useAmmunitionCatalog';
import { battleCount, groupHeading, theGroup, viewLabels } from './names';

export type ComposerTab =
  'attack' | 'cast' | 'move' | 'item' | 'ready' | 'give' | 'wake' | 'turn' | 'hide' | 'hold';

const TAB_LABELS: Record<ComposerTab, { label: string; icon: IconName }> = {
  attack: { label: 'Attack', icon: 'weapon-sword' },
  cast: { label: 'Cast', icon: 'spell' },
  move: { label: 'Move', icon: 'footprints' },
  item: { label: 'Item', icon: 'potion' },
  ready: { label: 'Ready', icon: 'weapon-dagger' },
  give: { label: 'Give', icon: 'hand' },
  wake: { label: 'Wake', icon: 'bell' },
  turn: { label: 'Turn undead', icon: 'class-cleric' },
  hide: { label: 'Hide', icon: 'eye-off' },
  hold: { label: 'Hold', icon: 'pause' },
};

interface MonsterEntry {
  abilities?: Array<{ tag: string; params?: Record<string, unknown> | null }>;
}

/**
 * The groups whose creatures have a petrifying gaze, from each family's catalog entry, so the composer offers a
 * guard only when one is in the fight.
 */
export function useGazeGroups(encounter: EncounterView | null): string[] {
  // A family isn't always a monster ID: `veteran` covers `veteran_1` to `veteran_3`. Read the entry of a monster
  // that the catalog lists for the family, and skip a family it lists nothing for, so no request fails.
  const catalog = useMonsterCatalog().data;
  const ids = catalog?.map((m) => m.id) ?? [];
  const entryFor = (family: string) =>
    ids.includes(family) ? family : ids.find((id) => id.startsWith(`${family}_`));
  // A string key, so the effect runs when the groups change and not on every new view object.
  const key = liveGroups(encounter)
    .flatMap((g) => {
      const entry = g.family_id ? entryFor(g.family_id) : undefined;
      return entry ? [`${g.id}=${entry}`] : [];
    })
    .join(',');
  const [gazers, setGazers] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    const families = key === '' ? [] : key.split(',').map((pair) => pair.split('='));
    Promise.all(
      families.map(async ([groupId, family]) => {
        if (!groupId || !family) return null;
        try {
          const path = `monsters/${family}`;
          const entry = await loadCatalog<MonsterEntry>(`entry:${path}`, () =>
            getApi().rules<MonsterEntry>(path),
          );
          const gaze = (entry.abilities ?? []).some(
            (a) => a.tag === 'petrification' && a.params?.vector === 'gaze',
          );
          return gaze ? groupId : null;
        } catch {
          return null;
        }
      }),
    ).then((ids) => {
      if (!cancelled) setGazers(ids.filter((id): id is string => id !== null));
    });
    return () => {
      cancelled = true;
    };
  }, [key]);
  return gazers;
}

/** The declaration of a close in without an attack, without its target. */
const CLOSE_BODY: DeclarationBody = { action: 'move', move: 'close' };

/** The declaration of a use of an item, without its target. */
function itemUseBody(itemId: string): DeclarationBody {
  return { action: 'use_item', item_id: itemId };
}

/** The declaration of shaking a sleeping member awake, without its target. */
const WAKE_BODY: DeclarationBody = { action: 'wake' };

/**
 * The living party members other than the declarer who have the `asleep` condition, whom the Wake tab offers
 * (spec B-8). Whether one can be woken is bxapi's to judge.
 *
 * @param party - The people of the party, the companions the referee controls included.
 * @param memberId - The declarer.
 */
export function sleepersFor(
  party: ReadonlyArray<Pick<CompanionView, 'id' | 'conditions'>>,
  memberId: string,
): string[] {
  return party
    .filter((m) => m.id !== memberId && m.conditions.includes('asleep') && !m.conditions.includes('dead'))
    .map((m) => m.id);
}

/** The declaration of handing over an item, without its target. */
function giveBody(itemId: string): DeclarationBody {
  return { action: 'give_item', item_id: itemId };
}

/**
 * Every candidate on a member's menu, for bxapi to judge at each target the view lists when the composer opens:
 * each attack with each weapon and each kind of ammunition it fires, with and without a back-stab when the member
 * may back-stab, each close in, each targeted usage of each memorized spell, each use or hand-over of an item at the
 * groups or allies it can aim at, and each sleeper to wake.
 *
 * @param member - The member.
 * @param encounter - The encounter view.
 * @param gear - The member's gear.
 * @param view - The player view, for the spells' usages.
 * @param monsterIds - The living monsters the view lists.
 * @param canStab - Whether the composer offers a back-stab.
 * @param ammunition - The catalog's ammunition entries.
 * @param sleepers - The members the Wake tab offers, from {@link sleepersFor}.
 */
export function composerCandidates(
  member: ActingMember,
  encounter: EncounterView,
  gear: MemberGear,
  view: PlayerView | null,
  monsterIds: readonly string[],
  canStab: boolean,
  ammunition: readonly CatalogAmmunition[] = [],
  sleepers: readonly string[] = [],
): PreviewCandidate[] {
  const groups = liveGroups(encounter).map((g) => g.id);
  const others = encounter.declarers.filter((id) => id !== member.id);
  const list: PreviewCandidate[] = [];
  const seen = new Set<string>();
  const add = (body: DeclarationBody, field: PreviewCandidate['target_field'], ids: readonly string[]) => {
    const key = candidateKey(member.id, body, field);
    if (ids.length === 0 || seen.has(key)) return;
    seen.add(key);
    list.push(candidate(member.id, body, field, ids));
  };
  // Each group's creatures that haven't fled, the fallen included, for a blow that names one of them. A group of one
  // has no creature to choose (spec 217, C-1, and spec 218, N-1).
  const creaturesOf = (groupId: string) =>
    (encounter.groups.find((g) => g.id === groupId)?.members ?? [])
      .filter((m) => m.status !== 'fled')
      .map((m) => m.id);
  const atCreatures = (body: DeclarationBody) => {
    for (const groupId of groups) {
      const ids = creaturesOf(groupId);
      if (ids.length > 1) add({ ...body, target_group_id: groupId }, 'targets', ids);
    }
  };
  if (groups.length > 0) {
    for (const weaponId of [null, ...gear.wielded.map((w) => w.id)]) {
      const launcher = launcherOf(gear, weaponId, ammunition);
      const kinds = ammunitionKinds(gear, launcher, ammunition);
      for (const ammunitionId of kinds.length > 0 ? kinds.map((k) => k.id) : [null]) {
        for (const stab of canStab ? [false, true] : [false]) {
          const options = attackOptions(member, encounter, gear, weaponId, stab);
          for (const option of withAmmunition(options, launcher, ammunitionId)) {
            add(option.body, 'target_group_id', groups);
            atCreatures(option.body);
          }
        }
      }
    }
  }
  if (groups.length > 0) add(CLOSE_BODY, 'target_group_id', groups);
  for (const spell of battleSpells(member, view)) {
    const forms = [spell.reversed];
    if (
      !spell.reversed &&
      member.reverses_at === 'cast' &&
      battleUsages(view, spell.spellId, true).length > 0
    )
      forms.push(true);
    for (const reversed of forms) {
      for (const mode of battleUsages(view, spell.spellId, reversed)) {
        const body = castBody(spell.spellId, mode.key, reversed);
        if (mode.target_group !== 'none') add(body, 'target_group_id', groups);
        // An area usage can be centred on any member, the caster included, as bxapi judges each (spec 217, C-13).
        if (mode.targeting === 'area') add(body, 'targets', encounter.declarers);
        else if (
          mode.target_group === 'none' &&
          (mode.targeting === 'single' || mode.targeting === 'up_to_n')
        )
          add(body, 'targets', [...encounter.declarers, ...monsterIds]);
      }
    }
  }
  for (const item of usableItems(gear)) {
    if (item.kind === 'potion' || item.kind === 'scroll') continue;
    add(itemUseBody(item.id), 'target_group_id', groups);
    // A thrown flask and a staff's charged strike can name one creature of the group (spec 218, N-1).
    if (item.kind === 'splash' || item.kind === 'staff') atCreatures(itemUseBody(item.id));
    if (item.kind === 'staff') add(itemUseBody(item.id), 'targets', others);
  }
  for (const item of gear.items) add(giveBody(item.id), 'targets', others);
  add(WAKE_BODY, 'targets', sleepers);
  // A hide takes no target, and bxapi refuses it the same way at any group, so one group is enough.
  const [firstGroup] = groups;
  if (hasHideSkill(member) && firstGroup !== undefined) add(HIDE_BODY, 'target_group_id', [firstGroup]);
  return list;
}

/** The declaration of a hide in shadows. */
const HIDE_BODY: DeclarationBody = { action: 'hide' };

/** Whether the member has the hide in shadows thief skill, as the player view lists it. */
export function hasHideSkill(member: ActingMember): boolean {
  return Object.hasOwn(member.thief_skills ?? {}, 'hide_in_shadows');
}

/**
 * The member with what their class gives them. The player view states it for a member, and the referee state doesn't for
 * a companion, so a companion's comes from the entry of their class in the rules catalog.
 */
function useClassParts(member: ActingMember): ActingMember {
  const known = member.reverses_at !== undefined;
  const entry = useRulesEntry<ClassDetail>(known ? null : `classes/${member.class_id}`).data;
  return useMemo(() => (known || entry === null ? member : withClass(member, entry)), [known, entry, member]);
}

export interface ComposerProps {
  member: ActingMember;
  encounter: EncounterView;
  gear: MemberGear;
  /** The member's saved declaration, to start on its tab. */
  current: DeclarationBody | null;
  /** The row's suggested action, to start on its tab when the member hasn't declared. */
  suggested?: DeclarationBody | null;
  /** Whether the row's suggested action can still arrive. */
  suggestionPending?: boolean;
  /** bxapi's reasons for refusing this member's declaration in the last attempt. */
  refusals: readonly string[];
  /** Called after a declaration is saved. */
  onDeclared: () => void;
  /** Called when the player closes the composer. */
  onClose: () => void;
}

/**
 * Builds one member's declaration for the round from the choices the view supports, and saves it.
 */
export function Composer({
  member: declarer,
  encounter,
  gear,
  current,
  suggested = null,
  suggestionPending = false,
  refusals,
  onDeclared,
  onClose,
}: ComposerProps) {
  const member = useClassParts(declarer);
  const { view, ctx } = useSpellScene(declarer.id, useTextContext());
  const { declare, pending } = useSendDeclaration();
  const noReferee = useNoReferee();
  // bxapi's map says who can turn and why not, and a member whose class never turns gets no tab (spec 217, C-26).
  const turning = turningRejections(encounter, member.id);
  const lists = stealthLists(encounter, currentProjection(useDeclarations(), useRevision()));
  const gazers = useGazeGroups(encounter);
  // A spell aimed only at a door has no place in a battle (spec 218, D-6).
  const spells = battleSpells(member, view);
  const usable = usableItems(gear);
  const others = encounter.declarers.filter((id) => id !== member.id);
  const groups = liveGroups(encounter);
  const ammunition = useAmmunitionCatalog();
  const sleepers = sleepersFor([...(view?.party ?? []), ...(view?.companions ?? [])], member.id);

  const tabs: ComposerTab[] = [];
  if (groups.length > 0) tabs.push('attack');
  const casting = useCasting(member);
  // A caster with nothing memorized sees the Cast tab, disabled, with the reason under the tabs. A caster whose only
  // memorized spells are aimed at doors has no Cast tab.
  if (spells.length > 0 || (casting.caster && casting.reason !== null)) tabs.push('cast');
  tabs.push('move');
  if (usable.length > 0) tabs.push('item');
  // bxapi lists what the member can ready, so a member with nothing to ready has no tab.
  // At a table where readying is free, Ready an item sits beside Close instead, and the composer has no Ready tab.
  const freeReady = readyingIsFree(encounter);
  const readying = readyOptions(encounter, member.id);
  if (readying.length > 0 && !freeReady) tabs.push('ready');
  if (gear.items.length > 0 && others.length > 0) tabs.push('give');
  if (sleepers.length > 0) tabs.push('wake');
  if (turning !== null) tabs.push('turn');
  // Hide is offered every round to a member with the hide in shadows skill, whether or not they can hide now, and
  // to the members bxapi lists in `can_hide` and a member whose saved action is a hide. bxapi's judgement of the
  // hide enables or disables its button. Once offered, the tab stays until the composer closes.
  const savedHide = current?.action === 'hide';
  const canHide = lists.canHide.includes(member.id);
  const hideTab = hasHideSkill(member) || canHide || savedHide;
  const [hideOffered, setHideOffered] = useState(hideTab);
  if (hideTab && !hideOffered) setHideOffered(true);
  if (hideOffered) tabs.push('hide');
  tabs.push('hold');

  const creatures = useEncounterCreatures();
  const declarations = useDeclarations();
  const revision = useRevision();
  const canStab = lists.canBackStab.includes(member.id) || current?.back_stab === true;
  const live = new Set(groups.map((g) => g.id));
  const monsterIds = creatures.filter((c) => c.status === 'alive' && live.has(c.group_id)).map((c) => c.id);
  const candidates = composerCandidates(
    member,
    encounter,
    gear,
    view,
    monsterIds,
    canStab,
    ammunition,
    sleepers,
  );
  const judgedState = `${revision ?? ''}|${JSON.stringify(declarations?.declarations ?? {})}`;
  const judged = useJudgements(candidates, judgedState, true);
  // bxapi's reason for refusing a hide now, or `null` when it accepts one, hasn't answered, or couldn't check.
  const hideRejection = groups[0]
    ? (judged.rejections(member.id, HIDE_BODY, 'target_group_id', groups[0].id)?.[0] ?? null)
    : null;
  const hideRefusal = hideRejection ? refusalText(hideRejection, ctx) : null;

  const usableTabs = tabs.filter((t) => t !== 'cast' || spells.length > 0);
  const initial = tabFor(current?.action ?? suggested?.action) ?? usableTabs[0] ?? 'hold';
  const [tab, setTab] = useState<ComposerTab>(
    usableTabs.includes(initial) ? initial : (usableTabs[0] ?? 'hold'),
  );
  // A member with no attack that bxapi accepts opens on Hold, unless a saved or a suggested action says otherwise. The
  // composer decides once, on the first answer, and leaves the tab alone after the player has touched anything.
  const [touched, setTouched] = useState(false);
  const [opened, setOpened] = useState(false);
  const blocked = current === null && suggested === null && attacksRefused(candidates, judged);
  const waits = judged.pending || (blocked && suggestionPending);
  if (!opened && !waits) {
    setOpened(true);
    if (!touched && current === null && attacksRefused(candidates, judged)) {
      const next = tabFor(suggested?.action) ?? 'hold';
      setTab(usableTabs.includes(next) ? next : 'hold');
    }
  }
  useEffect(() => {
    if (opened || touched) return;
    const touch = () => setTouched(true);
    // Enter does nothing until a choice has focus, and a held key repeats without a new press.
    const press = (event: KeyboardEvent) => {
      if (!event.repeat && !IDLE_KEYS.has(event.key)) touch();
    };
    document.addEventListener('pointerdown', touch, true);
    document.addEventListener('keydown', press, true);
    return () => {
      document.removeEventListener('pointerdown', touch, true);
      document.removeEventListener('keydown', press, true);
    };
  }, [opened, touched]);
  const hasMirror = carries(gear, 'mirror');
  const [chosenGaze, setGaze] = useState<GazeChoice>(current?.gaze_defense ?? 'none');
  // A saved mirror guard reads as no guard once the member no longer carries a mirror, since the list has no
  // mirror to show and resending it would only be refused.
  const gaze: GazeChoice = chosenGaze === 'mirror' && !hasMirror ? 'none' : chosenGaze;
  const [error, setError] = useState<string | null>(null);
  const [readied, setReadied] = useState('');
  const refusal = current && refusals.length > 0 ? refusals.join(' ') : null;

  // The composer comes into view when it opens. The board scrolls so that the member's row, with its name, stays in
  // view between the header and the footer, and the composer follows it (D-8). Where they fit, the rows after it that wait
  // for a declaration come into view too. The choices can grow once bxapi has judged them, so it looks again then.
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    const node = section.current;
    const row = node?.closest('li');
    const board = row?.closest<HTMLElement>('[data-battle-board]');
    if (row && board && board.scrollHeight > board.clientHeight) {
      const view = board.getBoundingClientRect();
      const box = row.getBoundingClientRect();
      const head = board.querySelector(':scope > header')?.getBoundingClientRect().bottom ?? view.top;
      const foot = board.querySelector(':scope > footer')?.getBoundingClientRect().top ?? view.bottom;
      const top = Math.max(view.top, head);
      const bottom = Math.min(view.bottom, foot);
      const waiting = [...board.querySelectorAll('[data-to-declare]')].map(
        (each) => each.closest('li')?.getBoundingClientRect().bottom ?? 0,
      );
      const last = Math.max(box.bottom, ...waiting);
      board.scrollTop += revealDelta(
        box.top,
        last - box.top <= bottom - top ? last : box.bottom,
        top,
        bottom,
      );
      return;
    }
    node?.scrollIntoView?.({ block: 'nearest' });
  }, [waits]);

  // The person acts next on the first choice, so focus goes there once bxapi has said which choices are open. Until then
  // it rests on the composer, where Enter does nothing. Someone who writes in a field elsewhere, or who has moved to
  // another control since the composer opened, keeps their place. A stray click or key doesn't hold focus back.
  const placed = useRef(false);
  const rested = useRef(false);
  useEffect(() => {
    if (placed.current) return;
    const node = section.current;
    const active = document.activeElement;
    const writing =
      active instanceof HTMLElement &&
      active.matches('input, textarea, select, [contenteditable="true"]') &&
      active.closest('[data-battle-board]') === null;
    // The control that opened the composer still has focus on the first run, and nobody has moved to it since.
    const moved = rested.current && active !== node && isControl(active);
    if (node === null || writing || moved) {
      placed.current = true;
      return;
    }
    rested.current = true;
    placed.current = !waits;
    (waits ? node : (firstChoice(node) ?? node)).focus({ preventScroll: true });
  }, [waits]);

  const submit = async (body: DeclarationBody) => {
    const full: DeclarationBody = gaze === 'none' ? body : { ...body, gaze_defense: gaze };
    setError(null);
    const result = await declare(member.id, full, { display: 'inline' });
    if (result.status === 'saved') onDeclared();
    else if (result.status === 'error') setError(result.message);
  };

  return (
    <section
      ref={section}
      tabIndex={-1}
      className={styles.composer}
      aria-label={`Declare for ${member.name}`}
    >
      <div className={styles.composerHead}>
        <SegmentedControl
          size="sm"
          className={styles.composerTabs}
          aria-label={`What ${member.name} does this round`}
          value={tab}
          onValueChange={(value) => setTab(value as ComposerTab)}
          options={tabs.map((value) => ({
            value,
            label: TAB_LABELS[value].label,
            icon: TAB_LABELS[value].icon,
            disabled: value === 'cast' && spells.length === 0,
          }))}
        />
        <div className={styles.composerHeadEnd}>
          <FreeReadyButton
            member={member}
            encounter={encounter}
            onRefusal={setError}
            onAnnounce={setReadied}
            onTriggerGone={() =>
              section.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus()
            }
          />
          <Button
            size="sm"
            variant="ghost"
            icon="close"
            onClick={onClose}
            aria-label={`Close ${member.name}'s actions`}
          >
            Close
          </Button>
        </div>
      </div>
      <span className="visually-hidden" aria-live="polite">
        {readied}
      </span>

      {declarer.conditions.includes(CONFUSED) && (
        <p className={styles.choiceHint}>{mightNotHappen(member.name)}</p>
      )}

      {casting.reason && (
        <div className={styles.noSpells}>
          <Icon name="spell" size={14} />
          {/* The composer runs only in battle, where nobody can prepare spells, so it offers no way to. */}
          <span className={styles.noSpellsText}>{casting.reason}</span>
        </div>
      )}

      {gazers.length > 0 && (
        <div className={styles.gazeRow}>
          <Icon name="eye" size={14} />
          <Field label="Guard against the gaze" className={styles.gazeField}>
            <Select
              size="sm"
              className={styles.compactSelect}
              value={gaze}
              onValueChange={(value) => setGaze(gazeChoice(value))}
              options={[
                { value: 'none', label: 'No guard' },
                { value: 'avert_eyes', label: 'Avert eyes' },
                ...(hasMirror ? [{ value: 'mirror', label: 'Use a mirror' }] : []),
              ]}
            />
          </Field>
        </div>
      )}

      {/* bxapi's refusal shows once, under the saved choice. While another tab is open, it shows here instead, in
          the same line. The member's row announces it, so this line doesn't. */}
      {refusal && tab !== tabFor(current?.action) && <p className={styles.composerRefusal}>{refusal}</p>}
      {error && <Banner tone="danger">{error}</Banner>}

      <div className={styles.composerBody} data-choices="">
        {tab === 'attack' && (
          <AttackChoices
            member={member}
            encounter={encounter}
            gear={gear}
            canBackStab={lists.canBackStab.includes(member.id)}
            ammunition={ammunition}
            judged={judged}
            ctx={ctx}
            current={current}
            refusal={refusal}
            pending={pending}
            onSubmit={submit}
          />
        )}
        {tab === 'cast' && (
          <CastChoices
            member={member}
            encounter={encounter}
            ctx={ctx}
            judged={judged}
            current={current}
            refusal={refusal}
            pending={pending}
            onSubmit={submit}
          />
        )}
        {tab === 'move' && (
          <MoveChoices
            member={member}
            encounter={encounter}
            ctx={ctx}
            judged={judged}
            current={current}
            refusal={refusal}
            pending={pending}
            onSubmit={submit}
          />
        )}
        {tab === 'item' && (
          <ItemChoices
            member={member}
            encounter={encounter}
            items={usable}
            ctx={ctx}
            judged={judged}
            current={current}
            refusal={refusal}
            pending={pending}
            onSubmit={submit}
          />
        )}
        {tab === 'ready' && (
          <ReadyChoices
            member={member}
            encounter={encounter}
            gear={gear}
            ctx={ctx}
            current={current}
            refusal={refusal}
            pending={pending}
            onSubmit={submit}
          />
        )}
        {tab === 'give' && (
          <GiveChoices
            member={member}
            encounter={encounter}
            gear={gear}
            ctx={ctx}
            judged={judged}
            current={current}
            refusal={refusal}
            pending={pending}
            onSubmit={submit}
          />
        )}
        {tab === 'wake' && (
          <WakeChoices
            member={member}
            sleepers={sleepers}
            ctx={ctx}
            judged={judged}
            current={current}
            refusal={refusal}
            pending={pending}
            onSubmit={submit}
          />
        )}
        {tab === 'turn' && (
          <TurnChoice
            member={member}
            encounter={encounter}
            refused={turning?.[0] ? refusalText(turning[0], ctx) : null}
            current={current}
            refusal={refusal}
            pending={pending}
            onSubmit={submit}
          />
        )}
        {tab === 'hide' && (
          <div className={styles.choiceRow}>
            <p className={styles.choiceHint}>
              {noReferee ? 'The game rolls in secret.' : 'The referee rolls in secret.'}
            </p>
            {current?.action === 'hide' && refusal && <span className={styles.tileRefusal}>{refusal}</span>}
            <Button
              size="sm"
              variant="secondary"
              icon="eye-off"
              loading={pending}
              disabled={hideRefusal !== null}
              disabledReason={hideRefusal ?? undefined}
              onClick={() => void submit({ action: 'hide' })}
            >
              Hide in shadows
            </Button>
          </div>
        )}
        {tab === 'hold' && (
          <div className={styles.choiceRow}>
            {current?.action === 'hold' && refusal && <span className={styles.tileRefusal}>{refusal}</span>}
            <Button
              size="sm"
              variant="secondary"
              icon="pause"
              loading={pending}
              onClick={() => void submit({ action: 'hold' })}
            >
              Hold this round
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * The keys that don't say the player is doing something else while the composer waits for bxapi's answer. A opens the next
 * member's actions, and does nothing while a member's actions are open.
 */
const IDLE_KEYS: ReadonlySet<string> = new Set([
  'Enter',
  'a',
  'A',
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'CapsLock',
]);

/** Whether an element is one that a person moves to: a stop of the Tab key, or part of an open dialog, menu, or list. */
function isControl(element: Element | null): boolean {
  return (
    element instanceof HTMLElement &&
    (element.tabIndex >= 0 ||
      element.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]') !== null)
  );
}

/** Whether bxapi refuses every attack of the member, at every target. An attack it hasn't judged isn't refused. */
function attacksRefused(candidates: readonly PreviewCandidate[], judged: JudgementLookup): boolean {
  const attacks = candidates.filter((each) => each.declaration.action === 'attack');
  return (
    attacks.length > 0 &&
    attacks.every((each) =>
      each.target_ids.every((id) => {
        const answer = judged.rejections(each.member_id, each.declaration, each.target_field, id);
        return answer !== null && answer.length > 0;
      }),
    )
  );
}

/** The first open choice of the tab on screen, or the tab itself when nothing on it is open. */
function firstChoice(composer: HTMLElement): HTMLElement | null {
  const open = ':not([aria-disabled="true"], :disabled)';
  return (
    composer.querySelector<HTMLElement>(`[data-choices] .${styles.tileButton}${open}`) ??
    composer.querySelector<HTMLElement>(`[data-choices] button${open}`) ??
    composer.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')
  );
}

/** A guard against a petrifying gaze, or none. */
type GazeChoice = 'none' | NonNullable<DeclarationBody['gaze_defense']>;

function gazeChoice(value: string): GazeChoice {
  return value === 'avert_eyes' || value === 'mirror' ? value : 'none';
}

function tabFor(action: string | undefined): ComposerTab | null {
  switch (action) {
    case 'attack':
      return 'attack';
    case 'cast':
      return 'cast';
    case 'move':
      return 'move';
    case 'use_item':
      return 'item';
    case 'ready_item':
      return 'ready';
    case 'give_item':
      return 'give';
    case 'wake':
      return 'wake';
    case 'turn_undead':
      return 'turn';
    case 'hide':
      return 'hide';
    case 'hold':
      return 'hold';
    default:
      return null;
  }
}

// Choice tiles -------------------------------------------------------------------------------------------------

interface TileProps {
  title: ReactNode;
  meta?: ReactNode;
  note?: ReactNode;
  /** Shows the note under a refusal too, for a fact that holds whether or not the choice is open. */
  keepNote?: boolean;
  disabledReason?: string | null;
  /** A refusal for where the member stands, shown as a badge, with its sentence for a screen reader. */
  position?: PositionRefusal | null;
  /** bxapi's refusal of the saved choice, shown in place of the note on the selected tile. */
  refusal?: string | null;
  icon?: IconName;
  label: string;
  onClick: () => void;
  pending?: boolean;
  selected?: boolean;
  /** A control under the description and outside the tile's button, such as the menu of one creature to strike. */
  footer?: ReactNode;
}

/** One choice, such as a target group. A disabled tile says why. */
function Tile({
  title,
  meta,
  note,
  keepNote = false,
  disabledReason,
  position,
  refusal,
  icon,
  label,
  onClick,
  pending,
  selected,
  footer,
}: TileProps) {
  const refused = Boolean(disabledReason) || Boolean(position);
  const disabled = refused || pending;
  // The label names the tile, so the note or the reason it shows is its description.
  const detail = useId();
  const kept = useId();
  const shownRefusal = selected ? refusal : null;
  const shown = Boolean(disabledReason || position || shownRefusal);
  // A kept note follows the reason the tile shows, and is described after it.
  const keptNote = keepNote && shown && note ? note : null;
  const described =
    [shown || note ? detail : null, keptNote ? kept : null].filter(Boolean).join(' ') || undefined;
  return (
    <Card
      padding="none"
      interactive={!disabled}
      selected={selected}
      className={cx(styles.tile, refused && styles.tileDisabled)}
    >
      <button
        type="button"
        className={styles.tileButton}
        aria-label={label}
        aria-describedby={described}
        aria-disabled={disabled || undefined}
        aria-pressed={selected}
        onClick={() => {
          if (!disabled) onClick();
        }}
      >
        <span className={styles.tileTitle}>
          {icon && <Icon name={icon} size={14} />}
          {title}
          {meta && <span className={styles.tileMeta}>{meta}</span>}
          {/* The sentence below says the same, once, for a screen reader. */}
          {position && (
            <span aria-hidden="true" className={cx(!meta && styles.tileBadgeEnd)}>
              <Badge tone="neutral">{position.badge}</Badge>
            </span>
          )}
        </span>
        {position ? (
          <span id={detail} className="visually-hidden">
            {position.sentence}
          </span>
        ) : disabledReason ? (
          <span id={detail} className={styles.tileReason}>
            {disabledReason}
          </span>
        ) : shownRefusal ? (
          <span id={detail} className={styles.tileRefusal}>
            {shownRefusal}
          </span>
        ) : (
          note && (
            <span id={detail} className={styles.tileNote}>
              {note}
            </span>
          )
        )}
        {keptNote && (
          <span id={kept} className={styles.tileNote}>
            {keptNote}
          </span>
        )}
      </button>
      {footer && <div className={styles.tileFooter}>{footer}</div>}
    </Card>
  );
}

/**
 * How far to scroll the board so a row comes into view, in pixels, positive to scroll down: as far as its bottom needs,
 * but never so far that its top leaves the board, so the row's first line stays in view when the row is taller than
 * the board (D-8).
 *
 * @param top - The row's top.
 * @param bottom - The row's bottom.
 * @param viewTop - The board's visible top.
 * @param viewBottom - The board's visible bottom.
 */
export function revealDelta(top: number, bottom: number, viewTop: number, viewBottom: number): number {
  if (top < viewTop) return top - viewTop;
  if (bottom > viewBottom) return Math.min(bottom - viewBottom, top - viewTop);
  return 0;
}

/**
 * The accessible name of a tile's creature menu: "Choose one goblin to attack", or, once a creature is chosen, its
 * visible text first, "Goblin 1, chosen. Choose one goblin to attack", so a speech user can say what they see (D-4).
 *
 * @param label - The group's label, such as "goblin".
 * @param verb - The tile's verb, such as "Close in and attack" or "Throw a flask of oil at".
 * @param chosen - The chosen creature's name, or `null`.
 */
export function creatureMenuName(label: string, verb: string, chosen: string | null): string {
  const action = `Choose one ${label} to ${verb.charAt(0).toLowerCase()}${verb.slice(1)}`;
  return chosen === null ? action : `${chosen}, chosen. ${action}`;
}

/** A creature the menu on a group's tile offers, with the section it sits in. */
export interface CreatureChoice {
  id: string;
  name: string;
  section: 'standing' | 'helpless' | 'fallen';
}

/**
 * The creatures of a group that bxapi's judgement accepts as the target of a tile's blow, in the order of the group's
 * `members` (spec 218, N-3 and N-6): a living creature stands, or is helpless when the view says so, and a defeated
 * one has fallen. A refused creature, and one that has fled, isn't offered. A view from an older engine has no
 * `helpless`, so every living creature stands (N-19).
 *
 * @param group - The group.
 * @param names - The encounter's creatures, with the names the composer writes.
 * @param accepted - Whether the judgement accepts a creature, `false` while there is no answer.
 */
export function creatureChoices(
  group: EncounterGroupView,
  names: readonly { id: string; name: string }[],
  accepted: (id: string) => boolean,
): CreatureChoice[] {
  return (group.members ?? []).flatMap((member): CreatureChoice[] => {
    if (member.status === 'fled' || !accepted(member.id)) return [];
    const name = names.find((n) => n.id === member.id)?.name ?? member.id;
    const section =
      member.status === 'defeated' ? 'fallen' : member.helpless === true ? 'helpless' : 'standing';
    return [{ id: member.id, name, section }];
  });
}

/**
 * Whether the menu offers a real choice (spec 218, N-4): two or more creatures, or one fallen creature. One standing
 * creature is the blow the tile already makes.
 */
export function offersCreatureChoice(choices: readonly CreatureChoice[]): boolean {
  return choices.length >= 2 || choices[0]?.section === 'fallen';
}

/**
 * Whether a saved declaration is the blow of this tile, as the tile's `selected` reads it: the same action at the same
 * group, with the same item for a use of an item, whichever creature it names.
 */
function isTileBlow(current: DeclarationBody, body: DeclarationBody): boolean {
  return (
    current.action === body.action &&
    current.target_group_id === body.target_group_id &&
    (body.item_id === undefined || current.item_id === body.item_id)
  );
}

const SECTION_TITLES: Record<CreatureChoice['section'], string> = {
  standing: 'Standing',
  helpless: 'Helpless',
  fallen: 'Fallen',
};

/**
 * The menu's entries (spec 218, N-6, N-7, and N-10): "Any goblin", a separator, then Standing, Helpless, and Fallen,
 * each only when it has creatures. Every creature and "Any goblin" is one radio entry, and the entry the saved
 * declaration names is checked: its creature, or "Any goblin" when it names none. A helpless or fallen creature's
 * name says so, because a screen reader doesn't read the section with each entry.
 *
 * @param label - The group's label, such as "goblin".
 * @param choices - The creatures, from {@link creatureChoices}.
 * @param checked - The creature the saved declaration names, `'any'` when it is this tile's blow at the group, or
 *   `null` when it is another choice.
 * @param choose - Declares the blow at a creature, or at the group with `null`.
 */
export function creatureMenuEntries(
  label: string,
  choices: readonly CreatureChoice[],
  checked: string | null,
  choose: (id: string | null) => void,
): MenuEntry[] {
  const entries: MenuEntry[] = [
    { type: 'radio', label: `Any ${label}`, checked: checked === 'any', onSelect: () => choose(null) },
    { type: 'separator' },
  ];
  for (const section of ['standing', 'helpless', 'fallen'] as const) {
    const list = choices.filter((choice) => choice.section === section);
    if (list.length === 0) continue;
    entries.push({ type: 'label', label: SECTION_TITLES[section] });
    for (const choice of list)
      entries.push({
        type: 'radio',
        label: choice.name,
        checked: checked === choice.id,
        onSelect: () => choose(choice.id),
        ...(section === 'standing' ? {} : { ariaLabel: `${choice.name}, ${section}` }),
      });
  }
  return entries;
}

interface CreatureMenuProps {
  group: EncounterGroupView;
  /** The tile's declaration at the group, without `targets`. */
  body: DeclarationBody;
  /** The tile's verb, such as "Close in and attack", for the menu's name. */
  verb: string;
  member: ActingMember;
  judged: JudgementLookup;
  current: DeclarationBody | null;
  pending: boolean;
  onSubmit: (body: DeclarationBody) => Promise<void>;
}

/**
 * The menu on a group's tile that names one of its creatures as the target (spec 218, section 1). It lists only the
 * creatures bxapi's judgement accepts, and is absent while the answer is out and when it offers no real choice.
 */
function CreatureMenu({ group, body, verb, member, judged, current, pending, onSubmit }: CreatureMenuProps) {
  const creatures = useEncounterCreatures();
  const phone = useMediaQuery(`(max-width: ${breakpoints.phone - 1}px)`);
  const choices = creatureChoices(
    group,
    creatures,
    (id) => judged.rejections(member.id, body, 'targets', id)?.length === 0,
  );
  if (!offersCreatureChoice(choices)) return null;
  const mine = current !== null && isTileBlow(current, body);
  const targets = mine ? (current.targets ?? []) : [];
  const named = targets.length === 1 ? targets[0] : undefined;
  const checked = !mine ? null : targets.length === 0 ? 'any' : (named ?? null);
  const chosen = named === undefined ? undefined : creatures.find((creature) => creature.id === named);
  const label = group.label;
  return (
    <DropdownMenu
      align="start"
      trigger={
        <Button
          size={phone ? 'md' : 'sm'}
          variant="ghost"
          icon="target"
          className={styles.creatureTrigger}
          disabled={pending}
          aria-label={creatureMenuName(label, verb, chosen?.name ?? null)}
        >
          {chosen ? chosen.name : isProperLabel(group.label) ? group.label : `One ${group.label}`}
        </Button>
      }
      items={creatureMenuEntries(
        label,
        choices,
        checked,
        (id) => void onSubmit(id === null ? body : { ...body, targets: [id] }),
      )}
    />
  );
}

/** A refusal that says the member can't reach a target from where they stand this round. */
interface PositionRefusal {
  /** The badge text, such as "Too far". */
  badge: string;
  /** bxapi's refusal, in words. */
  sentence: string;
}

/** How a target row shows bxapi's refusal of it: a badge for where the member stands, or a reason. */
interface RowVerdict {
  position: PositionRefusal | null;
  disabledReason: string | null;
}

const OPEN: RowVerdict = { position: null, disabledReason: null };

/**
 * How a target row shows bxapi's judgement: open while there's no answer or when the session would accept it, a
 * badge for a refusal about where the member stands, and the refusal's text for any other.
 *
 * @param rejections - bxapi's rejections at the target, or `null` with no answer.
 * @param ctx - The text context.
 * @param target - The ID of the group that the row is for, if it's for a group.
 */
function rowVerdict(
  rejections: readonly CandidateRejection[] | null,
  ctx: TextContext,
  target: string | null = null,
): RowVerdict {
  const first = rejections?.[0];
  if (!first) return OPEN;
  const sentence = refusalText(first, ctx, target);
  const badge = positionBadge(first.code);
  return badge
    ? { position: { badge, sentence }, disabledReason: null }
    : { position: null, disabledReason: sentence };
}

function groupTitle(group: EncounterGroupView): string {
  return groupHeading(viewLabels(group));
}

/** The tile's meta line: the count, when the group isn't one named individual, and the distance. */
function GroupMeta({
  group,
  memberId,
  move = false,
}: {
  group: EncounterGroupView;
  memberId: string;
  move?: boolean;
}) {
  const view = usePlayerView();
  const declarations = useDeclarations();
  const projection = currentProjection(declarations, useRevision());
  const distance = memberDistance(group, memberId);
  if (view?.location.kind === 'wilderness') {
    const advance =
      declarations?.declarations[memberId]?.target_group_id === group.id
        ? projection?.advance_feet[memberId]
        : undefined;
    const facts = rangeFacts(
      group.member_distance_feet[memberId],
      view.encounter?.advance_feet[memberId],
      advance,
    );
    return (
      <span className={styles.rangeFacts}>
        {battleCount(viewLabels(group))}
        {facts.map((fact) => (
          <span key={fact}>{fact}</span>
        ))}
      </span>
    );
  }
  if (move) return formatFeet(distance, 'short');
  const badge = battleCount(viewLabels(group));
  return badge ? `${badge} · ${formatFeet(distance, 'short')}` : formatFeet(distance, 'short');
}

function groupConditions(group: EncounterGroupView): string | null {
  const parts = Object.entries(group.condition_counts).map(
    ([condition, count]) => `${count} ${conditionLabel(condition).toLowerCase()}`,
  );
  return parts.length > 0 ? parts.join(', ') : null;
}

interface ChoiceProps {
  member: ActingMember;
  encounter: EncounterView;
  /** The member's saved declaration, to mark the choice it names. */
  current?: DeclarationBody | null;
  /** bxapi's refusal of the saved declaration, shown under the choice it names. */
  refusal?: string | null;
  pending: boolean;
  onSubmit: (body: DeclarationBody) => Promise<void>;
}

// Attack -------------------------------------------------------------------------------------------------------

/** The Select value of the plain kind of ammunition, which a declaration leaves out. */
const PLAIN_AMMUNITION = 'plain';

/** A kind of ammunition as the Attack tab names it: "Silver tipped arrows, 6" (spec B-2). */
export function ammunitionLabel(kind: AmmunitionKind): string {
  return `${capitalize(kind.plural)}, ${kind.count}`;
}

/** What the **Back-stab** box says about a back-stab, by what makes it legal. */
const STAB_DESCRIPTIONS: Record<'surprise' | 'hiding', (name: string) => string> = {
  surprise: () => 'Strike by surprise.',
  hiding: (name) => `Back-stab if ${name} is hidden.`,
};

function AttackChoices({
  member,
  encounter,
  gear,
  canBackStab,
  ammunition,
  judged,
  ctx,
  current = null,
  refusal = null,
  pending,
  onSubmit,
}: ChoiceProps & {
  gear: MemberGear;
  canBackStab: boolean;
  ammunition: readonly CatalogAmmunition[];
  judged: JudgementLookup;
  ctx: TextContext;
}) {
  // bxapi lists who can back-stab this round. A saved back-stab stays visible so the player can change it, and the
  // row shows bxapi's reason when it won't work.
  const savedAttack = current?.action === 'attack' ? current : null;
  const canStab = canBackStab || savedAttack?.back_stab === true;
  // A saved attack keeps its choice. Otherwise a member in the list starts on a back-stab, the reason they're in it.
  const [stab, setStab] = useState(savedAttack ? savedAttack.back_stab === true : canBackStab);
  const stabbing = stab && canStab;
  // A saved back-stab that neither allows has bxapi's refusal to explain it.
  const cause = backStabCause(encounter, member.id);
  // The ammunition a shot fires: a saved shot's kind, and otherwise the plain kind. A kind the member no longer
  // carries, such as a stack fired off, reads as the plain kind.
  const [ammunitionChoice, setAmmunition] = useState<string | null>(savedAttack?.ammunition_id ?? null);
  const shotWith = (weapon: string | null) => {
    const launcher = launcherOf(gear, weapon, ammunition);
    const kinds = ammunitionKinds(gear, launcher, ammunition);
    const ammunitionId = kinds.some((kind) => kind.id === ammunitionChoice) ? ammunitionChoice : null;
    const attacks = weaponAttacks(member, encounter, gear, weapon, stabbing);
    return { kinds, ammunitionId, options: withAmmunition(attacks, launcher, ammunitionId) };
  };
  const groups = liveGroups(encounter);
  // The list names the weapon it starts on. The start holds while bxapi judges the plan again, so another member's
  // action never changes the weapon under the player's hand. It is chosen again when the round or the weapons in hand change.
  const hand = `${encounter.battle_round} ${stabbing} ${gear.wielded.map((weapon) => weapon.id).join(' ')}`;
  const [picked, setPicked] = useState<string | null>(null);
  const [started, setStarted] = useState<{ hand: string; weapon: string | null } | null>(null);
  const settled = started?.hand === hand ? started : null;
  const start =
    settled?.weapon ??
    startingWeapon(
      gear,
      savedAttack?.weapon_id ?? null,
      (id) => shotWith(id).options,
      (option) =>
        groups.some(
          (group) => judged.rejections(member.id, option.body, 'target_group_id', group.id)?.length === 0,
        ),
    );
  if (settled === null && !judged.pending && !judged.unavailable) setStarted({ hand, weapon: start });
  const ownPick = gear.wielded.some((weapon) => weapon.id === picked) ? picked : null;
  const chosen = ownPick ?? start;
  const { kinds, ammunitionId, options: listed } = shotWith(chosen);
  // Until the player picks a weapon, a group that the listed one can't attack takes another weapon in hand.
  const options =
    chosen === null || ownPick !== null
      ? listed
      : withOtherWeapons(
          listed,
          gear.wielded.filter(({ id }) => id !== chosen).flatMap(({ id }) => shotWith(id).options),
        );
  const [onlyKind] = kinds;
  return (
    <div className={styles.choiceStack}>
      {(gear.wielded.length > 1 || canStab || kinds.length > 0) && (
        <div className={cx(styles.optionRow, styles.attackOptions)}>
          {chosen !== null && (
            <Select
              size="sm"
              className={styles.compactSelect}
              aria-label="Weapon"
              value={chosen}
              onValueChange={setPicked}
              options={gear.wielded.map((w) => ({
                value: w.id,
                label: capitalize(w.name.replace(/^(a|an) /, '')),
              }))}
            />
          )}
          {kinds.length > 1 ? (
            <Select
              size="sm"
              className={styles.compactSelect}
              aria-label="Ammunition"
              value={ammunitionId ?? PLAIN_AMMUNITION}
              onValueChange={(value) => setAmmunition(value === PLAIN_AMMUNITION ? null : value)}
              options={kinds.map((kind) => ({
                value: kind.id ?? PLAIN_AMMUNITION,
                label: ammunitionLabel(kind),
              }))}
            />
          ) : (
            onlyKind && <span className={styles.ammunitionNote}>{ammunitionLabel(onlyKind)}</span>
          )}
          {canStab && (
            <Checkbox
              label="Back-stab"
              description={cause === null ? undefined : STAB_DESCRIPTIONS[cause](member.name)}
              checked={stab}
              onCheckedChange={setStab}
            />
          )}
        </div>
      )}
      <div className={styles.tiles}>
        {groups.map((group) => {
          // One row per group: the first attack bxapi's preview accepts there. With no answer, the row offers the
          // first attack, and bxapi's refusal shows once it's declared.
          const answers = options.map((option) =>
            judged.rejections(member.id, option.body, 'target_group_id', group.id),
          );
          const judgedHere = answers.some((answer) => answer !== null);
          const acceptedAt = answers.findIndex((answer) => answer !== null && answer.length === 0);
          const closeAt = options.findIndex((option) => option.close);
          const shownAt = acceptedAt >= 0 ? acceptedAt : judgedHere && closeAt >= 0 ? closeAt : 0;
          const option = options[shownAt];
          if (!option) return null;
          const verdict = acceptedAt >= 0 ? OPEN : rowVerdict(answers[shownAt] ?? null, ctx, group.id);
          const kind = judged.attackKind(member.id, option.body, group.id);
          const manner = attackManner(option, kind);
          const distance = memberDistance(group, member.id);
          const conditions = groupConditions(group);
          const note = acceptedAt >= 0 ? attackNote(option, manner) : null;
          return (
            <Tile
              key={group.id}
              footer={
                <CreatureMenu
                  group={group}
                  body={{ ...option.body, target_group_id: group.id }}
                  verb={attackMenuVerb(option, manner)}
                  member={member}
                  judged={judged}
                  current={current}
                  pending={pending}
                  onSubmit={onSubmit}
                />
              }
              icon={manner === 'throw' ? 'target' : manner === 'shoot' ? 'weapon-bow' : 'weapon-sword'}
              title={groupTitle(group)}
              meta={<GroupMeta group={group} memberId={member.id} />}
              note={
                note && conditions
                  ? `${note} ${capitalize(conditions)}.`
                  : (note ?? (conditions ? `${capitalize(conditions)}.` : null))
              }
              disabledReason={verdict.disabledReason}
              position={verdict.position}
              refusal={refusal}
              label={`${attackVerb(option, manner)}: ${theGroup(viewLabels(group))}, ${formatFeet(distance)} away`}
              selected={current?.action === 'attack' && current.target_group_id === group.id}
              pending={pending}
              onClick={() => void onSubmit({ ...option.body, target_group_id: group.id })}
            />
          );
        })}
      </div>
    </div>
  );
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Cast ---------------------------------------------------------------------------------------------------------

function CastChoices({
  member,
  encounter,
  ctx,
  judged,
  current = null,
  refusal = null,
  pending,
  onSubmit,
}: ChoiceProps & { ctx: TextContext; judged: JudgementLookup }) {
  const { view } = useSpellScene(member.id, ctx);
  const spells = battleSpells(member, view);
  // A saved cast opens on its spell, so its refusal shows under it.
  const saved = current?.action === 'cast' ? current : null;
  const [choice, setChoice] = useState(() =>
    Math.max(
      0,
      spells.findIndex((spell) => spell.spellId === saved?.spell_id),
    ),
  );
  const selected = spells[choice] ?? spells[0];
  return (
    <div className={styles.choiceStack}>
      <div className={styles.optionRow} role="group" aria-label="Memorized spells">
        {spells.map((spell, index) => (
          <Button
            key={`${spell.spellId}-${spell.reversed}`}
            size="sm"
            variant={index === choice ? 'primary' : 'secondary'}
            aria-pressed={index === choice}
            icon="spell"
            onClick={() => setChoice(index)}
          >
            {capitalize(spellFormName(spell.spellId, spell.reversed, ctx))}
            {spell.copies > 1 ? ` ×${spell.copies}` : ''}
          </Button>
        ))}
      </div>
      {selected && (
        <SpellTargets
          key={`${selected.spellId}-${selected.reversed}`}
          member={member}
          encounter={encounter}
          spellId={selected.spellId}
          memorizedReversed={selected.reversed}
          ctx={ctx}
          judged={judged}
          current={saved?.spell_id === selected.spellId ? saved : null}
          refusal={saved?.spell_id === selected.spellId ? refusal : null}
          pending={pending}
          onSubmit={onSubmit}
        />
      )}
    </div>
  );
}

function SpellTargets({
  member,
  encounter,
  spellId,
  memorizedReversed,
  ctx,
  judged,
  current = null,
  refusal = null,
  pending,
  onSubmit,
}: ChoiceProps & { spellId: string; memorizedReversed: boolean; ctx: TextContext; judged: JudgementLookup }) {
  const entry = useSpellDetail(spellId);
  const { view } = useSpellScene(member.id, ctx);
  const creatures = useEncounterCreatures();
  const spell = entry.data;
  const [modeKey, setModeKey] = useState<string | null>(null);
  const [reversed, setReversed] = useState(memorizedReversed);
  const [targets, setTargets] = useState<string[]>([]);
  // The missiles the player aimed, by picker. An unset picker aims at the first monster bxapi accepts.
  const [aimed, setAimed] = useState<Record<number, string>>({});
  // A reversed form has its own ways to cast it, with their own keys.
  const form = reversed && spell?.reversed_form ? spell.reversed_form : spell;
  const modes = battleUsages(view, spellId, reversed);
  const mode = chosenUsage(modes, modeKey);
  if (entry.loading) return <Skeleton lines={2} />;
  if (!spell || !mode)
    return <p className={styles.choiceHint}>This spell&apos;s details didn&apos;t load.</p>;

  const targeting = mode.targeting ?? null;
  const name = capitalize(spellFormName(spellId, reversed, ctx));
  // A divine caster chooses the form as they cast. An arcane caster chose it when memorizing the copy.
  const choosesForm =
    spell.reversed_form &&
    battleUsages(view, spellId, true).length > 0 &&
    member.reverses_at === 'cast' &&
    !memorizedReversed;
  const base = castBody(spellId, mode.key, reversed);
  const modeOptions = usageOptions(modes, name);
  // The catalog's usage of the same key, for its words and its effect.
  const prose = form?.modes.find((m) => m.key === mode.key);
  // The panel offers the side the spell is meant for, and the party when the catalog doesn't tell. The session still
  // checks the target.
  const atMonsters = spellSide(prose) === 'monsters';
  const atParty = !atMonsters;
  // A view recorded before osrlib 2.12 has no counts, and the composer then leaves the count to bxapi.
  const missiles = memberMissileCount(member, spellId, reversed, mode);
  const plan = targetPlan(mode, missiles);
  const single = targeting === 'single' || plan.kind === 'one';
  const toggle = (id: string) =>
    setTargets((list) => (list.includes(id) ? list.filter((t) => t !== id) : single ? [id] : [...list, id]));
  // A usage names a group when its `target_group` is `required` or `optional`, and an area usage can be centred on
  // a member instead (spec 217, C-12 and C-13). Which side it helps is the player's choice: no view field says.
  const byGroup = mode.target_group !== 'none';
  const area = targeting === 'area';
  const byTargets = !byGroup && !area && (targeting === 'single' || targeting === 'up_to_n');
  // bxapi judges each target alone, and for a usage that takes one target per missile it says whether that target
  // can take one missile. A missile picker offers the targets with no rejection.
  const targetRejections = (id: string) => judged.rejections(member.id, base, 'targets', id);
  const chipReason = (id: string) => {
    const first = targetRejections(id)?.[0];
    return first ? refusalText(first, ctx) : null;
  };

  const living = encounter.declarers;
  const groupsById = new Map(liveGroups(encounter).map((g) => [g.id, g]));
  // Every living monster the player view lists, by its ID.
  const monsters = creatures.flatMap((creature) => {
    const group = groupsById.get(creature.group_id);
    return group && creature.status === 'alive' ? [{ creature, group }] : [];
  });
  const firstAccepted = monsters.find(({ creature }) => targetRejections(creature.id)?.length === 0);
  const pickers =
    byTargets && plan.kind === 'missiles' && monsters.length > 0
      ? Array.from(
          { length: plan.count },
          (_, index) => aimed[index] ?? firstAccepted?.creature.id ?? monsters[0]?.creature.id ?? '',
        )
      : null;
  const chosenTargets = pickers ?? targets;
  const castReason = pickers ? (pickers.map(chipReason).find((reason) => reason !== null) ?? null) : null;

  return (
    <div className={styles.choiceStack}>
      <p className={styles.choiceHint}>
        {spellRangeText(spell)}
        {form?.duration ? ` · ${form.duration}` : ''}
        {/* With several modes, each radio below names its mode, so the hint stops at the range and duration. */}
        {modes.length > 1 ? '' : ` · ${withoutPointers(firstSentence(prose?.prose || spell.intro))}`}
      </p>
      {(modes.length > 1 || choosesForm) && (
        <div className={styles.optionRow}>
          {modes.length > 1 && (
            // A vertical list keeps every mode's full label on screen, however long bxapi words it.
            <RadioGroup
              aria-label={`How to cast ${name}`}
              value={mode.key}
              onValueChange={(value) => {
                setModeKey(value);
                setTargets([]);
                setAimed({});
              }}
              options={modeOptions}
            />
          )}
          {choosesForm && spell.reversed_form && (
            <Checkbox
              label={`Cast the reverse (${spell.reversed_form.name})`}
              checked={reversed}
              onCheckedChange={(checked) => {
                setReversed(checked);
                setModeKey(null);
                setTargets([]);
                setAimed({});
              }}
            />
          )}
        </div>
      )}

      {byGroup && (
        <div className={styles.tiles}>
          {liveGroups(encounter).map((group) => {
            const verdict = rowVerdict(
              judged.rejections(member.id, base, 'target_group_id', group.id),
              ctx,
              group.id,
            );
            return (
              <Tile
                key={group.id}
                icon="spell"
                title={groupTitle(group)}
                meta={<GroupMeta group={group} memberId={member.id} />}
                disabledReason={verdict.disabledReason}
                position={verdict.position}
                refusal={refusal}
                selected={current?.target_group_id === group.id}
                label={`Cast ${name} at ${theGroup(viewLabels(group))}`}
                pending={pending}
                onClick={() => void onSubmit({ ...base, target_group_id: group.id })}
              />
            );
          })}
        </div>
      )}

      {area && (
        <AreaCentres
          member={member}
          encounter={encounter}
          name={name}
          base={base}
          ctx={ctx}
          judged={judged}
          current={current}
          pending={pending}
          onSubmit={onSubmit}
        />
      )}

      {!byGroup && !byTargets && !area && (
        <div className={styles.choiceRow}>
          <Button
            size="sm"
            variant="secondary"
            icon="spell"
            loading={pending}
            onClick={() => void onSubmit(base)}
          >
            Cast {name}
          </Button>
          {refusal && <span className={styles.tileRefusal}>{refusal}</span>}
        </div>
      )}

      {byTargets && (
        <>
          {atParty && !pickers && (
            <div className={styles.chipGroup} role="group" aria-label="Party members">
              <span className={styles.chipLabel}>Party</span>
              {living.map((id) => {
                const reason = chipReason(id);
                return (
                  <Button
                    key={id}
                    size="sm"
                    variant={targets.includes(id) ? 'primary' : 'ghost'}
                    aria-pressed={targets.includes(id)}
                    disabled={reason !== null}
                    disabledReason={reason}
                    onClick={() => toggle(id)}
                  >
                    {id === member.id ? `${memberName(id, ctx)} (self)` : memberName(id, ctx)}
                  </Button>
                );
              })}
            </div>
          )}
          {atMonsters && monsters.length > 0 && !pickers && (
            <div className={styles.chipGroup} role="group" aria-label="Enemies">
              <span className={styles.chipLabel}>Enemies</span>
              {monsters.map(({ creature }) => {
                const chosen = targets.includes(creature.id);
                const reason = chipReason(creature.id);
                return (
                  <Button
                    key={creature.id}
                    size="sm"
                    variant={chosen ? 'primary' : 'ghost'}
                    aria-pressed={chosen}
                    disabled={reason !== null}
                    disabledReason={reason}
                    onClick={() => toggle(creature.id)}
                  >
                    {creature.name}
                  </Button>
                );
              })}
            </div>
          )}
          {pickers && (
            <div className={styles.missilePickers}>
              <SectionLabel level="none">Missiles</SectionLabel>
              {pickers.map((value, index) => (
                <Select
                  // The pickers are a fixed list, one per missile, so the index is their identity.
                  key={`missile-${index}`}
                  size="sm"
                  aria-label={`Missile ${index + 1}`}
                  value={value}
                  onValueChange={(id) => setAimed((list) => ({ ...list, [index]: id }))}
                  options={monsters.map(({ creature }) => {
                    const first = targetRejections(creature.id)?.[0];
                    // A position refusal reads as its badge, and any other as the refusal's text, as a chip gives it.
                    const description = first ? (positionBadge(first.code) ?? refusalText(first, ctx)) : null;
                    return {
                      value: creature.id,
                      label: creature.name,
                      disabled: first !== undefined,
                      ...(description ? { description } : {}),
                    };
                  })}
                />
              ))}
            </div>
          )}
          <div className={styles.choiceRow}>
            <Button
              size="sm"
              variant="secondary"
              icon="spell"
              loading={pending}
              disabled={chosenTargets.length === 0 || castReason !== null}
              disabledReason={castReason ?? 'Choose a target first.'}
              onClick={() => void onSubmit({ ...base, targets: chosenTargets })}
            >
              Cast {name}
              {chosenTargets.length > 0
                ? ` at ${chosenTargets.length === 1 ? targetName(chosenTargets[0] ?? '', ctx) : `${chosenTargets.length} targets`}`
                : ''}
            </Button>
            {refusal && (current?.targets ?? []).length > 0 && (
              <span className={styles.tileRefusal}>{refusal}</span>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * The member a saved declaration centres this area usage on, or `null`. Usage keys repeat across spells (`damage` is
 * both *fire ball* and *lightning bolt*), so the saved cast must name the same spell, the same usage, and the same
 * form, reversed or not (A-4). A cast with no target centres on its caster.
 *
 * @param casterId - The caster.
 * @param current - The saved declaration, or `null`.
 * @param base - The cast this panel declares, without targets.
 */
export function savedCentre(
  casterId: string,
  current: DeclarationBody | null,
  base: DeclarationBody,
): string | null {
  if (
    current?.action !== 'cast' ||
    current.spell_id !== base.spell_id ||
    current.spell_mode !== base.spell_mode ||
    (current.reversed === true) !== (base.reversed === true) ||
    current.target_group_id
  )
    return null;
  const targets = current.targets ?? [];
  if (targets.length === 0) return casterId;
  return targets.length === 1 ? (targets[0] ?? null) : null;
}

/**
 * The members an area spell can be centred on, each as bxapi judges it (spec 217, C-14 to C-17): a member it accepts
 * is a button, a member it refuses because the usage centres only on its caster isn't shown, and a member it refuses
 * for another reason is a disabled button with the reason. The caster's button sends no target, as the session
 * centres such a cast on the caster.
 */
function AreaCentres({
  member,
  encounter,
  name,
  base,
  ctx,
  judged,
  current = null,
  pending,
  onSubmit,
}: ChoiceProps & { name: string; base: DeclarationBody; ctx: TextContext; judged: JudgementLookup }) {
  const [saving, setSaving] = useState<string | null>(null);
  const saved = savedCentre(member.id, current, base);
  const centres = encounter.declarers.flatMap((id) => {
    const first = judged.rejections(member.id, base, 'targets', id)?.[0];
    if (first?.code === 'battle.declaration.area_around_caster') return [];
    return [{ id, reason: first ? refusalText(first, ctx) : null }];
  });
  if (centres.length === 0) return null;
  return (
    <div className={styles.chipGroup} role="group" aria-label="Centred on a party member">
      <span className={styles.chipLabel}>Centred on</span>
      {centres.map(({ id, reason }) => {
        const self = id === member.id;
        const chosen = saved === id;
        return (
          <Button
            key={id}
            size="sm"
            className={styles.centreChip}
            variant={chosen ? 'primary' : 'ghost'}
            aria-pressed={chosen}
            aria-label={`Cast ${name} centred on ${memberName(id, ctx)}${self ? ' (self)' : ''}`}
            loading={pending && saving === id}
            disabled={reason !== null}
            disabledReason={reason}
            onClick={() => {
              setSaving(id);
              void onSubmit(self ? { ...base, targets: [] } : { ...base, targets: [id] });
            }}
          >
            {self ? `${memberName(id, ctx)} (self)` : memberName(id, ctx)}
          </Button>
        );
      })}
    </div>
  );
}

function targetName(id: string, ctx: TextContext): string {
  return id.startsWith('character-') ? memberName(id, ctx) : monsterName(id, ctx);
}

function firstSentence(text: string): string {
  const line = text.split('\n')[0] ?? '';
  const match = /^(.*?[.!?])(\s|$)/.exec(line);
  return (match?.[1] ?? line).trim();
}

// Move ---------------------------------------------------------------------------------------------------------

function MoveChoices({
  member,
  encounter,
  ctx,
  judged,
  current = null,
  refusal = null,
  pending,
  onSubmit,
}: ChoiceProps & { ctx: TextContext; judged: JudgementLookup }) {
  const wilderness = usePlayerView()?.location.kind === 'wilderness';
  const moving = current?.action === 'move' ? current.move : null;
  const [replacement, setReplacement] = useState('none');
  const immobile = encounter.immobile.includes(member.id);
  const stuck = immobile ? `${member.name} can't move this round.` : null;
  const others = encounter.declarers.filter((id) => id !== member.id);
  const away = (move: 'fighting_withdrawal' | 'retreat'): DeclarationBody => ({
    action: 'move',
    move,
    ...(replacement !== 'none' ? { replacement_id: replacement } : {}),
  });
  return (
    <div className={styles.choiceStack}>
      <div className={styles.tiles}>
        {liveGroups(encounter).map((group) => {
          // bxapi's preview judges each close, so the tile is disabled only on its refusal.
          const verdict = rowVerdict(
            judged.rejections(member.id, CLOSE_BODY, 'target_group_id', group.id),
            ctx,
            group.id,
          );
          return (
            <Tile
              key={group.id}
              icon="footprints"
              title={`Close in on ${theGroup(viewLabels(group))}`}
              meta={<GroupMeta group={group} memberId={member.id} move />}
              disabledReason={verdict.disabledReason}
              position={verdict.position}
              refusal={refusal}
              label={`Close in on ${theGroup(viewLabels(group))}`}
              selected={moving === 'close' && current?.target_group_id === group.id}
              pending={pending}
              onClick={() => void onSubmit({ ...CLOSE_BODY, target_group_id: group.id })}
            />
          );
        })}
        <Tile
          icon="shield"
          title="Fighting withdrawal"
          note="Back away facing the enemy."
          disabledReason={stuck}
          refusal={refusal}
          label="Fighting withdrawal"
          selected={moving === 'fighting_withdrawal'}
          pending={pending}
          onClick={() => void onSubmit(away('fighting_withdrawal'))}
        />
        <Tile
          icon="footprints"
          title="Retreat"
          note={wilderness ? 'A failed attempt to escape can cost the party a day.' : 'Turn and run.'}
          disabledReason={stuck}
          refusal={refusal}
          label="Retreat"
          selected={moving === 'retreat'}
          pending={pending}
          onClick={() => void onSubmit(away('retreat'))}
        />
      </div>
      {others.length > 0 && (
        <div className={styles.optionRow}>
          <Field label="Trade places with">
            <Select
              size="sm"
              className={styles.compactSelect}
              value={replacement}
              onValueChange={setReplacement}
              options={[
                { value: 'none', label: 'No one' },
                ...others.map((id) => ({ value: id, label: memberName(id, ctx) })),
              ]}
            />
          </Field>
        </div>
      )}
    </div>
  );
}

// Items --------------------------------------------------------------------------------------------------------

function ItemChoices({
  member,
  encounter,
  items,
  ctx,
  judged,
  current = null,
  refusal = null,
  pending,
  onSubmit,
}: ChoiceProps & { items: CarriedItem[]; ctx: TextContext; judged: JudgementLookup }) {
  const used = current?.action === 'use_item' ? current : null;
  // The refusal of a saved use, for the item it names.
  const refusalFor = (itemId: string) => (used?.item_id === itemId ? refusal : null);
  const [drinker, setDrinker] = useState<Record<string, string>>({});
  const { view } = useSpellScene(member.id, ctx);
  // Which scrolls to read reversed: a saved reversed read starts checked.
  const [reversed, setReversed] = useState<Record<string, boolean>>(() =>
    used?.item_id && used.reversed === true ? { [used.item_id]: true } : {},
  );
  return (
    <div className={styles.itemList}>
      {items.map((item) => {
        const label = capitalize(item.name);
        const quantity = item.quantity > 1 ? ` ×${item.quantity}` : '';
        if (item.kind === 'potion') {
          const who = drinker[item.id] ?? member.id;
          return (
            <div key={item.id} className={styles.itemRow}>
              <span className={styles.itemName}>
                <Icon name="potion" size={14} /> {label}
                {quantity}
              </span>
              <Select
                size="sm"
                aria-label={`Who drinks ${item.name}`}
                value={who}
                onValueChange={(value) => setDrinker((d) => ({ ...d, [item.id]: value }))}
                options={[
                  { value: member.id, label: `${member.name} drinks it` },
                  ...encounter.declarers
                    .filter((id) => id !== member.id)
                    .map((id) => ({ value: id, label: `Give it to ${memberName(id, ctx)}` })),
                ]}
              />
              <Button
                size="sm"
                variant="secondary"
                loading={pending}
                onClick={() =>
                  void onSubmit({
                    action: 'use_item',
                    item_id: item.id,
                    ...(who !== member.id ? { targets: [who] } : {}),
                  })
                }
              >
                Drink
              </Button>
              {refusalFor(item.id) && <span className={styles.tileRefusal}>{refusalFor(item.id)}</span>}
            </div>
          );
        }
        if (item.kind === 'scroll') {
          // The spell a read takes is the first left on the scroll. A spell with a reversed form can be read reversed
          // (spec B-10), and the preview judges the reversed form once it's declared.
          const spellId = item.spells?.[0];
          const reverseName = spellId === undefined ? undefined : view?.reversed_spell_names?.[spellId];
          const reading = reverseName !== undefined && reversed[item.id] === true;
          return (
            <div key={item.id} className={styles.itemRow}>
              <span className={styles.itemName}>
                <Icon name="scroll" size={14} /> {label}
                {quantity}
              </span>
              <span className={styles.itemNote}>Casts the first spell remaining on the scroll.</span>
              {reverseName !== undefined && (
                <Checkbox
                  label={`Read the reverse (${reverseName})`}
                  checked={reading}
                  onCheckedChange={(checked) => setReversed((r) => ({ ...r, [item.id]: checked }))}
                />
              )}
              <Button
                size="sm"
                variant="secondary"
                loading={pending}
                onClick={() =>
                  void onSubmit({
                    action: 'use_item',
                    item_id: item.id,
                    ...(reading ? { reversed: true } : {}),
                  })
                }
              >
                Read
              </Button>
              {refusalFor(item.id) && <span className={styles.tileRefusal}>{refusalFor(item.id)}</span>}
            </div>
          );
        }
        const thrown = item.kind === 'splash';
        return (
          <div key={item.id} className={styles.itemBlock}>
            <span className={styles.itemName}>
              <Icon name={thrown ? 'target' : 'wand'} size={14} /> {label}
              {quantity}
            </span>
            <div className={styles.tiles}>
              {liveGroups(encounter).map((group) => {
                const distance = memberDistance(group, member.id);
                const verdict = rowVerdict(
                  judged.rejections(member.id, itemUseBody(item.id), 'target_group_id', group.id),
                  ctx,
                  group.id,
                );
                return (
                  <Tile
                    key={group.id}
                    footer={
                      thrown || item.kind === 'staff' ? (
                        <CreatureMenu
                          group={group}
                          body={{ ...itemUseBody(item.id), target_group_id: group.id }}
                          verb={
                            thrown
                              ? `Throw ${declaredItem(item.id, { wielded: [], items }, ctx)} at`
                              : `Strike with ${indefiniteItem(item.name)}`
                          }
                          member={member}
                          judged={judged}
                          current={used}
                          pending={pending}
                          onSubmit={onSubmit}
                        />
                      ) : undefined
                    }
                    title={groupTitle(group)}
                    meta={<GroupMeta group={group} memberId={member.id} />}
                    disabledReason={verdict.disabledReason}
                    position={verdict.position}
                    note={
                      thrown
                        ? `Throws it ${formatFeet(distance)}.`
                        : `Aims it at ${theGroup(viewLabels(group))}.`
                    }
                    label={`${thrown ? 'Throw' : 'Use'} ${item.name} at ${theGroup(viewLabels(group))}`}
                    selected={used?.item_id === item.id && used.target_group_id === group.id}
                    refusal={refusalFor(item.id)}
                    pending={pending}
                    onClick={() => void onSubmit({ ...itemUseBody(item.id), target_group_id: group.id })}
                  />
                );
              })}
              {!thrown && (
                <Tile
                  title="No target"
                  note="Use an effect that isn't aimed at an enemy."
                  label={`Use ${item.name} without a target`}
                  selected={
                    used?.item_id === item.id && !used.target_group_id && (used.targets ?? []).length === 0
                  }
                  refusal={refusalFor(item.id)}
                  pending={pending}
                  onClick={() => void onSubmit({ action: 'use_item', item_id: item.id })}
                />
              )}
              {item.kind === 'staff' &&
                encounter.declarers
                  .filter((id) => id !== member.id)
                  .map((id) => {
                    const gap = memberGap(encounter, member.id, id);
                    const verdict = rowVerdict(
                      judged.rejections(member.id, itemUseBody(item.id), 'targets', id),
                      ctx,
                    );
                    return (
                      <Tile
                        key={id}
                        title={memberName(id, ctx)}
                        meta={gap === null ? undefined : formatFeet(gap, 'short')}
                        disabledReason={verdict.disabledReason}
                        position={verdict.position}
                        label={`Use ${item.name} on ${memberName(id, ctx)}`}
                        selected={used?.item_id === item.id && used.targets?.[0] === id}
                        refusal={refusalFor(item.id)}
                        pending={pending}
                        onClick={() => void onSubmit({ ...itemUseBody(item.id), targets: [id] })}
                      />
                    );
                  })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function GiveChoices({
  member,
  encounter,
  gear,
  ctx,
  judged,
  current = null,
  refusal = null,
  pending,
  onSubmit,
}: ChoiceProps & { gear: MemberGear; ctx: TextContext; judged: JudgementLookup }) {
  const given = current?.action === 'give_item' ? current : null;
  // The choice is read against the gear on every render, so an item given away meanwhile never stays chosen.
  const [chosenItem, setItemId] = useState(given?.item_id ?? '');
  const itemId = gear.items.some((item) => item.id === chosenItem) ? chosenItem : (gear.items[0]?.id ?? '');
  const others = encounter.declarers.filter((id) => id !== member.id);
  return (
    <div className={styles.choiceStack}>
      <div className={styles.optionRow}>
        <Select
          size="sm"
          className={styles.compactSelect}
          aria-label="Item to give"
          value={itemId}
          onValueChange={setItemId}
          options={gear.items.map((item) => ({
            value: item.id,
            label: `${capitalize(item.name)}${item.quantity > 1 ? ` (one of ${item.quantity})` : ''}`,
          }))}
        />
      </div>
      <div className={styles.tiles}>
        {others.map((id) => {
          const gap = memberGap(encounter, member.id, id);
          const verdict = rowVerdict(judged.rejections(member.id, giveBody(itemId), 'targets', id), ctx);
          return (
            <Tile
              key={id}
              icon="hand"
              title={memberName(id, ctx)}
              meta={gap === null ? undefined : formatFeet(gap, 'short')}
              disabledReason={verdict.disabledReason}
              position={verdict.position}
              label={`Give it to ${memberName(id, ctx)}`}
              selected={given?.targets?.[0] === id}
              refusal={refusal}
              pending={pending}
              onClick={() => void onSubmit({ ...giveBody(itemId), targets: [id] })}
            />
          );
        })}
      </div>
    </div>
  );
}

/**
 * One tile per item that bxapi lists in `ready_items` for the member, in pack order, each declaring a `ready_item`.
 * A tile bxapi refuses shows its first reason, and a tile whose readying puts something away says what, refused or
 * not. The tile has no icon, since the item's name is its title.
 */
function ReadyChoices({
  member,
  encounter,
  gear,
  ctx,
  current = null,
  refusal = null,
  pending,
  onSubmit,
}: ChoiceProps & { gear: MemberGear; ctx: TextContext }) {
  const readied = current?.action === 'ready_item' ? current : null;
  return (
    <div className={styles.tiles}>
      {readyOptions(encounter, member.id).map((option) => {
        const [first] = option.rejections;
        return (
          <Tile
            key={option.item_id}
            title={readyTitle(option.item_id, gear, ctx)}
            note={putAwayNote(option.puts_away, ctx, first?.code ?? null)}
            keepNote
            disabledReason={first ? refusalText(first, ctx) : null}
            label={`Ready ${declaredItem(option.item_id, gear, ctx)}`}
            selected={readied?.item_id === option.item_id}
            refusal={refusal}
            pending={pending}
            onClick={() => void onSubmit({ action: 'ready_item', item_id: option.item_id })}
          />
        );
      })}
    </div>
  );
}

/**
 * One tile per sleeping party member, each declaring a `wake` with the sleeper in `targets` (spec B-8). The preview
 * judges each tile, and a refused tile shows bxapi's refusal, such as a sleeper out of reach.
 */
function WakeChoices({
  member,
  sleepers,
  ctx,
  judged,
  current = null,
  refusal = null,
  pending,
  onSubmit,
}: Omit<ChoiceProps, 'encounter'> & {
  sleepers: readonly string[];
  ctx: TextContext;
  judged: JudgementLookup;
}) {
  const woken = current?.action === 'wake' ? current : null;
  return (
    <div className={styles.tiles}>
      {sleepers.map((id) => {
        // No distance: within one rank it reads 0', which looks like a measure that matters. A sleeper out of
        // reach gets its refusal on the tile.
        const verdict = rowVerdict(judged.rejections(member.id, WAKE_BODY, 'targets', id), ctx);
        return (
          <Tile
            key={id}
            icon="bell"
            title={memberName(id, ctx)}
            disabledReason={verdict.disabledReason}
            position={verdict.position}
            label={`Wake ${memberName(id, ctx)}`}
            selected={woken?.targets?.[0] === id}
            refusal={refusal}
            pending={pending}
            onClick={() => void onSubmit({ ...WAKE_BODY, targets: [id] })}
          />
        );
      })}
    </div>
  );
}

function TurnChoice({
  member,
  encounter,
  refused,
  current = null,
  refusal = null,
  pending,
  onSubmit,
}: ChoiceProps & { refused: string | null }) {
  const undead = liveGroups(encounter).filter((g) => g.categories.includes('undead'));
  const reason = refused ?? (undead.length === 0 ? 'The party faces no undead.' : null);
  return (
    <div className={styles.tiles}>
      <Tile
        icon="class-cleric"
        title="Present holy symbol"
        note={`Affects ${joinList(undead.map((g) => theGroup(viewLabels(g))))}.`}
        disabledReason={reason}
        label={`${member.name} turns undead`}
        selected={current?.action === 'turn_undead'}
        refusal={refusal}
        pending={pending}
        onClick={() => void onSubmit({ action: 'turn_undead' })}
      />
    </div>
  );
}
