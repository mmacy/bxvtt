import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/ui/styles';
import { KitProvider } from '@/ui';
import { Harness } from './Harness';

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <KitProvider>
        <Harness />
      </KitProvider>
    </StrictMode>,
  );
}
