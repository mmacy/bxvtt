import { SiteInfo } from '@/app';
import { PageLayout } from '@/ui';
import { LicenseEntry } from './entries/LicenseEntry';
import { HOME } from './model';
import { NavigationProvider, useNavigationState } from './navigation';
import styles from './LicensePage.module.css';

/**
 * The `/license` page: the license of the rules content, as the rules reference shows it. The link in `SiteInfo`
 * opens it in a new tab from every screen, so nobody leaves their table to read it. It needs no sign-in.
 */
export function LicensePage() {
  // The license view's problem banner reads the book's navigation, which this page has no use for.
  const nav = useNavigationState(HOME);
  return (
    <PageLayout footer={<SiteInfo />}>
      <NavigationProvider value={nav}>
        <div className={styles.page}>
          <LicenseEntry />
        </div>
      </NavigationProvider>
    </PageLayout>
  );
}
