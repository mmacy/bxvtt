import { cx, Link, useMediaQuery } from '@/ui';
import { useServerVersions } from './serverVersions';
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
 * One name and version on the visible line: `bxvtt 0.17.0` on one line, or the name over the version in the narrow
 * rail. A screen reader gets the hidden sentence instead.
 */
function VersionItem({ name, version, stacked }: { name: string; version: string; stacked: boolean }) {
  if (!stacked) return <span aria-hidden="true">{`${name} ${version}`}</span>;
  return (
    <span aria-hidden="true" className={styles.pair}>
      <span>{name}</span>
      <span>{version}</span>
    </span>
  );
}

/**
 * The links to the documentation and the Open Game License, and the versions in small muted text. Every screen
 * shows it at its bottom left, so a person who reports a problem can read the versions off any screen, and anyone
 * who reads rules text can find its license. The bxvtt version is the root `package.json` version that the build
 * writes into the client, so it shows even when the server is down. The bxapi and osrlib versions come from
 * `GET /api/health`, which sends them to a signed-in user, so they show after sign-in while the game service
 * answers.
 */
export function SiteInfo({ layout = 'page', className }: SiteInfoProps) {
  const versions = useServerVersions();
  const stacked = layout === 'stack';
  // Below `PageLayout`'s phone breakpoint, the five items fit on one line only with the license's short name.
  const phone = useMediaQuery('(max-width: 640px)');
  // A screen reader says "v0.2.0" letter by letter, so it gets the words instead.
  const spoken = [
    `bxvtt version ${__BXVTT_VERSION__}`,
    ...(versions === null ? [] : [`bxapi version ${versions.bxapi}`, `osrlib version ${versions.osrlib}`]),
  ].join(', ');
  return (
    <div className={cx(styles.siteInfo, styles[layout], className)}>
      <Link tone="quiet" external href={DOCS_URL}>
        Docs
      </Link>
      <LicenseLink short={stacked || phone} />
      <VersionItem name="bxvtt" version={__BXVTT_VERSION__} stacked={stacked} />
      {versions !== null && (
        <>
          <VersionItem name="bxapi" version={versions.bxapi} stacked={stacked} />
          <VersionItem name="osrlib" version={versions.osrlib} stacked={stacked} />
        </>
      )}
      <span className="visually-hidden">{spoken}</span>
    </div>
  );
}
