// Asset URLs of the shipped GLB models (ADR-014). Vite turns each `?url` import into a hashed file in
// the build output that is served from the app's own origin, so `connect-src 'self'` and
// `img-src blob:` already cover what GLTFLoader needs. The map holds URL strings only: no model
// bytes are fetched until a loader asks (vehicles when the replay opens, people and dogs when the
// pedestrian toggle turns on), never at app start.
const vehicles = import.meta.glob<string>('../assets/vehicles/*.glb', {
  query: '?url',
  import: 'default',
  eager: true,
});
const people = import.meta.glob<string>('../assets/people/*.glb', {
  query: '?url',
  import: 'default',
  eager: true,
});
const animals = import.meta.glob<string>('../assets/animals/*.glb', {
  query: '?url',
  import: 'default',
  eager: true,
});

function byFile(map: Readonly<Record<string, string>>, file: string): string | undefined {
  for (const [path, url] of Object.entries(map)) {
    if (path.endsWith(`/${file}`)) return url;
  }
  return undefined;
}

export const vehicleModelUrl = (file: string): string | undefined => byFile(vehicles, file);
export const personModelUrl = (file: string): string | undefined => byFile(people, file);
export const DOG_MODEL_FILE = 'quaternius-dog.glb';
export const dogModelUrl = (): string | undefined => byFile(animals, DOG_MODEL_FILE);
