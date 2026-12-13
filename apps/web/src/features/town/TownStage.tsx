import { useEffect, useRef, type ReactNode } from 'react';
import { usePlayerView } from '@/app';
import { Button } from '@/ui';
import { useTownServices } from './hooks';
import { Masthead } from './Masthead';
import { Outfitter } from './Outfitter';
import { RestAndPrepare } from './RestAndPrepare';
import { LeaveDialog } from './Road';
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
  rest: <RestAndPrepare />,
};

/**
 * Moves focus after the stage changes between the square and a page. Opening a page focuses its heading.
 * Returning to the square focuses the **Visit** button that opened the page, or the **Town services** heading when
 * no card did.
 */
function moveFocus(stage: HTMLElement, section: TownSection, card: number | null) {
  if (section !== 'square') {
    const heading =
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
 * The stage while the party is in town: the town's name and description over a drawn village, then the square or
 * one page of the town. The square's cards open the pages, and a page's **Town square** button returns. Only the
 * services that are legal for the viewer open.
 */
export function TownStage() {
  const view = usePlayerView();
  const services = useTownServices();
  const stored = useTownUi((s) => s.section);
  const originCard = useTownUi((s) => s.originCard);
  const setSection = useTownUi((s) => s.setSection);
  const stageRef = useRef<HTMLDivElement>(null);
  // The card that opened the page being left, kept from the click on **Town square** until focus returns to it.
  const returnCard = useRef<number | null>(null);

  const allowed: Record<TownSection, boolean> = {
    square: true,
    outfitter: services.outfitter,
    temple: services.temple,
    treasure: services.treasure,
    rest: services.rest,
  };
  const section = allowed[stored] ? stored : 'square';

  const shown = useRef(section);
  const asked = useRef(stored);
  useEffect(() => {
    const requested = asked.current !== stored;
    asked.current = stored;
    if (shown.current === section) return;
    shown.current = section;
    const stage = stageRef.current;
    // A page that closes or reopens because its service changed, not because the viewer asked, takes focus only
    // when the focus was on the page and went with it, so it never takes focus from the chat or the dock.
    const active = document.activeElement;
    const lost = active === null || active === document.body || (stage?.contains(active) ?? false);
    if (stage !== null && (requested || lost)) moveFocus(stage, section, returnCard.current);
    returnCard.current = null;
  }, [section, stored]);

  if (view === null) return null;

  return (
    <div ref={stageRef} className={styles.stage}>
      <TownShortcuts />
      <Masthead
        townName={view.town_name}
        townDescription={view.town_description}
        adventureName={view.adventure_name}
        compact={section !== 'square'}
        daytime={view.daytime ?? null}
      />
      {section === 'square' ? (
        <div className={styles.content}>
          <Square />
        </div>
      ) : (
        <>
          <div className={styles.returnRow}>
            <Button
              variant="ghost"
              size="sm"
              icon="arrow-left"
              aria-label="Back to the town square"
              data-town-return=""
              onClick={() => {
                returnCard.current = originCard;
                setSection('square', null, null);
              }}
            >
              Town square
            </Button>
          </div>
          <div className={styles.content} data-town-page="">
            {PAGES[section]}
          </div>
        </>
      )}
      <LeaveDialog />
    </div>
  );
}
