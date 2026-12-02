// The subset of the maplibre-gl Map that the overlay uses, so it can be faked in jsdom. The feature
// imports no `maplibre-gl` module; the real map arrives through the shell's `useMap()` and is
// narrowed to this port in one place (`NetworkOverlay`).
export type LngLat = readonly [number, number];

export interface GeoJsonSourceSpec {
  readonly type: 'geojson';
  readonly data: unknown;
  readonly promoteId?: string;
}

export interface LayerSpec {
  readonly id: string;
  readonly type: 'line' | 'fill' | 'circle' | 'symbol';
  readonly source: string;
  readonly filter?: unknown;
  readonly layout?: Readonly<Record<string, unknown>>;
  readonly paint?: Readonly<Record<string, unknown>>;
  readonly minzoom?: number;
  readonly maxzoom?: number;
}

/** What `addImage` needs from an image: a real `ImageData` satisfies it, so does a computed SDF. */
export interface ImageDataLike {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}
export interface ImageOptions {
  readonly sdf?: boolean;
  readonly pixelRatio?: number;
}

export interface MapClickEvent {
  readonly lngLat: { readonly lng: number; readonly lat: number };
  /** Pixel position in the map container; MapLibre always sends it, older fakes may not. */
  readonly point?: { readonly x: number; readonly y: number };
}

export interface MapPointerEvent {
  readonly lngLat: { readonly lng: number; readonly lat: number };
  readonly point: { readonly x: number; readonly y: number };
  /** The DOM event; the context menu reads the button and suppresses the browser menu. */
  readonly originalEvent?: {
    readonly button?: number;
    readonly clientX?: number;
    readonly clientY?: number;
    preventDefault?: () => void;
  };
}
export type PixelPoint = { x: number; y: number };
/** A rendered feature as `queryRenderedFeatures` returns it: layer id and GeoJSON properties. */
export interface RenderedFeature {
  readonly layer: { readonly id: string };
  readonly properties: Readonly<Record<string, unknown>>;
}
export type MapEventType =
  | 'click'
  | 'dblclick'
  | 'move'
  | 'moveend'
  | 'style.load'
  | 'mousedown'
  | 'mouseup'
  | 'mousemove'
  | 'mouseout'
  | 'touchstart'
  | 'touchmove'
  | 'touchend'
  | 'contextmenu';

export interface MapPort {
  addSource(id: string, spec: GeoJsonSourceSpec): void;
  getSource(id: string): { setData(data: unknown): void } | undefined;
  addLayer(spec: LayerSpec, beforeId?: string): void;
  getLayer(id: string): unknown;
  removeLayer(id: string): void;
  removeSource(id: string): void;
  getStyle(): { layers: ReadonlyArray<{ id: string; type: string }> };
  setFeatureState(feature: { source: string; id: string }, state: Record<string, boolean>): void;
  removeFeatureState(feature: { source: string; id?: string }, key?: string): void;
  setLayoutProperty(layerId: string, name: string, value: unknown): void;
  /** Map_Focus dims a layer through its opacity paint properties (scenario-setup-ux R9.5). */
  setPaintProperty?(layerId: string, name: string, value: unknown): void;
  /** Rendered features under a pixel or a pixel box, limited to the named layers. */
  queryRenderedFeatures?(
    point: PixelPoint | readonly [PixelPoint, PixelPoint],
    options: { layers: readonly string[] },
  ): RenderedFeature[];
  hasImage(id: string): boolean;
  addImage(id: string, image: ImageDataLike, options?: ImageOptions): void;
  on(type: MapEventType, fn: (event: never) => void): void;
  off(type: MapEventType, fn: (event: never) => void): void;
  fitBounds(
    bounds: readonly [LngLat, LngLat],
    options?: { padding?: number; maxZoom?: number },
  ): void;
  easeTo(options: { center: LngLat; zoom?: number }): void;
  jumpTo(options: { center: LngLat; zoom: number; bearing: number; pitch: number }): void;
  getCenter(): { lng: number; lat: number };
  getZoom(): number;
  getBearing(): number;
  getPitch(): number;
  /** The visible bounds; optional so a fake without a viewport still fits the port. */
  getBounds?(): {
    getWest(): number;
    getSouth(): number;
    getEast(): number;
    getNorth(): number;
  };
  getCanvasContainer(): HTMLElement;
  /** Screen position of a coordinate, for the Box_Draft keyboard handle (18.6). */
  project?(lngLat: LngLat): { x: number; y: number };
  /** Pans the map by a pixel offset: the right-button pan while the Draw area tool owns the left button (R13). */
  panBy?(offset: readonly [number, number], options?: { animate?: boolean }): void;
  /** Turned off while the user drags a box, so the drag sets corners instead of panning (18.4). */
  readonly dragPan?: { enable(): void; disable(): void };
}
