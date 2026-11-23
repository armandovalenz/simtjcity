// Browser-test helper (test use only): holds the GLB downloads of the 3D models half way, so a test
// can look at the Loading_Overlay mid-load. The first `passFraction` of every `.glb` body arrives, the
// rest waits for `release()`. The bytes are the real files; only their timing is controlled, and the
// response carries the real Content-Length, so the byte progress under test is the real code path.
// `fail` makes every `.glb` answer 404 instead (a forced model failure).
export interface ModelFetchHold {
  /** Lets the held bytes through. */
  release: () => void;
  /** Puts the global `fetch` back. */
  restore: () => void;
}

const isGlb = (url: string): boolean =>
  new URL(url, window.location.href).pathname.endsWith('.glb');

export function holdModelFetches(o: { passFraction?: number; fail?: boolean }): ModelFetchHold {
  const real = globalThis.fetch.bind(globalThis);
  const passFraction = o.passFraction ?? 0.4;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  globalThis.fetch = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = input instanceof Request ? input.url : input instanceof URL ? input.href : input;
    if (!isGlb(url)) return real(input, init);
    if (o.fail === true) return new Response(null, { status: 404 });
    const response = await real(input, init);
    if (!response.ok) return response;
    const bytes = new Uint8Array(await response.arrayBuffer());
    const first = Math.floor(bytes.length * passFraction);
    const slice = 16_384;
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        for (let at = 0; at < first; at += slice) {
          controller.enqueue(bytes.slice(at, Math.min(first, at + slice)));
          await new Promise((r) => setTimeout(r, 0));
        }
        await gate;
        for (let at = first; at < bytes.length; at += slice) {
          controller.enqueue(bytes.slice(at, Math.min(bytes.length, at + slice)));
        }
        controller.close();
      },
    });
    return new Response(body, {
      status: 200,
      headers: {
        'content-length': String(bytes.length),
        'content-type': response.headers.get('content-type') ?? 'model/gltf-binary',
      },
    });
  };
  return {
    release,
    restore: () => {
      globalThis.fetch = real;
    },
  };
}
