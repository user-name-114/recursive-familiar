import type * as THREE from 'three';
import type { Variant } from './variant';

/**
 * 平铺调度 + 滑动原点 + 邻域重建 + origin rebase（SPEC §2.2 / §2.5）。
 * 相机每移动 ≥ 4 m 或跨越 tile 时重建一次，节流到 ≥ 2 帧一次。
 */
export class TileField {
  sync(_camPos: THREE.Vector3, _force = false): void {
    throw new Error('TileField.sync 未实现：S3');
  }

  setVariant(_variant: Variant): void {
    throw new Error('TileField.setVariant 未实现：S3');
  }

  rebase(): void {
    throw new Error('TileField.rebase 未实现：S3');
  }
}
