import { fileURLToPath } from 'node:url';

/** Absolute path of the committed Zona Río fixture. Node-only subpath "./fixtures"; tests use it. */
export const ZONA_RIO_FIXTURE_DIR = fileURLToPath(new URL('../../../fixtures/zona-rio/', import.meta.url));
