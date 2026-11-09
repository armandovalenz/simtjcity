// Call-recording wrapper for the in-memory ports. Not part of the build.
export interface CallRecord {
  readonly method: string;
  readonly args: readonly unknown[];
}

/**
 * Returns a view of `target` whose methods record each call in `calls` and then
 * run on `target` itself, so private fields keep working.
 */
export function spy<T extends object>(target: T, calls: CallRecord[]): T {
  return new Proxy(target, {
    get(obj, prop) {
      const value: unknown = Reflect.get(obj, prop, obj);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        calls.push({ method: String(prop), args });
        return (value as (...a: unknown[]) => unknown).apply(obj, args);
      };
    },
  });
}
