import {
  CharacterWorksClient,
  type Catalog,
  type CharacterWorksWarning,
} from "./cw-client.ts";

interface CacheEntry {
  catalog: Catalog;
  expiresAt: number;
}

export class GridService {
  readonly #client: CharacterWorksClient;
  readonly #ttlMs: number;
  readonly #now: () => number;
  readonly #cache = new Map<string, CacheEntry>();
  readonly #inFlight = new Map<string, Promise<Catalog>>();

  constructor(
    client: CharacterWorksClient = new CharacterWorksClient(),
    options: { ttlMs?: number; now?: () => number } = {},
  ) {
    this.#client = client;
    this.#ttlMs = options.ttlMs ?? 30_000;
    this.#now = options.now ?? Date.now;
  }

  /**
   * Returns names, sizes and cells for every grid. A short cache avoids
   * repeated requests when the property inspector is reopened, while forcing
   * a refresh always talks to CharacterWorks. Concurrent calls share a request.
   */
  getCatalog(host: string, options: { force?: boolean } = {}): Promise<Catalog> {
    const now = this.#now();
    const cached = this.#cache.get(host);
    if (!options.force && cached && cached.expiresAt > now) {
      return Promise.resolve(cached.catalog);
    }

    const running = this.#inFlight.get(host);
    if (running) {
      return running;
    }

    const pending = this.#client
      .listCatalog(host)
      .then((catalog) => {
        this.#cache.set(host, { catalog, expiresAt: this.#now() + this.#ttlMs });
        return catalog;
      })
      .finally(() => {
        if (this.#inFlight.get(host) === pending) {
          this.#inFlight.delete(host);
        }
      });
    this.#inFlight.set(host, pending);
    return pending;
  }

  /** Returns a fresh cached catalog without making a network request. */
  peek(host: string): Catalog | undefined {
    const cached = this.#cache.get(host);
    if (!cached || cached.expiresAt <= this.#now()) {
      return undefined;
    }
    return cached.catalog;
  }

  invalidate(host: string): void {
    this.#cache.delete(host);
  }

  activate(host: string, gridName: string, column: number, row: number): Promise<CharacterWorksWarning[]> {
    return this.#client.activateGridCell(host, gridName, column, row);
  }
}
