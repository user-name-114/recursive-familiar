import type * as THREE from 'three';
import type { DreamConfig } from '../core/dreamConfig';

/**
 * 启动时用 Canvas 画一张程序化等距全景 → PMREMGenerator 处理一次 → scene.environment。
 * 运行期只用 scene.environmentIntensity 缩放，**拖滑块绝不重建 PMREM**。
 */
export function bakeEnvironment(_renderer: THREE.WebGLRenderer, _cfg: DreamConfig): THREE.Texture {
  throw new Error('bakeEnvironment 未实现：S4');
}
