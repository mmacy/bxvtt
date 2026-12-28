import { createHash } from 'node:crypto';
import type { Adventure } from '@bxvtt/shared/bxapi';
import { BxapiProblem } from '../bxapi';
import type { Context } from '../context';

interface Placement {
  map: string | null;
  placed: boolean;
}

// Sort object keys at every depth, including numeric keys such as hex addresses.
function sortedJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(sortedJson).join(',') + ']';
  if (!value || typeof value !== 'object') return JSON.stringify(value);
  const fields = value as Record<string, unknown>;
  return (
    '{' +
    Object.keys(fields)
      .sort()
      .map((key) => JSON.stringify(key) + ':' + sortedJson(fields[key]))
      .join(',') +
    '}'
  );
}

export function mapHash({ setting }: Pick<Adventure, 'setting'>) {
  return setting == null ? null : createHash('sha256').update(sortedJson(setting)).digest('hex');
}

/** A stored adventure has one document for the life of its ID. Tables share the read. */
export class AdventureMaps {
  private readonly entries = new Map<string, Placement | Promise<Placement | null> | { retryAt: number }>();
  constructor(private readonly ctx: Context) {}

  remember(id: string, adventure: Adventure) {
    const placement = { map: mapHash(adventure), placed: adventure.placement != null };
    this.entries.set(id, placement);
    return placement;
  }

  has(id: string) {
    return this.entries.has(id);
  }

  async read(id: string) {
    const known = this.entries.get(id);
    if (known) {
      if (!('retryAt' in known)) return known;
      if (known.retryAt > this.ctx.config.clock.now()) return null;
    }
    const read = this.load(id);
    this.entries.set(id, read);
    return read;
  }

  private async load(id: string) {
    try {
      const doc = await this.ctx.bxapi.get<Adventure>('/v1/adventures/' + encodeURIComponent(id) + '/parsed');
      return this.remember(id, doc);
    } catch (error) {
      if (error instanceof BxapiProblem && error.status === 404) {
        this.entries.set(id, { retryAt: this.ctx.config.clock.now() + (error.retryAfter ?? 60) * 1000 });
        this.ctx.log.warn({ adventure: id }, 'bxapi has no such adventure');
        return null;
      }
      this.entries.delete(id);
      throw error;
    }
  }
}
