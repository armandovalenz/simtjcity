// Materials of the vehicle models (Requirement 24.5). Lambert, like the box meshes, so the cost per
// pixel is the same. The body paint takes the per-instance colour; glass, lights and tyres keep
// the authored colours because only the paint meshes carry an instance colour at all.
//   - A flat-colour model: the paint material is white and the instance colour IS the paint.
//   - A textured model (a palette atlas): only texels whose hue and saturation match the model's
//     authored paint texel are swapped to the instance colour, scaled by the texel's brightness
//     relative to the key, so shading in the atlas survives and windows and lights are untouched.
import { Color, MeshLambertMaterial, type Material, type Texture } from 'three';

/** Hue in [0, 1) of a linear rgb colour; 0 for greys. Mirrored by `HUE_GLSL`. */
export function rgbHue(r: number, g: number, b: number): number {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const d = mx - mn;
  if (d <= 1e-6) return 0;
  let h: number;
  if (mx === r) h = ((((g - b) / d) % 6) + 6) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return h / 6;
}

const HUE_GLSL = /* glsl */ `
float simtjHue(vec3 c) {
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float d = mx - mn;
  if (d <= 1e-6) return 0.0;
  float h;
  if (mx == c.r) h = mod((c.g - c.b) / d + 6.0, 6.0);
  else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
  else h = (c.r - c.g) / d + 4.0;
  return h / 6.0;
}
`;

export interface PaintKey {
  hue: number;
  saturation: number;
  luma: number;
}

/** The key of an authored paint texel given as sRGB hex, in the linear space the shader sees. */
export function paintKeyOf(hex: string): PaintKey {
  const c = new Color(hex);
  const mx = Math.max(c.r, c.g, c.b);
  const mn = Math.min(c.r, c.g, c.b);
  return {
    hue: rgbHue(c.r, c.g, c.b),
    saturation: mx <= 0 ? 0 : (mx - mn) / mx,
    luma: 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b,
  };
}

export type StandardLike = Material & {
  color?: Color;
  map?: Texture | null;
  opacity: number;
  transparent: boolean;
};

export interface LambertOptions {
  /** The material takes the per-instance body colour. */
  paint: boolean;
  /** A textured paint: swap only the texels matching this key. */
  key: PaintKey | null;
}

/** A Lambert copy of a glTF material. The texture is shared with the source, not copied. */
export function toLambert(source: StandardLike, options: LambertOptions): MeshLambertMaterial {
  const material = new MeshLambertMaterial({
    color: source.color?.clone() ?? new Color(1, 1, 1),
    map: source.map ?? null,
    opacity: source.opacity,
    transparent: source.transparent,
    side: source.side,
  });
  material.name = source.name;
  if (options.paint && options.key === null) material.color.set(1, 1, 1);
  if (options.paint && options.key !== null) installPaintKey(material, options.key);
  return material;
}

function installPaintKey(material: MeshLambertMaterial, key: PaintKey): void {
  material.customProgramCacheKey = () => 'simtj-paint-key';
  material.onBeforeCompile = (shader) => {
    shader.uniforms['uKeyHue'] = { value: key.hue };
    shader.uniforms['uKeySat'] = { value: key.saturation };
    shader.uniforms['uKeyLuma'] = { value: key.luma };
    shader.fragmentShader = shader.fragmentShader
      .replace(
        'void main() {',
        `uniform float uKeyHue;\nuniform float uKeySat;\nuniform float uKeyLuma;\n${HUE_GLSL}\nvoid main() {`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
{
  vec3 tex = diffuseColor.rgb;
  float mx = max(tex.r, max(tex.g, tex.b));
  float mn = min(tex.r, min(tex.g, tex.b));
  float sat = mx > 1e-4 ? (mx - mn) / mx : 0.0;
  float dh = abs(simtjHue(tex) - uKeyHue);
  dh = min(dh, 1.0 - dh);
  float luma = dot(tex, vec3(0.2126, 0.7152, 0.0722));
  float w = (1.0 - smoothstep(0.03, 0.08, dh))
          * (1.0 - smoothstep(0.12, 0.25, abs(sat - uKeySat)))
          * step(0.02, mx);
  vec3 painted = vColor.rgb * clamp(luma / max(uKeyLuma, 1e-4), 0.3, 1.5);
  diffuseColor.rgb = mix(tex, painted, w);
}
#endif`,
      );
  };
}

/**
 * Flat-colour merged vehicle: the vertex colour is the authored colour of each primitive, and
 * `aPaint` (1 on Body_Paint vertices, else 0) swaps it for the instance colour. Without an instance
 * colour (a class that keeps its paint) the authored colours stay.
 */
export function installPaintMask(material: MeshLambertMaterial): void {
  material.customProgramCacheKey = () => 'simtj-paint-mask';
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', 'attribute float aPaint;\nvoid main() {')
      .replace(
        '#include <color_vertex>',
        /* glsl */ `
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR )
  vColor = vec4( 1.0 );
#endif
#ifdef USE_COLOR
  vColor.rgb = color;
#endif
#ifdef USE_INSTANCING_COLOR
  vColor.rgb = mix( vColor.rgb, instanceColor.rgb, aPaint );
#endif`,
      );
  };
}
