import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { capitalizeFirst } from '@bxvtt/shared/text';
import {
  OrdersMark,
  PersonToken,
  kindPhrase,
  useAlone,
  useNoReferee,
  usePerson,
  useCompany,
  useSeats,
  useShownGame,
  useTextContext,
  YoursBadge,
  type CompanyMember,
  type SheetTab,
} from '@/app';
import {
  Avatar,
  Badge,
  ConditionChip,
  Drawer,
  EmptyState,
  isShown,
  Parchment,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/ui';
import { effectName, effectRemaining } from './actions';
import { ChooseClassDialog, ClassBanner, useClassChoice } from './ChooseClass';
import { CompanionSheet } from './CompanionSheet';
import { deprivationText } from './deprivation';
import { focusWhenSettled, marchingOrderHeading } from './focusAfter';
import { InventoryTab } from './InventoryTab';
import { useSheetNewLevel } from './newLevel';
import { effectParts, effectsBesideConditions, sheetFromMember } from './model';
import { PersonActions } from './PersonActions';
import { FallenRetainers, PromoteBanner, PromoteDialog, useOfferedPromotions } from './Promote';
import { RefereeNotes } from './RefereeNotes';
import { RetainerTerms } from './RetainerTerms';
import { RuleLinksContext } from './RuleLink';
import {
  AbilityScores,
  Conditions,
  Languages,
  SavingThrows,
  ScoreModifiers,
  SheetHeader,
  ThiefSkills,
  VitalsRow,
  XpProgress,
} from './SheetSections';
import { SpellsTab, hasSpells as memberHasSpells } from './SpellsTab';
import styles from './sheet.module.css';

export interface CharacterSheetProps {
  /** The party member to show, such as `character-0001`, or `null` when the sheet is closed. */
  memberId: string | null;
  /** Closes the sheet. */
  onClose: () => void;
  /** The tab to show when the sheet opens: `sheet` (the default), `inventory`, or `spells`. */
  tab?: SheetTab;
}

/** Who gives a member's orders, for the line under the class: a player character by their player, and the rest by whose. */
function OrdersLine({ person }: { person: CompanyMember }) {
  const noReferee = useNoReferee();
  const alone = useAlone();
  const kind = kindPhrase(person);
  if (kind !== null)
    return (
      <>
        {person.deserting ? (
          <Badge tone="danger" icon="footprints">
            Deserting
          </Badge>
        ) : (
          <OrdersMark id={person.id} person={person} />
        )}
        {capitalizeFirst(kind)}
      </>
    );
  if (person.yours) return <YoursBadge />;
  if (noReferee && !alone && person.orderedBy === null) return `${person.name} has no player.`;
  if (noReferee) return <OrdersMark id={person.id} person={person} />;
  if (person.orderedBy === null) return 'Empty seat. The referee plays this character.';
  return (
    <>
      <Avatar name={person.orderedBy.name} color={person.orderedBy.color} size="xs" decorative />
      {`Played by ${person.orderedBy.name}`}
    </>
  );
}

/**
 * A ref to where focus goes when the sheet closes and the control that opened it has gone, such as an "Overloaded"
 * link that stops showing once the sheet's work is done. It is the member's name button in the party panel when
 * that row shows, and otherwise the page's main landmark, so the next Tab starts in the content and not at the top of
 * the page. A row in a closed drawer, or in a dock tab that isn't showing, doesn't count.
 */
function useMemberRowRef(memberId: string | null): RefObject<HTMLElement | null> {
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (memberId !== null) last.current = memberId;
  }, [memberId]);
  return useMemo(
    () => ({
      get current(): HTMLElement | null {
        const row =
          last.current === null
            ? null
            : document.querySelector<HTMLElement>(`[data-member-id="${CSS.escape(last.current)}"]`);
        if (isShown(row)) return row;
        const main = document.querySelector<HTMLElement>('main');
        return isShown(main) ? main : null;
      },
    }),
    [],
  );
}

/** What a lasting effect changes, under its name. The member's attack, saves, and armour class don't include it. */
function EffectParts({ modifiers }: { modifiers: Parameters<typeof effectParts>[0] }) {
  const parts = effectParts(modifiers);
  if (parts.length === 0) return null;
  return (
    <ul className={styles.effectParts}>
      {parts.map((part, index) => (
        <li key={index}>{part}</li>
      ))}
    </ul>
  );
}

/**
 * One party member's sheet: abilities, saves, inventory, spells, and the member actions the user may take.
 * The shell renders it and opens it from `useTableUi().openCharacterSheet(memberId)`.
 */
export function CharacterSheet({ memberId: openId, onClose, tab: openTab }: CharacterSheetProps) {
  const live = usePerson(openId);
  // While the board plays a round, the sheet shows the member at the beat on screen, as the party panel does.
  const { view: shown } = useShownGame();
  const seats = useSeats();
  const company = useCompany(shown === null ? undefined : { view: shown, seats });
  const here = company.find((each) => each.id === openId) ?? live;
  const returnFocus = useMemberRowRef(openId);
  const badge = useSheetNewLevel(openId);
  // The drawer takes a moment to slide away. Until it's gone it shows the sheet as it was, also of someone who left.
  const [last, setLast] = useState({ person: here, tab: openTab, newLevel: badge });
  if (here !== null && (last.person !== here || last.tab !== openTab || last.newLevel !== badge))
    setLast({ person: here, tab: openTab, newLevel: badge });
  const { person, tab, newLevel } = openId === null ? last : { person: here, tab: openTab, newLevel: badge };
  // Someone who leaves the party takes their sheet with them, whoever sent them away.
  const present = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (openId === null) return;
    if (here !== null) present.current = here.id;
    else if (present.current === openId) {
      present.current = null;
      onClose();
      focusWhenSettled(marchingOrderHeading);
    }
  }, [openId, here, onClose]);
  return (
    <Drawer
      open={openId !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={person?.name ?? 'Character sheet'}
      description={person ? 'Character sheet' : undefined}
      hideTitle={person !== null}
      returnFocus={returnFocus}
      width="min(700px, 96vw)"
      flush
    >
      {person === null ? (
        <EmptyState icon="scroll" title="Character not in party" />
      ) : (
        <RuleLinksContext.Provider value={true}>
          {person.member === null ? (
            <CompanionSheet key={person.id} person={person} />
          ) : (
            <SheetContent
              key={`${person.id}:${tab ?? 'sheet'}`}
              person={person}
              initialTab={tab ?? 'sheet'}
              newLevel={newLevel}
            />
          )}
        </RuleLinksContext.Provider>
      )}
    </Drawer>
  );
}

function SheetContent({
  person,
  initialTab,
  newLevel,
}: {
  person: CompanyMember;
  initialTab: SheetTab;
  newLevel: boolean;
}) {
  const { id: memberId, member } = person;
  const ctx = useTextContext();
  const { view } = useShownGame();
  const noReferee = useNoReferee();
  const promotion = useOfferedPromotions().get(memberId);
  const canTakeClass = useClassChoice()(memberId).length > 0;
  // The dialogs outlive the banners and buttons that open them, which go once the choice is made.
  const [promoting, setPromoting] = useState<{ memberId: string; open: boolean } | null>(null);
  const [choosingClass, setChoosingClass] = useState(false);
  const [chosenTab, setTab] = useState<string>(initialTab);
  const model = useMemo(() => sheetFromMember(member, ctx), [member, ctx]);
  const hasSpells = memberHasSpells(member);
  const tab = chosenTab === 'spells' && !hasSpells ? 'sheet' : chosenTab;
  const terms = member.retainer ?? null;
  const effects = effectsBesideConditions(
    (view?.effects ?? []).filter((e) => e.character_id === memberId),
    model.conditions,
  );
  const deprivation = view?.deprivation[memberId];

  return (
    <>
      <div className={styles.sheetScroll}>
        <Parchment variant="plain" className={styles.sheetPaper}>
          <SheetHeader
            model={model}
            token={<PersonToken id={memberId} person={person} size={64} />}
            controller={<OrdersLine person={person} />}
            newLevel={newLevel}
            actions={<PersonActions person={person} />}
          />
          {terms !== null && <RetainerTerms terms={terms} />}
          <Tabs value={tab} onValueChange={setTab} variant="line">
            <TabsList aria-label="Sheet sections" className={styles.tabsBar}>
              <TabsTrigger value="sheet" icon="scroll">
                Sheet
              </TabsTrigger>
              <TabsTrigger value="inventory" icon="chest">
                Inventory
              </TabsTrigger>
              {hasSpells && (
                <TabsTrigger value="spells" icon="spell">
                  Spells
                </TabsTrigger>
              )}
            </TabsList>
            <TabsContent value="sheet">
              <div className={styles.tabPanel}>
                {promotion !== undefined && (
                  <PromoteBanner
                    promotion={promotion}
                    onPromote={() => setPromoting({ memberId, open: true })}
                  />
                )}
                {canTakeClass && <ClassBanner name={person.name} onChoose={() => setChoosingClass(true)} />}
                <VitalsRow model={model} />
                <XpProgress model={model} sharePct={terms?.xp_share_pct} />
                {person.dead && (
                  <FallenRetainers
                    employerId={memberId}
                    onPromote={(id) => setPromoting({ memberId: id, open: true })}
                  />
                )}
                {(model.conditions.length > 0 || effects.length > 0 || deprivation) && (
                  <section className={styles.section} aria-labelledby="sheet-conditions">
                    <h3 id="sheet-conditions" className={styles.sectionTitle}>
                      Conditions and effects
                    </h3>
                    <Conditions
                      conditions={model.conditions}
                      compact
                      temple={noReferee ? view?.town_healing_prices : undefined}
                    />
                    {effects.length > 0 && (
                      <ul className={styles.chips} aria-label="Active effects">
                        {effects.map((effect, index) => (
                          <li key={`${effect.kind}-${index}`}>
                            <ConditionChip
                              label={effectName(effect, ctx)}
                              tone={effect.kind === 'light' ? 'boon' : 'magic'}
                              icon={effect.kind === 'light' ? 'torch' : undefined}
                              duration={effectRemaining(effect.remaining_rounds)}
                            />
                            <EffectParts modifiers={effect.modifiers} />
                          </li>
                        ))}
                      </ul>
                    )}
                    {deprivation && deprivationText(deprivation) !== '' && (
                      <p className={styles.note}>{deprivationText(deprivation)}.</p>
                    )}
                  </section>
                )}
                <AbilityScores model={model} />
                <div className={styles.columns}>
                  <div className={styles.column}>
                    <ScoreModifiers model={model} />
                    <ThiefSkills skills={model.thiefSkills} />
                  </div>
                  <div className={styles.column}>
                    <SavingThrows model={model} />
                    <Languages languages={model.languages} />
                  </div>
                </div>
                <RefereeNotes memberId={memberId} />
              </div>
            </TabsContent>
            <TabsContent value="inventory">
              <InventoryTab member={member} model={model} />
            </TabsContent>
            {hasSpells && (
              <TabsContent value="spells">
                <SpellsTab member={member} model={model} />
              </TabsContent>
            )}
          </Tabs>
        </Parchment>
      </div>
      {promoting !== null && (
        <PromoteDialog
          key={promoting.memberId}
          memberId={promoting.memberId}
          open={promoting.open}
          onOpenChange={(open) => setPromoting({ ...promoting, open })}
        />
      )}
      <ChooseClassDialog memberId={memberId} open={choosingClass} onOpenChange={setChoosingClass} />
    </>
  );
}
