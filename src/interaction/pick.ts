import type * as THREE from 'three';

export interface PickResult {
  id: string;
  name: string;
  worldPosition: THREE.Vector3;
  tile: { tx: number; tz: number };
}

/** 注视拾取：只对 prop/symbol 层做，层过滤 + 每 tile 少量候选，绝不对 InstancedMesh 全量 raycast。 */
export function createPicker(
  _camera: THREE.Camera,
  _candidates: readonly THREE.Object3D[],
): { pick(ndc: THREE.Vector2): PickResult | null } {
  throw new Error('createPicker 未实现：S10');
}
