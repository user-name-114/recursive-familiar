import { dreamConfig, layerBaseY, type DreamConfig } from '../core/dreamConfig';

/**
 * moduleSpec.ts —— 周期模块结构生成（纯函数）。
 *
 * 同 seed 同结果；**不 new 任何 Three.js 对象**，不起浏览器就能跑。
 * 几何（S3）、碰撞（S7）、光照烘焙（S4）全部从这一份数据来，绝不各自算坐标。
 *
 * 形状不是只有矩形：中庭是圆的（圆形天窗 + 圆形底池 + 逐层扩大的环形退台），四角是阶梯状镂空，
 * 泳池在矩形 / 条形 / 圆形之间变化，额外洞口也是圆的。mask 仍是格块（碰撞与洞口登记用），几何层再把格块修成圆。
 *
 * 结构层的关键约束（SPEC §2.3）：
 * - 柱必须从地面贯通到屋面（层 L 的柱是层 L−1 柱的超集 → 只能全高）；
 * - 水域不与柱格重叠；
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

/** 圆形开口 / 圆形池：世界坐标（米）。 */
export interface RoundSpec {
  x: number;
  z: number;
  r: number;
}

export type PoolShape = 'rect' | 'strip' | 'circle';
export type ConnectorKind = 'stair' | 'ladder';
export type HoleReason = 'atrium' | 'void' | 'extra' | 'connector';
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
  /** 与 occupied 一一对应的楼层。 */
  occupiedLayers: number[];
}

export interface PoolSpec {
  id: number;
  layer: number;
  shape: PoolShape;
  /** 包围格块（mask / 碰撞用）。 */
  cells: CellRect;
  bounds: PlanRect;
  /** 圆形池的世界坐标；矩形 / 条形为 null。 */
  round: RoundSpec | null;
  /** 池底 / 水面 / 池沿高度（m）。地面层为下沉池体，上层为架高池体。 */
  floorY: number;
  waterY: number;
  rimY: number;
  depth: number;
  /** 水面面积（m²）：圆池取 πr²。 */
  area: number;
}

export interface HoleSpec {
  layer: number;
  cells: CellRect;
  reason: HoleReason;
  /** 圆形洞口的世界坐标；矩形洞口为 null。 */
  round: RoundSpec | null;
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
  round: RoundSpec | null;
  area: number;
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

export interface BridgeSpec {
  id: number;
  layer: number;
  axis: 'x' | 'z';
  box: Box;
}

/** 沿中庭边缘的一圈连拱（拱脚柱 + 拱券），不是内部隔墙。 */
export interface ArcadeSpec {
  id: number;
  layer: number;
  x: number;
  z: number;
  r: number;
  count: number;
  pier: number;
  thickness: number;
  springY: number;
  radius: number;
  topY: number;
  /** 留空的拱段（连桥穿过处）。 */
  gaps: number[];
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
  bridges: BridgeSpec[];
  arcades: ArcadeSpec[];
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

/** 圆形是否完全落在它的包围格块内。 */
export function roundFitsBlock(round: RoundSpec, rect: CellRect, cell: number): boolean {
  const plan = rectToPlan(rect, cell);
  const eps = 1e-6;
  return (
    round.x - round.r >= plan.x0 - eps &&
    round.x + round.r <= plan.x1 + eps &&
    round.z - round.r >= plan.z0 - eps &&
    round.z + round.r <= plan.z1 + eps
  );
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

  const atrium = s.atrium;
  const atriumRound = (layer: number): RoundSpec => ({
    x: atrium.center.x,
    z: atrium.center.z,
    r: atrium.radii[layer - 1]!,
  });
  /** 以圆心为中心、偶数格的包围格块（圆必须完全落在格块内）。 */
  const blockAround = (round: RoundSpec): CellRect => {
    const half = Math.ceil(round.r / cell);
    const size = half * 2;
    const c = Math.round(round.x / cell);
    const d = Math.round(round.z / cell);
    return { cx0: c - size / 2, cz0: d - size / 2, cx1: c + size / 2, cz1: d + size / 2 };
  };
  /** 矩形（格）是否完全避开某一层的中庭拱圈（拱脚必须站在实心板上）。 */
  const clearOfArcade = (layer: number, rect: CellRect): boolean => {
    if (layer < 1 || layer >= layerCount) return true;
    const R = atrium.radii[layer - 1]! + atrium.arcade.inset + 1.5;
    const dx = Math.max(rect.cx0 * cell - atrium.center.x, 0, atrium.center.x - rect.cx1 * cell);
    const dz = Math.max(rect.cz0 * cell - atrium.center.z, 0, atrium.center.z - rect.cz1 * cell);
    return Math.hypot(dx, dz) > R;
  };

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

  const carve = (layer: number, rect: CellRect, reason: HoleReason, round: RoundSpec | null = null): void => {
    const mask = layers[layer]!.slabMask;
    for (let cz = rect.cz0; cz < rect.cz1; cz++) {
      for (let cx = rect.cx0; cx < rect.cx1; cx++) {
        mask[cellIndex(cx, cz, cells)] = 0;
      }
    }
    holes.push({ layer, cells: rect, reason, round });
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

  // ── 2. 泳池（先于连接与洞口生成：它们要避开水域） ──
  const pools: PoolSpec[] = [];

  const addPool = (
    layer: number,
    rect: CellRect,
    round: RoundSpec | null,
    depth: number,
    raised: boolean,
  ): void => {
    const baseY = layers[layer]!.baseY;
    const bounds = rectToPlan(rect, cell);
    const width = bounds.x1 - bounds.x0;
    const depthZ = bounds.z1 - bounds.z0;
    const aspect = Math.max(width, depthZ) / Math.min(width, depthZ);

    pools.push({
      id: pools.length,
      layer,
      shape: round ? 'circle' : aspect >= 4 ? 'strip' : 'rect',
      cells: rect,
      bounds,
      round,
      floorY: raised ? baseY + s.raisedPool.floor : baseY - depth,
      waterY: raised ? baseY + s.raisedPool.water : baseY + w.groundPool.waterOffset,
      rimY: raised ? baseY + s.raisedPool.rim : baseY,
      depth: raised ? s.raisedPool.water - s.raisedPool.floor : depth,
      area: round ? Math.PI * round.r * round.r : width * depthZ,
    });
  };

  const pickDepth = (salt: number): number => {
    const range = s.groundPoolDepth;
    const t = hash01(seed, 909, salt, 0);
    return Math.round((range[0]! + (range[1]! - range[0]!) * t) * 10) / 10;
  };

  // 地面层：中庭底池（圆）+ 24×16 m 大池 + 一个圆池
  {
    const bottom: RoundSpec = { x: atrium.center.x, z: atrium.center.z, r: atrium.groundPoolRadius };
    addPool(0, blockAround(bottom), bottom, pickDepth(1), false);

    const bigX = Math.round(w.groundPool.width / cell);
    const bigZ = Math.round(w.groundPool.depth / cell);
    addPool(0, { cx0: 2, cz0: 22, cx1: 2 + bigX, cz1: 22 + bigZ }, null, w.groundPool.waterDepth, false);

    const side: RoundSpec = { x: 100, z: 20, r: 11.5 };
    addPool(0, blockAround(side), side, pickDepth(2), false);
  }

  // 上层：四条边各一个池（三条矩形 + 一个圆池），圆池所在的那条边逐层轮换
  {
    const rects: CellRect[] = [
      { cx0: 12, cz0: 2, cx1: 20, cz1: 6 },
      { cx0: 26, cz0: 12, cx1: 30, cz1: 20 },
      { cx0: 12, cz0: 26, cx1: 20, cz1: 30 },
      { cx0: 2, cz0: 12, cx1: 6, cz1: 20 },
    ];
    const rounds: RoundSpec[] = [
      { x: 64, z: 20, r: 8 },
      { x: 108, z: 64, r: 8 },
      { x: 64, z: 108, r: 8 },
      { x: 20, z: 64, r: 8 },
    ];
    for (let layer = 1; layer < layerCount; layer++) {
      const roundSide = (hash32(seed, 1010, layer, 0) + layer) % 4;
      for (let side = 0; side < 4; side++) {
        if (side === roundSide) {
          addPool(layer, blockAround(rounds[side]!), rounds[side]!, 0, true);
        } else {
          addPool(layer, rects[side]!, null, 0, true);
        }
      }
    }
  }
  /** 该层的水域格（由已生成的池子决定）。 */
  const isPoolCell = (layer: number, cx: number, cz: number): boolean =>
    pools.some((pool) => pool.layer === layer && inRect(pool.cells, cx, cz));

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

  // ── 3. 通高中庭（圆，逐层扩大）+ 四角阶梯状镂空 ──
  for (let layer = 1; layer < layerCount; layer++) {
    const round = atriumRound(layer);
    carve(layer, blockAround(round), 'atrium', round);
  }

  {
    const cv = s.cornerVoid;
    for (let layer = 1; layer < layerCount; layer++) {
      const half = cv.half[layer - 1]!;
      const R = atrium.radii[layer - 1]!;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const vcx = cells / 2 + sx * cv.offset;
          const vcz = cells / 2 + sz * cv.offset;
          // 约三分之一的角留一条贯穿空洞的实心条（连桥）
          const bridge = hash32(seed, 717, layer, (sx + 1) * 2 + (sz + 1)) % 3 === 0;
          for (let dz = -half; dz <= half; dz++) {
            const cz = vcz + dz;
            let runStart = Number.NaN;
            for (let dx = -half; dx <= half + 1; dx++) {
              const cx = vcx + dx;
              let cut = dx <= half && Math.abs(dx) + Math.abs(dz) <= half + cv.step;
              if (bridge && dx === 0) cut = false;
              if (cx < cv.border || cz < cv.border || cx >= cells - cv.border || cz >= cells - cv.border) cut = false;
              if (cut) {
                const px = (cx + 0.5) * cell;
                const pz = (cz + 0.5) * cell;
                if (Math.hypot(px - atrium.center.x, pz - atrium.center.z) < R + cv.atriumMargin) cut = false;
              }
              if (cut) {
                const here: CellRect = { cx0: cx, cz0: cz, cx1: cx + 1, cz1: cz + 1 };
                if (isPoolCell(layer, cx, cz) || poolCellNear(layer, here, 1)) cut = false;
              }
              if (cut && isSolid(layer, cx, cz)) {
                if (Number.isNaN(runStart)) runStart = dx;
              } else if (!Number.isNaN(runStart)) {
                carve(layer, { cx0: vcx + runStart, cz0: cz, cx1: cx, cz1: cz + 1 }, 'void');
                runStart = Number.NaN;
              }
            }
          }
        }
      }
    }
  }
  // ── 4. 连接（梯段 / 爬梯），连接 layer 与 layer+1 ──
  const connectors: ConnectorSpec[] = [];
  const occupied: CellRect[] = [];
  const occupiedLayers: number[] = [];
  const occupy = (layer: number, rect: CellRect): void => {
    occupied.push(rect);
    occupiedLayers.push(layer);
  };

  const canOccupy = (rects: CellRect[], margin: number): boolean =>
    rects.every((r) => !occupied.some((o) => rectsOverlap(o, expandRect(r, margin))));

  const tryPlaceStair = (layer: number, k: number, l: number, loop: boolean): boolean => {
    const hole: CellRect = { cx0: 2 * k, cz0: 2 * l, cx1: 2 * k + 2, cz1: 2 * l + 1 };
    const bottomCell: CellRect = { cx0: 2 * k - 1, cz0: 2 * l, cx1: 2 * k, cz1: 2 * l + 1 };
    const topCell: CellRect = { cx0: 2 * k + 2, cz0: 2 * l, cx1: 2 * k + 3, cz1: 2 * l + 1 };
    const upper = layer + 1;
    if (upper >= layerCount) return false;

    if (!rectSolid(layer, hole) || !rectSolid(layer, bottomCell)) return false;
    if (!clearOfArcade(upper, hole)) return false;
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
      occupiedLayers: [upper, layer, upper],
    });
    occupy(upper, hole);
    occupy(layer, bottomCell);
    occupy(upper, topCell);
    return true;
  };

  const tryPlaceLadder = (layer: number, k: number, l: number): boolean => {
    const hole: CellRect = { cx0: 2 * k, cz0: 2 * l, cx1: 2 * k + 1, cz1: 2 * l + 1 };
    const topCell: CellRect = { cx0: 2 * k - 1, cz0: 2 * l, cx1: 2 * k, cz1: 2 * l + 1 };
    const upper = layer + 1;
    if (upper >= layerCount) return false;

    if (!rectSolid(layer, hole)) return false;
    if (!rectSolid(upper, hole) || !rectSolid(upper, topCell)) return false;
    if (!clearOfArcade(upper, hole)) return false;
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
      occupiedLayers: [upper, upper],
    });
    occupy(upper, hole);
    occupy(upper, topCell);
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

  // "通向自身的楼梯"：与普通梯段同样的不变量，只是几何上闭合成环。
  // 在全部楼层里按 hash 顺序找，直到排上 s.selfLoopStairs 条。
  {
    const layerOrder = byHash(
      Array.from({ length: layerCount - 1 }, (_, i) => i),
      (layer) => hash32(seed, 303, layer, 0),
    );
    let placed = 0;
    for (const loopLayer of layerOrder) {
      if (placed >= s.selfLoopStairs) break;
      const candidates: { k: number; l: number }[] = [];
      for (let k = 1; k <= 14; k++) {
        for (let l = 0; l < 16; l++) candidates.push({ k, l });
      }
      const ordered = byHash(candidates, (c) => hash32(seed, 404, loopLayer, c.k * 16 + c.l));
      for (const c of ordered) {
        if (placed >= s.selfLoopStairs) break;
        if (tryPlaceStair(loopLayer, c.k, c.l, true)) placed++;
      }
    }
  }
  for (const connector of connectors) carve(connector.layer + 1, connector.hole, 'connector');

  // ── 5. 额外洞口（圆形，避开水域与连接净空） ──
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
      if (!clearOfArcade(layer, rect)) continue;
      if (poolCellNear(layer, rect, 1)) continue;
      if (!canOccupy([rect], 1)) continue;
      if (holes.some((h) => h.layer === layer && rectsOverlap(h.cells, expandRect(rect, 1)))) continue;
      carve(layer, rect, 'extra', {
        x: ((rect.cx0 + rect.cx1) / 2) * cell,
        z: ((rect.cz0 + rect.cz1) / 2) * cell,
        r: s.extraHoleRadius,
      });
      placed++;
    }
  }

  // ── 5b. 跨中庭连桥 ──
  const bridges: BridgeSpec[] = [];
  {
    const ab = s.atriumBridge;
    for (const layer of ab.layers) {
      if (layer < 1 || layer >= layerCount) continue;
      const R = atrium.radii[layer - 1]!;
      const off = Math.round(R / 3 / cell) * cell;
      const alongX = layer % 2 === 0;
      const half = Math.sqrt(Math.max(0, R * R - off * off)) + 2;
      const baseY = layers[layer]!.baseY;
      const box: Box = alongX
        ? {
            x0: atrium.center.x - half,
            x1: atrium.center.x + half,
            z0: atrium.center.z + off - ab.width / 2,
            z1: atrium.center.z + off + ab.width / 2,
            y0: baseY - w.slabThickness,
            y1: baseY,
          }
        : {
            x0: atrium.center.x + off - ab.width / 2,
            x1: atrium.center.x + off + ab.width / 2,
            z0: atrium.center.z - half,
            z1: atrium.center.z + half,
            y0: baseY - w.slabThickness,
            y1: baseY,
          };
      bridges.push({ id: bridges.length, layer, axis: alongX ? 'x' : 'z', box });
    }
  }

  // ── 5c. 沿中庭边缘的连拱 ──
  const arcades: ArcadeSpec[] = [];
  if (atrium.arcade.enabled) {
    const a = atrium.arcade;
    for (let layer = 1; layer < layerCount; layer++) {
      const R = atrium.radii[layer - 1]!;
      const r = R + a.inset;
      const count = Math.max(8, Math.round((2 * Math.PI * r) / a.chord));
      const chord = 2 * r * Math.sin(Math.PI / count);
      const clear = layers[layer]!.clear;
      const ceilingY = layers[layer]!.baseY + clear;
      // 拱券必须**正好跨满开间**：净开间 = 弦长 − 拱脚柱宽，半圆半径取其一半，
      // 这样拱脚正好落在两侧柱子的面上。S11 之前取 min(chord/2, clear*archRatio)，
      // 半径比半开间小 0.2~0.6 m，拱脚悬在半空 → 拱券看着是"浮空的一条弧带"。
      // S14: archRatio 只作为"上限"参与比较，但绝不允许把半径压到净开间一半以下。
      const openSpan = Math.max(0.8, chord - a.pier);
      const radius = openSpan / 2;
      // 拱背厚度与拱券在 builders.addArcade 里保持一致（净开间半径的 18%，夹在 0.45~0.8）
      const ringT = Math.max(0.28, Math.min(0.5, radius * 0.1));
      // 起拱线：默认 springRatio，但要给"券顶 + 拱背 + 额枋"留出整块高度
      const springY = Math.min(
        layers[layer]!.baseY + clear * a.springRatio,
        ceilingY - radius - ringT - 0.3,
      );
      // 额枋顶一直接到上层楼板的板底（ceilingY）。
      // S11 之前是 springY + radius + topBand，比板底矮了 ~0.8 m，连拱与楼板之间留了一条缝；
      // S11 的 ceilingY - 0.002 又留了 2 mm，仰视时是一条亮线。现在直接贴到板底，
      // builders 里再让额枋向上埋 6 cm，两面都不留缝。
      const topY = ceilingY;
      const gaps: number[] = [];
      for (let i = 0; i < count; i++) {
        const am = ((i + 0.5) / count) * Math.PI * 2;
        const px = atrium.center.x + Math.cos(am) * r;
        const pz = atrium.center.z + Math.sin(am) * r;
        const pad = a.pier + 1.5;
        for (const bridge of bridges) {
          if (bridge.layer !== layer) continue;
          const b = bridge.box;
          if (px > b.x0 - pad && px < b.x1 + pad && pz > b.z0 - pad && pz < b.z1 + pad) {
            gaps.push(i);
            break;
          }
        }
      }
      arcades.push({
        id: arcades.length,
        layer,
        x: atrium.center.x,
        z: atrium.center.z,
        r,
        count,
        pier: a.pier,
        thickness: a.thickness,
        springY,
        radius,
        topY,
        gaps,
      });
    }
  }

  for (const layer of layers) {
    let solid = 0;
    for (let i = 0; i < layer.slabMask.length; i++) solid += layer.slabMask[i]!;
    layer.solidCells = solid;
    layer.solidRatio = solid / (cells * cells);
  }

  // ── 6. 柱：8 m 网格，全高贯通；竖井与所有水域格块内无柱 ──
  let columns: ColumnSpec[] = [];
  const gridCount = Math.floor(period / w.columnGrid);
  for (let bx = 0; bx < gridCount; bx++) {
    for (let bz = 0; bz < gridCount; bz++) {
      const block: CellRect = { cx0: 2 * bx, cz0: 2 * bz, cx1: 2 * bx + 2, cz1: 2 * bz + 2 };
      if (pools.some((pool) => rectsOverlap(block, pool.cells))) continue;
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

  // ── 7. 天窗：中庭正上方的圆形天窗（必须先于顶灯生成：顶层的天花就是屋面） ──
  const roofMask = new Uint8Array(cells * cells).fill(1);
  const skylights: SkylightSpec[] = [];
  {
    const round: RoundSpec = { x: atrium.center.x, z: atrium.center.z, r: atrium.skylightRadius };
    const skyCells = blockAround(round);
    for (let cz = skyCells.cz0; cz < skyCells.cz1; cz++) {
      for (let cx = skyCells.cx0; cx < skyCells.cx1; cx++) {
        roofMask[cellIndex(cx, cz, cells)] = 0;
      }
    }
    skylights.push({
      id: 0,
      cells: skyCells,
      bounds: rectToPlan(skyCells, cell),
      round,
      area: Math.PI * round.r * round.r,
    });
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
          if (ceiling[cellIndex(cx, cz, cells)] !== 1) continue;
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
    if (occupied.some((o, i) => occupiedLayers[i] === layer && rectsOverlap(o, here))) return false;
    return true;
  };

  const freeCells = (
    layer: number,
    filter?: (cx: number, cz: number) => boolean,
  ): { cx: number; cz: number }[] => {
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

  // 盆栽：优先落在中庭退台的环带上（栏杆边），不够再补到任意实心板格
  for (let layer = 0; layer < layerCount; layer++) {
    const R = layer === 0 ? atrium.groundPoolRadius : atrium.radii[layer - 1]!;
    const ring = (cx: number, cz: number): boolean => {
      const d = Math.hypot((cx + 0.5) * cell - atrium.center.x, (cz + 0.5) * cell - atrium.center.z);
      return d >= R + 3 && d <= R + 18;
    };
    const picks = [...freeCells(layer, ring), ...freeCells(layer)].slice(0, s.plantsPerLayer);
    const seen = new Set<string>();
    for (const c of picks) {
      if (seen.has(key(layer, c.cx, c.cz))) continue;
      seen.add(key(layer, c.cx, c.cz));
      addAnchor(layer, c.cx, c.cz, 'plant', layers[layer]!.baseY);
    }
  }
  // 泳圈与橡皮鸭：落在水面格（圆池要落在圆内）
  for (const pool of pools) {
    const inner: { cx: number; cz: number }[] = [];
    for (let cz = pool.cells.cz0; cz < pool.cells.cz1; cz++) {
      for (let cx = pool.cells.cx0; cx < pool.cells.cx1; cx++) {
        if (pool.round) {
          const px = (cx + 0.5) * cell;
          const pz = (cz + 0.5) * cell;
          if (Math.hypot(px - pool.round.x, pz - pool.round.z) > pool.round.r - 1.5) continue;
        }
        inner.push({ cx, cz });
      }
    }
    const ordered = byHash(inner, (c) => hash32(seed, 1313, pool.id, c.cx * 32 + c.cz));
    for (const c of ordered.slice(0, s.ringsPerPool)) {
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
    for (const c of ordered.slice(s.ringsPerPool, s.ringsPerPool + s.ducksPerPool)) {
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
            !isSolid(layer, cx - 1, cz) ||
            !isSolid(layer, cx + 1, cz) ||
            !isSolid(layer, cx, cz - 1) ||
            !isSolid(layer, cx, cz + 1)
        : undefined;
      candidates.push(...freeCells(layer, filter).slice(0, 6).map((c) => ({ layer, ...c })));
    }
    const ordered = byHash(
      candidates,
      (c) => hash32(seed, 1616 + plan.kind.length, c.layer, c.cx * 32 + c.cz),
    );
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
    bridges,
    arcades,
    anchors,
    walls: [],
  };
}
