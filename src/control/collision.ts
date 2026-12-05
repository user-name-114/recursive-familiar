import type * as THREE from 'three';
import type { ModuleSpec } from '../world/moduleSpec';

export interface AABB {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

/** 稀疏网格：cellKey(4 m) → AABB[]。只建一次，查询按 mod(P)。 */
export type ColliderGrid = Map<string, AABB[]>;

/** 与几何共用同一份 ModuleSpec，洞口同时写进两边。 */
export function buildColliders(_spec: ModuleSpec): ColliderGrid {
  throw new Error('buildColliders 未实现：S7');
}

/** 相机 = 半径 0.55 m 球；分轴推进（先 X 再 Y 再 Z），沿面自然滑动。 */
export function resolveSphere(
  _pos: THREE.Vector3,
  _radius: number,
  _grid: ColliderGrid,
  _period: number,
): THREE.Vector3 {
  throw new Error('resolveSphere 未实现：S7');
}
