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

/** 方形格块减圆的框：盖住格块四角，让开口看起来是圆的。 */
function addRing(
  soup: QuadSoup,
  square: PlanRect,
  circle: RoundSpec,
  y: number,
  normalY: number,
  color: RGB,
): void {
  const n = segments(circle.r);
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2;
    const a1 = ((i + 1) / n) * Math.PI * 2;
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
): void {
  const circle = pool.round;
  if (!circle) return;
  const isRecess = pool.floorY < baseY;

  if (isRecess) {
    // 下沉圆池：格块四角用框盖住（框是楼板面，用板色），圆筒壁向下，圆底
    addRing(soup, pool.bounds, circle, baseY, 1, deckColor);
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

  // 跨中庭连桥：顶面比楼板低 2 mm，避免与楼板重叠处 z-fighting
  for (const bridge of spec.bridges) {
    if (bridge.layer !== index) continue;
    const b = bridge.box;
    const w = b.x1 - b.x0;
    const d = b.z1 - b.z0;
    soup.quad(b.x0, b.y1 - 0.002, b.z0, w, 0, 0, 0, 0, d, 0, 1, 0, slabColor, step);
    soup.matte = 1;
    soup.quad(b.x0, b.y0, b.z0, w, 0, 0, 0, 0, d, 0, -1, 0, sideColor, step);
    soup.matte = 0;
    soup.quad(b.x0, b.y0, b.z0, w, 0, 0, 0, thickness, 0, 0, 0, -1, sideColor, step);
    soup.quad(b.x0, b.y0, b.z1, w, 0, 0, 0, thickness, 0, 0, 0, 1, sideColor, step);
    soup.quad(b.x0, b.y0, b.z0, 0, 0, d, 0, thickness, 0, -1, 0, 0, sideColor, step);
    soup.quad(b.x1, b.y0, b.z0, 0, 0, d, 0, thickness, 0, 1, 0, 0, sideColor, step);
  }

  for (const pool of pools) {
    if (pool.round) {
      addRoundPool(soup, pool, yTop, poolColor, slabColor, sideColor);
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

const ARC_STEPS = 8;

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

/** 连拱：沿圆周排拱脚柱，柱间架半圆拱券（拱腹到额枋顶的竖向条带 + 拱腹曲面 + 额枋顶）。 */
function addArcade(soup: QuadSoup, arcade: ArcadeSpec, baseY: number, color: RGB): void {
  const { x, z, r, count, pier, thickness, springY, radius, topY } = arcade;
  const half = thickness / 2;
  for (let i = 0; i < count; i++) {
    const a0 = (i / count) * Math.PI * 2;
    const a1 = ((i + 1) / count) * Math.PI * 2;
    const p0x = x + Math.cos(a0) * r;
    const p0z = z + Math.sin(a0) * r;
    const p1x = x + Math.cos(a1) * r;
    const p1z = z + Math.sin(a1) * r;
    // 拱脚柱：切向方柱，侧面 + 柱顶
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
    // 拱券半径 = 净开间的一半（moduleSpec 里已按 chord − pier 算好），
    // 拱脚正好落在两侧柱面上；这里只需要防止偶发的超长弦。
    const R = Math.min(radius, chord / 2);

    for (let k = 0; k < ARC_STEPS; k++) {
      const t0 = Math.PI * (k / ARC_STEPS);
      const t1 = Math.PI * ((k + 1) / ARC_STEPS);
      const s0 = -Math.cos(t0) * R;
      const y0 = springY + Math.sin(t0) * R;
      const s1 = -Math.cos(t1) * R;
      const y1 = springY + Math.sin(t1) * R;
      const ax = mx + ux * s0;
      const az = mz + uz * s0;
      const bx = mx + ux * s1;
      const bz = mz + uz * s1;
      // 外侧 / 内侧：从拱腹到额枋顶
      soup.quad4(ax + ox, y0, az + oz, bx + ox, y1, bz + oz, bx + ox, topY, bz + oz, ax + ox, topY, az + oz, nx, 0, nz, color);
      soup.quad4(ax - ox, y0, az - oz, bx - ox, y1, bz - oz, bx - ox, topY, bz - oz, ax - ox, topY, az - oz, -nx, 0, -nz, color);
      // 拱腹（法线指向拱心）
      const tm = (t0 + t1) / 2;
      soup.quad4(
        ax - ox, y0, az - oz,
        bx - ox, y1, bz - oz,
        bx + ox, y1, bz + oz,
        ax + ox, y0, az + oz,
        ux * Math.cos(tm), -Math.sin(tm), uz * Math.cos(tm),
        color,
      );
    }
    // 额枋顶面
    soup.quad4(
      p0x + ox, topY, p0z + oz,
      p1x + ox, topY, p1z + oz,
      p1x - ox, topY, p1z - oz,
      p0x - ox, topY, p0z - oz,
      0, 1, 0,
      color,
    );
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
