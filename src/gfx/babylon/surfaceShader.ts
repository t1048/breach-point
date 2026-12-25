import { GRID_LIGHTS, GRID_LOG_SCALE, GRID_NEAR, GRID_X, GRID_Y, GRID_Z } from '../lightGrid';

/**
 * 物体を描くシェーダ。
 *
 * Babylon.js 標準の PBRMaterial はライト 1 本ごとに uniform block を 1 つ使い、WebGL2 で保証される 12 個を
 * このゲームの同時点灯数（部屋・外の灯り・フラッシュライト等で 60 本前後）が超える。
 * そこで全ライトを 1 つの block（Frame）に並べ、ShaderMaterial の中でまとめて計算する。
 * 光源が多いときは画面と奥行きのマスで仕分けた表（gfx/lightGrid.ts）を引き、そのマスに届く光源だけを計算する。
 *
 * 1 本 64 バイト。96 本で約 6 KB と、WebGL2 で保証される 1 block 16 KB に十分収まる（番号は 8 bit なので 254 本まで）。
 */
export const MAX_LIGHTS = 96;
/** 影付きの円錐光の上限（容疑者のライト 1 + プレイヤーのライト 1） */
export const MAX_SPOT_SHADOWS = 2;

export const LIGHT_DIRECTIONAL = 0;
export const LIGHT_POINT = 1;
export const LIGHT_SPOT = 2;

/** ACES（Stephen Hill の近似）と sRGB。画面へ直接描くときと最終合成で共用する */
export const TONEMAP_GLSL = /* glsl */ `
vec3 acesFilm(vec3 c, float exposure) {
  c *= exposure / 0.6;
  c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  c = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c;
  return clamp(c, 0.0, 1.0);
}
vec3 toSrgb(vec3 c) {
  return mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308))));
}
`;

const FRAME_BLOCK = /* glsl */ `
layout(std140) uniform Frame {
  vec4 ambient[6];      // 環境光（6 方向、強さを掛け済み）
  vec4 hemiSky;
  vec4 hemiGround;
  vec4 cameraPos;       // w = 露出
  vec4 cameraDir;       // w = 1 なら画面へ直接描く（トーンマップと sRGB をここで掛ける）
  vec4 fogColor;        // w = 0 霧なし / 1 線形 / 2 指数
  vec4 fogRange;        // x = near, y = far, z = 濃さ
  vec4 counts;          // x = ライト数, y = 点の大きさの係数, z = 仕分けしない（どこにでも届く）本数, w = 1 なら表を引く
  vec4 gridScale;       // xy = 画素 → タイルの倍率
  vec4 shelterMin;      // 屋内の範囲。w = 1 なら有効
  vec4 shelterMax;
  vec4 lightPos[${MAX_LIGHTS}];    // xyz = 位置（平行光は光源への向き）, w = 種類
  vec4 lightColor[${MAX_LIGHTS}];  // rgb = 色×強さ, w = 届く距離
  vec4 lightCone[${MAX_LIGHTS}];   // xyz = 円錐の向き（照らす先→光源）, w = 減衰の指数
  vec4 lightParam[${MAX_LIGHTS}];  // x = 円錐の外側 cos, y = 内側 cos, z = 影の番号（-1 = なし）, w = 1 なら屋外の灯り
  mat4 sunMatrix;
  mat4 spotMatrix[${MAX_SPOT_SHADOWS}];
  vec4 sunShadow;       // x = bias, y = normalBias, z = 1 テクセル, w = 有効
  vec4 spotShadow[${MAX_SPOT_SHADOWS}];
  vec4 cubeShadow;      // x = bias, y = normalBias, z = ぼかし, w = 有効
  vec4 cubePos;         // xyz = 光源の位置
  vec4 cubeRange;       // x = near, y = far
};
`;

export const SURFACE_VERTEX = /* glsl */ `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
attribute vec2 uv;
#ifdef VERTEXCOLOR
attribute vec4 color;
#endif
#include<instancesDeclaration>
uniform mat4 viewProjection;
uniform vec4 uvTransform;
#ifdef POINTS
uniform vec4 surface;
#endif
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying vec3 vColor;
${FRAME_BLOCK}
void main(void) {
  #include<instancesVertex>
  vec4 world4 = finalWorld * vec4(position, 1.0);
  vWorld = world4.xyz;
  // 法線は余因子行列で回す（不均一な拡縮でも面に垂直。鏡像では符号を戻す）
  mat3 m = mat3(finalWorld);
  mat3 cof = mat3(cross(m[1], m[2]), cross(m[2], m[0]), cross(m[0], m[1]));
  vNormal = cof * normal * sign(dot(m[0], cof[0]));
  vUv = uv * uvTransform.xy + uvTransform.zw;
  #ifdef VERTEXCOLOR
  vColor = color.rgb;
  #else
  vColor = vec3(1.0);
  #endif
  gl_Position = viewProjection * world4;
  #ifdef POINTS
  gl_PointSize = surface.w * counts.y / gl_Position.w;
  #endif
}
`;

export const SURFACE_FRAGMENT = /* glsl */ `
precision highp float;
precision highp sampler2DShadow;
precision highp samplerCubeShadow;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying vec3 vColor;
uniform vec4 baseColor;   // rgb = 色, a = 不透明度
uniform vec4 surface;     // x = 粗さ, y = 金属度, z = 凹凸の強さ, w = 点の大きさ
uniform vec4 emissive;    // rgb = 自発光, w = 霧を掛けるか
${FRAME_BLOCK}
#ifdef MAP
uniform sampler2D mapSampler;
#endif
#ifdef EMISSIVEMAP
uniform sampler2D emissiveSampler;
#endif
#ifdef BUMPMAP
uniform sampler2D bumpSampler;
#endif
#ifdef ROUGHNESSMAP
uniform sampler2D roughnessSampler;
#endif
#ifdef RECEIVESHADOW
uniform sampler2DShadow sunSampler;
uniform sampler2DShadow spotSampler0;
uniform sampler2DShadow spotSampler1;
uniform samplerCubeShadow cubeSampler;
#endif
${TONEMAP_GLSL}
const float PI = 3.14159265359;

vec3 toLinear(vec3 c) {
  return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, vec3(lessThanEqual(c, vec3(0.04045))));
}

#ifdef LIT
uniform highp sampler2D gridSampler;
/* このピクセルのマスの、表の中での先頭の画素 */
ivec2 gridCell() {
  ivec2 t = min(ivec2(gl_FragCoord.xy * gridScale.xy), ivec2(${GRID_X - 1}, ${GRID_Y - 1}));
  float depth = dot(vWorld - cameraPos.xyz, cameraDir.xyz);
  int s = depth < ${GRID_NEAR.toFixed(4)} ? 0 : min(${GRID_Z - 1}, 1 + int(log(depth / ${GRID_NEAR.toFixed(4)}) * ${GRID_LOG_SCALE.toFixed(8)}));
  return ivec2(t.x * ${GRID_LIGHTS / 4}, s * ${GRID_Y} + t.y);
}
vec3 ambientAt(vec3 n) {
  vec3 w = n * n;
  return w.x * (n.x >= 0.0 ? ambient[0].rgb : ambient[1].rgb)
       + w.y * (n.y >= 0.0 ? ambient[2].rgb : ambient[3].rgb)
       + w.z * (n.z >= 0.0 ? ambient[4].rgb : ambient[5].rgb);
}
/* スタジオの照明 1 枚の映り込み。d = 向き, power = 明るさ×立体角, size = 照明の大きさによる広がり */
float panel(vec3 r, float a2, vec3 d, float power, float size) {
  float w = a2 + size;
  float nh2 = 0.5 + 0.5 * dot(r, d);
  float den = nh2 * (w - 1.0) + 1.0;
  return power * w / (4.0 * PI * den * den);
}
/* 反射で見える環境。粗い面は 6 方向の平均、滑らかな面は暗い壁と照明の映り込みに分かれる */
vec3 reflectionAt(vec3 r, float rough) {
  float a2 = rough * rough * rough * rough;
  float lamps = panel(r, a2, vec3(0.0, 1.0, 0.0), 0.25, 0.0002)
    + panel(r, a2, vec3(-0.03, 0.52, 0.853), 3.5, 0.0065)
    + panel(r, a2, vec3(0.77, 0.63, -0.09), 1.24, 0.0058)
    + panel(r, a2, vec3(-0.70, 0.62, 0.355), 0.6, 0.001)
    + panel(r, a2, vec3(-0.63, 0.70, -0.32), 0.3, 0.0005)
    + panel(r, a2, vec3(0.19, 0.695, -0.694), 0.69, 0.0027);
  float smoothness = 1.0 - smoothstep(0.45, 1.0, rough);
  // ambient[1] は -x の明るさ。環境の強さ（停電で暗くなる）を掛けた後の基準に使う
  float level = ambient[1].r / 0.73;
  return mix(ambientAt(r), vec3(0.4 * level), smoothstep(0.0, 0.85, 1.0 - rough)) + lamps * smoothness * level;
}
/* 環境光の鏡面反射の割合（Karis の近似） */
vec2 envBrdf(float nv, float rough) {
  vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float a = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  return vec2(-1.04, 1.04) * a + r.zw;
}
#endif

#ifdef RECEIVESHADOW
float shadow2d(sampler2DShadow map, mat4 m, vec4 param, vec3 n) {
  if (param.w < 0.5) return 1.0;
  vec4 p = m * vec4(vWorld + n * param.y, 1.0);
  vec3 c = p.xyz / p.w * 0.5 + 0.5;
  if (p.w <= 0.0 || c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
  c.z += param.x;
  float d = param.z * 0.9;
  float s = textureLod(map, c, 0.0) * 2.0;
  s += textureLod(map, c + vec3(d, d, 0.0), 0.0);
  s += textureLod(map, c + vec3(-d, d, 0.0), 0.0);
  s += textureLod(map, c + vec3(d, -d, 0.0), 0.0);
  s += textureLod(map, c + vec3(-d, -d, 0.0), 0.0);
  return s / 6.0;
}
float shadowCube(vec3 n) {
  if (cubeShadow.w < 0.5) return 1.0;
  vec3 v = vWorld + n * cubeShadow.y - cubePos.xyz;
  vec3 a = abs(v);
  float z = max(a.x, max(a.y, a.z));
  float f = cubeRange.y;
  float k = cubeRange.x;
  if (z >= f) return 1.0;
  float ref = f * (z - k) / (z * (f - k)) + cubeShadow.x;
  // 面をまたぐぼかし: 光線に直交する 2 軸へ少しずらして平均する
  vec3 t = normalize(cross(v, a.y > a.x ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0)));
  vec3 b = cross(normalize(v), t);
  float d = cubeShadow.z * z;
  float s = texture(cubeSampler, vec4(v, ref)) * 2.0;
  s += texture(cubeSampler, vec4(v + (t + b) * d, ref));
  s += texture(cubeSampler, vec4(v + (t - b) * d, ref));
  s += texture(cubeSampler, vec4(v - (t + b) * d, ref));
  s += texture(cubeSampler, vec4(v - (t - b) * d, ref));
  return s / 6.0;
}
#endif

#ifdef BUMPMAP
/* 高さの画像から法線を傾ける（画面微分を使うので接線は要らない） */
vec3 bumped(vec3 n) {
  vec2 dx = dFdx(vUv);
  vec2 dy = dFdy(vUv);
  float h = texture2D(bumpSampler, vUv).x;
  float hx = (texture2D(bumpSampler, vUv + dx).x - h) * surface.z;
  float hy = (texture2D(bumpSampler, vUv + dy).x - h) * surface.z;
  vec3 px = normalize(dFdx(vWorld));
  vec3 py = normalize(dFdy(vWorld));
  vec3 r1 = cross(py, n);
  vec3 r2 = cross(n, px);
  float det = dot(px, r1);
  return normalize(abs(det) * n - sign(det) * (hx * r1 + hy * r2));
}
#endif

void main(void) {
  vec4 albedo = vec4(baseColor.rgb * vColor, baseColor.a);
  #ifdef MAP
  vec4 texel = texture2D(mapSampler, vUv);
  albedo *= vec4(toLinear(texel.rgb), texel.a);
  #endif
  vec3 c = albedo.rgb;

  #ifdef LIT
  vec3 v = normalize(cameraPos.xyz - vWorld);
  vec3 gn = normalize(vNormal);
  #ifdef DOUBLESIDE
  if (dot(gn, v) < 0.0) gn = -gn;
  #endif
  vec3 dn = max(abs(dFdx(gn)), abs(dFdy(gn)));
  vec3 n = gn;
  #ifdef BUMPMAP
  n = bumped(gn);
  #endif
  float rough = surface.x;
  #ifdef ROUGHNESSMAP
  rough *= texture2D(roughnessSampler, vUv).g;
  #endif
  // 曲がりの急な所は、ちらつかないように粗くする
  rough = min(max(rough, 0.0525) + max(dn.x, max(dn.y, dn.z)), 1.0);
  float metal = surface.y;
  vec3 diffuse = albedo.rgb * (1.0 - metal);
  vec3 f0 = mix(vec3(0.04), albedo.rgb, metal);
  float nv = clamp(dot(n, v), 0.0, 1.0);
  float a2 = rough * rough * rough * rough;

  float sun = 1.0;
  float room = 1.0;
  float beam0 = 1.0;
  float beam1 = 1.0;
  #ifdef RECEIVESHADOW
  sun = shadow2d(sunSampler, sunMatrix, sunShadow, gn);
  beam0 = shadow2d(spotSampler0, spotMatrix[0], spotShadow[0], gn);
  beam1 = shadow2d(spotSampler1, spotMatrix[1], spotShadow[1], gn);
  room = shadowCube(gn);
  #endif

  // 屋外の灯りは、屋内では窓から漏れる程度に弱める
  bool indoors = shelterMin.w > 0.5 && all(greaterThan(vWorld, shelterMin.xyz)) && all(lessThan(vWorld, shelterMax.xyz));

  vec3 sumDiffuse = vec3(0.0);
  vec3 sumSpecular = vec3(0.0);
  int count = int(counts.x);
  // 先頭の wide 本はどこにでも届く光源。残りは表があれば、このマスに届くものだけを回す
  int wide = counts.w > 0.5 ? int(counts.z) : count;
  ivec2 cell = counts.w > 0.5 ? gridCell() : ivec2(0);
  vec4 lightIds = vec4(0.0);
  for (int k = 0; k < ${MAX_LIGHTS}; k++) {
    int i = k;
    if (k >= wide) {
      int j = k - wide;
      if (counts.w < 0.5 || j >= ${GRID_LIGHTS}) break;
      if ((j & 3) == 0) lightIds = texelFetch(gridSampler, cell + ivec2(j >> 2, 0), 0);
      i = int(lightIds[j & 3] * 255.0 + 0.5) - 1;
      if (i < 0) break;
    }
    vec3 l = lightPos[i].xyz;
    vec3 power = lightColor[i].rgb;
    float kind = lightPos[i].w;
    if (kind > 0.5) {
      l -= vWorld;
      float d = length(l);
      float range = lightColor[i].w;
      if (range > 0.0) {
        if (d >= range) continue;
        float q = d / range;
        q = clamp(1.0 - q * q * q * q, 0.0, 1.0);
        power *= q * q;
      }
      power /= max(pow(d, lightCone[i].w), 0.01);
      l /= d;
      if (kind > 1.5) power *= smoothstep(lightParam[i].x, lightParam[i].y, dot(l, lightCone[i].xyz));
    }
    float nl = clamp(dot(n, l), 0.0, 1.0);
    if (nl <= 0.0) continue;
    if (indoors && lightParam[i].w > 0.5) power *= 0.12;
    float slot = lightParam[i].z;
    if (slot > -0.5) power *= slot < 0.5 ? sun : slot < 1.5 ? room : slot < 2.5 ? beam0 : beam1;
    power *= nl;
    vec3 h = normalize(l + v);
    float nh = clamp(dot(n, h), 0.0, 1.0);
    float vh = clamp(dot(v, h), 0.0, 1.0);
    float den = nh * nh * (a2 - 1.0) + 1.0;
    float ndf = a2 / (PI * den * den);
    float vis = 0.5 / max(nl * sqrt(a2 + (1.0 - a2) * nv * nv) + nv * sqrt(a2 + (1.0 - a2) * nl * nl), 1e-6);
    float fr = exp2((-5.55473 * vh - 6.98316) * vh);
    sumDiffuse += power;
    #ifndef NOSPECULAR
    sumSpecular += power * (f0 * (1.0 - fr) + fr) * (ndf * vis);
    #endif
  }
  vec3 irradiance = sumDiffuse + mix(hemiGround.rgb, hemiSky.rgb, 0.5 * n.y + 0.5);
  c = diffuse * irradiance / PI + sumSpecular;
  #ifdef NOSPECULAR
  c += diffuse * ambientAt(n);
  #else
  vec2 fab = envBrdf(nv, rough);
  vec3 spec = f0 * fab.x + fab.y;
  vec3 refl = normalize(mix(reflect(-v, n), n, rough * rough));
  c += diffuse * (1.0 - spec) * ambientAt(n) + spec * reflectionAt(refl, rough);
  #endif
  vec3 glow = emissive.rgb;
  #ifdef EMISSIVEMAP
  glow *= toLinear(texture2D(emissiveSampler, vUv).rgb);
  #endif
  c += glow;
  #endif

  bool direct = cameraDir.w > 0.5;
  if (direct) c = toSrgb(acesFilm(c, cameraPos.w));
  if (fogColor.w > 0.5 && emissive.w > 0.5) {
    float depth = dot(vWorld - cameraPos.xyz, cameraDir.xyz);
    float k = fogColor.w < 1.5
      ? smoothstep(fogRange.x, fogRange.y, depth)
      : 1.0 - exp(-fogRange.z * fogRange.z * depth * depth);
    c = mix(c, fogColor.rgb, k);
  }
  gl_FragColor = vec4(c, albedo.a);
}
`;

/** 影の深度だけを書く */
export const DEPTH_VERTEX = /* glsl */ `
precision highp float;
attribute vec3 position;
#include<instancesDeclaration>
uniform mat4 viewProjection;
void main(void) {
  #include<instancesVertex>
  gl_Position = viewProjection * finalWorld * vec4(position, 1.0);
}
`;
export const DEPTH_FRAGMENT = /* glsl */ `
precision highp float;
void main(void) { gl_FragColor = vec4(1.0); }
`;
