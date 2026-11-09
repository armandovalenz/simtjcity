// Logger port: closed-field structured logging. No tokens, prompts or PII.
export type LogFields = Readonly<Record<string, string | number | boolean | undefined>>;
export interface Logger {
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
}
