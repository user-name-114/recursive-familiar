import type * as THREE from 'three';
import type { DreamConfig } from '../core/dreamConfig';

export interface TorchCone {
  readonly mesh: THREE.Mesh;
  setOpacity(opacity: number): void;
}

/** 手电光锥：开口圆锥 mesh，AdditiveBlending / depthWrite false / DoubleSide，跟随相机。 */
export function createTorchCone(_cfg: DreamConfig): TorchCone {
  throw new Error('createTorchCone 未实现：S9');
}
