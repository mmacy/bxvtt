import { readPastedLink } from '@bxvtt/shared/client';
import { useEffect } from 'react';
import { Link as RouterLink, useLocation, useNavigate } from 'react-router-dom';
import { SiteInfo } from '@/app';
import { Button, EmptyState, PageLayout } from '@/ui';
import { holdReturnSecret } from './returnSecret';
import styles from './home.module.css';

/**
 * `/return`: the place of the page that signs this browser in with a return link. A link that the browser opened has its
 * secret after `#`, where no request has it. This page moves the secret out of the address and into memory. The page that
 * takes its place reads it with `heldReturnSecret`, and must send it only in the body of the request that signs in.
 */
export function ReturnPage() {
  const { hash } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    if (hash === '') return;
    const link = readPastedLink(hash);
    if (link.kind === 'return') holdReturnSecret(link.secret);
    void navigate('/return', { replace: true });
  }, [hash, navigate]);
  return (
    <PageLayout width="narrow" footer={<SiteInfo />}>
      <div className={styles.joinWrap}>
        {/* strings-ui.md has no words for a page that can't sign in yet, so this is the link's own name. */}
        <EmptyState
          icon="link"
          title="Return link"
          titleAs="h1"
          action={
            <Button asChild variant="primary">
              <RouterLink to="/">Home</RouterLink>
            </Button>
          }
        />
      </div>
    </PageLayout>
  );
}
