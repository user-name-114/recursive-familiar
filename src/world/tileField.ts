import * as THREE from 'three';
import type { DreamConfig } from '../core/dreamConfig';
import type { GeometryBatches, InstanceTransform } from './builders';
import type { StructureMaterials } from './materials';
import type { ModuleSpec } from './moduleSpec';
import type { Variant } from './variant';

export interface TileFieldOptions {
  scene: THREE.Scene;
  spec: ModuleSpec;
  batches: GeometryBatches;
  materials: StructureMaterials;
  cfg: DreamConfig;
}

interface Batch {
  mesh: THREE.InstancedMesh;
  /** null = 整个 tile 一个实例（楼板/屋面）；否则每个 tile 展开成 locals.length 个实例 */
  locals: THREE.Matrix4[] | null;
}

/** 雾球半径 60 < 周期/2 = 64 → 最多触及 2×2 个 tile；留 3×3 余量。 */
const MAX_TILES = 9;

/**
 * 周期平铺 + 滑动原点 + 邻域重建 + origin rebase（SPEC §2.2 / §2.5）。
 *
 * - 结构、碰撞、烘焙只算一个模块；tile 之间只是整数偏移，"无限"不占内存也不占 GPU。
 * - 每类批次一个 InstancedMesh，实例矩阵 = tile 偏移（× 构件本地变换）。
 * - 相机每移动 ≥ 4 m 或跨越 tile 才重建，且节流到 ≥ 2 帧一次。
 * - 每 512 个 tile 做一次 origin rebase：把相机坐标整体减去 512P。
 *   tile 偏移由相机坐标推出，所以不需要另外记账 —— 本帧就按新坐标摆放，
 *   调用方随后把相机也减掉同样的偏移（`takeRebase()`）。
 */
export class TileField {
  private readonly batches: Batch[] = [];
  private readonly period: number;
  private readonly radius: number;
  private readonly rebaseEvery: number;
  private readonly scene: THREE.Scene;

  private pendingRebase: THREE.Vector3 | null = null;
  private lastSyncPos = new THREE.Vector3(Number.POSITIVE_INFINITY, 0, 0);
  private lastTileKey = '';
  private frame = 0;
  private lastSyncFrame = -10;
  private tileCount = 0;
  private variant: Variant | null = null;

  constructor(options: TileFieldOptions) {
    this.scene = options.scene;
    this.period = options.spec.period;
    // 邻域半径取雾能见距离（60 m）而不是 far（90 m）：
    // 60 < 周期/2 = 64 → 任意时刻最多触及 2×2 = 4 个 tile（SPEC §2.2）。
    // 60 m 处雾已吃掉约 80%，且白对白，边界外的 tile 进出不可见。
    this.radius = options.cfg.render.fogDist;
    this.rebaseEvery = options.cfg.world.rebaseEvery;

    const { batches, materials } = options;
    for (const geometry of [...batches.layers, batches.roof]) {
      this.addBatch(geometry, materials.layer, null, 'tile');
    }
    this.addBatch(batches.columnUnit, materials.column, batches.columns, 'column');
    this.addBatch(batches.stairUnit, materials.stair, batches.stairs, 'stair');
    this.addBatch(batches.ladderUnit, materials.ladder, batches.ladders, 'ladder');
  }

  /** 当前参与渲染的 tile 数（雾球内）。 */
  get tiles(): number {
    return this.tileCount;
  }

  /** 批次数量 = 主 pass 的 draw call 上限（与飞了多远无关）。 */
  get drawCalls(): number {
    return this.batches.length;
  }

  sync(camPos: THREE.Vector3, force = false): void {
    this.frame++;

    let px = camPos.x;
    let pz = camPos.z;

    // origin rebase：相机坐标过大时整体减去 512P，玩家不可见
    const rawTx = Math.floor(px / this.period);
    const rawTz = Math.floor(pz / this.period);
    if (Math.abs(rawTx) >= this.rebaseEvery || Math.abs(rawTz) >= this.rebaseEvery) {
      const shiftX = Math.trunc(rawTx / this.rebaseEvery) * this.rebaseEvery;
      const shiftZ = Math.trunc(rawTz / this.rebaseEvery) * this.rebaseEvery;
      this.pendingRebase = new THREE.Vector3(shiftX * this.period, 0, shiftZ * this.period);
      px -= shiftX * this.period;
      pz -= shiftZ * this.period;
    }

    const tx = Math.floor(px / this.period);
    const tz = Math.floor(pz / this.period);
    const key = `${tx}:${tz}`;
    const moved = Math.hypot(px - this.lastSyncPos.x, pz - this.lastSyncPos.z) >= 4;
    if (!force && key === this.lastTileKey && !moved) return;
    if (!force && this.frame - this.lastSyncFrame < 2) return;

    this.lastSyncPos.set(px, camPos.y, pz);
    this.lastTileKey = key;
    this.lastSyncFrame = this.frame;

    // 雾球与 tile AABB 相交的那些 tile
    const r = this.radius;
    const tiles: { tx: number; tz: number }[] = [];
    for (let z = Math.floor((pz - r) / this.period); z <= Math.floor((pz + r) / this.period); z++) {
      for (let x = Math.floor((px - r) / this.period); x <= Math.floor((px + r) / this.period); x++) {
        const dx = Math.max(x * this.period - px, 0, px - (x + 1) * this.period);
        const dz = Math.max(z * this.period - pz, 0, pz - (z + 1) * this.period);
        if (dx * dx + dz * dz <= r * r) tiles.push({ tx: x, tz: z });
      }
    }
    this.tileCount = tiles.length;

    const offset = new THREE.Matrix4();
    const matrix = new THREE.Matrix4();
    for (const batch of this.batches) {
      let count = 0;
      for (const tile of tiles) {
        offset.makeTranslation(tile.tx * this.period, 0, tile.tz * this.period);
        if (batch.locals === null) {
          batch.mesh.setMatrixAt(count++, offset);
        } else {
          for (const local of batch.locals) {
            matrix.multiplyMatrices(offset, local);
            batch.mesh.setMatrixAt(count++, matrix);
          }
        }
      }
      batch.mesh.count = count;
      batch.mesh.instanceMatrix.needsUpdate = true;
      // 只保留近处实例 → 包围球有效，视锥剔除才有意义
      batch.mesh.computeBoundingSphere();
    }
  }

  /** 取走待施加的 origin rebase 偏移（调用方应把它从相机位置里减掉）。 */
  takeRebase(): THREE.Vector3 | null {
    const shift = this.pendingRebase;
    this.pendingRebase = null;
    return shift;
  }

  /** 按当前相机所在 tile 立即重算原点（测试用）。 */
  rebase(): void {
    const [tx, tz] = this.lastTileKey.split(':').map(Number);
    if (!Number.isFinite(tx) || !Number.isFinite(tz)) return;
    const shiftX = Math.trunc(tx / this.rebaseEvery) * this.rebaseEvery;
    const shiftZ = Math.trunc(tz / this.rebaseEvery) * this.rebaseEvery;
    if (shiftX === 0 && shiftZ === 0) return;
    this.pendingRebase = new THREE.Vector3(shiftX * this.period, 0, shiftZ * this.period);
  }

  /** 变体只改外观与装饰层，绝不改结构层（S7 接入）。 */
  setVariant(variant: Variant): void {
    this.variant = variant;
  }

  get currentVariant(): Variant | null {
    return this.variant;
  }

  dispose(): void {
    for (const batch of this.batches) {
      this.scene.remove(batch.mesh);
      batch.mesh.dispose();
    }
    this.batches.length = 0;
  }

  private addBatch(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    transforms: InstanceTransform[] | null,
    name: string,
  ): void {
    const perTile = transforms ? transforms.length : 1;
    const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, MAX_TILES * perTile));
    mesh.name = `tile-${name}`;
    mesh.count = 0;
    mesh.frustumCulled = true;

    let locals: THREE.Matrix4[] | null = null;
    if (transforms) {
      locals = transforms.map((t) => {
        const m = new THREE.Matrix4();
        m.compose(
          new THREE.Vector3(t.x, t.y, t.z),
          new THREE.Quaternion(),
          new THREE.Vector3(t.sx, t.sy, t.sz),
        );
        return m;
      });
    }

    this.scene.add(mesh);
    this.batches.push({ mesh, locals });
  }
}
