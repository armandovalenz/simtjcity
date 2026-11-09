// Client_Logger (Requirements 1.16, 14.1 to 14.5, 15.13). The only module that uses `console`.
import { sanitizeEntry } from './sanitize';
import type { ClientLogger, LogEntry, LogLevel } from './types';

/** Production drops `debug` entries and nothing else (14.5). */
export function shouldEmit(level: LogLevel, production: boolean): boolean {
  return !(production && level === 'debug');
}

export interface ClientLoggerOptions {
  production: boolean;
  /** Receives one JSON line per emitted entry together with its level. */
  sink: (line: string, level: LogLevel) => void;
}

/** The default sink: `console[level](line)` (A-07). */
export function consoleSink(line: string, level: LogLevel): void {
  console[level](line);
}

/** `route` must be the matched route pattern, never the raw URL; callers pass it that way. */
export function createClientLogger(options: ClientLoggerOptions): ClientLogger {
  const emit = (entry: LogEntry): void => {
    if (!shouldEmit(entry.level, options.production)) return;
    options.sink(JSON.stringify(sanitizeEntry(entry)), entry.level);
  };
  const at =
    (level: LogLevel) =>
    (event: string, fields: Omit<LogEntry, 'level' | 'event'> = {}): void => {
      emit({ ...fields, level, event });
    };
  return {
    log: emit,
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
  };
}
