/** Idempotency store: one settled payment ↔ one served response. */
export interface SettledRecord {
  paymentId: string;
  requestFingerprint: string;
  settlement: { transaction: string; network: string; payer?: string; amount?: string };
  /** false while settled-but-not-yet-served (handler crashed): a retry with the same payment resumes without re-settling. */
  served: boolean;
  response: unknown;
  at: number;
}

export interface IdempotencyStore {
  get(paymentId: string): Promise<SettledRecord | undefined>;
  put(rec: SettledRecord): Promise<void>;
  /** returns false if the id is already locked (in flight) */
  lock(paymentId: string): Promise<boolean>;
  unlock(paymentId: string): Promise<void>;
}

/** Bounded in-memory store (LRU-ish by insertion). Use Redis/SQL in multi-instance deployments. */
export class MemoryIdempotencyStore implements IdempotencyStore {
  private readonly done = new Map<string, SettledRecord>();
  private readonly inflight = new Set<string>();
  constructor(private readonly max = 10000) {}
  async get(id: string) {
    return this.done.get(id);
  }
  async put(rec: SettledRecord) {
    if (!this.done.has(rec.paymentId) && this.done.size >= this.max) {
      const oldest = this.done.keys().next().value;
      if (oldest !== undefined) this.done.delete(oldest);
    }
    this.done.set(rec.paymentId, rec);
  }
  async lock(id: string) {
    if (this.inflight.has(id)) return false;
    this.inflight.add(id);
    return true;
  }
  async unlock(id: string) {
    this.inflight.delete(id);
  }
  get size() {
    return this.done.size;
  }
}
