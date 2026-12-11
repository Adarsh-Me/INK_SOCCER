import { readFileSync, writeFileSync } from 'node:fs';
const p = process.argv[2];
let s = readFileSync(p, 'utf8');
function sliceRep(start, end, replacement, label) {
  const a = s.indexOf(start), b = s.indexOf(end);
  if (a < 0 || b < 0 || b <= a) throw new Error('markers ' + label + ' a=' + a + ' b=' + b);
  s = s.slice(0, a) + replacement + s.slice(b);
}
const SKIN_PARS = `
#ifdef USE_SKINNING
uniform mat4 bindMatrix;
uniform mat4 bindMatrixInverse;
uniform highp sampler2D boneTexture;
mat4 getBoneMatrix(const in float i) {
  int size = textureSize(boneTexture, 0).x;
  int j = int(i) * 4;
  int x = j % size;
  int y = j / size;
  vec4 v1 = texelFetch(boneTexture, ivec2(x, y), 0);
  vec4 v2 = texelFetch(boneTexture, ivec2(x + 1, y), 0);
  vec4 v3 = texelFetch(boneTexture, ivec2(x + 2, y), 0);
  vec4 v4 = texelFetch(boneTexture, ivec2(x + 3, y), 0);
  return mat4(v1, v2, v3, v4);
}
#endif
`;
const SKIN_BODY = `
  #ifdef USE_SKINNING
    mat4 boneMatX = getBoneMatrix(skinIndex.x);
    mat4 boneMatY = getBoneMatrix(skinIndex.y);
    mat4 boneMatZ = getBoneMatrix(skinIndex.z);
    mat4 boneMatW = getBoneMatrix(skinIndex.w);
    vec4 skinVertex = bindMatrix * transformed;
    vec4 skinned = vec4(0.0);
    skinned += boneMatX * skinVertex * skinWeight.x;
    skinned += boneMatY * skinVertex * skinWeight.y;
    skinned += boneMatZ * skinVertex * skinWeight.z;
    skinned += boneMatW * skinVertex * skinWeight.w;
    transformed = bindMatrixInverse * skinned;
    mat4 skinMatrix = mat4(0.0);
    skinMatrix += skinWeight.x * boneMatX;
    skinMatrix += skinWeight.y * boneMatY;
    skinMatrix += skinWeight.z * boneMatZ;
    skinMatrix += skinWeight.w * boneMatW;
    skinMatrix = bindMatrixInverse * skinMatrix * bindMatrix;
    objNormal = vec4(skinMatrix * vec4(objNormal, 0.0)).xyz;
  #endif
`;
const newVertMain = 'const VERT_MAIN = /* glsl */ `\n'
  + 'varying vec3 vNormalW;\n'
  + 'varying vec3 vWorldPos;\n'
  + 'varying vec2 vUv;\n'
  + SKIN_PARS + '\n'
  + 'void main() {\n'
  + '  vUv = uv;\n'
  + '  vec4 transformed = vec4(position, 1.0);\n'
  + '  vec3 objNormal = normal;\n'
  + SKIN_BODY
  + '  vec4 worldPos = transformed;\n'
  + '  #ifdef USE_INSTANCING\n'
  + '    worldPos = instanceMatrix * worldPos;\n'
  + '    objNormal = mat3(instanceMatrix) * objNormal;\n'
  + '  #endif\n'
  + '  worldPos = modelMatrix * worldPos;\n'
  + '  vWorldPos = worldPos.xyz;\n'
  + '  vNormalW = normalize(mat3(modelMatrix) * objNormal);\n'
  + '  gl_Position = projectionMatrix * viewMatrix * worldPos;\n'
  + '}\n'
  + '`;\n\n';
sliceRep('const VERT_MAIN', 'const FRAG_MAIN', newVertMain, 'VERT_MAIN');
const newVertOutline = 'const VERT_OUTLINE = /* glsl */ `\n'
  + 'uniform float uOutlinePx;\n'
  + 'uniform float uTanFov;\n'
  + 'uniform float uViewportH;\n'
  + SKIN_PARS + '\n'
  + 'void main() {\n'
  + '  vec4 transformed = vec4(position, 1.0);\n'
  + '  vec3 objNormal = normal;\n'
  + SKIN_BODY
  + '  vec4 worldPos = transformed;\n'
  + '  #ifdef USE_INSTANCING\n'
  + '    worldPos = instanceMatrix * worldPos;\n'
  + '    objNormal = mat3(instanceMatrix) * objNormal;\n'
  + '  #endif\n'
  + '  worldPos = modelMatrix * worldPos;\n'
  + '  vec3 worldNormal = normalize(mat3(modelMatrix) * objNormal);\n'
  + '  vec4 mvPosition = viewMatrix * worldPos;\n'
  + '  float depth = max(-mvPosition.z, 0.001);\n'
  + '  float unitsPerPixel = 2.0 * depth * uTanFov / max(uViewportH, 1.0);\n'
  + '  vec3 displaced = worldPos.xyz + worldNormal * (uOutlinePx * unitsPerPixel);\n'
  + '  gl_Position = projectionMatrix * viewMatrix * vec4(displaced, 1.0);\n'
  + '}\n'
  + '`;\n\n';
sliceRep('const VERT_OUTLINE', 'const FRAG_OUTLINE', newVertOutline, 'VERT_OUTLINE');
writeFileSync(p, s);
console.log('celMaterial skinning patched');