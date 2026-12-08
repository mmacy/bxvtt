/** The title row of the adventure module's header: its icon and title, and the buttons only the pane has. */
import { Button, Icon, IconButton, type IconName } from '@/ui';
import { ADVENTURE_MODULE_ICON } from './icon';
import styles from './book.module.css';

/** What the header adds when the module is a pane, and when the pane covers what is beside it. */
export interface BookChrome {
  /** The pane draws its own close button. The drawer has the kit's, in its corner. */
  form: 'pane' | 'drawer';
  onClose?: () => void;
  /** The button that uncovers the map or the lobby, while the pane covers it. */
  uncover?: { label: string; icon?: IconName; onPress: () => void };
}

export function BookRunning({ title, chrome }: { title: string; chrome: BookChrome }) {
  const { uncover } = chrome;
  return (
    <div className={styles.running}>
      <Icon name={ADVENTURE_MODULE_ICON} size={18} className={styles.runningIcon} />
      <p className={styles.runningText} title={title}>
        {title}
      </p>
      {(uncover !== undefined || chrome.form === 'pane') && (
        <div className={styles.runningEnd}>
          {uncover !== undefined && (
            <Button variant="secondary" size="sm" icon={uncover.icon} onClick={uncover.onPress}>
              {uncover.label}
            </Button>
          )}
          {chrome.form === 'pane' && (
            <IconButton
              icon="close"
              label="Close the adventure module"
              size="sm"
              variant="ghost"
              onClick={chrome.onClose}
            />
          )}
        </div>
      )}
    </div>
  );
}
