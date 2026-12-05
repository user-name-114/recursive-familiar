import { dreamConfig, layerBaseY, type DreamConfig } from '../core/dreamConfig';

/**
 * moduleSpec.ts —— 周期模块结构生成（纯函数）。
 *
 * 同 seed 同结果；**不 new 任何 Three.js 对象**，不起浏览器就能跑。
 * 几何（S3）、碰撞（S7）、光照烘焙（S4）全部从这一份数据来，绝不各自算坐标。
 *
 * 结构层的关键约束（SPEC §2.3）：
 * - 柱必须从地面贯通到屋面（层 L 的柱是层 L−1 柱的超集 → 只能全高）；
 * - 因此"无柱区"在每一层都必须非实心（要么水池、要么洞口），否则出现悬空板；
 * - 每层至少一块水面，水面占周期面积 8~22%；
 * - 楼板在梯/爬梯处必须有洞，洞同时写进 mask（几何与碰撞共用）。
 */

// ───────────────────────── 类型 ─────────────────────────

/** 半开区间 [cx0, cx1) × [cz0, cz1)，单位：格。 */
export interface CellRect {
  cx0: number;
  cz0: number;
  cx1: number;
  cz1: number;
}

export interface PlanRect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export interface Box {
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
}

export type PoolShape = 'rect' | 'strip';
export type ConnectorKind = 'stair' | 'ladder';
export type HoleReason = 'shaft' | 'extra' | 'connector';
export type AnchorKind =
  | 'plant'
  | 'ring'
  | 'duck'
  | 'float'
  | 'chair'
  | 'exit'
  | 'clock'
  | 'rail'
  | 'crt'
  | 'shaft';

export interface LayerSpec {
  index: number;
  /** 楼板顶面高度（m）。 */
  baseY: number;
  /** 层高（含板厚）。 */
  height: number;
  /** 净空 = 层高 − 板厚。 */
  clear: number;
  /** cells×cells，1 = 实心板格，0 = 洞。 */
  slabMask: Uint8Array;
  solidCells: number;
  solidRatio: number;
}

export interface ColumnSpec {
  id: number;
  /** 8 m 柱网索引（0..15）。 */
  blockX: number;
  blockZ: number;
  /** 轴线位置（m）。 */
  x: number;
  z: number;
  /** 截面边长（m）。 */
  size: number;
  yBottom: number;
  yTop: number;
}

export interface ConnectorSpec {
  id: number;
  /** 连接 layer 与 layer+1（不跨非相邻层）。 */
  layer: number;
  kind: ConnectorKind;
  /** "通向自身的楼梯"：视觉闭环，两端仍各自连着相邻两层。 */
  loop: boolean;
  /** layer+1 楼板上的开洞。 */
  hole: CellRect;
  /** 梯段 / 爬梯占地。 */
  footprint: Box;
  /** 下端平台（落在 layer 的板面上）。 */
  landingBottom: Box;
  /** 上端平台（落在 layer+1 的板面上）。 */
  landingTop: Box;
  /** 洞口 + 两端平台占用的格（锚点与额外洞口要避开）。 */
  occupied: CellRect[];
}

export interface PoolSpec {
  id: number;
  layer: number;
  shape: PoolShape;
  cells: CellRect;
  bounds: PlanRect;
  /** 池底 / 水面 / 池沿高度（m）。地面层为下沉池体，上层为架高池体。 */
  floorY: number;
  waterY: number;
  rimY: number;
  depth: number;
  area: number;
}

export interface HoleSpec {
  layer: number;
  cells: CellRect;
  reason: HoleReason;
}

export interface LampSpec {
  id: number;
  layer: number;
  x: number;
  y: number;
  z: number;
  lengthX: number;
  lengthZ: number;
  dead: boolean;
}

export interface SkylightSpec {
  id: number;
  cells: CellRect;
  bounds: PlanRect;
}

export interface AnchorSpec {
  id: number;
  layer: number;
  kind: AnchorKind;
  cx: number;
  cz: number;
  x: number;
  y: number;
  z: number;
}

export interface ModuleSpec {
  seed: number;
  period: number;
  cells: number;
  cell: number;
  /** 屋面板底高度（m）。 */
  roofY: number;
  roofTopY: number;
  /** 屋面占用 mask：1 = 实心屋面，0 = 天窗。 */
  roofMask: Uint8Array;
  layers: LayerSpec[];
  columns: ColumnSpec[];
  connectors: ConnectorSpec[];
  pools: PoolSpec[];
  holes: HoleSpec[];
  lamps: LampSpec[];
  skylights: SkylightSpec[];
  anchors: AnchorSpec[];
  /** 结构层不生成任何内部竖直隔墙；此字段恒为空数组，仅供 validate 断言。 */
  walls: never[];
}

// ───────────────────── 共享几何工具（validate 复用） ─────────────────────

export function cellIndex(cx: number, cz: number, cells: number): number {
  return cz * cells + cx;
}

export function inRect(rect: CellRect, cx: number, cz: number): boolean {
  return cx >= rect.cx0 && cx < rect.cx1 && cz >= rect.cz0 && cz < rect.cz1;
}

export function rectsOverlap(a: CellRect, b: CellRect): boolean {
  return a.cx0 < b.cx1 && b.cx0 < a.cx1 && a.cz0 < b.cz1 && b.cz0 < a.cz1;
}

export function expandRect(rect: CellRect, n: number): CellRect {
  return { cx0: rect.cx0 - n, cz0: rect.cz0 - n, cx1: rect.cx1 + n, cz1: rect.cz1 + n };
}

export function rectArea(rect: CellRect, cell: number): number {
  return (rect.cx1 - rect.cx0) * (rect.cz1 - rect.cz0) * cell * cell;
}

export function rectToPlan(rect: CellRect, cell: number): PlanRect {
  return { x0: rect.cx0 * cell, z0: rect.cz0 * cell, x1: rect.cx1 * cell, z1: rect.cz1 * cell };
}

/** 两个水平矩形的最近距离（0 = 接触或重叠）。 */
export function planGap(a: PlanRect, b: PlanRect): number {
  const dx = Math.max(0, a.x0 - b.x1, b.x0 - a.x1);
  const dz = Math.max(0, a.z0 - b.z1, b.z0 - a.z1);
  return Math.hypot(dx, dz);
}

export function columnFootprint(column: ColumnSpec): PlanRect {
  const h = column.size / 2;
  return { x0: column.x - h, z0: column.z - h, x1: column.x + h, z1: column.z + h };
}

/** 支撑判据的度量：实心格 AABB 与柱截面 AABB 的水平最近距离。 */
export function cellColumnGap(cx: number, cz: number, cell: number, column: ColumnSpec): number {
  const cellRect: PlanRect = { x0: cx * cell, z0: cz * cell, x1: (cx + 1) * cell, z1: (cz + 1) * cell };
  return planGap(cellRect, columnFootprint(column));
}

// ───────────────────────── 确定性 hash ─────────────────────────

function hash32(seed: number, a: number, b: number, c: number): number {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ ((a + 0x7f4a7c15) >>> 0), 0x85ebca6b) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h ^ ((b + 0x165667b1) >>> 0), 0xc2b2ae35) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  h = Math.imul(h ^ ((c + 0x27d4eb2f) >>> 0), 0x27d4eb2f) >>> 0;
  return (h ^ (h >>> 15)) >>> 0;
}

function hash01(seed: number, a: number, b: number, c: number): number {
  return hash32(seed, a, b, c) / 4294967296;
}

/** 按 hash 排序（稳定排序，键相同则保持原顺序）→ 确定性"洗牌"。 */
function byHash<T>(items: T[], key: (item: T) => number): T[] {
  return items
    .map((item, index) => ({ item, index, key: key(item) }))
    .sort((a, b) => a.key - b.key || a.index - b.index)
    .map((entry) => entry.item);
}

// ───────────────────────── 生成器 ─────────────────────────

export function buildModule(seed: number, cfg: DreamConfig = dreamConfig): ModuleSpec {
  const w = cfg.world;
  const s = cfg.structure;
  const cells = w.gridCells;
  const cell = w.module;
  const period = w.period;
  const layerCount = w.layerCount;
  const roofY = layerBaseY(layerCount, cfg);
  const roofTopY = roofY + w.slabThickness;
  const shaftBay = s.shaftBay;
  const poolBay = s.poolBay;

  // ── 1. 层 ──
  const layers: LayerSpec[] = [];
  for (let i = 0; i < layerCount; i++) {
    const height = w.layerHeights[i]!;
    layers.push({
      index: i,
      baseY: layerBaseY(i, cfg),
      height,
      clear: height - w.slabThickness,
      slabMask: new Uint8Array(cells * cells).fill(1),
      solidCells: cells * cells,
      solidRatio: 1,
    });
  }

  const holes: HoleSpec[] = [];

  const carve = (layer: number, rect: CellRect, reason: HoleReason): void => {
    const mask = layers[layer]!.slabMask;
    for (let cz = rect.cz0; cz < rect.cz1; cz++) {
      for (let cx = rect.cx0; cx < rect.cx1; cx++) {
        mask[cellIndex(cx, cz, cells)] = 0;
      }
    }
    holes.push({ layer, cells: rect, reason });
  };

  const isSolid = (layer: number, cx: number, cz: number): boolean => {
    if (cx < 0 || cz < 0 || cx >= cells || cz >= cells) return false;
    return layers[layer]!.slabMask[cellIndex(cx, cz, cells)] === 1;
  };

  const rectSolid = (layer: number, rect: CellRect): boolean => {
    for (let cz = rect.cz0; cz < rect.cz1; cz++) {
      for (let cx = rect.cx0; cx < rect.cx1; cx++) {
        if (!isSolid(layer, cx, cz)) return false;
      }
    }
    return true;
  };

  /** 该层的水域格：泳池湾每层都是水池；竖井湾只在地面层是水池。 */
  const isPoolCell = (layer: number, cx: number, cz: number): boolean => {
    if (inRect(poolBay, cx, cz)) return true;
    return layer === 0 && inRect(shaftBay, cx, cz);
  };

  const poolCellNear = (layer: number, rect: CellRect, margin: number): boolean => {
    const e = expandRect(rect, margin);
    for (let cz = e.cz0; cz < e.cz1; cz++) {
      for (let cx = e.cx0; cx < e.cx1; cx++) {
        if (cx < 0 || cz < 0 || cx >= cells || cz >= cells) continue;
        if (isPoolCell(layer, cx, cz)) return true;
      }
    }
    return false;
  };

  // ── 2. 通天竖井：1~5 层在 shaftBay 开洞 ──
  for (let layer = 1; layer < layerCount; layer++) carve(layer, shaftBay, 'shaft');

  // ── 3. 连接（梯段 / 爬梯），连接 layer 与 layer+1 ──
  const connectors: ConnectorSpec[] = [];
  const occupied: CellRect[] = [];

  const canOccupy = (rects: CellRect[], margin: number): boolean =>
    rects.every((r) => !occupied.some((o) => rectsOverlap(o, expandRect(r, margin))));

  const tryPlaceStair = (layer: number, k: number, l: number, loop: boolean): boolean => {
    const hole: CellRect = { cx0: 2 * k, cz0: 2 * l, cx1: 2 * k + 2, cz1: 2 * l + 1 };
    const bottomCell: CellRect = { cx0: 2 * k - 1, cz0: 2 * l, cx1: 2 * k, cz1: 2 * l + 1 };
    const topCell: CellRect = { cx0: 2 * k + 2, cz0: 2 * l, cx1: 2 * k + 3, cz1: 2 * l + 1 };
    const upper = layer + 1;
    if (upper >= layerCount) return false;

    if (!rectSolid(layer, hole) || !rectSolid(layer, bottomCell)) return false;
    if (!rectSolid(upper, hole) || !rectSolid(upper, topCell)) return false;
    // 连接与水域保持 ≥1 格（4 m）间距：平台贴到池沿上不算"被挡住"，但也不该发生
    if (poolCellNear(upper, hole, 1)) return false;
    if (poolCellNear(layer, hole, 1)) return false;
    if (poolCellNear(layer, bottomCell, 1) || poolCellNear(upper, topCell, 1)) return false;
    if (!canOccupy([hole, bottomCell, topCell], 0)) return false;

    const y0 = layers[layer]!.baseY;
    const y1 = layers[upper]!.baseY;
    const x0 = hole.cx0 * cell;
    const x1 = hole.cx1 * cell;
    const z0 = hole.cz0 * cell;
    const z1 = z0 + 2; // 梯段宽 2 m，避开本块柱截面（柱在 z0+3..z0+5）

    connectors.push({
      id: connectors.length,
      layer,
      kind: 'stair',
      loop,
      hole,
      footprint: { x0, y0, z0, x1, y1, z1 },
      landingBottom: { x0: x0 - s.landing, y0, z0, x1: x0, y1: y0, z1 },
      landingTop: { x0: x1, y0: y1, z0, x1: x1 + s.landing, y1, z1 },
      occupied: [hole, bottomCell, topCell],
    });
    occupied.push(hole, bottomCell, topCell);
    return true;
  };

  const tryPlaceLadder = (layer: number, k: number, l: number): boolean => {
    const hole: CellRect = { cx0: 2 * k, cz0: 2 * l, cx1: 2 * k + 1, cz1: 2 * l + 1 };
    const topCell: CellRect = { cx0: 2 * k - 1, cz0: 2 * l, cx1: 2 * k, cz1: 2 * l + 1 };
    const upper = layer + 1;
    if (upper >= layerCount) return false;

    if (!rectSolid(layer, hole)) return false;
    if (!rectSolid(upper, hole) || !rectSolid(upper, topCell)) return false;
    if (poolCellNear(upper, hole, 1)) return false;
    if (poolCellNear(layer, hole, 1)) return false;
    if (poolCellNear(upper, topCell, 1)) return false;
    if (!canOccupy([hole, topCell], 0)) return false;

    const y0 = layers[layer]!.baseY;
    const y1 = layers[upper]!.baseY;
    const x0 = hole.cx0 * cell;
    const z0 = hole.cz0 * cell;

    connectors.push({
      id: connectors.length,
      layer,
      kind: 'ladder',
      loop: false,
      hole,
      footprint: { x0, y0, z0, x1: x0 + 1, y1, z1: z0 + 1 },
      landingBottom: { x0: x0 + 1, y0, z0, x1: x0 + 1 + s.landing, y1: y0, z1: z0 + 1 },
      landingTop: { x0: x0 - s.landing, y0: y1, z0, x1: x0, y1, z1: z0 + 1 },
      occupied: [hole, topCell],
    });
    occupied.push(hole, topCell);
    return true;
  };

  for (let layer = 0; layer < layerCount - 1; layer++) {
    const stairCandidates: { k: number; l: number }[] = [];
    for (let k = 1; k <= 14; k++) {
      for (let l = 0; l < 16; l++) stairCandidates.push({ k, l });
    }
    const stairs = byHash(stairCandidates, (c) => hash32(seed, 101, layer, c.k * 16 + c.l));
    let placed = 0;
    for (const c of stairs) {
      if (placed >= s.stairsPerPair) break;
      if (tryPlaceStair(layer, c.k, c.l, false)) placed++;
    }

    const ladderCandidates: { k: number; l: number }[] = [];
    for (let k = 1; k <= 15; k++) {
      for (let l = 0; l < 16; l++) ladderCandidates.push({ k, l });
    }
    const ladders = byHash(ladderCandidates, (c) => hash32(seed, 202, layer, c.k * 16 + c.l));
    placed = 0;
    for (const c of ladders) {
      if (placed >= s.laddersPerPair) break;
      if (tryPlaceLadder(layer, c.k, c.l)) placed++;
    }
  }

  // "通向自身的楼梯"：与普通梯段同样的不变量，只是几何上闭合成环
  {
    const loopLayer = hash32(seed, 303, 0, 0) % (layerCount - 1);
    const candidates: { k: number; l: number }[] = [];
    for (let k = 1; k <= 14; k++) {
      for (let l = 0; l < 16; l++) candidates.push({ k, l });
    }
    const ordered = byHash(candidates, (c) => hash32(seed, 404, loopLayer, c.k * 16 + c.l));
    let placed = 0;
    for (const c of ordered) {
      if (placed >= s.selfLoopStairs) break;
      if (tryPlaceStair(loopLayer, c.k, c.l, true)) placed++;
    }
  }

  for (const connector of connectors) carve(connector.layer + 1, connector.hole, 'connector');

  // ── 4. 额外洞口（每层若干，避开水域与连接净空） ──
  const size = s.extraHoleCells;
  for (let layer = 1; layer < layerCount; layer++) {
    const candidates: CellRect[] = [];
    for (let cx = 0; cx + size <= cells; cx++) {
      for (let cz = 0; cz + size <= cells; cz++) {
        candidates.push({ cx0: cx, cz0: cz, cx1: cx + size, cz1: cz + size });
      }
    }
    const ordered = byHash(candidates, (r) => hash32(seed, 505, layer, r.cx0 * 32 + r.cz0));
    let placed = 0;
    for (const rect of ordered) {
      if (placed >= s.extraHolesPerLayer) break;
      if (!rectSolid(layer, rect)) continue;
      if (poolCellNear(layer, rect, 1)) continue;
      if (!canOccupy([rect], 1)) continue;
      if (holes.some((h) => h.layer === layer && rectsOverlap(h.cells, expandRect(rect, 1)))) continue;
      carve(layer, rect, 'extra');
      placed++;
    }
  }

  for (const layer of layers) {
    let solid = 0;
    for (let i = 0; i < layer.slabMask.length; i++) solid += layer.slabMask[i]!;
    layer.solidCells = solid;
    layer.solidRatio = solid / (cells * cells);
  }

  // ── 5. 柱：8 m 网格，全高贯通；两个湾内无柱 ──
  let columns: ColumnSpec[] = [];
  const gridCount = Math.floor(period / w.columnGrid);
  for (let bx = 0; bx < gridCount; bx++) {
    for (let bz = 0; bz < gridCount; bz++) {
      const block: CellRect = { cx0: 2 * bx, cz0: 2 * bz, cx1: 2 * bx + 2, cz1: 2 * bz + 2 };
      if (rectsOverlap(block, shaftBay) || rectsOverlap(block, poolBay)) continue;
      const sizeIndex = hash32(seed, 606, bx, bz) % s.columnSizes.length;
      columns.push({
        id: columns.length,
        blockX: bx,
        blockZ: bz,
        x: (2 * bx + 1) * cell,
        z: (2 * bz + 1) * cell,
        size: s.columnSizes[sizeIndex]!,
        yBottom: 0,
        yTop: roofTopY,
      });
    }
  }

  // 抽稀：按 hash 抽掉一部分柱位（SPEC §1.5"部分格抽稀"）。
  // 支撑判据只要求层与层之间有贯通柱，抽稀不再受"8 m 内有柱"约束。
  {
    const dropped = new Set<number>();
    for (const column of columns) {
      if (hash01(seed, 808, column.blockX, column.blockZ) < s.thinProbability) dropped.add(column.id);
    }
    columns = columns.filter((column) => !dropped.has(column.id));
    columns.forEach((column, index) => {
      column.id = index;
    });
  }

  // ── 6. 泳池 ──
  const pools: PoolSpec[] = [];

  const addPool = (layer: number, rect: CellRect, depth: number, raised: boolean): void => {
    const baseY = layers[layer]!.baseY;
    const bounds = rectToPlan(rect, cell);
    const width = bounds.x1 - bounds.x0;
    const depthZ = bounds.z1 - bounds.z0;
    const aspect = Math.max(width, depthZ) / Math.min(width, depthZ);

    pools.push({
      id: pools.length,
      layer,
      shape: aspect >= 4 ? 'strip' : 'rect',
      cells: rect,
      bounds,
      floorY: raised ? baseY + s.raisedPool.floor : baseY - depth,
      waterY: raised ? baseY + s.raisedPool.water : baseY + w.groundPool.waterOffset,
      rimY: raised ? baseY + s.raisedPool.rim : baseY,
      depth: raised ? s.raisedPool.water - s.raisedPool.floor : depth,
      area: rectArea(rect, cell),
    });
  };

  const splitEvenly = (rect: CellRect, axis: 'x' | 'z', parts: number): CellRect[] => {
    const span = axis === 'x' ? rect.cx1 - rect.cx0 : rect.cz1 - rect.cz0;
    if (span % parts !== 0) return [rect];
    const step = span / parts;
    const out: CellRect[] = [];
    for (let i = 0; i < parts; i++) {
      out.push(
        axis === 'x'
          ? { cx0: rect.cx0 + i * step, cz0: rect.cz0, cx1: rect.cx0 + (i + 1) * step, cz1: rect.cz1 }
          : { cx0: rect.cx0, cz0: rect.cz0 + i * step, cx1: rect.cx1, cz1: rect.cz0 + (i + 1) * step },
      );
    }
    return out;
  };

  // 地面层：竖井湾铺满水池，其中一块是 24×16 m 的大池
  {
    const bigX = Math.round(w.groundPool.width / cell);
    const bigZ = Math.round(w.groundPool.depth / cell);
    const big: CellRect = {
      cx0: shaftBay.cx0,
      cz0: shaftBay.cz0,
      cx1: shaftBay.cx0 + bigX,
      cz1: shaftBay.cz0 + bigZ,
    };
    const rest: CellRect = { cx0: big.cx1, cz0: shaftBay.cz0, cx1: shaftBay.cx1, cz1: big.cz1 };
    const strip: CellRect = { cx0: shaftBay.cx0, cz0: big.cz1, cx1: shaftBay.cx1, cz1: shaftBay.cz1 };
    const depthRange = s.groundPoolDepth;
    const pickDepth = (salt: number): number => {
      const t = hash01(seed, 909, salt, 0);
      return Math.round((depthRange[0]! + (depthRange[1]! - depthRange[0]!) * t) * 10) / 10;
    };
    addPool(0, big, w.groundPool.waterDepth, false);
    addPool(0, rest, pickDepth(1), false);
    addPool(0, strip, pickDepth(2), false);
    addPool(0, poolBay, pickDepth(3), false);
  }

  // 上层：泳池湾每层换一种切法（必须正好铺满，池体才能坐在整块实心板上）
  {
    const splits: { axis: 'x' | 'z'; parts: number }[] = [
      { axis: 'x', parts: 2 },
      { axis: 'x', parts: 3 },
      { axis: 'z', parts: 2 },
      { axis: 'z', parts: 4 },
      { axis: 'x', parts: 4 },
    ];
    for (let layer = 1; layer < layerCount; layer++) {
      const pick = (hash32(seed, 1010, layer, 0) + layer) % splits.length;
      const split = splits[pick]!;
      for (const rect of splitEvenly(poolBay, split.axis, split.parts)) addPool(layer, rect, 0, true);
    }
  }

  // ── 7. 天窗：竖井湾正上方全部为条形天窗（4×32 m） ──
  // 必须先于顶灯生成：顶层的天花就是屋面，灯要知道屋面哪里是洞。
  const roofMask = new Uint8Array(cells * cells).fill(1);
  const skylights: SkylightSpec[] = [];
  {
    const half = Math.round(w.skylight.length / cell);
    for (let cz = shaftBay.cz0; cz < shaftBay.cz1; cz++) {
      for (let x = shaftBay.cx0; x + half <= shaftBay.cx1; x += half) {
        const rect: CellRect = { cx0: x, cz0: cz, cx1: x + half, cz1: cz + 1 };
        for (let cx = rect.cx0; cx < rect.cx1; cx++) roofMask[cellIndex(cx, cz, cells)] = 0;
        skylights.push({ id: skylights.length, cells: rect, bounds: rectToPlan(rect, cell) });
      }
    }
  }

  // ── 8. 顶灯：8 m 网格的格心，挂在上一层楼板底 / 屋面板底 ──
  const lamps: LampSpec[] = [];
  const ceilingMaskOf = (layer: number): Uint8Array =>
    layer + 1 < layerCount ? layers[layer + 1]!.slabMask : roofMask;
  const ceilingYOf = (layer: number): number =>
    (layer + 1 < layerCount ? layers[layer + 1]!.baseY : roofY) - w.slabThickness;

  for (let layer = 0; layer < layerCount; layer++) {
    const ceiling = ceilingMaskOf(layer);
    const grid = Math.floor(period / w.lamp.grid);
    for (let i = 0; i < grid; i++) {
      for (let j = 0; j < grid; j++) {
        // 灯位取 8 m 网格的**格心**：柱在格角（避开），且不会落在模块接缝上被相邻 tile 重复点亮。
        const cx = (i * w.lamp.grid) / cell;
        const cz = (j * w.lamp.grid) / cell;
        // 天花是洞（竖井、额外洞口、梯洞）就不挂灯
        if (ceiling[cellIndex(cx, cz, cells)] !== 1) continue;
        lamps.push({
          id: lamps.length,
          layer,
          x: (cx + 0.5) * cell,
          y: ceilingYOf(layer),
          z: (cz + 0.5) * cell,
          lengthX: w.lamp.length,
          lengthZ: w.lamp.width,
          dead: hash01(seed, 1111, layer, i * 16 + j) < s.deadLampRatio,
        });
      }
    }
  }

  // 补灯：洞口上方挂不了灯，会让洞口正下方的实心格超出 8 m。
  // 在最近的实心天花格上加灯，直到覆盖达标。天窗正下方由自然光照亮，不参与。
  for (let layer = 0; layer < layerCount; layer++) {
    const ceiling = ceilingMaskOf(layer);
    const mine: LampSpec[] = lamps.filter((lamp) => lamp.layer === layer);
    const offsets: [number, number][] = [
      [0, 0],
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [-1, 1],
      [1, -1],
      [-1, -1],
      [2, 0],
      [-2, 0],
      [0, 2],
      [0, -2],
    ];
    for (let pass = 0; pass < 6; pass++) {
      let added = false;
      for (let cz = 0; cz < cells; cz++) {
        for (let cx = 0; cx < cells; cx++) {
          if (!isSolid(layer, cx, cz)) continue;
          if (inRect(shaftBay, cx, cz)) continue;
          const px = (cx + 0.5) * cell;
          const pz = (cz + 0.5) * cell;
          let nearest = Infinity;
          for (const lamp of mine) {
            const d = Math.hypot(lamp.x - px, lamp.z - pz);
            if (d < nearest) nearest = d;
          }
          if (nearest <= w.lamp.maxDistance) continue;

          for (const [dx, dz] of offsets) {
            const tx = cx + dx;
            const tz = cz + dz;
            if (tx < 0 || tz < 0 || tx >= cells || tz >= cells) continue;
            if (ceiling[cellIndex(tx, tz, cells)] !== 1) continue;
            const lx = (tx + 0.5) * cell;
            const lz = (tz + 0.5) * cell;
            if (mine.some((lamp) => lamp.x === lx && lamp.z === lz)) continue;
            const fill: LampSpec = {
              id: lamps.length,
              layer,
              x: lx,
              y: ceilingYOf(layer),
              z: lz,
              lengthX: w.lamp.length,
              lengthZ: w.lamp.width,
              dead: false,
            };
            lamps.push(fill);
            mine.push(fill);
            added = true;
            break;
          }
        }
      }
      if (!added) break;
    }
  }

  // ── 9. 锚点：装饰与符号，全部落在具名格上 ──
  const anchors: AnchorSpec[] = [];
  const usedCells = new Set<string>();
  const key = (layer: number, cx: number, cz: number): string => `${layer}:${cx}:${cz}`;

  const cellFree = (layer: number, cx: number, cz: number): boolean => {
    if (!isSolid(layer, cx, cz)) return false;
    if (isPoolCell(layer, cx, cz)) return false;
    if (usedCells.has(key(layer, cx, cz))) return false;
    const here: CellRect = { cx0: cx, cz0: cz, cx1: cx + 1, cz1: cz + 1 };
    if (occupied.some((o) => rectsOverlap(o, here))) return false;
    return true;
  };

  const freeCells = (layer: number, filter?: (cx: number, cz: number) => boolean): { cx: number; cz: number }[] => {
    const out: { cx: number; cz: number }[] = [];
    for (let cz = 0; cz < cells; cz++) {
      for (let cx = 0; cx < cells; cx++) {
        if (!cellFree(layer, cx, cz)) continue;
        if (filter && !filter(cx, cz)) continue;
        out.push({ cx, cz });
      }
    }
    return byHash(out, (c) => hash32(seed, 1212, layer, c.cx * 32 + c.cz));
  };

  const addAnchor = (layer: number, cx: number, cz: number, kind: AnchorKind, y: number): void => {
    usedCells.add(key(layer, cx, cz));
    anchors.push({
      id: anchors.length,
      layer,
      kind,
      cx,
      cz,
      x: (cx + 0.5) * cell,
      y,
      z: (cz + 0.5) * cell,
    });
  };

  // 盆栽：每层若干实心板格
  for (let layer = 0; layer < layerCount; layer++) {
    const picks = freeCells(layer).slice(0, s.plantsPerLayer);
    for (const c of picks) addAnchor(layer, c.cx, c.cz, 'plant', layers[layer]!.baseY);
  }

  // 泳圈与橡皮鸭：落在水面格
  for (const pool of pools) {
    // 格心距池沿至少 2 m，窄条池（只有 2 格宽）也放得下
    const inner: { cx: number; cz: number }[] = [];
    for (let cz = pool.cells.cz0; cz < pool.cells.cz1; cz++) {
      for (let cx = pool.cells.cx0; cx < pool.cells.cx1; cx++) inner.push({ cx, cz });
    }
    const ordered = byHash(inner, (c) => hash32(seed, 1313, pool.id, c.cx * 32 + c.cz));
    const rings = ordered.slice(0, s.ringsPerPool);
    for (const c of rings) {
      usedCells.add(key(pool.layer, c.cx, c.cz));
      anchors.push({
        id: anchors.length,
        layer: pool.layer,
        kind: 'ring',
        cx: c.cx,
        cz: c.cz,
        x: (c.cx + 0.5) * cell,
        y: pool.waterY,
        z: (c.cz + 0.5) * cell,
      });
    }
    const ducks = ordered.slice(s.ringsPerPool, s.ringsPerPool + s.ducksPerPool);
    for (const c of ducks) {
      usedCells.add(key(pool.layer, c.cx, c.cz));
      anchors.push({
        id: anchors.length,
        layer: pool.layer,
        kind: 'duck',
        cx: c.cx,
        cz: c.cz,
        x: (c.cx + 0.5) * cell,
        y: pool.waterY,
        z: (c.cz + 0.5) * cell,
      });
    }
  }

  // 浮床与办公椅（章节 II / III 的道具层，允许悬浮）
  {
    const layersPool = [2, 3, 4].filter((l) => l < layerCount);
    const floatCells = byHash(
      layersPool.flatMap((layer) => freeCells(layer).slice(0, 4).map((c) => ({ layer, ...c }))),
      (c) => hash32(seed, 1414, c.layer, c.cx * 32 + c.cz),
    ).slice(0, s.floats);
    for (const c of floatCells) addAnchor(c.layer, c.cx, c.cz, 'float', layers[c.layer]!.baseY + 0.6);

    const chairCells = byHash(
      layersPool.flatMap((layer) => freeCells(layer).slice(0, 4).map((c) => ({ layer, ...c }))),
      (c) => hash32(seed, 1515, c.layer, c.cx * 32 + c.cz),
    ).slice(0, s.chairs);
    for (const c of chairCells) addAnchor(c.layer, c.cx, c.cz, 'chair', layers[c.layer]!.baseY);
  }

  // 符号：同类型每 tile ≤ 2 次
  const symbolPlan: { kind: AnchorKind; count: number; hanging: boolean; edge: boolean }[] = [
    { kind: 'exit', count: 2, hanging: true, edge: false },
    { kind: 'clock', count: 2, hanging: false, edge: false },
    { kind: 'rail', count: 2, hanging: false, edge: true },
    { kind: 'crt', count: 1, hanging: false, edge: false },
    { kind: 'shaft', count: 1, hanging: true, edge: false },
  ];

  for (const plan of symbolPlan) {
    const candidates: { layer: number; cx: number; cz: number }[] = [];
    for (let layer = 0; layer < layerCount; layer++) {
      const filter = plan.edge
        ? (cx: number, cz: number): boolean =>
            !isSolid(layer, cx - 1, cz) || !isSolid(layer, cx + 1, cz) || !isSolid(layer, cx, cz - 1) || !isSolid(layer, cx, cz + 1)
        : undefined;
      candidates.push(...freeCells(layer, filter).slice(0, 6).map((c) => ({ layer, ...c })));
    }
    const ordered = byHash(candidates, (c) => hash32(seed, 1616 + plan.kind.length, c.layer, c.cx * 32 + c.cz));
    for (const c of ordered.slice(0, plan.count)) {
      const y = plan.hanging ? ceilingYOf(c.layer) - 0.6 : layers[c.layer]!.baseY;
      addAnchor(c.layer, c.cx, c.cz, plan.kind, y);
    }
  }

  return {
    seed,
    period,
    cells,
    cell,
    roofY,
    roofTopY,
    roofMask,
    layers,
    columns,
    connectors,
    pools,
    holes,
    lamps,
    skylights,
    anchors,
    walls: [],
  };
}
