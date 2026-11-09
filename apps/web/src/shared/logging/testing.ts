import type { ClientLogger, LogEntry, LogLevel } from './types';

export interface RecordingLogger extends ClientLogger {
  readonly entries: readonly LogEntry[];
  clear(): void;
}

/** A fake ClientLogger that records every entry unsanitized, for use in tests. */
export function createRecordingLogger(): RecordingLogger {
  const entries: LogEntry[] = [];
  const at =
    (level: LogLevel) =>
    (event: string, fields: Omit<LogEntry, 'level' | 'event'> = {}): void => {
      entries.push({ ...fields, level, event });
    };
  return {
    entries,
    log: (entry) => {
      entries.push({ ...entry });
    },
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    clear: () => {
      entries.length = 0;
    },
  };
}
