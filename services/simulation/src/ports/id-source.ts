// IdSource port: generates ULIDs for run IDs (prefix added by the caller).
export interface IdSource {
  ulid(): string;
}
