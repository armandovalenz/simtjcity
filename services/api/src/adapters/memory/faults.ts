interface Rule {
  readonly target: string;
  readonly k: number;
  readonly error: Error;
  fired: boolean;
}

/**
 * Fails the k-th call (1-based) of a port. A target is `'*'` (any call of any
 * wrapped port), `'db'` (any method of the port named `db`) or `'db.put'` (one
 * method). Each rule fires once. Counters run per target, whether or not a rule
 * names it, so a test can also read how many calls happened.
 */
export class FaultInjector {
  private readonly counters = new Map<string, number>();
  private readonly rules: Rule[] = [];

  failNth(target: string, k: number, error: Error = new Error('injected fault')): void {
    if (!Number.isInteger(k) || k < 1) throw new RangeError('k must be an integer >= 1');
    this.rules.push({ target, k, error, fired: false });
  }

  /** Calls counted so far for a target. Counting starts when a call is first made. */
  count(target: string): number {
    return this.counters.get(target) ?? 0;
  }

  reset(): void {
    this.counters.clear();
    this.rules.length = 0;
  }

  /** Counts one call and returns the error to throw, if a rule fires. */
  hit(port: string, method: string): Error | undefined {
    let fault: Error | undefined;
    for (const target of ['*', port, `${port}.${method}`]) {
      const n = (this.counters.get(target) ?? 0) + 1;
      this.counters.set(target, n);
      for (const rule of this.rules) {
        if (!rule.fired && rule.target === target && rule.k === n) {
          rule.fired = true;
          fault ??= rule.error;
        }
      }
    }
    return fault;
  }
}

/**
 * Wraps an asynchronous port so the injector can fail its calls. A failing call
 * returns a rejected promise and never reaches the real port. Use it for `Db`,
 * `Blob`, `Jobs`, `Invoker`, `Params` and `CognitoPort`; `Clock` and `Ids` are
 * synchronous and are not wrapped.
 */
export function withFaults<T extends object>(name: string, port: T, injector: FaultInjector): T {
  return new Proxy(port, {
    get(target, property, receiver): unknown {
      const value: unknown = Reflect.get(target, property, receiver);
      if (typeof value !== 'function' || typeof property !== 'string') return value;
      return (...args: unknown[]): unknown => {
        const fault = injector.hit(name, property);
        if (fault !== undefined) return Promise.reject(fault);
        return Reflect.apply(value, target, args);
      };
    },
  });
}
