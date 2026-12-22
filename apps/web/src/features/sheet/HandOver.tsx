/**
 * The **Hand over** button of a companion's sheet. It gives the companion's orders to another player character's
 * player. A referee can give them to any player character, or take them back.
 */
import { DropdownMenu } from 'radix-ui';
import { useRef, useState } from 'react';
import {
  PersonToken,
  RevealClassDialog,
  useCanSend,
  useCompany,
  useIsDisguised,
  useIsReferee,
  useSendCommand,
  type CompanyEntry,
} from '@/app';
import { Button, Icon } from '@/ui';
import { sheetName, useReturnToPerson } from './sheetFocus';
import styles from './people.module.css';

/** The value of the item that gives the orders back to the referee, which no member ID can be. */
const REFEREE = '__referee__';

/** Who sits in a player character's seat, for the end of an item. */
function seatText(person: CompanyEntry): string {
  if (person.yours) return 'You';
  return person.orderedBy?.name ?? 'Empty seat';
}

/**
 * The button and its menu. It draws nothing for a viewer who can't hand the companion over.
 *
 * @param person - The companion.
 */
export function HandOver({ person }: { person: CompanyEntry }) {
  const referee = useIsReferee();
  const allowed = useCanSend(referee ? 'grant_control' : 'take_control', person.id).allowed;
  const characters = useCompany().filter((other) => other.kind === 'player_character');
  const isDisguised = useIsDisguised();
  const { send, pending } = useSendCommand();
  const trigger = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const returnFocus = useReturnToPerson(person.id);
  if (!allowed) return null;
  const current = person.orderSeat ?? REFEREE;

  const give = async (to: string) => {
    const result = await send(
      to === REFEREE
        ? { command_type: 'revoke_control', member_id: person.id }
        : referee
          ? { command_type: 'grant_control', member_id: person.id, character_id: to }
          : { command_type: 'take_control', member_id: person.id, character_id: to },
    );
    if (result.status !== 'accepted') return;
    // The button goes with the orders, and the sheet can change to another one, so focus goes to the name they share.
    requestAnimationFrame(() => {
      if (trigger.current === null || !trigger.current.isConnected) sheetName()?.focus();
    });
  };
  const choose = (to: string) => {
    if (to === current) return;
    // Nothing hides the true class again, so the referee says yes to that first.
    if (to !== REFEREE && isDisguised(person.id)) setAsking(to);
    else void give(to);
  };

  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button ref={trigger} size="sm" variant="secondary" iconEnd="chevron-down" loading={pending}>
            Hand over
          </Button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className={styles.menu} align="end" sideOffset={4} collisionPadding={16}>
            <DropdownMenu.RadioGroup
              value={current}
              onValueChange={choose}
              aria-label={`${person.name} takes orders from`}
            >
              <DropdownMenu.Label className={styles.menuLabel}>
                {person.name} takes orders from
              </DropdownMenu.Label>
              {characters.map((character) => (
                <DropdownMenu.RadioItem
                  key={character.id}
                  value={character.id}
                  className={styles.menuItem}
                  textValue={character.name}
                  aria-label={`${character.name}, ${seatText(character)}`}
                >
                  <span className={styles.menuTick}>
                    <DropdownMenu.ItemIndicator>
                      <Icon name="check" size={16} />
                    </DropdownMenu.ItemIndicator>
                  </span>
                  <PersonToken id={character.id} person={character} size={24} />
                  <span className={styles.menuName}>{character.name}</span>
                  <span className={styles.menuWho}>{seatText(character)}</span>
                </DropdownMenu.RadioItem>
              ))}
              {referee && (
                <DropdownMenu.RadioItem value={REFEREE} className={styles.menuItem}>
                  <span className={styles.menuTick}>
                    <DropdownMenu.ItemIndicator>
                      <Icon name="check" size={16} />
                    </DropdownMenu.ItemIndicator>
                  </span>
                  <span className={styles.menuName}>The referee</span>
                </DropdownMenu.RadioItem>
              )}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <RevealClassDialog
        memberId={person.id}
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
        onConfirm={async () => {
          if (asking !== null) await give(asking);
        }}
        returnFocus={returnFocus}
      />
    </>
  );
}
