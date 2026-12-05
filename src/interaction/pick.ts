import * as THREE from 'three';
import type { ModuleSpec } from '../world/moduleSpec';

/**
 * pick.ts —— 调试拾取（SPEC §3.3 / §6.4）。
 *
 * 只对"每 tile 少量候选"做解析求交：装饰 / 符号锚点（点）、柱 / 池 / 连桥（轴对齐盒）。
 * **绝不对 InstancedMesh 做全量 Raycaster**（那要遍历几十万个三角形）。
 * 平铺下的候选只取雾球内的 tile，坐标加 tile 偏移即可。
 */

export interface PickResult {
  /** `pool#3` / `column#41` / `plant#12`。 */
  id: string;
  name: string;
  worldPosition: THREE.Vector3;
  tile: { tx: number; tz: number };
  /** 附加读数：层号 / 尺寸 / 种类等。 */
  detail: Record<string, number | string>;
}

export interface Picker {
  /** ndc ∈ [-1,1]²（y 向上）。 */
  pick(ndc: THREE.Vector2): PickResult | null;
}

const NAMES: Record<string, string> = {
  plant: '盆栽',
  ring: '泳圈',
  duck: '橡皮鸭',
  float: '浮床',
  chair: '办公椅',
  exit: 'EXIT 标牌',
  clock: '挂钟',
  rail: '断栏杆',
  crt: 'CRT',
  shaft: '异向光柱',
  column: '柱',
  pool: '泳池',
  bridge: '连桥',
};

export function createPicker(
  camera: THREE.Camera,
  spec: ModuleSpec,
  tiles: readonly { tx: number; tz: number }[] | (() => readonly { tx: number; tz: number }[]),
): Picker {
  const raycaster = new THREE.Raycaster();
  const point = new THREE.Vector3();
  const box = new THREE.Box3();
  const hit = new THREE.Vector3();
  const period = spec.period;

  return {
    pick(ndc: THREE.Vector2): PickResult | null {
      // tile 列表每次都重新取：邻域重建会换掉数组，早早抓下来的引用会过期
      const active = typeof tiles === 'function' ? tiles() : tiles;
      raycaster.setFromCamera(ndc, camera);
      const ray = raycaster.ray;
      let best: { t: number; anchor: boolean; result: PickResult } | null = null;

      /**
       * 装饰锚点优先：它们常常浮在池体包围盒里（鸭子、泳圈），射线先碰到的是盒子。
       * 只有当盒子明显更近（> 2 m，说明它真的挡在前面）时盒子才赢。
       */
      const consider = (
        t: number,
        anchor: boolean,
        id: string,
        kind: string,
        at: THREE.Vector3,
        tile: { tx: number; tz: number },
        detail: Record<string, number | string>,
      ): void => {
        if (best) {
          if (anchor && !best.anchor) {
            if (best.t < t - 2) return;
          } else if (!anchor && best.anchor) {
            if (t >= best.t - 2) return;
          } else if (t >= best.t) {
            return;
          }
        }
        best = {
          t,
          anchor,
          result: {
            id,
            name: NAMES[kind] ?? kind,
            worldPosition: at.clone(),
            tile,
            detail: { kind, ...detail },
          },
        };
      };

      for (const tile of active) {
        const ox = tile.tx * period;
        const oz = tile.tz * period;

        // 装饰 / 符号锚点：点到射线的距离，阈值随距离放大（远处的物件在屏幕上本来就小）
        for (const anchor of spec.anchors) {
          point.set(anchor.x + ox, anchor.y, anchor.z + oz);
          const t = point.clone().sub(ray.origin).dot(ray.direction);
          if (t <= 0) continue;
          const d2 = ray.distanceSqToPoint(point);
          const radius = 0.45 + 0.035 * t;
          if (d2 > radius * radius) continue;
          consider(t, true, `${anchor.kind}#${anchor.id}`, anchor.kind, point, tile, {
            layer: anchor.layer,
            cell: `${anchor.cx},${anchor.cz}`,
          });
        }

        // 柱：全高轴对齐盒
        for (const column of spec.columns) {
          const h = column.size / 2;
          box.min.set(column.x - h + ox, column.yBottom, column.z - h + oz);
          box.max.set(column.x + h + ox, column.yTop, column.z + h + oz);
          if (!ray.intersectBox(box, hit)) continue;
          consider(ray.origin.distanceTo(hit), false, `column#${column.id}`, 'column', hit, tile, {
            layer: 'all',
            size: column.size,
            block: `${column.blockX},${column.blockZ}`,
          });
        }

        // 泳池：池体包围盒（圆池取外接盒）
        for (const pool of spec.pools) {
          if (pool.round) {
            box.min.set(pool.round.x - pool.round.r + ox, pool.floorY, pool.round.z - pool.round.r + oz);
            box.max.set(pool.round.x + pool.round.r + ox, pool.rimY, pool.round.z + pool.round.r + oz);
          } else {
            box.min.set(pool.bounds.x0 + ox, pool.floorY, pool.bounds.z0 + oz);
            box.max.set(pool.bounds.x1 + ox, pool.rimY, pool.bounds.z1 + oz);
          }
          if (!ray.intersectBox(box, hit)) continue;
          consider(ray.origin.distanceTo(hit), false, `pool#${pool.id}`, 'pool', hit, tile, {
            layer: pool.layer,
            shape: pool.shape,
            depth: Number(pool.depth.toFixed(2)),
            waterY: Number(pool.waterY.toFixed(2)),
          });
        }

        // 连桥
        for (const bridge of spec.bridges) {
          box.min.set(bridge.box.x0 + ox, bridge.box.y0, bridge.box.z0 + oz);
          box.max.set(bridge.box.x1 + ox, bridge.box.y1, bridge.box.z1 + oz);
          if (!ray.intersectBox(box, hit)) continue;
          consider(ray.origin.distanceTo(hit), false, `bridge#${bridge.id}`, 'bridge', hit, tile, {
            layer: bridge.layer,
            axis: bridge.axis,
          });
        }
      }

      return best ? (best as { t: number; anchor: boolean; result: PickResult }).result : null;
    },
  };
}
