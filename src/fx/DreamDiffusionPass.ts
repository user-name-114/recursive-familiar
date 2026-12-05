import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { dreamConfig, type DreamConfig } from '../core/dreamConfig';
import fragmentShader from '../shaders/dreamDiffusion.frag.glsl?raw';

const vertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export interface DreamDiffusionUniforms {
  tDiffuse: { value: THREE.Texture | null };
  uResolution: { value: THREE.Vector2 };
  uTime: { value: number };
  uDiffusion: { value: number };
  uAberration: { value: number };
  uGrain: { value: number };
  uVignette: { value: number };
  uWhiteBalance: { value: THREE.Vector3 };
}

/**
 * 自写单 pass（SPEC §2.8）：扩散 / 色差 / 颗粒 / 暗角 / 白平衡合在一个全屏 pass 里，
 * 不新增第二个全屏读写。强度全部由 uniform 控制，章节与时间插值只调参。
 */
export function createDreamDiffusionPass(cfg: DreamConfig = dreamConfig): ShaderPass {
  const post = cfg.render.post;
  const pass = new ShaderPass({
    name: 'DreamDiffusionPass',
    uniforms: {
      tDiffuse: { value: null },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uTime: { value: 0 },
      uDiffusion: { value: post.diffusion },
      uAberration: { value: post.aberrationPx },
      uGrain: { value: post.grain },
      uVignette: { value: post.vignette },
      uWhiteBalance: { value: new THREE.Vector3(1, 1, 1) },
    },
    vertexShader,
    fragmentShader,
  });
  return pass;
}
