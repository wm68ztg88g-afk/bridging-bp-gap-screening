// Limits wrong guesses at a password or access code. Only wrong guesses count.
// There are two limits: one per caller, and one across all callers in case
// someone guesses from many places at once.

export interface AttemptLimitOptions {
  perCaller: number;
  overall: number;
  windowMs: number;
}

export class AttemptLimiter {
  private failures: { caller: string; at: number }[] = [];
  constructor(private readonly opts: AttemptLimitOptions) {}

  private prune(now: number) {
    this.failures = this.failures.filter((f) => now - f.at < this.opts.windowMs);
  }

  /** Whole minutes to wait, or 0 if this caller may try now. */
  waitMinutes(caller: string, now: number = Date.now()): number {
    this.prune(now);
    const mine = this.failures.filter((f) => f.caller === caller);
    // Unblocks once enough of the oldest failures have aged out.
    const waitFor = (list: { at: number }[], max: number) =>
      list.length < max ? 0 : list[list.length - max].at + this.opts.windowMs - now;
    const ms = Math.max(waitFor(mine, this.opts.perCaller), waitFor(this.failures, this.opts.overall));
    return ms > 0 ? Math.ceil(ms / 60000) : 0;
  }

  recordFailure(caller: string, now: number = Date.now()) {
    this.prune(now);
    this.failures.push({ caller, at: now });
  }
}

export const waitMessage = (minutes: number) =>
  `Too many wrong tries. Please wait ${minutes} minute${minutes === 1 ? "" : "s"}, then try again.`;
