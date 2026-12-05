import type { DreamConfig } from '../core/dreamConfig';
import type { HoleSpec, ModuleSpec, PoolSpec } from './moduleSpec';

export interface LightBake {
  /** 白天通道：天窗自然光分布 + 环境项 × AO。 */
  day: Float32Array;
  /** 灯光通道：Σ 顶灯衰减（最近 K 盏）× 余弦 × AO。 */
  lamp: Float32Array;
  /** 诊断用：采样点数、去重后的点数与各阶段耗时（ms）。 */
  stats?: { samples: number; unique: number; dedupMs: number; loopMs: number };
}

/** 打包成 vec2 属性 aLightBA（x = day，y = lamp）。 */
export function packBake(bake: LightBake): Float32Array {
  const count = Math.min(bake.day.length, bake.lamp.length);
  const out = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    out[i * 2] = bake.day[i]!;
    out[i * 2 + 1] = bake.lamp[i]!;
  }
  return out;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** 把 delta 折到最近一个周期镜像上：结果落在 [-period/2, period/2]。 */
function wrapDelta(delta: number, period: number): number {
  const half = period * 0.5;
  if (delta > half) return delta - period;
  if (delta < -half) return delta + period;
  return delta;
}

/**
 * 周期平铺后，点到"最近的那一份矩形"的距离（矩形边长 < period；0 = 在矩形内）。
 * AO / 天窗都按世界坐标算：本模块的洞口在相邻模块里也有镜像，若只在 [0, period) 内找，
 * 贴边洞口（例如 z=0 起跳的连通口）会在接缝处凭空多/少一块暗部。
 */
function periodicRectDistance(
  px: number,
  pz: number,
  x0: number,
  x1: number,
  z0: number,
  z1: number,
  period: number,
): number {
  const wx = x1 - x0;
  const wz = z1 - z0;
  const ax = wrapDelta(px - (x0 + wx * 0.5), period) + wx * 0.5; // 相对左边缘
  const az = wrapDelta(pz - (z0 + wz * 0.5), period) + wz * 0.5; // 相对下边缘
  const dx = Math.max(0, -ax, ax - wx);
  const dz = Math.max(0, -az, az - wz);
  return Math.sqrt(dx * dx + dz * dz);
}

/** 点到洞口形状的周期距离（洞口及其镜像内部为 0）。圆洞口按圆算，不按包围格块算。 */
function holeDistance(entry: HoleEntry, period: number, px: number, pz: number): number {
  const hole = entry.hole;
  if (hole.round) {
    const dx = wrapDelta(px - hole.round.x, period);
    const dz = wrapDelta(pz - hole.round.z, period);
    return Math.max(0, Math.sqrt(dx * dx + dz * dz) - hole.round.r);
  }
  return periodicRectDistance(px, pz, entry.x0, entry.x1, entry.z0, entry.z1, period);
}

/** 点到矩形（格）的距离（0 = 在矩形内）。 */
function rectDistance(px: number, pz: number, x0: number, x1: number, z0: number, z1: number): number {
  const dx = Math.max(x0 - px, 0, px - x1);
  const dz = Math.max(z0 - pz, 0, pz - z1);
  return Math.sqrt(dx * dx + dz * dz);
}

interface HoleEntry {
  hole: HoleSpec;
  /** 未加 padding 的矩形范围（圆洞为其外包格块）与中心：中心用于把顶点折到最近镜像。 */
  cx: number;
  cz: number;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface PoolEntry {
  pool: PoolSpec;
  cx: number;
  cz: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface SkyEntry {
  cx: number;
  cz: number;
  r: number;
}

/** 一个待烘焙几何的位置 / 法线数组。 */
export interface BakePart {
  positions: ArrayLike<number>;
  normals: ArrayLike<number>;
}

/**
 * 双通道顶点光烘焙（SPEC §1.4-2）。两个通道互不干扰，值域锁在 ≤ render.bakeMax（1.0），
 * 正好落在 bloom 阈值之下 → 烘焙出来的亮面不会自己泛光。
 *
 * - day：天窗直射（竖井是通高圆筒，圆内任何高度都能看到天）+ 洞口外的漫射溢散 + 环境项；
 * - lamp：Σ 顶灯 1/(1+d²/r²) × 灯面余弦 × 受光面余弦 × 平滑窗口 + 反弹项；
 *   窗口按**水平距离**收（与候选表的筛选口径一致）：按三维距离收的话，
 *   8.3 m 高的灯连自己正下方的落点都被削掉大半，地面会暗一块亮一块；
 *   板底与灯同高、不受直射，只拿顶棚反弹项（白房间里地面反射上来的光）。
 * 两个通道各自乘 AO。AO 用占用格位与构件表查表近似，不做光线追踪。
 *
 * 纯函数：同 spec + 同几何必得同样结果；只算一个模块，平铺复用。
 * 但"世界是周期的"这件事必须在烘焙里体现：灯、洞口 / 泳池、天窗都按 period 取最近镜像
 * 参与计算（灯取 ±period 的 9 份镜像中够得着的，AO / 天窗直接用周期距离），
 * 否则每个模块边缘会出现只有本模块灯照亮的暗带，接缝两边的亮度对不上。
 *
 * 性能（SPEC §5 启动期预算）：
 * - 灯与柱按 8 m 格预先算好"够得着"的候选表（按到格的最近距离筛过），每个顶点只遍历本格；
 * - 灯的候选表按周期镜像展开，只多收贴边灯位（离边 > reach 的灯不会产生额外镜像）；
 * - 位置按 1/8 m 量化 + 轴向法线去重（相邻单元重复发射的网格顶点只算一次），开放寻址哈希；
 * - 洞口 / 泳池带包围盒剔除，exp / sqrt 只在影响范围内才调用；
 * - 地面（法线朝上）走专门的灯循环：两个余弦都是 ddy/d，不需要 sqrt；
 * - 板底直接跳过灯循环。
 */
export function bakeLight(
  spec: ModuleSpec,
  cfg: DreamConfig,
  positions: ArrayLike<number>,
  normals: ArrayLike<number>,
): LightBake {
  const count = Math.floor(Math.min(positions.length, normals.length) / 3);
  const day = new Float32Array(count);
  const lamp = new Float32Array(count);
  if (count === 0) return { day, lamp };

  const b = cfg.bake;
  const max = cfg.render.bakeMax;
  const { cell, period } = spec;
  const thickness = cfg.world.slabThickness;
  const layerCount = spec.layers.length;
  const grid = cfg.world.lamp.grid;
  const bucketCount = Math.max(1, Math.ceil(period / grid));
  const cellCount = bucketCount * bucketCount;
  const bucketOf = (v: number): number => Math.min(bucketCount - 1, Math.max(0, Math.floor(v / grid)));

  // ── 洞口 / 泳池 / 天窗：带包围盒的表（AO 距离按周期最近镜像算，见 periodicRectDistance）──
  const holesByLayer: HoleEntry[][] = Array.from({ length: layerCount }, () => []);
  for (const hole of spec.holes) {
    const pad = b.ao.edgeRange;
    const x0 = hole.round ? hole.round.x - hole.round.r : hole.cells.cx0 * cell;
    const x1 = hole.round ? hole.round.x + hole.round.r : hole.cells.cx1 * cell;
    const z0 = hole.round ? hole.round.z - hole.round.r : hole.cells.cz0 * cell;
    const z1 = hole.round ? hole.round.z + hole.round.r : hole.cells.cz1 * cell;
    holesByLayer[hole.layer]!.push({
      hole,
      cx: (x0 + x1) * 0.5,
      cz: (z0 + z1) * 0.5,
      x0,
      x1,
      z0,
      z1,
      minX: x0 - pad,
      maxX: x1 + pad,
      minZ: z0 - pad,
      maxZ: z1 + pad,
    });
  }
  const poolsByLayer: PoolEntry[][] = Array.from({ length: layerCount }, () => []);
  for (const pool of spec.pools) {
    const pad = 0.05;
    const x0 = pool.round ? pool.round.x - pool.round.r : pool.bounds.x0;
    const x1 = pool.round ? pool.round.x + pool.round.r : pool.bounds.x1;
    const z0 = pool.round ? pool.round.z - pool.round.r : pool.bounds.z0;
    const z1 = pool.round ? pool.round.z + pool.round.r : pool.bounds.z1;
    poolsByLayer[pool.layer]!.push({
      pool,
      cx: (x0 + x1) * 0.5,
      cz: (z0 + z1) * 0.5,
      minX: x0 - pad,
      maxX: x1 + pad,
      minZ: z0 - pad,
      maxZ: z1 + pad,
    });
  }
  const skies: SkyEntry[] = spec.skylights.map((sk) => ({
    cx: sk.round ? sk.round.x : (sk.bounds.x0 + sk.bounds.x1) / 2,
    cz: sk.round ? sk.round.z : (sk.bounds.z0 + sk.bounds.z1) / 2,
    r: sk.round ? sk.round.r : Math.min(sk.bounds.x1 - sk.bounds.x0, sk.bounds.z1 - sk.bounds.z0) / 2,
  }));

  // ── 灯：扁平化 + 周期化按格候选表（含跨 tile 的镜像灯）──
  // 一个模块只被烘焙一次、之后无限平铺，但世界里每个模块的灯在相邻模块里有镜像。
  // 候选表若只收本模块的灯，模块边缘 reach(=10 m) 内的顶点就少掉外侧的灯，
  // 于是每个模块呈"中间亮、四边一条暗带"的方形光斑，接缝处硬跳变。
  // 这里把每盏亮灯按 ±period 镜像成 9 份，只保留"与模块矩形最近距离 ≤ reach"的镜像；
  // 顶点循环直接拿镜像坐标算 ddx/ddz —— 最近像即真实世界距离，
  // 且因为 reach ≪ period/2，不存在两个镜像同时落在 reach 内的混叠。
  const reach = b.lamp.reach;
  const lamps = spec.lamps;
  const copyX: number[] = [];
  const copyY: number[] = [];
  const copyZ: number[] = [];
  const copyLayer: number[] = [];
  for (const lamp of lamps) {
    // 熄灭的灯不参与烘焙：它会在地面上留下一块暗斑
    if (lamp.dead) continue;
    for (let oz = -period; oz <= period; oz += period) {
      for (let ox = -period; ox <= period; ox += period) {
        const lx = lamp.x + ox;
        const lz = lamp.z + oz;
        if (rectDistance(lx, lz, 0, period, 0, period) > reach) continue;
        copyX.push(lx);
        copyY.push(lamp.y);
        copyZ.push(lz);
        copyLayer.push(lamp.layer);
      }
    }
  }
  const lampCount = copyX.length;
  const lampX = Float32Array.from(copyX);
  const lampY = Float32Array.from(copyY);
  const lampZ = Float32Array.from(copyZ);
  const lampLayer = Int32Array.from(copyLayer);
  const lampBuckets: number[][] = Array.from({ length: cellCount }, () => []);
  for (let i = 0; i < lampCount; i++) {
    lampBuckets[bucketOf(lampZ[i]!) * bucketCount + bucketOf(lampX[i]!)]!.push(i);
  }
  const reachSpan = Math.ceil(reach / grid);
  const lampStart = new Int32Array(cellCount + 1);
  const lampIds: number[] = [];
  for (let cz = 0; cz < bucketCount; cz++) {
    for (let cx = 0; cx < bucketCount; cx++) {
      lampStart[cz * bucketCount + cx] = lampIds.length;
      const x0 = cx * grid;
      const z0 = cz * grid;
      for (let dz = -reachSpan; dz <= reachSpan; dz++) {
        const bz = cz + dz;
        if (bz < 0 || bz >= bucketCount) continue;
        for (let dx = -reachSpan; dx <= reachSpan; dx++) {
          const bx = cx + dx;
          if (bx < 0 || bx >= bucketCount) continue;
          for (const id of lampBuckets[bz * bucketCount + bx]!) {
            // 灯到本格的最近距离超过 reach → 整格都用不上，直接不收
            if (rectDistance(lampX[id]!, lampZ[id]!, x0, x0 + grid, z0, z0 + grid) > reach) continue;
            lampIds.push(id);
          }
        }
      }
    }
  }
  lampStart[cellCount] = lampIds.length;
  const cellLampId = Int32Array.from(lampIds);
  // 再按层展开成（格 × 层）候选表：烘焙循环里就不必再比较层号
  const lampStartByLayer = new Int32Array(cellCount * layerCount + 1);
  const lampIdsByLayer: number[] = [];
  for (let c = 0; c < cellCount; c++) {
    for (let layer = 0; layer < layerCount; layer++) {
      lampStartByLayer[c * layerCount + layer] = lampIdsByLayer.length;
      for (let k = lampStart[c]!; k < lampStart[c + 1]!; k++) {
        const id = cellLampId[k]!;
        if (lampLayer[id] === layer) lampIdsByLayer.push(id);
      }
    }
  }
  lampStartByLayer[cellCount * layerCount] = lampIdsByLayer.length;
  const lampId = Int32Array.from(lampIdsByLayer);

  // ── 柱：扁平化 + 按格候选表（只收接触暗部影响范围内的）──
  const columns = spec.columns;
  const columnCount = columns.length;
  const columnX = new Float32Array(columnCount);
  const columnZ = new Float32Array(columnCount);
  const columnHalf = new Float32Array(columnCount);
  const columnBuckets: number[][] = Array.from({ length: cellCount }, () => []);
  for (const column of columns) {
    columnX[column.id] = column.x;
    columnZ[column.id] = column.z;
    columnHalf[column.id] = column.size / 2;
    columnBuckets[bucketOf(column.z) * bucketCount + bucketOf(column.x)]!.push(column.id);
  }
  const columnFalloff = b.ao.columnRange * 2;
  const columnStart = new Int32Array(cellCount + 1);
  const columnIds: number[] = [];
  for (let cz = 0; cz < bucketCount; cz++) {
    for (let cx = 0; cx < bucketCount; cx++) {
      columnStart[cz * bucketCount + cx] = columnIds.length;
      const x0 = cx * grid;
      const z0 = cz * grid;
      for (let dz = -1; dz <= 1; dz++) {
        const bz = cz + dz;
        if (bz < 0 || bz >= bucketCount) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const bx = cx + dx;
          if (bx < 0 || bx >= bucketCount) continue;
          for (const id of columnBuckets[bz * bucketCount + bx]!) {
            const half = columnHalf[id]!;
            if (
              rectDistance(columnX[id]!, columnZ[id]!, x0 - half, x0 + grid + half, z0 - half, z0 + grid + half) >
              columnFalloff
            ) {
              continue;
            }
            columnIds.push(id);
          }
        }
      }
    }
  }
  columnStart[cellCount] = columnIds.length;
  const columnId = Int32Array.from(columnIds);

  /** 顶点所在的"房间"：楼板顶面在 baseY，y 落在哪一层的板面之上就算哪一层。 */
  const roomOf = (y: number): number => {
    for (let i = layerCount - 1; i >= 1; i--) {
      if (y >= spec.layers[i]!.baseY - 1e-4) return i;
    }
    return 0;
  };

  // ── 去重：开放寻址哈希（位置量化到 1/8 m + 轴向法线编号）──
  const dedupStart = performance.now();
  let tableSize = 1024;
  while (tableSize < count) tableSize *= 2;
  const mask = tableSize - 1;
  const keys = new Float64Array(tableSize).fill(Number.NaN);
  const values = new Int32Array(tableSize);
  const index = new Int32Array(count);
  const ux = new Float32Array(count);
  const uy = new Float32Array(count);
  const uz = new Float32Array(count);
  const unx = new Float32Array(count);
  const uny = new Float32Array(count);
  const unz = new Float32Array(count);
  let uniqueCount = 0;

  for (let i = 0; i < count; i++) {
    const o = i * 3;
    const px = positions[o]!;
    const py = positions[o + 1]!;
    const pz = positions[o + 2]!;
    const nx = normals[o]!;
    const ny = normals[o + 1]!;
    const nz = normals[o + 2]!;
    const axis =
      Math.abs(nx) > 0.99 ? (nx > 0 ? 1 : 2) : Math.abs(ny) > 0.99 ? (ny > 0 ? 3 : 4) : Math.abs(nz) > 0.99 ? (nz > 0 ? 5 : 6) : 0;
    let u = uniqueCount;
    if (axis === 0) {
      // 斜面 / 圆柱面：位置不落在网格上，不去重
      uniqueCount++;
    } else {
      const qx = Math.round(px * 8);
      const qy = Math.round(py * 8);
      const qz = Math.round(pz * 8);
      const key = ((qx + 4096) * 8192 + (qy + 4096)) * 8192 + (qz + 4096) * 8 + axis;
      let h = Math.imul(qx, 73856093) ^ Math.imul(qy, 19349663) ^ Math.imul(qz, 83492791) ^ axis;
      h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
      let slot = h & mask;
      for (;;) {
        const k = keys[slot]!;
        if (k === key) {
          u = values[slot]!;
          break;
        }
        if (k !== k) {
          keys[slot] = key;
          values[slot] = uniqueCount;
          uniqueCount++;
          break;
        }
        slot = (slot + 1) & mask;
      }
    }
    index[i] = u;
    if (u === uniqueCount - 1) {
      ux[u] = px;
      uy[u] = py;
      uz[u] = pz;
      unx[u] = nx;
      uny[u] = ny;
      unz[u] = nz;
    }
  }

  const dedupMs = performance.now() - dedupStart;
  const loopStart = performance.now();
  const uniqueDay = new Float32Array(uniqueCount);
  const uniqueLamp = new Float32Array(uniqueCount);
  const reach2 = reach * reach;
  const invRadius2 = 1 / (b.lamp.radius * b.lamp.radius);
  const reachInner = reach * 0.6;
  const reachInner2 = reachInner * reachInner;
  const capFalloff = b.ao.capRange * 2.5;
  const invSkyFalloff = 1 / b.day.skyFalloff;
  const invPoolDepth = 1 / b.ao.poolDepth;

  for (let u = 0; u < uniqueCount; u++) {
    const px = ux[u]!;
    const py = uy[u]!;
    const pz = uz[u]!;
    const nx = unx[u]!;
    const ny = uny[u]!;
    const nz = unz[u]!;
    const room = roomOf(py);
    const baseY = spec.layers[room]!.baseY;
    const ceilY = room + 1 < layerCount ? spec.layers[room + 1]!.baseY - thickness : spec.roofY;
    const up = ny > 0.5;
    const down = ny < -0.5;
    const bucket = bucketOf(pz) * bucketCount + bucketOf(px);

    // ── AO ──
    let ao = 1;
    if (up || down) {
      // 柱脚 / 柱顶与楼板相接处的接触暗部
      let near = 0;
      for (let k = columnStart[bucket]!; k < columnStart[bucket + 1]!; k++) {
        const id = columnId[k]!;
        const d = Math.max(Math.abs(px - columnX[id]!), Math.abs(pz - columnZ[id]!)) - columnHalf[id]!;
        if (d >= columnFalloff) continue;
        const v = 1 - smoothstep(0, columnFalloff, d);
        if (v > near) near = v;
      }
      ao *= 1 - b.ao.column * near * (up ? 1 : 0.5);
    }
    if (up) {
      // 楼板洞口边缘（板角）：越靠近洞口越暗。洞口按周期平铺取最近镜像。
      let edge = Number.POSITIVE_INFINITY;
      for (const entry of holesByLayer[room]!) {
        const wpx = entry.cx + wrapDelta(px - entry.cx, period);
        if (wpx < entry.minX || wpx > entry.maxX) continue;
        const wpz = entry.cz + wrapDelta(pz - entry.cz, period);
        if (wpz < entry.minZ || wpz > entry.maxZ) continue;
        const d = holeDistance(entry, period, px, pz);
        if (d < edge) edge = d;
      }
      if (edge < b.ao.edgeRange) ao *= 1 - b.ao.edge * (1 - smoothstep(0, b.ao.edgeRange, edge));
    } else if (!down) {
      // 竖直面（柱 / 板侧）：靠近楼板与顶棚处变暗
      const dFloor = py - baseY;
      const dCeil = ceilY - py;
      let cap = 0;
      if (dFloor < capFalloff) cap += 1 - smoothstep(0, capFalloff, Math.max(0, dFloor));
      if (dCeil < capFalloff) cap += 1 - smoothstep(0, capFalloff, Math.max(0, dCeil));
      ao *= 1 - b.ao.cap * cap;
    }
    // 池内随深度变暗（池体按周期平铺取最近镜像，接缝处不会多出一圈假池沿）
    let depth = 0;
    for (const entry of poolsByLayer[room]!) {
      const wpx = entry.cx + wrapDelta(px - entry.cx, period);
      if (wpx < entry.minX || wpx > entry.maxX) continue;
      const wpz = entry.cz + wrapDelta(pz - entry.cz, period);
      if (wpz < entry.minZ || wpz > entry.maxZ) continue;
      const pool = entry.pool;
      const below = pool.rimY - py;
      if (below <= depth) continue;
      if (pool.round) {
        const dx = wrapDelta(px - pool.round.x, period);
        const dz = wrapDelta(pz - pool.round.z, period);
        const rr = pool.round.r + 0.01;
        if (dx * dx + dz * dz > rr * rr) continue;
      }
      depth = below;
    }
    if (depth > 0) ao *= 1 - b.ao.pool * Math.min(1, depth * invPoolDepth);
    if (ao < 0.05) ao = 0.05;

    // ── 白天通道：天窗直射 + 漫射溢散 + 环境项（天窗按周期最近镜像算，接缝处不会多一圈亮边）──
    let sky = 0;
    for (const sk of skies) {
      const dx = wrapDelta(px - sk.cx, period);
      const dz = wrapDelta(pz - sk.cz, period);
      const d = Math.sqrt(dx * dx + dz * dz);
      const direct = smoothstep(sk.r, sk.r - b.day.skyEdge, d);
      let spill = b.day.skySpill;
      if (d > sk.r) {
        const t = (d - sk.r) * invSkyFalloff;
        spill /= 1 + t + 0.5 * t * t;
      }
      const v = direct * b.day.skyDirect + spill * (1 - direct);
      if (v > sky) sky = v;
    }
    uniqueDay[u] = Math.min(max, Math.max(0, (b.day.ambient + sky) * ao));

    // ── 灯光通道 ──
    if (down) {
      // 板底：与灯同高，不受直射；只拿反弹项（白房间里地面反射上来的光）
      uniqueLamp[u] = Math.min(max, Math.max(0, b.lamp.bounce.ceiling * ao));
      continue;
    }
    let sum = 0;
    const from = lampStartByLayer[bucket * layerCount + room]!;
    const to = lampStartByLayer[bucket * layerCount + room + 1]!;
    if (up) {
      // 地面：灯面余弦 = 受光面余弦 = ddy/d → 乘积 = ddy²/d²，不需要 sqrt
      for (let k = from; k < to; k++) {
        const id = lampId[k]!;
        const ddx = lampX[id]! - px;
        const ddy = lampY[id]! - py;
        const ddz = lampZ[id]! - pz;
        if (ddy <= 0.05) continue; // 灯必须在上方
        const d2h = ddx * ddx + ddz * ddz;
        if (d2h >= reach2) continue;
        const d2 = d2h + ddy * ddy;
        let window = 1;
        if (d2h > reachInner2) window = 1 - smoothstep(reachInner, reach, Math.sqrt(d2h));
        // (ddy²/d²) × 1/(1+d²/r²) 合成一次除法
        sum += ((ddy * ddy) / (d2 * (1 + d2 * invRadius2))) * window;
      }
    } else {
      // 竖直面：受光面余弦要按法线算
      for (let k = from; k < to; k++) {
        const id = lampId[k]!;
        const ddx = lampX[id]! - px;
        const ddy = lampY[id]! - py;
        const ddz = lampZ[id]! - pz;
        if (ddy <= 0.05) continue;
        const d2h = ddx * ddx + ddz * ddz;
        if (d2h >= reach2) continue;
        const d2 = d2h + ddy * ddy;
        const d = Math.sqrt(d2);
        const cosSurface = (nx * ddx + ny * ddy + nz * ddz) / d;
        if (cosSurface <= 0) continue;
        const window = d2h > reachInner2 ? 1 - smoothstep(reachInner, reach, Math.sqrt(d2h)) : 1;
        sum += ((ddy * cosSurface) / (d * (1 + d2 * invRadius2))) * window;
      }
    }
    uniqueLamp[u] = Math.min(
      max,
      Math.max(0, (b.lamp.gain * sum + (up ? b.lamp.bounce.floor : b.lamp.bounce.vertical)) * ao),
    );
  }

  for (let i = 0; i < count; i++) {
    const u = index[i]!;
    day[i] = uniqueDay[u]!;
    lamp[i] = uniqueLamp[u]!;
  }
  return {
    day,
    lamp,
    stats: { samples: count, unique: uniqueCount, dedupMs, loopMs: performance.now() - loopStart },
  };
}

/**
 * 一次烘焙多个几何：拼成一个大数组跑一遍（避免每个几何各付一次 JIT 预热），再切回各部分。
 */
export function bakeLightBatch(spec: ModuleSpec, cfg: DreamConfig, parts: readonly BakePart[]): LightBake[] {
  let total = 0;
  for (const part of parts) total += Math.floor(Math.min(part.positions.length, part.normals.length) / 3);
  const positions = new Float32Array(total * 3);
  const normals = new Float32Array(total * 3);
  let offset = 0;
  for (const part of parts) {
    const n = Math.floor(Math.min(part.positions.length, part.normals.length) / 3) * 3;
    for (let i = 0; i < n; i++) {
      positions[offset + i] = part.positions[i]!;
      normals[offset + i] = part.normals[i]!;
    }
    offset += n;
  }
  // JIT 预热：烘焙在启动时只跑一次，V8 会用解释器跑完大半程。
  // 先抽 ~2000 个顶点（各面都有）跑一遍，热循环被编译成优化代码后全量只要 ~30 ms；
  // 不预热冷启动要 130 ms（实测，见 memory-bank/progress.md）。
  const warmCount = Math.min(total, 2048);
  const stride = Math.max(1, Math.floor(total / warmCount));
  const warmP = new Float32Array(warmCount * 3);
  const warmN = new Float32Array(warmCount * 3);
  for (let i = 0, j = 0; i < total && j < warmCount; i += stride, j++) {
    const o = i * 3;
    const w = j * 3;
    warmP[w] = positions[o]!;
    warmP[w + 1] = positions[o + 1]!;
    warmP[w + 2] = positions[o + 2]!;
    warmN[w] = normals[o]!;
    warmN[w + 1] = normals[o + 1]!;
    warmN[w + 2] = normals[o + 2]!;
  }
  bakeLight(spec, cfg, warmP, warmN);

  const all = bakeLight(spec, cfg, positions, normals);
  const out: LightBake[] = [];
  let cursor = 0;
  for (const part of parts) {
    const n = Math.floor(Math.min(part.positions.length, part.normals.length) / 3);
    out.push({ day: all.day.slice(cursor, cursor + n), lamp: all.lamp.slice(cursor, cursor + n), stats: all.stats });
    cursor += n;
  }
  return out;
}
