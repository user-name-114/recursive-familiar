import * as THREE from 'three';
import type { DreamConfig } from '../core/dreamConfig';
import {
  cellIndex,
  inRect,
  rectToPlan,
  type ArcadeSpec,
  type Box,
  type ColumnSpec,
  type ModuleSpec,
  type PlanRect,
  type PoolSpec,
  type RoundSpec,
} from './moduleSpec';

/** 实例变换：单位几何 × 缩放 + 平移（平铺时再叠加 tile 偏移）。S6 的装饰层用。 */
export interface InstanceTransform {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
}

export interface GeometryBatches {
  /** 每层一个合并网格：楼板上下表面、板侧、池体。按 2 m 细分（S4 顶点烘焙的分辨率来源）。 */
  layers: THREE.BufferGeometry[];
  roof: THREE.BufferGeometry;
  /**
   * 柱 + 梯段 + 爬梯，合并成一个模块空间网格。
   * S4 起不再用"单位几何 + 实例缩放"：烘焙是逐顶点的，实例缩放后各实例的顶点世界坐标不同，
   * 共用一份顶点属性就拿不到柱身沿高度的光照梯度。
   */
  verticals: THREE.BufferGeometry;
  triangles: { layers: number[]; roof: number; verticals: number };
}

type RGB = readonly [number, number, number];

/** 四边形汤：把大面按 step 细分成网格，带法线与顶点色。 */
class QuadSoup {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];
  private readonly mattes: number[] = [];
  private readonly indices: number[] = [];

  /** 当前发射的面是否哑面（板底混凝土）：写进 aMatte 属性，着色器据此关掉砖格。 */
  matte: 0 | 1 = 0;

  quad(
    ox: number, oy: number, oz: number,
    ux: number, uy: number, uz: number,
    vx: number, vy: number, vz: number,
    nx: number, ny: number, nz: number,
    color: RGB,
    step: number,
  ): void {
    const nu = Math.max(1, Math.round(Math.hypot(ux, uy, uz) / step));
    const nv = Math.max(1, Math.round(Math.hypot(vx, vy, vz) / step));
    // u×v 与目标法线同向则不翻转绕序
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    const flip = cx * nx + cy * ny + cz * nz < 0;

    const base = this.positions.length / 3;
    for (let j = 0; j <= nv; j++) {
      const b = j / nv;
      for (let i = 0; i <= nu; i++) {
        const a = i / nu;
        this.positions.push(ox + ux * a + vx * b, oy + uy * a + vy * b, oz + uz * a + vz * b);
        this.normals.push(nx, ny, nz);
        this.colors.push(color[0], color[1], color[2]);
        this.mattes.push(this.matte);
      }
    }

    const row = nu + 1;
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const p0 = base + j * row + i;
        const p1 = p0 + 1;
        const p2 = p0 + row + 1;
        const p3 = p0 + row;
        if (flip) this.indices.push(p0, p2, p1, p0, p3, p2);
        else this.indices.push(p0, p1, p2, p0, p2, p3);
      }
    }
  }

  /** 任意四边形（不细分）：绕序按目标法线自动翻转。 */
  quad4(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    dx: number, dy: number, dz: number,
    nx: number, ny: number, nz: number,
    color: RGB,
  ): void {
    const base = this.positions.length / 3;
    this.positions.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
    for (let i = 0; i < 4; i++) {
      this.normals.push(nx, ny, nz);
      this.colors.push(color[0], color[1], color[2]);
      this.mattes.push(this.matte);
    }
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = dx - ax;
    const vy = dy - ay;
    const vz = dz - az;
    const flip = (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz < 0;
    if (flip) this.indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
    else this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  /** 三角形（不细分）：绕序按目标法线自动翻转。 */
  tri(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    nx: number, ny: number, nz: number,
    color: RGB,
  ): void {
    const base = this.positions.length / 3;
    this.positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    for (let i = 0; i < 3; i++) {
      this.normals.push(nx, ny, nz);
      this.colors.push(color[0], color[1], color[2]);
      this.mattes.push(this.matte);
    }
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    const flip = (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz < 0;
    if (flip) this.indices.push(base, base + 2, base + 1);
    else this.indices.push(base, base + 1, base + 2);
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute('aMatte', new THREE.Float32BufferAttribute(this.mattes, 1));
    geometry.setIndex(this.indices);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/** 顶点色 = 目标色 / 材质基色（材质 color 固定为 tileWhite）。 */
function relativeTint(target: string, base: string): RGB {
  const t = new THREE.Color(target);
  const b = new THREE.Color(base);
  return [t.r / b.r, t.g / b.g, t.b / b.b];
}

function triangleCount(geometry: THREE.BufferGeometry): number {
  return geometry.index ? geometry.index.count / 3 : geometry.getAttribute('position').count / 3;
}

/** 从圆心沿 angle 方向射到方形边界上的点。 */
function squarePoint(square: PlanRect, cx: number, cz: number, angle: number): { x: number; z: number } {
  const dx = Math.cos(angle);
  const dz = Math.sin(angle);
  const tx = dx > 1e-9 ? (square.x1 - cx) / dx : dx < -1e-9 ? (square.x0 - cx) / dx : Number.POSITIVE_INFINITY;
  const tz = dz > 1e-9 ? (square.z1 - cz) / dz : dz < -1e-9 ? (square.z0 - cz) / dz : Number.POSITIVE_INFINITY;
  const t = Math.min(tx, tz);
  return { x: cx + dx * t, z: cz + dz * t };
}

/** 圆周分段数：弧长约 2 m 一段，与大面细分密度一致。 */
function segments(r: number): number {
  return Math.max(24, Math.ceil((2 * Math.PI * r) / 2));
}

/**
 * 方形格块减圆的框：盖住格块四角，让开口看起来是圆的。
 *
 * 每段只有一个四边形（不再沿半径细分）：三角形预算只剩 ~7k（SPEC §2.5 的 1.2M，
 * 实测 1,192,486），任何径向细分都会超。曾经试过径向切 4 段来让烘焙的顶点色
 * 更平滑，结果 +54k 三角形直接爆预算，而且那块白楔的形状一点没变 —— 说明它不是
 * 采样密度问题，得从烘焙那侧查（记在 progress 里，未解）。
 */
/**
 * 环形边框圆周采样的方位角：等分角 + 方形四角的方位角（合并排序）。
 *
 * 只按等分角采样时，外边界是"穿过方框四条边"的折线，**四个角会被斜切掉**：
 * 角尖那一小块既没有楼板（mask 按格块整块切掉）也没有环 → 天花板上就出现一个
 * 带侧面的三角缺口（反馈图1）。把四个角的方位角并进采样表，外边界才精确穿过角点。
 */
function ringAngles(square: PlanRect, circle: RoundSpec, n: number): number[] {
  const list: number[] = [];
  for (let i = 0; i < n; i++) list.push((i / n) * Math.PI * 2);
  const corners: readonly [number, number][] = [
    [square.x0, square.z0],
    [square.x1, square.z0],
    [square.x1, square.z1],
    [square.x0, square.z1],
  ];
  for (const [x, z] of corners) {
    let a = Math.atan2(z - circle.z, x - circle.x);
    if (a < 0) a += Math.PI * 2;
    list.push(a);
  }
  list.sort((p, q) => p - q);
  const out: number[] = [];
  for (const a of list) {
    if (out.length === 0 || a - out[out.length - 1]! > 1e-4) out.push(a);
  }
  return out;
}

function addRing(
  soup: QuadSoup,
  square: PlanRect,
  circle: RoundSpec,
  y: number,
  normalY: number,
  color: RGB,
): void {
  const angles = ringAngles(square, circle, segments(circle.r));
  for (let i = 0; i < angles.length; i++) {
    const a0 = angles[i]!;
    const a1 = i + 1 < angles.length ? angles[i + 1]! : angles[0]! + Math.PI * 2;
    const p0 = squarePoint(square, circle.x, circle.z, a0);
    const p1 = squarePoint(square, circle.x, circle.z, a1);
    soup.quad4(
      p0.x, y, p0.z,
      p1.x, y, p1.z,
      circle.x + circle.r * Math.cos(a1), y, circle.z + circle.r * Math.sin(a1),
      circle.x + circle.r * Math.cos(a0), y, circle.z + circle.r * Math.sin(a0),
      0, normalY, 0,
      color,
    );
  }
}

function addDisc(soup: QuadSoup, circle: RoundSpec, y: number, normalY: number, color: RGB): void {
  const n = segments(circle.r);
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    soup.tri(
      circle.x, y, circle.z,
      circle.x + circle.r * Math.cos(a0), y, circle.z + circle.r * Math.sin(a0),
      circle.x + circle.r * Math.cos(a1), y, circle.z + circle.r * Math.sin(a1),
      0, normalY, 0,
      color,
    );
  }
}

function addAnnulus(
  soup: QuadSoup,
  circle: RoundSpec,
  r0: number,
  r1: number,
  y: number,
  normalY: number,
  color: RGB,
): void {
  const n = segments(r1);
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    soup.quad4(
      circle.x + r0 * Math.cos(a0), y, circle.z + r0 * Math.sin(a0),
      circle.x + r0 * Math.cos(a1), y, circle.z + r0 * Math.sin(a1),
      circle.x + r1 * Math.cos(a1), y, circle.z + r1 * Math.sin(a1),
      circle.x + r1 * Math.cos(a0), y, circle.z + r1 * Math.sin(a0),
      0, normalY, 0,
      color,
    );
  }
}

function addCylinder(
  soup: QuadSoup,
  circle: RoundSpec,
  y0: number,
  y1: number,
  inward: boolean,
  color: RGB,
): void {
  const n = segments(circle.r);
  const sign = inward ? -1 : 1;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
    const am = (a0 + a1) / 2;
    soup.quad4(
      circle.x + circle.r * Math.cos(a0), y0, circle.z + circle.r * Math.sin(a0),
      circle.x + circle.r * Math.cos(a1), y0, circle.z + circle.r * Math.sin(a1),
      circle.x + circle.r * Math.cos(a1), y1, circle.z + circle.r * Math.sin(a1),
      circle.x + circle.r * Math.cos(a0), y1, circle.z + circle.r * Math.sin(a0),
      Math.cos(am) * sign, 0, Math.sin(am) * sign,
      color,
    );
  }
}

/** 架高圆池的池壁厚度（m）。 */
const ROUND_WALL = 0.25;

function addRoundPool(
  soup: QuadSoup,
  pool: PoolSpec,
  baseY: number,
  poolColor: RGB,
  deckColor: RGB,
  sideColor: RGB,
  cell: number,
): void {
  const circle = pool.round;
  if (!circle) return;
  const isRecess = pool.floorY < baseY;

  if (isRecess) {
    // 下沉圆池：圆筒壁 + 圆底 + "方形减圆的框"。
    // 注意：pool 的洞**不在** spec.holes 里（spec.holes 只有中庭），所以这圈框是
    // 唯一盖住"格块四角"的东西，删掉它整块格块就露空（实测直接看到下面那层白面）。
    const plan = rectToPlan(pool.cells, cell);
    addRing(soup, plan, circle, baseY, 1, deckColor);
    addCylinder(soup, circle, pool.floorY, baseY, true, poolColor);
    addDisc(soup, circle, pool.floorY, 1, poolColor);
    return;
  }

  // 架高圆池：圆底 + 内壁（池砖色）+ 池沿环（板面砖）+ 外壁（墙面砖）
  addDisc(soup, circle, pool.floorY, 1, poolColor);
  addCylinder(soup, circle, pool.floorY, pool.rimY, true, poolColor);
  addAnnulus(soup, circle, circle.r, circle.r + ROUND_WALL, pool.rimY, 1, deckColor);
  addCylinder(soup, { x: circle.x, z: circle.z, r: circle.r + ROUND_WALL }, baseY, pool.rimY, false, sideColor);
}

function buildLayerGeometry(spec: ModuleSpec, index: number, cfg: DreamConfig): THREE.BufferGeometry {
  const soup = new QuadSoup();
  const { cells, cell } = spec;
  const step = cfg.world.subdivision;
  const layer = spec.layers[index]!;
  const yTop = layer.baseY;
  const thickness = cfg.world.slabThickness;
  const yBottom = yTop - thickness;

  const slabColor = relativeTint(cfg.palette.tileWhite, cfg.palette.tileWhite);
  const sideColor = relativeTint(cfg.palette.tileGrout, cfg.palette.tileWhite);
  const poolColor = relativeTint(cfg.palette.poolBlue, cfg.palette.tileWhite);

  const pools = spec.pools.filter((pool) => pool.layer === index);
  const recess = pools.filter((pool) => pool.floorY < yTop).map((pool) => pool.cells);
  const inRecess = (cx: number, cz: number): boolean => recess.some((rect) => inRect(rect, cx, cz));

  // 圆形洞口：格块在 mask 里是洞，这里补上"方形减圆"的框与圆筒壁
  for (const hole of spec.holes) {
    if (hole.layer !== index || !hole.round) continue;
    const bounds = rectToPlan(hole.cells, cell);
    addRing(soup, bounds, hole.round, yTop, 1, slabColor);
    if (index > 0) {
      soup.matte = 1;
      addRing(soup, bounds, hole.round, yBottom, -1, sideColor);
      soup.matte = 0;
    }
    addCylinder(soup, hole.round, yBottom, yTop, true, sideColor);
  }
  const solid = (cx: number, cz: number): boolean => layer.slabMask[cellIndex(cx, cz, cells)] === 1;

  for (let cz = 0; cz < cells; cz++) {
    for (let cx = 0; cx < cells; cx++) {
      if (!solid(cx, cz)) continue;
      const x0 = cx * cell;
      const z0 = cz * cell;

      // 板面：下沉池体处不铺（由池壁/池底代替）
      if (!inRecess(cx, cz)) {
        soup.quad(x0, yTop, z0, cell, 0, 0, 0, 0, cell, 0, 1, 0, slabColor, step);
      }
      // 板底：地面层在地下，不需要。板底是哑面混凝土（不画砖格、粗糙度更高）
      if (index > 0) {
        soup.matte = 1;
        soup.quad(x0, yBottom, z0, cell, 0, 0, 0, 0, cell, 0, -1, 0, sideColor, step);
        soup.matte = 0;
      }

      // 板侧：只在与洞口相邻处生成。模块边界处相邻 tile 的 mask 相同 → 不生成，接缝连续
      if (cx > 0 && !solid(cx - 1, cz)) {
        soup.quad(x0, yBottom, z0, 0, 0, cell, 0, thickness, 0, -1, 0, 0, sideColor, step);
      }
      if (cx < cells - 1 && !solid(cx + 1, cz)) {
        soup.quad(x0 + cell, yBottom, z0, 0, 0, cell, 0, thickness, 0, 1, 0, 0, sideColor, step);
      }
      if (cz > 0 && !solid(cx, cz - 1)) {
        soup.quad(x0, yBottom, z0, cell, 0, 0, 0, thickness, 0, 0, 0, -1, sideColor, step);
      }
      if (cz < cells - 1 && !solid(cx, cz + 1)) {
        soup.quad(x0, yBottom, z0 + cell, cell, 0, 0, 0, thickness, 0, 0, 0, 1, sideColor, step);
      }
    }
  }

  // 跨中庭连桥：桥面**只铺在楼板没有格块的地方**（也就是洞口上），与楼板严丝合缝。
  // 之前是整块桥面压低 2 mm 躲 z-fighting，结果桥两端压在楼板上的那一段：
  // 一是低 2 mm 的缝要用裙边补，二是烘焙把它当成"板内点"压暗 → 桥两端亮度明显偏暗。
  // 现在按格块裁：实心格不画（楼板已经铺了），只画洞口上的格子与它们的外缘侧面。
  for (const bridge of spec.bridges) {
    if (bridge.layer !== index) continue;
    const b = bridge.box;
    const cx0 = Math.floor(b.x0 / cell);
    const cx1 = Math.ceil(b.x1 / cell) - 1;
    const cz0 = Math.floor(b.z0 / cell);
    const cz1 = Math.ceil(b.z1 / cell) - 1;
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        if (solid(cx, cz)) continue;
        const x0 = Math.max(cx * cell, b.x0);
        const x1 = Math.min(cx * cell + cell, b.x1);
        const z0 = Math.max(cz * cell, b.z0);
        const z1 = Math.min(cz * cell + cell, b.z1);
        const w = x1 - x0;
        const d = z1 - z0;
        if (w <= 0 || d <= 0) continue;
        soup.quad(x0, b.y1, z0, w, 0, 0, 0, 0, d, 0, 1, 0, slabColor, step);
        if (index > 0) {
          soup.matte = 1;
          soup.quad(x0, b.y0, z0, w, 0, 0, 0, 0, d, 0, -1, 0, sideColor, step);
          soup.matte = 0;
        }
        const h = b.y1 - b.y0;
        if (!solid(cx, cz - 1)) {
          soup.quad(x0, b.y0, z0, w, 0, 0, 0, h, 0, 0, 0, -1, sideColor, step);
        }
        if (!solid(cx, cz + 1)) {
          soup.quad(x0, b.y0, z1, w, 0, 0, 0, h, 0, 0, 0, 1, sideColor, step);
        }
        if (!solid(cx - 1, cz)) {
          soup.quad(x0, b.y0, z0, 0, 0, d, 0, h, 0, -1, 0, 0, sideColor, step);
        }
        if (!solid(cx + 1, cz)) {
          soup.quad(x1, b.y0, z0, 0, 0, d, 0, h, 0, 1, 0, 0, sideColor, step);
        }
      }
    }
  }

  for (const pool of pools) {
    if (pool.round) {
      addRoundPool(soup, pool, yTop, poolColor, slabColor, sideColor, cell);
      continue;
    }
    const b = pool.bounds;
    const isRecess = pool.floorY < yTop;
    const wall = isRecess ? 0 : 0.25;
    const ix0 = b.x0 + wall;
    const ix1 = b.x1 - wall;
    const iz0 = b.z0 + wall;
    const iz1 = b.z1 - wall;
    const w = ix1 - ix0;
    const d = iz1 - iz0;
    const h = pool.rimY - pool.floorY;

    // 池底
    soup.quad(ix0, pool.floorY, iz0, w, 0, 0, 0, 0, d, 0, 1, 0, poolColor, step);
    // 内壁（法线朝向池内）
    soup.quad(ix0, pool.floorY, iz0, 0, 0, d, 0, h, 0, 1, 0, 0, poolColor, step);
    soup.quad(ix1, pool.floorY, iz0, 0, 0, d, 0, h, 0, -1, 0, 0, poolColor, step);
    soup.quad(ix0, pool.floorY, iz0, w, 0, 0, 0, h, 0, 0, 0, 1, poolColor, step);
    soup.quad(ix0, pool.floorY, iz1, w, 0, 0, 0, h, 0, 0, 0, -1, poolColor, step);

    if (!isRecess) {
      const oh = pool.rimY - yTop;
      // 外壁（法线朝外）：墙面砖，不能用水池砖，否则池子从外面看是一整块水色
      soup.quad(b.x0, yTop, b.z0, 0, 0, b.z1 - b.z0, 0, oh, 0, -1, 0, 0, sideColor, step);
      soup.quad(b.x1, yTop, b.z0, 0, 0, b.z1 - b.z0, 0, oh, 0, 1, 0, 0, sideColor, step);
      soup.quad(b.x0, yTop, b.z0, b.x1 - b.x0, 0, 0, 0, oh, 0, 0, 0, -1, sideColor, step);
      soup.quad(b.x0, yTop, b.z1, b.x1 - b.x0, 0, 0, 0, oh, 0, 0, 0, 1, sideColor, step);
      // 池沿顶面：可走的池边，用板面砖
      soup.quad(b.x0, pool.rimY, b.z0, b.x1 - b.x0, 0, 0, 0, 0, wall, 0, 1, 0, slabColor, step);
      soup.quad(b.x0, pool.rimY, b.z1 - wall, b.x1 - b.x0, 0, 0, 0, 0, wall, 0, 1, 0, slabColor, step);
      soup.quad(b.x0, pool.rimY, iz0, wall, 0, 0, 0, 0, d, 0, 1, 0, slabColor, step);
      soup.quad(b.x1 - wall, pool.rimY, iz0, wall, 0, 0, 0, 0, d, 0, 1, 0, slabColor, step);
    }
  }

  return soup.build();
}

function buildRoofGeometry(spec: ModuleSpec, cfg: DreamConfig): THREE.BufferGeometry {
  const soup = new QuadSoup();
  const { cells, cell } = spec;
  const step = cfg.world.subdivision;
  const thickness = cfg.world.slabThickness;
  const yBottom = spec.roofY;
  const yTop = spec.roofTopY;

  const slabColor = relativeTint(cfg.palette.tileWhite, cfg.palette.tileWhite);
  const sideColor = relativeTint(cfg.palette.tileGrout, cfg.palette.tileWhite);
  const solid = (cx: number, cz: number): boolean => spec.roofMask[cellIndex(cx, cz, cells)] === 1;

  // 圆形天窗：格块在 roofMask 里是洞，这里补上框与圆筒壁（玻璃在 S6）
  for (const sky of spec.skylights) {
    if (!sky.round) continue;
    soup.matte = 1;
    addRing(soup, sky.bounds, sky.round, yBottom, -1, sideColor);
    soup.matte = 0;
    addRing(soup, sky.bounds, sky.round, yTop, 1, slabColor);
    addCylinder(soup, sky.round, yBottom, yTop, true, sideColor);
  }

  for (let cz = 0; cz < cells; cz++) {
    for (let cx = 0; cx < cells; cx++) {
      if (!solid(cx, cz)) continue;
      const x0 = cx * cell;
      const z0 = cz * cell;
      soup.quad(x0, yTop, z0, cell, 0, 0, 0, 0, cell, 0, 1, 0, slabColor, step);
      soup.matte = 1;
      soup.quad(x0, yBottom, z0, cell, 0, 0, 0, 0, cell, 0, -1, 0, sideColor, step);
      soup.matte = 0;
      if (cx > 0 && !solid(cx - 1, cz)) {
        soup.quad(x0, yBottom, z0, 0, 0, cell, 0, thickness, 0, -1, 0, 0, sideColor, step);
      }
      if (cx < cells - 1 && !solid(cx + 1, cz)) {
        soup.quad(x0 + cell, yBottom, z0, 0, 0, cell, 0, thickness, 0, 1, 0, 0, sideColor, step);
      }
      if (cz > 0 && !solid(cx, cz - 1)) {
        soup.quad(x0, yBottom, z0, cell, 0, 0, 0, thickness, 0, 0, 0, -1, sideColor, step);
      }
      if (cz < cells - 1 && !solid(cx, cz + 1)) {
        soup.quad(x0, yBottom, z0 + cell, cell, 0, 0, 0, thickness, 0, 0, 0, 1, sideColor, step);
      }
    }
  }

  return soup.build();
}

/** 盒子面位掩码。 */
const FACE_PX = 1;
const FACE_NX = 2;
const FACE_PY = 4;
const FACE_NY = 8;
const FACE_PZ = 16;
const FACE_NZ = 32;
const ALL_FACES = 63;

/** 轴对齐盒子（不细分）：绕序由目标法线自动翻转。 */
function addBox(
  soup: QuadSoup,
  x0: number, y0: number, z0: number,
  x1: number, y1: number, z1: number,
  color: RGB,
  faces: number = ALL_FACES,
): void {
  if (faces & FACE_PX) soup.quad4(x1, y0, z0, x1, y0, z1, x1, y1, z1, x1, y1, z0, 1, 0, 0, color);
  if (faces & FACE_NX) soup.quad4(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, -1, 0, 0, color);
  if (faces & FACE_PY) soup.quad4(x0, y1, z0, x1, y1, z0, x1, y1, z1, x0, y1, z1, 0, 1, 0, color);
  if (faces & FACE_NY) soup.quad4(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, 0, -1, 0, color);
  if (faces & FACE_PZ) soup.quad4(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, 0, 0, 1, color);
  if (faces & FACE_NZ) soup.quad4(x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, 0, 0, -1, color);
}

const STAIR_STEPS = 12;

/** 梯段：沿 +x 上升的 12 级踏步，占满 footprint。 */
function addStair(soup: QuadSoup, box: Box, color: RGB): void {
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  for (let i = 0; i < STAIR_STEPS; i++) {
    const x0 = box.x0 + (i / STAIR_STEPS) * w;
    const x1 = box.x0 + ((i + 1) / STAIR_STEPS) * w;
    const y0 = box.y0 + (i / STAIR_STEPS) * h;
    const y1 = box.y0 + ((i + 1) / STAIR_STEPS) * h;
    // 踏面
    soup.quad4(x0, y1, box.z0, x1, y1, box.z0, x1, y1, box.z1, x0, y1, box.z1, 0, 1, 0, color);
    // 踢面（朝 -x）
    soup.quad4(x0, y0, box.z0, x0, y0, box.z1, x0, y1, box.z1, x0, y1, box.z0, -1, 0, 0, color);
    // 两侧（梯形）
    soup.quad4(x0, box.y0, box.z0, x1, box.y0, box.z0, x1, y1, box.z0, x0, y1, box.z0, 0, 0, -1, color);
    soup.quad4(x0, box.y0, box.z1, x1, box.y0, box.z1, x1, y1, box.z1, x0, y1, box.z1, 0, 0, 1, color);
  }
}

/** 爬梯：贴 x0 一侧的两根立柱 + 横档。 */
function addLadder(soup: QuadSoup, box: Box, color: RGB): void {
  const depth = box.z1 - box.z0;
  const rail = 0.08;
  const zs = [box.z0 + depth * 0.12, box.z0 + depth * 0.88];
  for (const z of zs) {
    addBox(soup, box.x0, box.y0, z - rail / 2, box.x0 + rail, box.y1, z + rail / 2, color);
  }
  const rungs = Math.max(2, Math.round((box.y1 - box.y0) / 0.45));
  for (let i = 0; i < rungs; i++) {
    const y = box.y0 + ((i + 0.5) / rungs) * (box.y1 - box.y0);
    addBox(soup, box.x0 + 0.015, y - 0.02, zs[0]!, box.x0 + 0.065, y + 0.02, zs[1]!, color);
  }
}

/** 柱：四个侧面按 step 竖向细分 —— 柱身沿高度的烘焙梯度（每层灯不同）靠它。 */
function addColumn(soup: QuadSoup, column: ColumnSpec, color: RGB, step: number): void {
  const half = column.size / 2;
  const x0 = column.x - half;
  const x1 = column.x + half;
  const z0 = column.z - half;
  const z1 = column.z + half;
  const h = column.yTop - column.yBottom;
  soup.quad(x0, column.yBottom, z0, 0, 0, column.size, 0, h, 0, -1, 0, 0, color, step);
  soup.quad(x1, column.yBottom, z0, 0, 0, column.size, 0, h, 0, 1, 0, 0, color, step);
  soup.quad(x0, column.yBottom, z0, column.size, 0, 0, 0, h, 0, 0, 0, -1, color, step);
  soup.quad(x0, column.yBottom, z1, column.size, 0, 0, 0, h, 0, 0, 0, 1, color, step);
}

const ARC_STEPS = 6;

/**
 * 沿圆周切向摆放的方形柱（拱脚柱）。
 * 轴向包围盒在环上会随角度改变实际切向宽度（±45° 时宽 1.41 倍），
 * 拱脚就对不齐柱面、露出细缝，所以这里按切向/径向建真正的旋转方柱。
 */
function addTangentBox(
  soup: QuadSoup,
  cx: number,
  cz: number,
  angle: number,
  alongHalf: number,
  acrossHalf: number,
  y0: number,
  y1: number,
  color: RGB,
): void {
  const tx = -Math.sin(angle);
  const tz = Math.cos(angle);
  const nx = Math.cos(angle);
  const nz = Math.sin(angle);
  const at = (s: number, m: number): [number, number] => [cx + tx * s + nx * m, cz + tz * s + nz * m];
  const [ax, az] = at(-alongHalf, -acrossHalf);
  const [bx, bz] = at(alongHalf, -acrossHalf);
  const [ex, ez] = at(alongHalf, acrossHalf);
  const [fx, fz] = at(-alongHalf, acrossHalf);
  // 四个侧立面（法线朝外）
  soup.quad4(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y1, az, -nx, 0, -nz, color);
  soup.quad4(ex, y0, ez, fx, y0, fz, fx, y1, fz, ex, y1, ez, nx, 0, nz, color);
  soup.quad4(bx, y0, bz, ex, y0, ez, ex, y1, ez, bx, y1, bz, tx, 0, tz, color);
  soup.quad4(fx, y0, fz, ax, y0, az, ax, y1, az, fx, y1, fz, -tx, 0, -tz, color);
  // 柱顶（拱券起拱处就压在它上面）
  soup.quad4(ax, y1, az, bx, y1, bz, ex, y1, ez, fx, y1, fz, 0, 1, 0, color);
}

/**
 * 连拱：沿圆周排拱脚柱，柱间架半圆拱券，券顶压一道额枋（SPEC §2.3「连拱」）。
 *
 * 三个构件分开做，**拱肩是透空的**：
 *   - 拱脚柱：切向方柱，从楼板面直上到起拱线；
 *   - 拱券：真正的环带截面（拱腹半径 R、拱背 R+ringT、进深 thickness），
 *     两端切口正好压在柱顶上，所以它有厚度、也不浮空；
 *   - 额枋：券顶到上层板底的一道水平带，底面是可见的（从下往上看得到），
 *     顶面埋进楼板 6 cm，避免和板底共面闪烁、也避免留出一条缝。
 * 透空的意思：拱背与额枋之间那块 spandrel 不封，视线能穿过去，符合
 * 「连拱是通透的边缘构件，不围合空间」。
 */
function addArcade(soup: QuadSoup, arcade: ArcadeSpec, baseY: number, color: RGB): void {
  const { x, z, r, count, pier, thickness, springY, radius, topY } = arcade;
  const half = thickness / 2;
  // 拱背厚度：取净开间半径的 18%，夹在 0.45~0.8 m；再保证额枋至少有 0.35 m 高。
  const ringT = Math.max(0.28, Math.min(0.5, radius * 0.1));
  const crownY = springY + radius + ringT;
  const entTop = topY + 0.06; // 埋进上层楼板
  const hasFrieze = entTop - Math.min(crownY, entTop - 0.05) > 0.05;

  for (let i = 0; i < count; i++) {
    const a0 = (i / count) * Math.PI * 2;
    const a1 = ((i + 1) / count) * Math.PI * 2;
    const p0x = x + Math.cos(a0) * r;
    const p0z = z + Math.sin(a0) * r;
    const p1x = x + Math.cos(a1) * r;
    const p1z = z + Math.sin(a1) * r;
    // 拱脚柱：从楼板面到起拱线
    addTangentBox(soup, p0x, p0z, a0, pier / 2, pier / 2, baseY, springY, color);
    if (arcade.gaps.includes(i)) continue;

    const dx = p1x - p0x;
    const dz = p1z - p0z;
    const chord = Math.hypot(dx, dz);
    const ux = dx / chord;
    const uz = dz / chord;
    const mx = (p0x + p1x) / 2;
    const mz = (p0z + p1z) / 2;
    const nl = Math.hypot(mx - x, mz - z) || 1;
    const nx = (mx - x) / nl;
    const nz = (mz - z) / nl;
    const ox = nx * half;
    const oz = nz * half;
    // 拱腹半径：moduleSpec 已按净开间（chord − pier）算好，这里只防超长弦
    const R = Math.min(radius, chord / 2);
    const RO = R + ringT;

    // 拱券：一段一段的环带（前/后两个立面 + 拱腹 + 拱背 + 两端切口）
    for (let k = 0; k < ARC_STEPS; k++) {
      const t0 = Math.PI * (k / ARC_STEPS);
      const t1 = Math.PI * ((k + 1) / ARC_STEPS);
      const c0 = Math.cos(t0);
      const s0 = Math.sin(t0);
      const c1 = Math.cos(t1);
      const s1 = Math.sin(t1);
      // 拱心在 (mx, springY)，local s 轴沿弦
      const pm = (t: number): [number, number] => [-Math.cos(t) * R, Math.sin(t) * R];
      const po = (t: number): [number, number] => [-Math.cos(t) * RO, Math.sin(t) * RO];
      const [m0, h0] = pm(t0);
      const [m1, h1] = pm(t1);
      const [M0, H0] = po(t0);
      const [M1, H1] = po(t1);
      const y0 = springY + h0;
      const y1 = springY + h1;
      const Y0 = springY + H0;
      const Y1 = springY + H1;
      const gx = (u: number) => mx + ux * u;
      const gz = (u: number) => mz + uz * u;
      // 前立面（法线朝外）
      soup.quad4(gx(m0) + ox, y0, gz(m0) + oz, gx(m1) + ox, y1, gz(m1) + oz, gx(M1) + ox, Y1, gz(M1) + oz, gx(M0) + ox, Y0, gz(M0) + oz, nx, 0, nz, color);
      // 后立面
      soup.quad4(gx(m1) - ox, y1, gz(m1) - oz, gx(m0) - ox, y0, gz(m0) - oz, gx(M0) - ox, Y0, gz(M0) - oz, gx(M1) - ox, Y1, gz(M1) - oz, -nx, 0, -nz, color);
      // 拱腹（法线朝拱心）
      const tm = (t0 + t1) / 2;
      soup.quad4(gx(m0) - ox, y0, gz(m0) - oz, gx(m1) - ox, y1, gz(m1) - oz, gx(m1) + ox, y1, gz(m1) + oz, gx(m0) + ox, y0, gz(m0) + oz, ux * Math.cos(tm), -Math.sin(tm), uz * Math.cos(tm), color);
      // 拱背（法线朝外）
      soup.quad4(gx(M0) + ox, Y0, gz(M0) + oz, gx(M1) + ox, Y1, gz(M1) + oz, gx(M1) - ox, Y1, gz(M1) - oz, gx(M0) - ox, Y0, gz(M0) - oz, -ux * c0, s0, -uz * c0, color);
      // 两端切口（起拱处的水平断面，压在柱顶上）
      if (k === 0) {
        soup.quad4(gx(m0) - ox, y0, gz(m0) - oz, gx(M0) - ox, Y0, gz(M0) - oz, gx(M0) + ox, Y0, gz(M0) + oz, gx(m0) + ox, y0, gz(m0) + oz, 0, -1, 0, color);
      }
      if (k === ARC_STEPS - 1) {
        soup.quad4(gx(M1) - ox, Y1, gz(M1) - oz, gx(m1) - ox, y1, gz(m1) - oz, gx(m1) + ox, y1, gz(m1) + oz, gx(M1) + ox, Y1, gz(M1) + oz, 0, -1, 0, color);
      }
      void c1;
      void s1;
    }

    // 额枋：券顶到上层板底的水平带（底面可见，顶面埋进楼板）
    if (hasFrieze) {
      const yb = Math.min(crownY, entTop - 0.05);
      soup.quad4(p0x + ox, yb, p0z + oz, p1x + ox, yb, p1z + oz, p1x + ox, entTop, p1z + oz, p0x + ox, entTop, p0z + oz, nx, 0, nz, color);
      soup.quad4(p1x - ox, yb, p1z - oz, p0x - ox, yb, p0z - oz, p0x - ox, entTop, p0z - oz, p1x - ox, entTop, p1z - oz, -nx, 0, -nz, color);
      soup.quad4(p0x - ox, yb, p0z - oz, p1x - ox, yb, p1z - oz, p1x + ox, yb, p1z + oz, p0x + ox, yb, p0z + oz, 0, -1, 0, color);
      soup.quad4(p0x + ox, entTop, p0z + oz, p1x + ox, entTop, p1z + oz, p1x - ox, entTop, p1z - oz, p0x - ox, entTop, p0z - oz, 0, 1, 0, color);
    }
  }
}

function buildVerticalsGeometry(spec: ModuleSpec, cfg: DreamConfig): THREE.BufferGeometry {
  const soup = new QuadSoup();
  const step = cfg.world.subdivision;
  const columnColor = relativeTint(cfg.palette.tileWhite, cfg.palette.tileWhite);
  const stairColor = relativeTint(cfg.palette.tileWhite, cfg.palette.tileWhite);
  const ladderColor = relativeTint(cfg.palette.tileGrout, cfg.palette.tileWhite);

  for (const column of spec.columns) addColumn(soup, column, columnColor, step);
  for (const arcade of spec.arcades) {
    addArcade(soup, arcade, spec.layers[arcade.layer]!.baseY, columnColor);
  }
  for (const connector of spec.connectors) {
    if (connector.kind === 'stair') addStair(soup, connector.footprint, stairColor);
    else addLadder(soup, connector.footprint, ladderColor);
  }
  return soup.build();
}

/**
 * ModuleSpec → 几何批次。
 *
 * 结构层：楼板 / 板侧 / 池体（按层合并）、屋面、柱 + 梯段 + 爬梯（合并成一个竖向构件网格）。
 * 灯带、玻璃、水面、装饰与符号分别在 S5 / S6 接入。
 *
 * 平铺只平移，不复制几何：每类批次一个 InstancedMesh，实例 = tile 偏移。
 */
export function buildBatches(spec: ModuleSpec, cfg: DreamConfig): GeometryBatches {
  const layers: THREE.BufferGeometry[] = [];
  for (let index = 0; index < spec.layers.length; index++) {
    layers.push(buildLayerGeometry(spec, index, cfg));
  }
  const roof = buildRoofGeometry(spec, cfg);
  const verticals = buildVerticalsGeometry(spec, cfg);

  return {
    layers,
    roof,
    verticals,
    triangles: {
      layers: layers.map(triangleCount),
      roof: triangleCount(roof),
      verticals: triangleCount(verticals),
    },
  };
}
