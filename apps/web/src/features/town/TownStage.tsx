import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { usePageCollapsed, usePlayerView, useShortcut } from '@/app';
import { Button, useDialogOpen, usePageFits } from '@/ui';
import { TownPeople } from '@/features/explore';
import { LastStanding } from '@/features/table/LastStanding';
import { Moments } from '@/features/table/Moments';
import { useMoments } from '@/features/table/momentsStore';
import { useRestUi } from '@/features/rest';
import { TownExchange } from './ExchangeDialog';
import { useHomecoming } from './homecoming';
import { useDraftUpkeep, useShareOpenPlace, useTownServices } from './hooks';
import { Masthead } from './Masthead';
import { Outfitter } from './Outfitter';
import { PartyState } from './PartyState';
import { Retainers } from './Retainers';
import { LeaveDialog } from './Road';
import { townText } from './services';
import { Square } from './Square';
import { Temple } from './Temple';
import { TownShortcuts } from './TownShortcuts';
import { Treasure } from './Treasure';
import { useTownUi, type TownSection } from './townUi';
import styles from './TownStage.module.css';

const PAGES: Record<Exclude<TownSection, 'square'>, ReactNode> = {
  outfitter: <Outfitter />,
  temple: <Temple />,
  treasure: <Treasure />,
  retainers: <Retainers />,
};

/**
 * Moves focus after the stage changes between the square and a page. Opening a page focuses its heading.
 * Returning to the square focuses the button that opened the page, or the **Town services** heading when
 * no card did. Coming back from selling treasure focuses the settle panel's heading.
 */
function moveFocus(stage: HTMLElement, section: TownSection, card: number | null, settling: boolean) {
  if (section !== 'square') {
    // A page starts at its top, however far down the square was scrolled.
    stage.scrollTop = 0;
    const settleHeading = settling ? stage.querySelector<HTMLElement>('[data-town-settle] h2') : null;
    if (settleHeading !== null) settleHeading.tabIndex = -1;
    const heading =
      settleHeading ??
      stage.querySelector<HTMLElement>('[data-town-page] h2[tabindex]') ??
      stage.querySelector<HTMLElement>('[data-town-return]');
    heading?.focus();
    return;
  }
  const button = card === null ? null : stage.querySelector<HTMLElement>(`[data-town-card="${card}"]`);
  if (button !== null) {
    button.focus();
    return;
  }
  const heading = stage.querySelector<HTMLElement>('[data-town-services] h2');
  if (heading === null) return;
  heading.tabIndex = -1;
  heading.focus();
}

/**
 * The stage while the party is in town: a drawn village, then the square or
 * one page of the town. The page column beside the stage has the town's name and description, and the stage shows them
 * where the column isn't on screen. The square's cards open the pages, and a page's **Town square** button returns. Only the
 * services that are legal for the viewer open.
 */
export function TownStage() {
  const view = usePlayerView();
  const services = useTownServices();
  useDraftUpkeep();
  const stored = useTownUi((s) => s.section);
  const originCard = useTownUi((s) => s.originCard);
  const setSection = useTownUi((s) => s.setSection);
  const selling = useTownUi((s) => s.sellingToSettle);
  const returnToSettle = useTownUi((s) => s.returnToSettle);
  const stageRef = useRef<HTMLDivElement>(null);
  // The card that opened the page being left, kept from the click on **Town square** until focus returns to it.
  const returnCard = useRef<number | null>(null);
  const backToSettle = useRef(false);

  const allowed: Record<TownSection, boolean> = {
    square: true,
    outfitter: services.outfitter,
    temple: services.temple,
    treasure: services.treasure,
    retainers: services.retainers,
  };
  const section = allowed[stored] ? stored : 'square';

  const shown = useRef(section);
  const asked = useRef(stored);
  useEffect(() => {
    const requested = asked.current !== stored;
    asked.current = stored;
    // The card about resting lies over the page, so it makes way for the one just opened.
    if (requested) useRestUi.getState().close();
    const from = shown.current;
    if (from === section) return;
    shown.current = section;
    const stage = stageRef.current;
    // A page that closes or reopens because its service changed, not because the viewer asked, takes focus only
    // when the focus was on the page and went with it, so it never takes focus from the chat or the dock.
    const active = document.activeElement;
    const lost = active === null || active === document.body || (stage?.contains(active) ?? false);
    if (stage !== null && (requested || lost))
      moveFocus(stage, section, returnCard.current, backToSettle.current);
    returnCard.current = null;
    backToSettle.current = false;
  }, [section, stored]);

  useShareOpenPlace(section);
  const pageFits = usePageFits();
  const pageCollapsed = usePageCollapsed();
  const pageShown = pageFits && !pageCollapsed;
  const { homecoming, open: returnOpen, close: closeReturn } = useHomecoming();
  // The return card has the levels that came with the expedition's award, so the level card never shows them, here or in
  // the dungeon later.
  const returnLevels = useMemo(
    () => (homecoming?.gains ?? []).flatMap(({ level }) => (level === null ? [] : [level.key])),
    [homecoming],
  );
  useEffect(() => {
    if (returnLevels.length === 0) return;
    return () => useMoments.getState().closeLevels(returnLevels);
  }, [returnLevels]);

  const onPage = section !== 'square';
  const goBack = () => {
    if (selling) {
      backToSettle.current = true;
      returnToSettle();
      return;
    }
    returnCard.current = originCard;
    setSection('square');
  };
  const backLabel = selling ? 'Back to retainers' : 'Back to the town square';
  // The rest card lies over the page, so Escape closes it before it leaves the page.
  const restOpen = useRestUi((s) => s.card !== null);
  const dialogOpen = useDialogOpen();
  useShortcut({
    id: 'town.back',
    keys: 'escape',
    label: backLabel,
    group: 'Town',
    enabled: onPage && !restOpen,
    run: () => {
      if (!dialogOpen) goBack();
    },
  });

  if (view === null) return null;

  return (
    <div
      ref={stageRef}
      className={styles.stage}
      onKeyDown={(event) => {
        // The shortcut leaves a field alone, because Escape empties a search. A field with nothing to empty lets go.
        // A key held after it closed a dialog doesn't leave the page too.
        if (event.key !== 'Escape' || event.repeat || event.defaultPrevented || !onPage || restOpen) return;
        const field = event.target;
        if (field instanceof HTMLInputElement && field.type === 'search' && field.value !== '') return;
        if (!event.currentTarget.contains(field as Node)) return;
        event.preventDefault();
        goBack();
      }}
    >
      <TownShortcuts />
      <TownExchange />
      <Masthead
        townName={pageShown ? null : view.town_name}
        townDescription={townText(view.town_description, view.town_services)}
        compact={section !== 'square'}
        daytime={view.daytime ?? null}
      />
      {onPage && (
        <div className={styles.returnRow}>
          <Button
            variant="ghost"
            size="sm"
            icon="arrow-left"
            aria-label={backLabel}
            data-town-return=""
            onClick={goBack}
          >
            {selling ? 'Retainers' : 'Town square'}
          </Button>
        </div>
      )}
      <PartyState stage={stageRef} underBar={onPage} />
      {section === 'square' ? (
        <div className={styles.content}>
          <Moments place="page" levelsExcept={returnLevels} />
          <LastStanding />
          {!pageShown && (
            <div className={styles.people}>
              <TownPeople />
            </div>
          )}
          <Square homecoming={returnOpen ? homecoming : null} onCloseReturn={closeReturn} />
        </div>
      ) : (
        <div className={styles.content} data-town-page="">
          <Moments place="page" levelsExcept={returnLevels} />
          <LastStanding />
          {PAGES[section]}
        </div>
      )}
      <LeaveDialog />
    </div>
  );
}
