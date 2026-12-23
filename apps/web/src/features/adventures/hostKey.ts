/** The host key that this browser keeps, so the server asks each person for it once in each browser. */
import { isProblem } from '@bxvtt/shared/client';
import { getApi, scopedStorage } from '@/app';

const store = scopedStorage('host');
const NAME = 'key';

/** The key that the server accepted in this browser, or `null`. */
export function readHostKey(): string | null {
  const key = store.read(NAME);
  return typeof key === 'string' && key !== '' ? key : null;
}

/** Keeps a key that the server accepted. `null` forgets the one that this browser has. */
export function keepHostKey(key: string | null): void {
  store.write(NAME, key);
}

/** Whether this server asks for a key that this browser doesn't have. A server that doesn't answer reads as no. */
export async function needsHostKey(): Promise<boolean> {
  if (readHostKey() !== null) return false;
  try {
    return (await getApi().health()).host_key_required === true;
  } catch {
    // The request that needs the key says what is wrong.
    return false;
  }
}

/** The refusals that the server makes only after it accepted the key. */
const AFTER_THE_KEY = ['bad_request', 'content_invalid', 'version_unsupported', 'forbidden'] as const;

/** Whether an error shows that the server accepted the key and refused something else. */
export function keyAccepted(error: unknown): boolean {
  return AFTER_THE_KEY.some((code) => isProblem(error, code));
}
