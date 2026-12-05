import type * as THREE from 'three';
import type { DreamConfig } from '../core/dreamConfig';

export interface LightShafts {
  readonly mesh: THREE.Object3D;
  /** 透明度 ∝ dayGain^1.5，入夜迅速消失。 */
  setDayGain(dayGain: number): void;
}

/** 天窗下方的 additive 大 quad（每 tile ≤6 个），假体积光，不做 raymarch。 */
export function createLightShafts(_cfg: DreamConfig): LightShafts {
  throw new Error('createLightShafts 未实现：S6');
}
