/** Thrown by pure geospatial validation. Maps to the stable VALIDATION_ERROR code. */
export class GeoValidationError extends Error {
  readonly code = 'VALIDATION_ERROR' as const;
  readonly path: string;

  constructor(message: string, path = '') {
    super(message);
    this.name = 'GeoValidationError';
    this.path = path;
  }
}
