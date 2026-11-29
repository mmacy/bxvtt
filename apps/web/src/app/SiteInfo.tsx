import { cx, Link } from '@/ui';
import styles from './SiteInfo.module.css';

/** Where the documentation is published. */
export const DOCS_URL = 'https://mmacy.github.io/bxvtt/';

/** The app's page for the Open Game License of the rules content. */
export const LICENSE_PATH = '/license';

export interface LicenseLinkProps {
  /**
   * Shows "OGL" in place of the full name, for the narrow tool rail. The accessible name starts with "OGL" and
   * spells out the name after it.
   */
  short?: boolean;
  className?: string;
}

/**
 * A quiet link to the Open Game License, which opens in a new tab so a player at a table stays at the table. Every
 * screen that shows rules text shows it, through `SiteInfo` or on its own, as the character wizard does.
 */
export function LicenseLink({ short = false, className }: LicenseLinkProps) {
  return (
    <Link tone="quiet" external href={LICENSE_PATH} className={className}>
      {short ? (
        <>
          OGL<span className="visually-hidden"> (Open Game License)</span>
        </>
      ) : (
        'Open Game License'
      )}
    </Link>
  );
}

export interface SiteInfoProps {
  /**
   * "page" puts the links and the version on one line in the bottom left corner of a `PageLayout`, whatever the
   * width of its content column. Pass it as the layout's `footer`. "stack" puts them on short lines, for the
   * bottom of the tool rail on the play screen.
   */
  layout?: 'page' | 'stack';
  className?: string;
}

/**
 * The links to the documentation and the Open Game License, and the version of this build, in small muted text.
 * Every screen shows it at its bottom left, so a person who reports a problem can read the version off any screen,
 * and anyone who reads rules text can find its license. The version is the root `package.json` version that the
 * build writes into the client, so it shows even when the server is down.
 */
export function SiteInfo({ layout = 'page', className }: SiteInfoProps) {
  return (
    <div className={cx(styles.siteInfo, styles[layout], className)}>
      <Link tone="quiet" external href={DOCS_URL}>
        Docs
      </Link>
      <LicenseLink short={layout === 'stack'} />
      {/* A screen reader says "v0.2.0" letter by letter, so it gets the word instead. */}
      <span aria-hidden="true">v{__BXVTT_VERSION__}</span>
      <span className="visually-hidden">Version {__BXVTT_VERSION__}</span>
    </div>
  );
}
