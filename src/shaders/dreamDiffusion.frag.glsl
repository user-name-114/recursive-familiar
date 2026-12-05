// dreamDiffusion.frag.glsl
// 单 pass：径向扩散 + R/B 1~2px 色差 + 细颗粒 + 暗角 + 时间白平衡（线性域）。
// 所有强度来自 uniform；章节与时间插值只调参，不改写 shader。
// 位置：RenderPass 之后、UnrealBloomPass 与 OutputPass 之前（线性 HDR 域）。

uniform sampler2D tDiffuse;
uniform vec2 uResolution;   // 绘制缓冲尺寸（像素）
uniform float uTime;
uniform float uDiffusion;   // 径向扩散强度 0..1
uniform float uAberration;  // R/B 色差（像素，1~2）
uniform float uGrain;       // 细颗粒强度
uniform float uVignette;    // 暗角强度
uniform vec3 uWhiteBalance; // 每通道增益（±6%，线性域）

varying vec2 vUv;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 sampleScene(vec2 uv) {
  return texture2D(tDiffuse, clamp(uv, 0.001, 0.999)).rgb;
}

void main() {
  vec2 centered = vUv - 0.5;
  float dist = length(centered);
  vec2 dir = dist > 1e-5 ? centered / dist : vec2(0.0);

  // 径向扩散：沿径向往画面中心方向取 6 个采样，越靠中心权重越低
  vec3 acc = vec3(0.0);
  float wsum = 0.0;
  for (int i = 0; i < 6; i++) {
    float t = float(i) / 5.0;
    float w = 1.0 - t * 0.6;
    acc += sampleScene(vUv - dir * dist * uDiffusion * 0.06 * t) * w;
    wsum += w;
  }
  vec3 col = acc / wsum;

  // R/B 色差：沿径向各偏 1~2 px
  vec2 px = uAberration / uResolution;
  col.r = mix(col.r, sampleScene(vUv + dir * px).r, 0.85);
  col.b = mix(col.b, sampleScene(vUv - dir * px).b, 0.85);

  // 时间白平衡（线性域；夜里不要加大，否则会把 torchWarm 暖光一起拉蓝）
  col *= uWhiteBalance;

  // 细颗粒
  float n = hash12(vUv * uResolution + fract(uTime) * 517.0) - 0.5;
  col += n * uGrain;

  // 暗角
  col *= 1.0 - uVignette * smoothstep(0.35, 0.95, dist);

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
