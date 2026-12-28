import { Suspense } from 'react';
import { Link as RouterLink, Route, Routes } from 'react-router-dom';
import { SiteInfo } from '@/app';
import { Button, EmptyState, PageLayout } from '@/ui';
import { LoadingScreen } from '@/features/table/LoadingScreen';
import { TablePagePart } from '@/features/table/parts';
import styles from './home.module.css';

/** The app's wildcard route also handles the table's adventure list. */
export function NotFoundPage() {
  return (
    <Routes>
      <Route
        path="tables/:tableId/adventures"
        element={
          <Suspense fallback={<LoadingScreen />}>
            <TablePagePart />
          </Suspense>
        }
      />
      <Route path="*" element={<MissingPage />} />
    </Routes>
  );
}

export function MissingPage() {
  return (
    <PageLayout width="narrow" footer={<SiteInfo />}>
      <div className={styles.joinWrap}>
        <EmptyState
          icon="compass"
          title="Page not found"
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
