interface Entry<T> {
  value: T;
  expires: number;
}

// Small in-memory cache with a time limit (TTL).
// Many requests for the same key at the same time share one load.
export class TtlCache<T> {
  private readonly store = new Map<string, Entry<T>>();
  private readonly loading = new Map<string, Promise<T>>();

  constructor(
    private readonly ttlMs: number,
    private readonly maxEntries = 500,
  ) {}

  async get(key: string, loader: () => Promise<T>): Promise<T> {
    const hit = this.store.get(key);
    if (hit && hit.expires > Date.now()) return hit.value;

    const pending = this.loading.get(key);
    if (pending) return pending;

    const promise = loader()
      .then((value) => {
        if (this.store.size >= this.maxEntries) {
          const oldest = this.store.keys().next().value;
          if (oldest !== undefined) this.store.delete(oldest);
        }
        this.store.set(key, { value, expires: Date.now() + this.ttlMs });
        return value;
      })
      .finally(() => {
        this.loading.delete(key);
      });

    this.loading.set(key, promise);
    return promise;
  }

  clear(): void {
    this.store.clear();
  }
}