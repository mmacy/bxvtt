import { joinList } from '@bxvtt/shared/text';
import {
  PersonToken,
  useApiAction,
  useCompany,
  useGiveOrder,
  useMembers,
  useSeats,
  useTableDetail,
  useTableUi,
} from '@/app';
import { Dialog, Select } from '@/ui';
import styles from './table.module.css';

const EMPTY = 'empty';

/**
 * The referee's seat management: which player controls each player character. A referee controls every empty seat.
 * The retainers and companions who take orders from a character go with that character's seat.
 * The caller is a table setting, in the "Running the table" tab of the table settings dialog.
 */
export function SeatsDialog() {
  const open = useTableUi((s) => s.seatsOpen);
  const setOpen = useTableUi((s) => s.setSeatsOpen);
  const table = useTableDetail();
  const seats = useSeats();
  const company = useCompany();
  const members = useMembers();
  const { run, pending } = useApiAction();
  const order = useGiveOrder();
  if (table === null) return null;

  const memberOptions = [
    { value: EMPTY, label: 'Empty seat (referee controls)' },
    ...members.map((m) => ({
      value: m.user_id,
      label: m.role === 'referee' ? `${m.name} (referee)` : m.name,
    })),
  ];

  const setSeat = (memberId: string, name: string, value: string) =>
    void run(() => order((api) => api.setSeat(table.id, memberId, value === EMPTY ? null : value)), {
      success: value === EMPTY ? `${name}'s seat is now empty` : `Assigned ${name}'s seat`,
      errorTitle: `Couldn't change ${name}'s seat`,
    });

  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title="Seats"
      description="Assign each character to a player."
      size="md"
    >
      <div className={styles.seats}>
        <ul className={styles.seatList} aria-label="Seats in marching order">
          {seats.map((seat) => {
            const followers = company
              .filter(
                (person) =>
                  !person.dead && person.orderSeat === seat.member_id && person.id !== seat.member_id,
              )
              .map((person) => person.name);
            return (
              <li key={seat.member_id} className={styles.seatRow}>
                <PersonToken id={seat.member_id} size={32} />
                <span className={styles.seatText}>
                  <span className={styles.seatName}>{seat.name}</span>
                  {followers.length > 0 && (
                    <span className={styles.seatFollowers}>Also gives orders to {joinList(followers)}</span>
                  )}
                </span>
                <Select
                  aria-label={`Who plays ${seat.name}`}
                  value={seat.user_id ?? EMPTY}
                  disabled={pending}
                  options={memberOptions}
                  onValueChange={(value) => setSeat(seat.member_id, seat.name, value)}
                  className={styles.seatSelect}
                />
              </li>
            );
          })}
        </ul>
      </div>
    </Dialog>
  );
}
