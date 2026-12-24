import { TONEMAP_GLSL } from './surfaceShader';

const HASH = /* glsl */ `
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
`;

/** 深度だけから求める接地・隅の陰影（半分の解像度） */
export const AO_UNIFORMS = ['lens', 'texel'];
export const AO_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vUV;
uniform sampler2D depthSampler;
uniform vec4 lens;    // x, y = 1/射影の対角, z = near, w = far
uniform vec2 texel;   // 深度 1 画素
const float RADIUS = 0.45;
${HASH}
float viewZ(vec2 uv) {
  float d = texture2D(depthSampler, uv).r * 2.0 - 1.0;
  return 2.0 * lens.z * lens.w / (lens.w + lens.z - d * (lens.w - lens.z));
}
vec3 viewPos(vec2 uv) {
  // 画素の中心にそろえる（位置と深度がずれると、遠い壁が一様に陰る）
  uv = (floor(uv / texel) + 0.5) * texel;
  float z = viewZ(uv);
  return vec3((uv * 2.0 - 1.0) * lens.xy * z, -z);
}
void main(void) {
  vec3 p = viewPos(vUV);
  if (-p.z > lens.w * 0.6) { gl_FragColor = vec4(1.0); return; }
  // 段差をまたがない側の差分で面の向きを出す
  vec3 r = viewPos(vUV + vec2(texel.x, 0.0)) - p;
  vec3 l = p - viewPos(vUV - vec2(texel.x, 0.0));
  vec3 u = viewPos(vUV + vec2(0.0, texel.y)) - p;
  vec3 d = p - viewPos(vUV - vec2(0.0, texel.y));
  vec3 dx = abs(r.z) < abs(l.z) ? r : l;
  vec3 dy = abs(u.z) < abs(d.z) ? u : d;
  vec3 n = normalize(cross(dx, dy));
  // 半径 RADIUS の円板をらせん状に調べ、面より手前にあるものの割合を足す
  vec2 spread = min(vec2(RADIUS * 0.5) / (lens.xy * -p.z), vec2(0.2));
  float turn = hash(gl_FragCoord.xy) * 6.2831853;
  float sum = 0.0;
  const int SAMPLES = 12;
  for (int i = 0; i < SAMPLES; i++) {
    float t = (float(i) + 0.5) / float(SAMPLES);
    float a = turn + t * 6.2831853 * 3.0;
    vec3 q = viewPos(vUV + vec2(cos(a), sin(a)) * spread * t) - p;
    float dd = dot(q, q);
    float near = max(1.0 - dd / (RADIUS * RADIUS), 0.0);
    sum += near * max(dot(q, n) / sqrt(dd + 1e-6) - 0.06, 0.0);
  }
  gl_FragColor = vec4(vec3(clamp(1.0 - 3.6 * sum / float(SAMPLES), 0.0, 1.0)), 1.0);
}
`;

/** AO の粒をならす。深度の離れた画素は混ぜない */
export const AO_BLUR_UNIFORMS = ['lens', 'stride'];
export const AO_BLUR_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vUV;
uniform sampler2D aoSampler;
uniform sampler2D depthSampler;
uniform vec4 lens;
uniform vec2 stride;
float viewZ(vec2 uv) {
  float d = texture2D(depthSampler, uv).r * 2.0 - 1.0;
  return 2.0 * lens.z * lens.w / (lens.w + lens.z - d * (lens.w - lens.z));
}
void main(void) {
  float z = viewZ(vUV);
  float sum = 0.0;
  float weight = 0.0;
  for (int i = -4; i <= 4; i++) {
    vec2 uv = vUV + stride * float(i);
    float w = exp(-float(i * i) * 0.08) * max(0.0, 1.0 - abs(viewZ(uv) - z) / (0.05 * z + 0.02));
    sum += texture2D(aoSampler, uv).r * w;
    weight += w;
  }
  gl_FragColor = vec4(vec3(sum / max(weight, 1e-4)), 1.0);
}
`;

/** 最終合成: AO → 周辺減光 → 暗視装置 → トーンマップ → sRGB */
export const OUTPUT_UNIFORMS = ['aoIntensity', 'exposure', 'nvg', 'nvgLook', 'phosphor', 'glarePos', 'aspectTime'];
export const OUTPUT_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vUV;
uniform sampler2D source;
uniform sampler2D aoSampler;
uniform float aoIntensity;
uniform float exposure;
uniform vec4 nvg;         // x = 装着の度合い, y = 増幅率, z = ハロー, w = 瞬間の跳ね上がり
uniform vec2 nvgLook;     // x = 粒状ノイズ, y = 白飛び
uniform vec3 phosphor;
uniform vec2 glarePos;
uniform vec2 aspectTime;
${HASH}
${TONEMAP_GLSL}
void main(void) {
  vec3 c = texture2D(source, vUV).rgb;
  if (aoIntensity > 0.0) c *= mix(1.0, texture2D(aoSampler, vUV).r, aoIntensity);
  vec2 off = vUV - 0.5;
  float edge = dot(off, off) * 1.6;
  c *= 1.0 - 0.28 * smoothstep(0.18, 0.62, edge);
  if (nvg.x > 0.0) {
    float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
    // 増幅: 暗部ほど強く持ち上げ、明部はオートゲート管の飽和で頭打ち
    float amp = lum * nvg.y;
    amp = amp / (1.0 + amp * 0.9);
    float grain = hash(floor(vUV * vec2(960.0, 540.0)) + fract(aspectTime.y * 37.0) * 91.7) - 0.5;
    amp += grain * (0.035 + 0.055 / (1.0 + amp * 6.0)) * nvgLook.x;
    // 旧世代管（粒状ノイズ > 1）: 走査線のようなムラと強い周辺減光
    if (nvgLook.x > 1.0) {
      float k = nvgLook.x - 1.0;
      amp *= 1.0 - 0.05 * k * (0.5 + 0.5 * sin(vUV.y * 540.0 * 3.14159 + aspectTime.y * 3.0));
      amp *= 1.0 - 0.35 * k * smoothstep(0.12, 0.5, edge);
    }
    amp += 0.012;
    float dist = length((vUV - glarePos) * vec2(aspectTime.x, 1.0));
    // 正面から照らされたときの局所ハロー（光源の周囲だけ強く光る）
    if (nvg.z > 0.001) {
      amp += (exp(-dist * dist * 110.0) * 1.45 + exp(-dist * 7.5) * 0.42 + exp(-dist * 2.2) * 0.08) * clamp(nvg.z, 0.0, 1.0);
    }
    // オートゲート追従までの一瞬だけの控えめな露出跳ね上がり（全画面を真っ白にしない）
    amp += clamp(nvg.w, 0.0, 1.0) * 0.22;
    // オートゲートの無い旧世代管の白飛び: 光源の周りから画面全体が飽和して何も見えなくなる
    if (nvgLook.y > 0.001) {
      float w = clamp(nvgLook.y, 0.0, 1.0);
      amp = mix(amp, 1.6, w * 0.92) + (exp(-dist * 3.0) * 1.4 + 0.25) * w;
    }
    // 高輝度のソフトロールオフ
    amp = amp / (1.0 + max(amp - 0.85, 0.0) * 0.45);
    // 飽和した部分は蛍光体の色が白へ抜ける
    vec3 tube = mix(phosphor, vec3(1.0), clamp((amp - 1.1) * 0.6, 0.0, 0.7)) * max(amp, 0.0);
    c = mix(c, tube, nvg.x);
  }
  gl_FragColor = vec4(toSrgb(acesFilm(c, exposure)), 1.0);
}
`;

/** 魚眼歪み・色収差・粒状ノイズ・ビネット・走査線・緑がかった色調で「ファイバースコープ映像」に見せる */
export const FEED_UNIFORMS = ['rect', 'look', 'phosphor', 'glare', 'exposure'];
export const FEED_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vUV;
uniform sampler2D source;
uniform vec4 rect;      // 画面内の位置（0..1、左下原点）
uniform vec4 look;      // x = 時刻, y = 明るさ, z = 暗視, w = 増幅率
uniform vec4 phosphor;  // rgb = 蛍光体の色, w = 粒状ノイズ
uniform vec4 glare;     // xy = 光源の位置, z = ハロー, w = 白飛び
uniform float exposure;
${HASH}
${TONEMAP_GLSL}
void main(void) {
  float time = look.x;
  vec2 p = (vUV - rect.xy) / rect.zw * 2.0 - 1.0;
  float r2 = dot(p, p);
  vec2 uv = p * (1.0 + 0.24 * r2) * 0.5 + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
  vec3 c = vec3(
    texture2D(source, uv + p * 0.004).r,
    texture2D(source, uv).g,
    texture2D(source, uv - p * 0.004).b
  ) * look.y;
  if (look.z > 0.5) {
    // 停電中は暗視映像（プレイヤーの暗視装置と同じ世代の蛍光体色・増幅・白飛び）
    float amp = dot(c, vec3(0.2126, 0.7152, 0.0722)) * look.w;
    amp = amp / (1.0 + amp * 0.9);
    amp += (hash(uv * vec2(160.0, 120.0) + fract(time * 1.7) * 31.0) - 0.5) * 0.07 * phosphor.w + 0.015;
    float d = length((uv - glare.xy) * vec2(1.333, 1.0));
    amp += (exp(-d * d * 60.0) * 1.2 + exp(-d * 6.0) * 0.35) * glare.z;
    amp = mix(amp, 1.6, glare.w * 0.92) + (exp(-d * 3.0) * 1.4 + 0.25) * glare.w;
    c = mix(phosphor.rgb, vec3(1.0), clamp((amp - 1.1) * 0.6, 0.0, 0.7)) * max(amp, 0.0);
  }
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(l), c, 0.6) * vec3(0.86, 1.06, 0.9);
  c += (hash(uv * vec2(320.0, 240.0) + fract(time) * 17.0) - 0.5) * 0.10;
  c *= 0.93 + 0.07 * sin(uv.y * 240.0 * 3.14159);
  c *= 1.0 - smoothstep(0.55, 1.25, length(p));
  gl_FragColor = vec4(toSrgb(acesFilm(max(c, 0.0), exposure)), 1.0);
}
`;
