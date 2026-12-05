import type { DreamConfig } from '../core/dreamConfig';
import {
  cellIndex,
  columnFootprint,
  inRect,
  planGap,
  rectArea,
  rectToPlan,
  rectsOverlap,
  type CellRect,
  type ModuleSpec,
  type PlanRect,
} from './moduleSpec';

export interface Violation {
  readonly code: string;
  readonly message: string;
  readonly at?: { readonly x: number; readonly y: number; readonly z: number };
}

const SYMBOL_KINDS = ['exit', 'clock', 'rail', 'crt', 'shaft'] as const;

/**
 * 结构不变量自检（SPEC §2.3 表）。纯函数：不起浏览器、不 new Three.js 对象。
 * S2 的验收就是它对默认 seed 返回空数组。
 *
 * 每条断言都对应 SPEC 里的一句硬约束，违规元素带坐标，便于直接贴回对话。
 */
export function validateStructure(spec: ModuleSpec, cfg: DreamConfig): Violation[] {
  const out: Violation[] = [];
  const add = (code: string, message: string, at?: { x: number; y: number; z: number }): void => {
    out.push({ code, message, at });
  };

  const w = cfg.world;
  const s = cfg.structure;
  const { cells, cell, period } = spec;
  const layerCount = spec.layers.length;
  const periodArea = period * period;

  const isSolid = (layer: number, cx: number, cz: number): boolean =>
    spec.layers[layer]!.slabMask[cellIndex(cx, cz, cells)] === 1;

  const cellPlan = (cx: number, cz: number): PlanRect => ({
    x0: cx * cell,
    z0: cz * cell,
    x1: (cx + 1) * cell,
    z1: (cz + 1) * cell,
  });

  const ceilingYOf = (layer: number): number =>
    (layer + 1 < layerCount ? spec.layers[layer + 1]!.baseY : spec.roofY) - w.slabThickness;

  // ── A. 层 ──
  if (layerCount !== w.layerCount) {
    add('LAYER_COUNT', `层数 ${layerCount} ≠ 配置 ${w.layerCount}`);
  }

  let expectedBase = 0;
  for (const layer of spec.layers) {
    if (layer.baseY !== expectedBase) {
      add('LAYER_STACK', `第 ${layer.index} 层板顶 ${layer.baseY} ≠ 累计 ${expectedBase}`, {
        x: 0,
        y: layer.baseY,
        z: 0,
      });
    }
    if (layer.clear < layer.height - w.slabThickness) {
      add('LAYER_CLEARANCE', `第 ${layer.index} 层净空 ${layer.clear} 小于 层高−板厚`, {
        x: 0,
        y: layer.baseY,
        z: 0,
      });
    }
    if (layer.solidRatio < 0.55) {
      add('SOLID_RATIO', `第 ${layer.index} 层实心面积 ${(layer.solidRatio * 100).toFixed(1)}% < 55%`, {
        x: 0,
        y: layer.baseY,
        z: 0,
      });
    }
    expectedBase += layer.height;
  }

  if (spec.roofTopY > 52) {
    add('TOTAL_HEIGHT', `屋面顶 ${spec.roofTopY} m > 52 m`, { x: 0, y: spec.roofTopY, z: 0 });
  }

  // 结构层不允许任何内部竖直隔墙（SPEC §1.7-14）
  if (spec.walls.length !== 0) {
    add('NO_INTERNAL_WALLS', `结构层出现 ${spec.walls.length} 个 wall 构件`);
  }

  // ── B. 柱 ──
  for (const column of spec.columns) {
    if (column.yBottom !== 0 || column.yTop !== spec.roofTopY) {
      add('COLUMN_FULL_HEIGHT', `柱 #${column.id} 未从地面贯通到屋面（${column.yBottom}..${column.yTop}）`, {
        x: column.x,
        y: column.yBottom,
        z: column.z,
      });
    }
    const fp = columnFootprint(column);
    if (fp.x0 < 0 || fp.z0 < 0 || fp.x1 > period || fp.z1 > period) {
      add('COLUMN_OUT_OF_GRID', `柱 #${column.id} 出网格`, { x: column.x, y: 0, z: column.z });
    }
  }

  // 层 L 的柱是层 L−1 柱的超集
  for (let layer = 1; layer < layerCount; layer++) {
    const prev = new Set(
      spec.columns
        .filter((c) => c.yBottom <= spec.layers[layer - 1]!.baseY && c.yTop >= spec.layers[layer - 1]!.baseY)
        .map((c) => c.id),
    );
    const now = new Set(
      spec.columns
        .filter((c) => c.yBottom <= spec.layers[layer]!.baseY && c.yTop >= spec.layers[layer]!.baseY)
        .map((c) => c.id),
    );
    for (const id of prev) {
      if (!now.has(id)) {
        add('COLUMN_SUPERSET', `第 ${layer} 层缺少第 ${layer - 1} 层的柱 #${id}`);
      }
    }
  }

  // 层与层之间必须有贯通柱（作者口径）。
  // SPEC §2.3 里"任意实心格 8 m 内有柱"那条已按作者意见取消：
  // 它与"水域不压柱格 + 地面层 24×16 m 大池"在几何上无法同时成立。
  for (const layer of spec.layers) {
    const crossing = spec.columns.filter(
      (c) => c.yBottom <= layer.baseY && c.yTop >= layer.baseY + layer.height - w.slabThickness,
    ).length;
    if (crossing < s.minColumnsPerLayer) {
      add('LAYER_HAS_COLUMNS', `第 ${layer.index} 层只有 ${crossing} 根贯通柱 < ${s.minColumnsPerLayer}`, {
        x: 0,
        y: layer.baseY,
        z: 0,
      });
    }
  }

  // ── C. 连接 ──
  const connectorCells: { connector: number; layer: number; rect: CellRect }[] = [];
  for (const connector of spec.connectors) {
    const lower = connector.layer;
    const upper = connector.layer + 1;
    if (lower < 0 || upper > layerCount - 1) {
      add('CONNECTOR_LAYER_RANGE', `连接 #${connector.id} 跨非相邻层（${lower}→${upper}）`);
      continue;
    }

    // 楼板在梯/爬梯处必须有洞，且洞同时落在 mask 里
    for (let cz = connector.hole.cz0; cz < connector.hole.cz1; cz++) {
      for (let cx = connector.hole.cx0; cx < connector.hole.cx1; cx++) {
        if (isSolid(upper, cx, cz)) {
          add('CONNECTOR_HOLE_MISSING', `连接 #${connector.id} 在第 ${upper} 层没有开洞 (${cx},${cz})`, {
            x: (cx + 0.5) * cell,
            y: spec.layers[upper]!.baseY,
            z: (cz + 0.5) * cell,
          });
        }
        if (!isSolid(lower, cx, cz)) {
          add('CONNECTOR_NO_FLOOR', `连接 #${connector.id} 下端在第 ${lower} 层没有实心板 (${cx},${cz})`, {
            x: (cx + 0.5) * cell,
            y: spec.layers[lower]!.baseY,
            z: (cz + 0.5) * cell,
          });
        }
      }
    }

    const registered = spec.holes.some(
      (h) => h.layer === upper && h.reason === 'connector' && rectsOverlap(h.cells, connector.hole),
    );
    if (!registered) {
      add('CONNECTOR_HOLE_UNREGISTERED', `连接 #${connector.id} 的洞没有写进 holes`);
    }

    // 梯段占地必须落在洞内
    const holePlan = rectToPlan(connector.hole, cell);
    const fp = connector.footprint;
    if (fp.x0 < holePlan.x0 - 1e-6 || fp.x1 > holePlan.x1 + 1e-6 || fp.z0 < holePlan.z0 - 1e-6 || fp.z1 > holePlan.z1 + 1e-6) {
      add('CONNECTOR_FOOTPRINT', `连接 #${connector.id} 的梯段占地超出洞口`);
    }

    // 两端平台：落在各自板面上，且净宽达标
    const landings: { box: typeof connector.landingBottom; layer: number; label: string }[] = [
      { box: connector.landingBottom, layer: lower, label: '下端' },
      { box: connector.landingTop, layer: upper, label: '上端' },
    ];
    for (const landing of landings) {
      const b = landing.box;
      if (Math.abs(b.y0 - spec.layers[landing.layer]!.baseY) > 1e-6) {
        add('CONNECTOR_LANDING_HEIGHT', `连接 #${connector.id} ${landing.label}平台不在第 ${landing.layer} 层板面上`);
      }
      if (b.x1 - b.x0 < s.landing - 1e-6 && b.z1 - b.z0 < s.landing - 1e-6) {
        add('CONNECTOR_LANDING_WIDTH', `连接 #${connector.id} ${landing.label}平台净宽不足 ${s.landing} m`);
      }
      const plan: PlanRect = { x0: b.x0, z0: b.z0, x1: b.x1, z1: b.z1 };
      // 平台必须整块落在实心板上
      for (let cz = Math.floor(b.z0 / cell); cz < Math.ceil(b.z1 / cell); cz++) {
        for (let cx = Math.floor(b.x0 / cell); cx < Math.ceil(b.x1 / cell); cx++) {
          if (!isSolid(landing.layer, cx, cz)) {
            add('CONNECTOR_LANDING_SOLID', `连接 #${connector.id} ${landing.label}平台悬空 (${cx},${cz})`, {
              x: (cx + 0.5) * cell,
              y: b.y0,
              z: (cz + 0.5) * cell,
            });
          }
        }
      }
      // 出口不得被柱挡住
      for (const column of spec.columns) {
        if (planGap(plan, columnFootprint(column)) <= 0) {
          add('CONNECTOR_BLOCKED_BY_COLUMN', `连接 #${connector.id} ${landing.label}平台被柱 #${column.id} 挡住`, {
            x: column.x,
            y: b.y0,
            z: column.z,
          });
        }
      }
      // 出口不得被池壁挡住
      for (const pool of spec.pools) {
        if (pool.layer !== landing.layer) continue;
        if (planGap(plan, pool.bounds) <= 0) {
          add('CONNECTOR_BLOCKED_BY_POOL', `连接 #${connector.id} ${landing.label}平台被池 #${pool.id} 挡住`, {
            x: (plan.x0 + plan.x1) / 2,
            y: b.y0,
            z: (plan.z0 + plan.z1) / 2,
          });
        }
      }
    }

    for (const rect of connector.occupied) {
      connectorCells.push({ connector: connector.id, layer: upper, rect });
    }
  }

  for (let i = 0; i < connectorCells.length; i++) {
    for (let j = i + 1; j < connectorCells.length; j++) {
      const a = connectorCells[i]!;
      const b = connectorCells[j]!;
      if (a.connector === b.connector) continue;
      if (a.layer === b.layer && rectsOverlap(a.rect, b.rect)) {
        add('CONNECTOR_OVERLAP', `连接 #${a.connector} 与 #${b.connector} 在第 ${a.layer} 层占用重叠`);
      }
    }
  }

  // ── D. 泳池 ──
  for (let layer = 0; layer < layerCount; layer++) {
    const pools = spec.pools.filter((p) => p.layer === layer);
    if (pools.length === 0) {
      add('POOL_MISSING', `第 ${layer} 层没有水面`, { x: 0, y: spec.layers[layer]!.baseY, z: 0 });
      continue;
    }
    const area = pools.reduce((sum, p) => sum + p.area, 0);
    const ratio = area / periodArea;
    if (ratio < 0.08 || ratio > 0.22) {
      add('POOL_AREA_RATIO', `第 ${layer} 层水面占 ${(ratio * 100).toFixed(2)}%，不在 8~22% 内`, {
        x: 0,
        y: spec.layers[layer]!.baseY,
        z: 0,
      });
    }
  }

  for (const pool of spec.pools) {
    if (pool.bounds.x0 < 0 || pool.bounds.z0 < 0 || pool.bounds.x1 > period || pool.bounds.z1 > period) {
      add('POOL_OUT_OF_GRID', `池 #${pool.id} 出网格`);
    }
    if (pool.floorY >= pool.waterY || pool.waterY >= pool.rimY) {
      add('POOL_LEVELS', `池 #${pool.id} 池底/水面/池沿高度顺序不对`, {
        x: (pool.bounds.x0 + pool.bounds.x1) / 2,
        y: pool.waterY,
        z: (pool.bounds.z0 + pool.bounds.z1) / 2,
      });
    }

    for (let cz = pool.cells.cz0; cz < pool.cells.cz1; cz++) {
      for (let cx = pool.cells.cx0; cx < pool.cells.cx1; cx++) {
        // 水域不与柱格重叠
        for (const column of spec.columns) {
          if (planGap(cellPlan(cx, cz), columnFootprint(column)) <= 0) {
            add('POOL_OVER_COLUMN', `池 #${pool.id} 与柱 #${column.id} 重叠 (${cx},${cz})`, {
              x: column.x,
              y: pool.waterY,
              z: column.z,
            });
          }
        }
        // 池体必须坐在实心板上（上层为架高池体，地面层为下沉池体）
        if (!isSolid(pool.layer, cx, cz)) {
          add('POOL_NO_SLAB', `池 #${pool.id} 下方第 ${pool.layer} 层没有实心板 (${cx},${cz})`);
        }
      }
    }

    // 池边到最近结构开口 ≥ 1 m
    let nearest = Infinity;
    for (let cz = 0; cz < cells; cz++) {
      for (let cx = 0; cx < cells; cx++) {
        if (isSolid(pool.layer, cx, cz)) continue;
        nearest = Math.min(nearest, planGap(pool.bounds, cellPlan(cx, cz)));
      }
    }
    if (nearest < 1) {
      add('POOL_EDGE_TO_OPENING', `池 #${pool.id} 距最近结构开口 ${nearest.toFixed(2)} m < 1 m`, {
        x: (pool.bounds.x0 + pool.bounds.x1) / 2,
        y: pool.waterY,
        z: (pool.bounds.z0 + pool.bounds.z1) / 2,
      });
    }
  }

  for (let i = 0; i < spec.pools.length; i++) {
    for (let j = i + 1; j < spec.pools.length; j++) {
      const a = spec.pools[i]!;
      const b = spec.pools[j]!;
      if (a.layer === b.layer && rectsOverlap(a.cells, b.cells)) {
        add('POOL_OVERLAP', `池 #${a.id} 与 #${b.id} 在第 ${a.layer} 层重叠`);
      }
    }
  }

  // 地面层必有一个大池
  {
    const big = spec.pools.find(
      (p) =>
        p.layer === 0 &&
        Math.abs(p.bounds.x1 - p.bounds.x0 - w.groundPool.width) < 1e-6 &&
        Math.abs(p.bounds.z1 - p.bounds.z0 - w.groundPool.depth) < 1e-6 &&
        Math.abs(p.depth - w.groundPool.waterDepth) < 1e-6 &&
        Math.abs(p.waterY - (spec.layers[0]!.baseY + w.groundPool.waterOffset)) < 1e-6,
    );
    if (!big) {
      add(
        'POOL_GROUND_BIG',
        `地面层缺少 ${w.groundPool.width}×${w.groundPool.depth} m、深 ${w.groundPool.waterDepth} m 的大池`,
      );
    }
  }

  // ── E. 顶灯 ──
  for (let layer = 0; layer < layerCount; layer++) {
    const lamps = spec.lamps.filter((l) => l.layer === layer);
    if (lamps.length === 0) {
      add('LAMP_MISSING', `第 ${layer} 层没有顶灯`);
      continue;
    }
    const dead = lamps.filter((l) => l.dead).length;
    if (dead / lamps.length > w.lamp.deadRatioMax) {
      add(
        'LAMP_DEAD_RATIO',
        `第 ${layer} 层熄灭灯占 ${((dead / lamps.length) * 100).toFixed(1)}% > ${w.lamp.deadRatioMax * 100}%`,
      );
    }
    for (const lamp of lamps) {
      if (Math.abs(lamp.y - ceilingYOf(layer)) > 1e-6) {
        add('LAMP_HEIGHT', `灯 #${lamp.id} 不在第 ${layer} 层天花上`, { x: lamp.x, y: lamp.y, z: lamp.z });
      }
    }
    for (let cz = 0; cz < cells; cz++) {
      for (let cx = 0; cx < cells; cx++) {
        if (!isSolid(layer, cx, cz)) continue;
        // 天窗正下方由自然光照亮（竖井底的地面池），不参与灯覆盖判据
        if (spec.skylights.some((sky) => inRect(sky.cells, cx, cz))) continue;
        const px = (cx + 0.5) * cell;
        const pz = (cz + 0.5) * cell;
        let best = Infinity;
        for (const lamp of lamps) {
          const d = Math.hypot(lamp.x - px, lamp.z - pz);
          if (d < best) best = d;
        }
        if (best > w.lamp.maxDistance) {
          add(
            'LAMP_COVERAGE',
            `第 ${layer} 层实心格 (${cx},${cz}) 距最近灯 ${best.toFixed(2)} m > ${w.lamp.maxDistance} m`,
            { x: px, y: spec.layers[layer]!.baseY, z: pz },
          );
        }
      }
    }
  }

  // ── F. 天窗 ──
  {
    const area = spec.skylights.reduce((sum, sky) => sum + rectArea(sky.cells, cell), 0);
    const ratio = area / periodArea;
    const lo = w.skylight.coverage[0]!;
    const hi = w.skylight.coverage[1]!;
    if (ratio < lo || ratio > hi) {
      add('SKYLIGHT_COVERAGE', `天窗占屋面 ${(ratio * 100).toFixed(2)}%，不在 ${(lo * 100).toFixed(0)}~${(hi * 100).toFixed(0)}% 内`);
    }
    for (const sky of spec.skylights) {
      const dx = sky.bounds.x1 - sky.bounds.x0;
      const dz = sky.bounds.z1 - sky.bounds.z0;
      const long = Math.max(dx, dz);
      const short = Math.min(dx, dz);
      if (Math.abs(short - w.skylight.width) > 1e-6 || Math.abs(long - w.skylight.length) > 1e-6) {
        add('SKYLIGHT_SHAPE', `天窗 #${sky.id} 为 ${dx}×${dz} m，不是 ${w.skylight.width}×${w.skylight.length} m 条形`);
      }
      // 天窗下方 12 m 内不得有实心楼板
      for (const layer of spec.layers) {
        if (spec.roofY - layer.baseY > w.skylight.clearance) continue;
        for (let cz = sky.cells.cz0; cz < sky.cells.cz1; cz++) {
          for (let cx = sky.cells.cx0; cx < sky.cells.cx1; cx++) {
            if (isSolid(layer.index, cx, cz)) {
              add(
                'SKYLIGHT_BLOCKED',
                `天窗 #${sky.id} 下方 ${(spec.roofY - layer.baseY).toFixed(1)} m 处有实心楼板（第 ${layer.index} 层）`,
                { x: (cx + 0.5) * cell, y: layer.baseY, z: (cz + 0.5) * cell },
              );
            }
          }
        }
      }
      // 屋面 mask 必须与天窗一致
      for (let cz = sky.cells.cz0; cz < sky.cells.cz1; cz++) {
        for (let cx = sky.cells.cx0; cx < sky.cells.cx1; cx++) {
          if (spec.roofMask[cellIndex(cx, cz, cells)] !== 0) {
            add('SKYLIGHT_MASK', `天窗 #${sky.id} 没有写进 roofMask`);
          }
        }
      }
    }
  }

  // ── G. 锚点 ──
  for (const kind of SYMBOL_KINDS) {
    const count = spec.anchors.filter((a) => a.kind === kind).length;
    if (count > 2) {
      add('ANCHOR_SYMBOL_COUNT', `符号 ${kind} 出现 ${count} 次 > 2`);
    }
  }

  for (const anchor of spec.anchors) {
    if (anchor.cx < 0 || anchor.cz < 0 || anchor.cx >= cells || anchor.cz >= cells) {
      add('ANCHOR_OUT_OF_GRID', `锚点 #${anchor.id} 出网格`);
      continue;
    }
    const here: CellRect = { cx0: anchor.cx, cz0: anchor.cz, cx1: anchor.cx + 1, cz1: anchor.cz + 1 };

    if (!isSolid(anchor.layer, anchor.cx, anchor.cz)) {
      add('ANCHOR_IN_OPENING', `锚点 #${anchor.id}（${anchor.kind}）落在第 ${anchor.layer} 层的洞口上`, {
        x: anchor.x,
        y: anchor.y,
        z: anchor.z,
      });
    }

    for (const connector of spec.connectors) {
      if (connector.occupied.some((rect) => rectsOverlap(rect, here))) {
        add('ANCHOR_IN_CONNECTOR', `锚点 #${anchor.id}（${anchor.kind}）占用连接 #${connector.id} 的净空`, {
          x: anchor.x,
          y: anchor.y,
          z: anchor.z,
        });
      }
    }

    const onWater = anchor.kind === 'ring' || anchor.kind === 'duck';
    const pool = spec.pools.find((p) => p.layer === anchor.layer && inRect(p.cells, anchor.cx, anchor.cz));
    if (onWater && !pool) {
      add('ANCHOR_NOT_ON_WATER', `锚点 #${anchor.id}（${anchor.kind}）不在水域格上`, {
        x: anchor.x,
        y: anchor.y,
        z: anchor.z,
      });
    }
    if (!onWater && pool) {
      add('ANCHOR_IN_POOL', `锚点 #${anchor.id}（${anchor.kind}）落在水域格上`, {
        x: anchor.x,
        y: anchor.y,
        z: anchor.z,
      });
    }
    if (pool && Math.abs(anchor.y - pool.waterY) > 1e-6) {
      add('ANCHOR_WATER_HEIGHT', `锚点 #${anchor.id}（${anchor.kind}）高度不在水面上`, {
        x: anchor.x,
        y: anchor.y,
        z: anchor.z,
      });
    }
  }

  // ── H. 洞口登记与 mask 一致 ──
  for (const hole of spec.holes) {
    for (let cz = hole.cells.cz0; cz < hole.cells.cz1; cz++) {
      for (let cx = hole.cells.cx0; cx < hole.cells.cx1; cx++) {
        if (isSolid(hole.layer, cx, cz)) {
          add('HOLE_MASK_MISMATCH', `第 ${hole.layer} 层登记的洞（${hole.reason}）在 mask 里仍是实心 (${cx},${cz})`);
        }
      }
    }
  }

  return out;
}
