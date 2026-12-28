/** The town square's panels: what the town offers, and the ready checklist. */
import { useId, useMemo } from 'react';
import { useHungerRule, useParty, usePlayerView } from '@/app';
import { Button, Icon, Panel, Prose } from '@/ui';
import { useTempleButton } from '@/features/table/LastStanding';
import { gaps, readinessChecklist } from './checklist';
import { useExchangers } from './ExchangeDialog';
import { usePlaceInText, useTownServices } from './hooks';
import { hasSpellAdvice, useSpellAdvice } from './SpellAdvice';
import { cardLabel, townCards } from './services';
import { usePartyState } from './PartyState';
import { useTownUi } from './townUi';
import styles from './Glance.module.css';

/**
 * The places in town, each with the author's name and text and a button for what the party does there. The button opens the
 * place's page, or the exchange dialog at the money changer's. The wrapper's `data-town-services` and each button's
 * `data-town-card` let `TownStage` return focus here from a page.
 */
export function ServicesPanel() {
  const view = usePlayerView();
  const services = useTownServices();
  const exchange = useExchangers();
  const setExchangeOpen = useTownUi((s) => s.setExchangeOpen);
  const setSection = useTownUi((s) => s.setSection);
  const cards = view === null ? [] : townCards(view);
  if (cards.length === 0) return null;
  return (
    <div data-town-services="">
      <Panel title="Town services">
        <ul className={styles.services}>
          {cards.map((card, index) => {
            const { page } = card;
            const reason = page === null ? exchange.reason : services.reasons[page];
            return (
              // Two places can share a name, so the list is keyed by position.
              <li key={index} className={styles.service}>
                <span className={styles.serviceIcon}>
                  <Icon name={card.icon} size={20} />
                </span>
                <div className={styles.serviceText}>
                  <h3 className={styles.serviceName}>{card.name}</h3>
                  {card.description !== '' && (
                    <Prose className={styles.serviceProse} text={card.description} variant="card" />
                  )}
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={cardLabel(card)}
                  data-town-card={index}
                  disabled={reason !== null}
                  disabledReason={reason}
                  onClick={() => {
                    if (page === null) setExchangeOpen(true);
                    else setSection(page, index);
                  }}
                >
                  {card.verb}
                </Button>
              </li>
            );
          })}
        </ul>
      </Panel>
    </div>
  );
}

/**
 * The "ready for the dungeon?" checklist, with a button that sends you shopping for what is missing, and one for the
 * temple. The banner above it has the spells to prepare, so the checklist has no line for them.
 *
 * @param told - The dead whom the return card names, whom the checklist doesn't name again.
 */
export function ChecklistPanel({ told }: { told: readonly { id: string }[] }) {
  const party = useParty();
  const services = useTownServices();
  const setSection = useTownUi((s) => s.setSection);
  const setSearch = useTownUi((s) => s.setOutfitterSearch);
  const spells = hasSpellAdvice(useSpellAdvice());
  const state = usePartyState();
  // The notice of a fallen party has the same button.
  const rescued = useTempleButton() !== null && state === 'fallen';
  const view = usePlayerView();
  const supplies = view?.supplies ?? null;
  const temple = usePlaceInText('temple');
  const store = usePlaceInText('outfitter');
  const hunger = useHungerRule();
  const checklist = useMemo(
    () =>
      readinessChecklist(
        party,
        undefined,
        { supplies, hunger },
        told.map(({ id }) => id),
      ),
    [party, supplies, hunger, told],
  );
  const dead = party.some((member) => member.conditions.includes('dead'));
  const missing = gaps(checklist).length;
  const baseId = useId();
  const shop = (search: string) => {
    setSearch(search);
    setSection('outfitter');
  };
  // While something else keeps the party in town, carrying everything isn't an answer.
  const meta = missing > 0 ? `${missing} to check` : spells || dead || state !== null ? undefined : 'Ready';
  return (
    <Panel title="Ready for the dungeon?" meta={meta}>
      <ul className={styles.checklist}>
        {checklist.map((line) => (
          <li key={line.key} className={styles.check} data-covered={line.covered}>
            <span className={styles.checkMark} aria-hidden="true">
              <Icon name={line.covered ? 'check' : 'minus'} size={14} />
            </span>
            <div className={styles.checkText}>
              <span id={`${baseId}-${line.key}`} className={styles.checkTitle}>
                {line.title}
                {line.status !== '' && (
                  <span className="visually-hidden">
                    {line.status ? `: ${line.status}` : line.covered ? ': carried' : ': missing'}
                  </span>
                )}
              </span>
              {line.detail !== '' && <span className={styles.checkDetail}>{line.detail}</span>}
            </div>
            {line.key === 'health' && services.temple && !rescued && (
              <Button size="sm" variant="ghost" onClick={() => setSection('temple')}>
                {`Go to ${temple}`}
              </Button>
            )}
            {!line.covered && line.search !== '' && services.outfitter && (
              <Button
                size="sm"
                variant="ghost"
                // Every row's button says the same, so the row's title describes it.
                aria-describedby={`${baseId}-${line.key}`}
                onClick={() => shop(line.search)}
              >
                {`Go to ${store}`}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
