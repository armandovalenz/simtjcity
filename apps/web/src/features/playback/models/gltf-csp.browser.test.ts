// The model loader under the deployed policy's `connect-src` and `img-src` (ADR-012, ADR-014;
// Requirement 24.10). The two directives are copied from `infrastructure/cdk/lib/csp.ts` (`buildCsp`):
// `connect-src 'self' …` has no `blob:`, `img-src 'self' data: blob: …` has both. A <meta> CSP with
// them is added to the page and `securitypolicyviolation` events are recorded.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createCspSafeGltfLoader } from './gltf-scene';
import { personModelUrl, vehicleModelUrl } from './model-urls';

const violations: { directive: string; blocked: string }[] = [];
let meta: HTMLMetaElement;
function onViolation(event: SecurityPolicyViolationEvent): void {
  violations.push({ directive: event.effectiveDirective, blocked: event.blockedURI });
}
beforeAll(() => {
  document.addEventListener('securitypolicyviolation', onViolation);
  meta = document.createElement('meta');
  meta.httpEquiv = 'Content-Security-Policy';
  // The vitest server is another origin than 'self' for its websocket; allow it so only the model
  // requests are judged.
  meta.content = `connect-src 'self' ws: wss:; img-src 'self' data: blob:`;
  document.head.append(meta);
});
afterAll(() => {
  document.removeEventListener('securitypolicyviolation', onViolation);
  meta.remove();
});
afterEach(() => {
  violations.length = 0;
});
const settle = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 100);
  });

function textured(scene: { traverse(cb: (o: unknown) => void): void }): number {
  let n = 0;
  scene.traverse((o) => {
    const material = (o as { material?: { map?: { image?: unknown } | null } }).material;
    if (material?.map?.image !== undefined && material.map.image !== null) n += 1;
  });
  return n;
}

describe('GLB loading under the deployed connect-src and img-src', () => {
  it('loads textured vehicle and person models with no violation (CSP-safe loader)', async () => {
    const loader = createCspSafeGltfLoader();
    for (const url of [
      vehicleModelUrl('kenney-sedan.glb'),
      personModelUrl('mpfb-p12-man-31.glb'),
    ]) {
      expect(url).toBeDefined();
      const gltf = await loader.loadAsync(url as string);
      expect(textured(gltf.scene)).toBeGreaterThan(0);
    }
    await settle();
    expect(violations).toEqual([]);
  }, 60_000);

  it('documents why: the default GLTFLoader fetches embedded images as blob: under connect-src', async () => {
    const url = vehicleModelUrl('kenney-sedan.glb') as string;
    await new GLTFLoader().loadAsync(url).catch(() => undefined);
    await settle();
    expect(
      violations.some((v) => v.directive === 'connect-src' && v.blocked.startsWith('blob')),
    ).toBe(true);
  }, 60_000);
});
