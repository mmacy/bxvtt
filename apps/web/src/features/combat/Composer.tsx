import type { EncounterGroupView, EncounterView, MemberView, PlayerView } from '@bxvtt/shared/bxapi';
import type { CandidateRejection, DeclarationBody, PreviewCandidate } from '@bxvtt/shared/protocol';
import {
  conditionLabel,
  describeRejection,
  formatFeet,
  joinList,
  memberName,
  monsterName,
  spellFormName,
  type TextContext,
} from '@bxvtt/shared/text';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  getApi,
  loadCatalog,
  useDeclarations,
  useMonsterCatalog,
  useRevision,
  useRulesEntry,
  useSendDeclaration,
  useSpellDetail,
  usePlayerView,
  useTextContext,
  toParamMap,
  type ClassDetail,
} from '@/app';
import {
  Badge,
  Banner,
  Button,
  Card,
  Checkbox,
  cx,
  Field,
  Icon,
  RadioGroup,
  SectionLabel,
  SegmentedControl,
  Select,
  Skeleton,
  type IconName,
} from '@/ui';
import {
  attackManner,
  attackNote,
  attackOptions,
  attackVerb,
  carries,
  castBody,
  currentProjection,
  liveGroups,
  memberDistance,
  memberGap,
  memorizedSpells,
  spellModeOptions,
  spellModes,
  spellRangeText,
  stealthLists,
  usableItems,
  type CarriedItem,
  type MemberGear,
} from './model';
import { candidate, candidateKey, positionBadge, useJudgements, type JudgementLookup } from './judge';
import { withoutPointers } from '../sheet/spellText';
import styles from './combat.module.css';
import { useEncounterCreatures } from './text';
import { useCasting } from './casting';
import { countBadge, groupHeading, theGroup, viewLabels } from './names';

export type ComposerTab = 'attack' | 'cast' | 'move' | 'item' | 'give' | 'turn' | 'hide' | 'hold';

const TAB_LABELS: Record<ComposerTab, { label: string; icon: IconName }> = {
  attack: { label: 'Attack', icon: 'weapon-sword' },
  cast: { label: 'Cast', icon: 'spell' },
  move: { label: 'Move', icon: 'footprints' },
  item: { label: 'Item', icon: 'potion' },
  give: { label: 'Give', icon: 'hand' },
  turn: { label: 'Turn undead', icon: 'class-cleric' },
  hide: { label: 'Hide', icon: 'eye-off' },
  hold: { label: 'Hold', icon: 'pause' },
};

/**
 * Whether the member's class turns undead, from the class catalog. Hide and back-stab come from bxapi's lists
 * instead (`stealthLists`).
 */
export function useTurnsUndead(classId: string | null): boolean {
  const entry = useRulesEntry<ClassDetail>(classId === null ? null : `classes/${classId}`);
  return useMemo(
    () => (entry.data?.abilities ?? []).some((ability) => ability.tag === 'turn_undead'),
    [entry.data],
  );
}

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

/** The declaration of handing over an item, without its target. */
function giveBody(itemId: string): DeclarationBody {
  return { action: 'give_item', item_id: itemId };
}

/**
 * Every candidate on a member's menu, for bxapi to judge at each target the view lists when the composer opens:
 * each attack with each weapon choice, with and without a back-stab when the member may back-stab, each close in, each targeted
 * usage of each memorized spell, and each use or hand-over of an item at the groups or allies it can aim at.
 *
 * @param member - The member.
 * @param encounter - The encounter view.
 * @param gear - The member's gear.
 * @param view - The player view, for the spells' usages.
 * @param monsterIds - The living monsters the view lists.
 * @param canStab - Whether the composer offers a back-stab.
 */
export function composerCandidates(
  member: MemberView,
  encounter: EncounterView,
  gear: MemberGear,
  view: PlayerView | null,
  monsterIds: readonly string[],
  canStab: boolean,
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
  if (groups.length > 0) {
    for (const weaponId of [null, ...gear.wielded.map((w) => w.id)]) {
      for (const stab of canStab ? [false, true] : [false]) {
        for (const option of attackOptions(member, encounter, gear, weaponId, stab)) {
          add(option.body, 'target_group_id', groups);
        }
      }
    }
  }
  if (groups.length > 0) add(CLOSE_BODY, 'target_group_id', groups);
  for (const spell of memorizedSpells(member)) {
    const forms = [spell.reversed];
    if (!spell.reversed && member.reverses_at === 'cast' && spellModes(view, spell.spellId, true).length > 0)
      forms.push(true);
    for (const reversed of forms) {
      for (const mode of spellModes(view, spell.spellId, reversed)) {
        const body = castBody(spell.spellId, mode.key, reversed);
        if (mode.target_group !== 'none') add(body, 'target_group_id', groups);
        else if (mode.targeting === 'single' || mode.targeting === 'up_to_n')
          add(body, 'targets', [...encounter.declarers, ...monsterIds]);
      }
    }
  }
  for (const item of usableItems(gear)) {
    if (item.kind === 'potion' || item.kind === 'scroll') continue;
    add(itemUseBody(item.id), 'target_group_id', groups);
    if (item.kind === 'staff') add(itemUseBody(item.id), 'targets', others);
  }
  for (const item of gear.items) add(giveBody(item.id), 'targets', others);
  // A hide takes no target, and bxapi refuses it the same way at any group, so one group is enough.
  const [firstGroup] = groups;
  if (hasHideSkill(member) && firstGroup !== undefined) add(HIDE_BODY, 'target_group_id', [firstGroup]);
  return list;
}

/** The declaration of a hide in shadows. */
const HIDE_BODY: DeclarationBody = { action: 'hide' };

/** Whether the member has the hide in shadows thief skill, as the player view lists it. */
export function hasHideSkill(member: MemberView): boolean {
  return Object.hasOwn(member.thief_skills ?? {}, 'hide_in_shadows');
}

export interface ComposerProps {
  member: MemberView;
  encounter: EncounterView;
  gear: MemberGear;
  /** The member's saved declaration, to start on its tab. */
  current: DeclarationBody | null;
  /** The row's suggested action, to start on its tab when the member hasn't declared. */
  suggested?: DeclarationBody | null;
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
  member,
  encounter,
  gear,
  current,
  suggested = null,
  refusals,
  onDeclared,
  onClose,
}: ComposerProps) {
  const ctx = useTextContext();
  const { declare, pending } = useSendDeclaration();
  const turnsUndead = useTurnsUndead(member.class_id);
  const lists = stealthLists(encounter, currentProjection(useDeclarations(), useRevision()));
  const gazers = useGazeGroups(encounter);
  const spells = memorizedSpells(member);
  const usable = usableItems(gear);
  const others = encounter.declarers.filter((id) => id !== member.id);
  const groups = liveGroups(encounter);

  const tabs: ComposerTab[] = [];
  if (groups.length > 0) tabs.push('attack');
  const casting = useCasting(member);
  // A caster with nothing memorized sees the Cast tab, disabled, with the reason under the tabs.
  if (spells.length > 0 || casting.caster) tabs.push('cast');
  tabs.push('move');
  if (usable.length > 0) tabs.push('item');
  if (gear.items.length > 0 && others.length > 0) tabs.push('give');
  if (turnsUndead) tabs.push('turn');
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

  const view = usePlayerView();
  const creatures = useEncounterCreatures();
  const declarations = useDeclarations();
  const revision = useRevision();
  const canStab = lists.canBackStab.includes(member.id) || current?.back_stab === true;
  const live = new Set(groups.map((g) => g.id));
  const monsterIds = creatures.filter((c) => c.status === 'alive' && live.has(c.group_id)).map((c) => c.id);
  const candidates = composerCandidates(member, encounter, gear, view, monsterIds, canStab);
  const judgedState = `${revision ?? ''}|${JSON.stringify(declarations?.declarations ?? {})}`;
  const judged = useJudgements(candidates, judgedState, true);
  // bxapi's reason for refusing a hide now, or `null` when it accepts one, hasn't answered, or couldn't check.
  const hideRejection = groups[0]
    ? (judged.rejections(member.id, HIDE_BODY, 'target_group_id', groups[0].id)?.[0] ?? null)
    : null;
  const hideRefusal = hideRejection ? rejectionText(hideRejection, ctx) : null;

  const usableTabs = tabs.filter((t) => t !== 'cast' || spells.length > 0);
  const initial = tabFor(current?.action ?? suggested?.action) ?? usableTabs[0] ?? 'hold';
  const [tab, setTab] = useState<ComposerTab>(
    usableTabs.includes(initial) ? initial : (usableTabs[0] ?? 'hold'),
  );
  const hasMirror = carries(gear, 'mirror');
  const [chosenGaze, setGaze] = useState<GazeChoice>(current?.gaze_defense ?? 'none');
  // A saved mirror guard reads as no guard once the member no longer carries a mirror, since the list has no
  // mirror to show and resending it would only be refused.
  const gaze: GazeChoice = chosenGaze === 'mirror' && !hasMirror ? 'none' : chosenGaze;
  const [error, setError] = useState<string | null>(null);
  const refusal = current && refusals.length > 0 ? refusals.join(' ') : null;

  // The whole composer comes into view when it opens, even when the board is at its height limit.
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    section.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);

  const submit = async (body: DeclarationBody) => {
    const full: DeclarationBody = gaze === 'none' ? body : { ...body, gaze_defense: gaze };
    setError(null);
    const result = await declare(member.id, full, { display: 'inline' });
    if (result.status === 'saved') onDeclared();
    else if (result.status === 'error') setError(result.message);
  };

  return (
    <section ref={section} className={styles.composer} aria-label={`Declare for ${member.name}`}>
      <div className={styles.composerHead}>
        <SegmentedControl
          size="sm"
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

      <div className={styles.composerBody}>
        {tab === 'attack' && (
          <AttackChoices
            member={member}
            encounter={encounter}
            gear={gear}
            canBackStab={lists.canBackStab.includes(member.id)}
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
        {tab === 'turn' && (
          <TurnChoice
            member={member}
            encounter={encounter}
            current={current}
            refusal={refusal}
            pending={pending}
            onSubmit={submit}
          />
        )}
        {tab === 'hide' && (
          <div className={styles.choiceRow}>
            <p className={styles.choiceHint}>
              {member.name} slips into the shadows to set up a back-stab. The referee rolls in secret.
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
            <p className={styles.choiceHint}>{member.name} stays put and does nothing this round.</p>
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
    case 'give_item':
      return 'give';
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
}

/** One choice, such as a target group. A disabled tile says why. */
function Tile({
  title,
  meta,
  note,
  disabledReason,
  position,
  refusal,
  icon,
  label,
  onClick,
  pending,
  selected,
}: TileProps) {
  const refused = Boolean(disabledReason) || Boolean(position);
  const disabled = refused || pending;
  // The label names the tile, so the note or the reason it shows is its description.
  const detail = useId();
  const shownRefusal = selected ? refusal : null;
  const described = disabledReason || position || shownRefusal || note ? detail : undefined;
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
      </button>
    </Card>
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
 */
function rowVerdict(rejections: readonly CandidateRejection[] | null, ctx: TextContext): RowVerdict {
  const first = rejections?.[0];
  if (!first) return OPEN;
  const sentence = rejectionText(first, ctx);
  const badge = positionBadge(first.code);
  return badge
    ? { position: { badge, sentence }, disabledReason: null }
    : { position: null, disabledReason: sentence };
}

function rejectionText(rejection: CandidateRejection, ctx: TextContext): string {
  return describeRejection({ code: rejection.code, params: toParamMap(rejection.params) }, ctx);
}

function groupTitle(group: EncounterGroupView): string {
  return groupHeading(viewLabels(group));
}

/** The tile's meta line: the count, when the group isn't one named individual, and the distance. */
function groupMeta(group: EncounterGroupView, distance: number): string {
  const badge = countBadge(viewLabels(group));
  return badge ? `${badge} · ${formatFeet(distance, 'short')}` : formatFeet(distance, 'short');
}

function groupConditions(group: EncounterGroupView): string | null {
  const parts = Object.entries(group.condition_counts).map(
    ([condition, count]) => `${count} ${conditionLabel(condition).toLowerCase()}`,
  );
  return parts.length > 0 ? parts.join(', ') : null;
}

interface ChoiceProps {
  member: MemberView;
  encounter: EncounterView;
  /** The member's saved declaration, to mark the choice it names. */
  current?: DeclarationBody | null;
  /** bxapi's refusal of the saved declaration, shown under the choice it names. */
  refusal?: string | null;
  pending: boolean;
  onSubmit: (body: DeclarationBody) => Promise<void>;
}

// Attack -------------------------------------------------------------------------------------------------------

function AttackChoices({
  member,
  encounter,
  gear,
  canBackStab,
  judged,
  ctx,
  current = null,
  refusal = null,
  pending,
  onSubmit,
}: ChoiceProps & { gear: MemberGear; canBackStab: boolean; judged: JudgementLookup; ctx: TextContext }) {
  const [weaponId, setWeaponId] = useState<string>('auto');
  // bxapi lists who can back-stab this round. A saved back-stab stays visible so the player can change it, and the
  // row shows bxapi's reason when it won't work.
  const savedAttack = current?.action === 'attack' ? current : null;
  const canStab = canBackStab || savedAttack?.back_stab === true;
  // A saved attack keeps its choice. Otherwise a member in the list starts on a back-stab, the reason they're in it.
  const [stab, setStab] = useState(savedAttack ? savedAttack.back_stab === true : canBackStab);
  const stabbing = stab && canStab;
  const chosen = weaponId !== 'auto' ? weaponId : null;
  const options = attackOptions(member, encounter, gear, chosen, stabbing);
  return (
    <div className={styles.choiceStack}>
      {(gear.wielded.length > 1 || canStab) && (
        <div className={styles.optionRow}>
          {gear.wielded.length > 1 && (
            <Select
              size="sm"
              className={styles.compactSelect}
              aria-label="Weapon"
              value={weaponId}
              onValueChange={setWeaponId}
              options={[
                { value: 'auto', label: 'The weapon that suits the distance' },
                ...gear.wielded.map((w) => ({
                  value: w.id,
                  label: capitalize(w.name.replace(/^(a|an) /, '')),
                })),
              ]}
            />
          )}
          {canStab && (
            <Checkbox
              label="Back-stab"
              description={`Strike a monster that hasn't noticed ${member.name}.`}
              checked={stab}
              onCheckedChange={setStab}
            />
          )}
        </div>
      )}
      <div className={styles.tiles}>
        {liveGroups(encounter).map((group) => {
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
          const verdict = acceptedAt >= 0 ? OPEN : rowVerdict(answers[shownAt] ?? null, ctx);
          const kind = judged.attackKind(member.id, option.body, group.id);
          const manner = attackManner(option, kind);
          const distance = memberDistance(group, member.id);
          const conditions = groupConditions(group);
          const note = acceptedAt >= 0 ? attackNote(option, manner) : null;
          return (
            <Tile
              key={group.id}
              icon={manner === 'throw' ? 'target' : manner === 'shoot' ? 'weapon-bow' : 'weapon-sword'}
              title={groupTitle(group)}
              meta={groupMeta(group, distance)}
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
  const spells = memorizedSpells(member);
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
  const view = usePlayerView();
  const creatures = useEncounterCreatures();
  const spell = entry.data;
  const [modeKey, setModeKey] = useState<string | null>(null);
  const [reversed, setReversed] = useState(memorizedReversed);
  const [targets, setTargets] = useState<string[]>([]);
  // The missiles the player aimed, by picker. An unset picker aims at the first monster bxapi accepts.
  const [aimed, setAimed] = useState<Record<number, string>>({});
  // A reversed form has its own ways to cast it, with their own keys.
  const form = reversed && spell?.reversed_form ? spell.reversed_form : spell;
  const modes = spellModes(view, spellId, reversed);
  const mode = modes.find((m) => m.key === modeKey) ?? modes[0];
  if (entry.loading) return <Skeleton lines={2} />;
  if (!spell || !mode)
    return (
      <p className={styles.choiceHint}>This spell&apos;s details didn&apos;t load. Try again in a moment.</p>
    );

  const targeting = mode.targeting ?? null;
  const name = capitalize(spellFormName(spellId, reversed, ctx));
  // A divine caster chooses the form as they cast. An arcane caster chose it when memorizing the copy.
  const choosesForm =
    spell.reversed_form &&
    spellModes(view, spellId, true).length > 0 &&
    member.reverses_at === 'cast' &&
    !memorizedReversed;
  const base = castBody(spellId, mode.key, reversed);
  const modeOptions = spellModeOptions(modes, name);
  // The catalog's usage of the same key, for its words and its effect.
  const prose = form?.modes.find((m) => m.key === mode.key);
  // A spell that harms or hinders goes at monsters, and any other at the party. The session still checks it. No
  // view field says which side a usage aims at (mmacy/osrlib-python#421). Read that field and delete this guess
  // once the engine adds it.
  const effect = prose?.effect?.kind ?? null;
  const atMonsters = effect === 'damage' || effect === 'condition';
  const atParty = !atMonsters || effect === null;
  // A view recorded before osrlib 2.12 has no counts, and the composer then leaves the count to bxapi.
  const counts: Record<string, number> | undefined = reversed
    ? member.reversed_missile_counts
    : member.missile_counts;
  const missiles = mode.one_target_per_missile ? counts?.[spellId] : undefined;
  const single = targeting === 'single' || missiles === 1;
  const toggle = (id: string) =>
    setTargets((list) => (list.includes(id) ? list.filter((t) => t !== id) : single ? [id] : [...list, id]));
  const byGroup = mode.target_group !== 'none';
  const byTargets = !byGroup && (targeting === 'single' || targeting === 'up_to_n');
  // A usage that takes one target per missile is judged one target at a time, so bxapi counts too few targets in
  // each answer. The cast sends exactly the member's count, so that rejection doesn't apply to it. Every other
  // rejection still shows. Delete this filter once the engine judges such a candidate with the member's count
  // (mmacy/osrlib-python#420).
  const targetRejections = (id: string) => {
    const found = judged.rejections(member.id, base, 'targets', id);
    return found && missiles !== undefined && missiles > 1
      ? found.filter((r) => r.code !== 'magic.cast.target_count')
      : found;
  };
  const chipReason = (id: string) => {
    const first = targetRejections(id)?.[0];
    return first ? rejectionText(first, ctx) : null;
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
    byTargets && missiles !== undefined && missiles > 1 && monsters.length > 0
      ? Array.from(
          { length: missiles },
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
            const distance = memberDistance(group, member.id);
            const verdict = rowVerdict(judged.rejections(member.id, base, 'target_group_id', group.id), ctx);
            return (
              <Tile
                key={group.id}
                icon="spell"
                title={groupTitle(group)}
                meta={groupMeta(group, distance)}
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

      {!byGroup && !byTargets && (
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
            <div className={styles.chipGroup} role="group" aria-label="Monsters">
              <span className={styles.chipLabel}>Monsters</span>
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
                    const description = first
                      ? (positionBadge(first.code) ?? rejectionText(first, ctx))
                      : null;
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
          const distance = memberDistance(group, member.id);
          // bxapi's preview judges each close, so the tile is disabled only on its refusal.
          const verdict = rowVerdict(
            judged.rejections(member.id, CLOSE_BODY, 'target_group_id', group.id),
            ctx,
          );
          return (
            <Tile
              key={group.id}
              icon="footprints"
              title={`Close in on ${theGroup(viewLabels(group))}`}
              meta={formatFeet(distance, 'short')}
              note="Move toward them without attacking."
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
          note="Back away from the monsters, facing them, without attacking."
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
          note="Turn and run without attacking."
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
          return (
            <div key={item.id} className={styles.itemRow}>
              <span className={styles.itemName}>
                <Icon name="scroll" size={14} /> {label}
                {quantity}
              </span>
              <span className={styles.itemNote}>Casts the first spell remaining on the scroll.</span>
              <Button
                size="sm"
                variant="secondary"
                loading={pending}
                onClick={() => void onSubmit({ action: 'use_item', item_id: item.id })}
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
                );
                return (
                  <Tile
                    key={group.id}
                    title={groupTitle(group)}
                    meta={groupMeta(group, distance)}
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
                  note="Use an effect that targets no monster group."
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

function TurnChoice({ member, encounter, current = null, refusal = null, pending, onSubmit }: ChoiceProps) {
  const undead = liveGroups(encounter).filter((g) => g.categories.includes('undead'));
  const reason = undead.length === 0 ? 'None of these monsters are undead.' : null;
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
