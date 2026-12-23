import { Link as RouterLink } from 'react-router-dom';
import { SiteInfo } from '@/app';
import { Button, EmptyState, PageLayout } from '@/ui';
import styles from './home.module.css';

/**
 * `/return`: the place of the page that signs this browser in with a return link. The link's secret is after `#` in the
 * address, where no request has it. This page doesn't read the secret, and the page that takes its place must send it only in
 * the body of the request that signs in.
 */
export function ReturnPage() {
  return (
    <PageLayout width="narrow" footer={<SiteInfo />}>
      <div className={styles.joinWrap}>
        {/* strings-ui.md has no words for a page that can't sign in yet, so this is the link's own name. */}
        <EmptyState
          icon="link"
          title="Return link"
          titleAs="h1"
          action={
            <Button asChild variant="primary" icon="home">
              <RouterLink to="/">Home</RouterLink>
            </Button>
          }
        />
      </div>
    </PageLayout>
  );
}
