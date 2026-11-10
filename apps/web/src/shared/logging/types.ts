export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  level: LogLevel;
  event: string;
  correlationId?: string;
  route?: string;
  projectId?: string;
  scenarioVersionId?: string;
  runId?: string;
  durationMs?: number;
  failureCategory?: string;
  [extra: string]: unknown;
}

export interface ClientLogger {
  log(entry: LogEntry): void;
  debug(event: string, fields?: Omit<LogEntry, 'level' | 'event'>): void;
  info(event: string, fields?: Omit<LogEntry, 'level' | 'event'>): void;
  warn(event: string, fields?: Omit<LogEntry, 'level' | 'event'>): void;
  error(event: string, fields?: Omit<LogEntry, 'level' | 'event'>): void;
}
