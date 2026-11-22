// Shader patch for instanced, bone-texture skinned figures (Requirement 25.2). The vertex stage
// reads four bone matrices per vertex from the baked texture at two neighbouring frames and
// blends them; `aAnim = (first row of the clip, rows of the clip, cycle phase 0..1)` is per instance.
// The fragment stage lerps the garment colour toward the per-instance tint (not a plain multiply, so
// a dark tint over a textured top never goes muddy) and keeps the texture's own shading.
import { MeshLambertMaterial, type DataTexture } from 'three';

const SKIN_VERTEX_PARS = /* glsl */ `
attribute vec4 skinIndex;
attribute vec4 skinWeight;
attribute vec3 aAnim;
uniform sampler2D uBoneTex;
mat4 simtjBone(int bone, int row) {
  return mat4(
    texelFetch(uBoneTex, ivec2(bone * 4 + 0, row), 0),
    texelFetch(uBoneTex, ivec2(bone * 4 + 1, row), 0),
    texelFetch(uBoneTex, ivec2(bone * 4 + 2, row), 0),
    texelFetch(uBoneTex, ivec2(bone * 4 + 3, row), 0));
}
mat4 simtjSkinMatrix() {
  float rows = max(aAnim.y, 1.0);
  float f = fract(aAnim.z) * rows;
  float f0 = floor(f);
  float t = f - f0;
  int r0 = int(aAnim.x) + int(f0);
  int r1 = int(aAnim.x) + int(mod(f0 + 1.0, rows));
  mat4 m = mat4(0.0);
  for (int k = 0; k < 4; k++) {
    float w = skinWeight[k];
    if (w > 0.0) {
      int b = int(skinIndex[k] + 0.5);
      m += w * ((1.0 - t) * simtjBone(b, r0) + t * simtjBone(b, r1));
    }
  }
  return m;
}
`;

const TINT_FRAGMENT = /* glsl */ `
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
{
  vec3 tex = diffuseColor.rgb;
  float luma = dot(tex, vec3(0.2126, 0.7152, 0.0722));
  vec3 target = vColor.rgb * clamp(0.55 + luma * 2.0, 0.5, 1.3);
  diffuseColor.rgb = mix(tex, target, uTintStrength);
}
#endif`;

export interface SkinnedMaterialOptions {
  boneTexture: DataTexture;
  /** 0..1 pull toward the instance colour; `null` for a slot that is never tinted. */
  tintStrength: number | null;
}

/** Turns a Lambert material into the instanced skinning material. Call once per material. */
export function installSkinning(material: MeshLambertMaterial, o: SkinnedMaterialOptions): void {
  const tinted = o.tintStrength !== null;
  material.customProgramCacheKey = () => (tinted ? 'simtj-skinned-tint' : 'simtj-skinned');
  material.onBeforeCompile = (shader) => {
    shader.uniforms['uBoneTex'] = { value: o.boneTexture };
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', `${SKIN_VERTEX_PARS}\nvoid main() {`)
      .replace(
        '#include <beginnormal_vertex>',
        'mat4 simtjSkin = simtjSkinMatrix();\nvec3 objectNormal = normalize(mat3(simtjSkin) * vec3(normal));',
      )
      .replace(
        '#include <begin_vertex>',
        'vec3 transformed = (simtjSkin * vec4(position, 1.0)).xyz;',
      );
    if (tinted) {
      shader.uniforms['uTintStrength'] = { value: o.tintStrength };
      shader.fragmentShader = shader.fragmentShader
        .replace('void main() {', 'uniform float uTintStrength;\nvoid main() {')
        .replace('#include <color_fragment>', TINT_FRAGMENT);
    }
  };
}
