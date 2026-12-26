import { useMemo } from 'react';
import { useFullEquipmentCatalog } from '@/app';
import { ammunitionCatalog, type CatalogAmmunition } from './model';

/** The ammunition entries of the full equipment catalog, once it has loaded. */
export function useAmmunitionCatalog(): CatalogAmmunition[] {
  const catalog = useFullEquipmentCatalog().data;
  return useMemo(() => (catalog ? ammunitionCatalog(catalog.items) : []), [catalog]);
}
