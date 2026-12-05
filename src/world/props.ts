import * as THREE from 'three';
import { dreamConfig, type DreamConfig } from '../core/dreamConfig';
import { bakeLight, packBake } from './lightBake';
import { applyLightmapPatch, type StructureMaterials } from './materials';
import type { AnchorSpec, ModuleSpec } from './moduleSpec';
import type { TileRef } from './water';

/**
 * props.ts —— 装饰与符号（SPEC §1.6）：盆栽 / 泳圈 / 橡皮鸭 / 浮床 / 办公椅 / EXIT / 挂钟 / 断栏杆 / CRT。
 *
 * 全部挂在 `ModuleSpec` 的具名锚点上（可枚举、可测试），禁止随机撒在任意浮点位置。
 * 全部装饰合并成**一个**模块空间网格（1 次 draw call，实例 = tile 偏移），
 * 材质复用结构层的双通道烘焙注入（`applyLightmapPatch`），所以关灯 / 入夜时装饰跟着变暗。
 * 泳圈与鸭子的起伏与自转在顶点着色器里做（`aPropCenter` + `aBob`），不逐帧改 CPU 数据。
 *
 * 装饰不进镜像层（SPEC §2.6：反射相机只渲染结构层）。
 */

const MAX_TILES = 9;

type RGB = readonly [number, number, number];

export interface PropsOptions {
  scene: THREE.Scene;
  spec: ModuleSpec;
  cfg?: DreamConfig;
  /** 结构材质：共享双通道增益 uniform（关灯 / 入夜时装饰跟着变）。 */
  materials: StructureMaterials;
}

export interface Props {
  update(tiles: readonly TileRef[], time: number): void;
  /** 每类锚点的数量（验收断言：同符号每 tile ≤ 2 次）。 */
  readonly counts: Record<string, number>;
  readonly triangles: number;
  dispose(): void;
}

/** 顶点色 = 目标色 / 材质基色（材质 color 固定为 tileWhite，与 builders 同口径）。 */
function tint(target: string, base: string): RGB {
  const t = new THREE.Color(target);
  const b = new THREE.Color(base);
  return [t.r / b.r, t.g / b.g, t.b / b.b];
}

/** 装饰几何的汤：位置 / 法线 / 顶点色 / 道具中心 / 起伏参数，绕序按顶点法线自动翻转。 */
class PropSoup {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];
  private readonly centers: number[] = [];
  private readonly bobs: number[] = [];
  private readonly indices: number[] = [];

  center: [number, number, number] = [0, 0, 0];
  bob: [number, number] = [0, 0];

  private vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, color: RGB): number {
    const index = this.positions.length / 3;
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.colors.push(color[0], color[1], color[2]);
    this.centers.push(this.center[0], this.center[1], this.center[2]);
    this.bobs.push(this.bob[0], this.bob[1]);
    return index;
  }

  /** 三角形：按三个顶点的平均法线自动决定绕序。 */
  private tri(a: number, b: number, c: number): void {
    const p = this.positions;
    const n = this.normals;
    const ux = p[b * 3]! - p[a * 3]!;
    const uy = p[b * 3 + 1]! - p[a * 3 + 1]!;
    const uz = p[b * 3 + 2]! - p[a * 3 + 2]!;
    const vx = p[c * 3]! - p[a * 3]!;
    const vy = p[c * 3 + 1]! - p[a * 3 + 1]!;
    const vz = p[c * 3 + 2]! - p[a * 3 + 2]!;
    const gx = uy * vz - uz * vy;
    const gy = uz * vx - ux * vz;
    const gz = ux * vy - uy * vx;
    const nx = n[a * 3]! + n[b * 3]! + n[c * 3]!;
    const ny = n[a * 3 + 1]! + n[b * 3 + 1]! + n[c * 3 + 1]!;
    const nz = n[a * 3 + 2]! + n[b * 3 + 2]! + n[c * 3 + 2]!;
    if (gx * nx + gy * ny + gz * nz < 0) this.indices.push(a, c, b);
    else this.indices.push(a, b, c);
  }

  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: RGB): void {
    const face = (
      ax: number, ay: number, az: number,
      bx: number, by: number, bz: number,
      cx: number, cy: number, cz: number,
      dx: number, dy: number, dz: number,
      nx: number, ny: number, nz: number,
    ): void => {
      const a = this.vertex(ax, ay, az, nx, ny, nz, color);
      const b = this.vertex(bx, by, bz, nx, ny, nz, color);
      const c = this.vertex(cx, cy, cz, nx, ny, nz, color);
      const d = this.vertex(dx, dy, dz, nx, ny, nz, color);
      this.tri(a, b, c);
      this.tri(a, c, d);
    };
    face(x1, y0, z0, x1, y0, z1, x1, y1, z1, x1, y1, z0, 1, 0, 0);
    face(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, -1, 0, 0);
    face(x0, y1, z0, x1, y1, z0, x1, y1, z1, x0, y1, z1, 0, 1, 0);
    face(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, 0, -1, 0);
    face(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, 0, 0, 1);
    face(x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, 0, 0, -1);
  }

  /** 竖直轴的圆台（r0 在下、r1 在上），可带上下盖。 */
  cylinder(
    cx: number, cz: number, r0: number, r1: number, y0: number, y1: number,
    seg: number, capTop: boolean, capBottom: boolean, color: RGB,
  ): void {
    const slope = (r0 - r1) / Math.max(1e-6, y1 - y0);
    const ring: number[] = [];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const nx = Math.cos(a);
      const nz = Math.sin(a);
      const len = Math.hypot(1, slope);
      ring.push(
        this.vertex(cx + nx * r0, y0, cz + nz * r0, nx / len, slope / len, nz / len, color),
        this.vertex(cx + nx * r1, y1, cz + nz * r1, nx / len, slope / len, nz / len, color),
      );
    }
    for (let i = 0; i < seg; i++) {
      const a = ring[i * 2]!;
      const b = ring[i * 2 + 1]!;
      const c = ring[i * 2 + 3]!;
      const d = ring[i * 2 + 2]!;
      this.tri(a, b, c);
      this.tri(a, c, d);
    }
    const cap = (y: number, r: number, ny: number): void => {
      if (r <= 0) return;
      const centre = this.vertex(cx, y, cz, 0, ny, 0, color);
      const rim: number[] = [];
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2;
        rim.push(this.vertex(cx + Math.cos(a) * r, y, cz + Math.sin(a) * r, 0, ny, 0, color));
      }
      for (let i = 0; i < seg; i++) this.tri(centre, rim[i]!, rim[i + 1]!);
    };
    if (capTop) cap(y1, r1, 1);
    if (capBottom) cap(y0, r0, -1);
  }

  /** 椭球。 */
  sphere(
    cx: number, cy: number, cz: number, rx: number, ry: number, rz: number,
    seg: number, rings: number, color: RGB,
  ): void {
    const grid: number[] = [];
    for (let j = 0; j <= rings; j++) {
      const v = (j / rings) * Math.PI;
      const sinV = Math.sin(v);
      const cosV = Math.cos(v);
      for (let i = 0; i <= seg; i++) {
        const u = (i / seg) * Math.PI * 2;
        const nx = Math.cos(u) * sinV;
        const ny = cosV;
        const nz = Math.sin(u) * sinV;
        const len = Math.hypot(nx / rx, ny / ry, nz / rz) || 1;
        grid.push(
          this.vertex(cx + nx * rx, cy + ny * ry, cz + nz * rz, nx / rx / len, ny / ry / len, nz / rz / len, color),
        );
      }
    }
    const row = seg + 1;
    for (let j = 0; j < rings; j++) {
      for (let i = 0; i < seg; i++) {
        const a = grid[j * row + i]!;
        const b = grid[j * row + i + 1]!;
        const c = grid[(j + 1) * row + i + 1]!;
        const d = grid[(j + 1) * row + i]!;
        this.tri(a, b, c);
        this.tri(a, c, d);
      }
    }
  }

  /** 平放的圆环（轴 = Y）：泳圈。 */
  torus(cx: number, cy: number, cz: number, R: number, r: number, seg: number, tube: number, color: RGB): void {
    const grid: number[] = [];
    for (let j = 0; j <= tube; j++) {
      const v = (j / tube) * Math.PI * 2;
      for (let i = 0; i <= seg; i++) {
        const u = (i / seg) * Math.PI * 2;
        const nx = Math.cos(u) * Math.cos(v);
        const ny = Math.sin(v);
        const nz = Math.sin(u) * Math.cos(v);
        grid.push(
          this.vertex(
            cx + Math.cos(u) * (R + r * Math.cos(v)),
            cy + r * Math.sin(v),
            cz + Math.sin(u) * (R + r * Math.cos(v)),
            nx, ny, nz, color,
          ),
        );
      }
    }
    const row = seg + 1;
    for (let j = 0; j < tube; j++) {
      for (let i = 0; i < seg; i++) {
        const a = grid[j * row + i]!;
        const b = grid[j * row + i + 1]!;
        const c = grid[(j + 1) * row + i + 1]!;
        const d = grid[(j + 1) * row + i]!;
        this.tri(a, b, c);
        this.tri(a, c, d);
      }
    }
  }

  /**
   * 叶片：一条从根部到叶尖的锥形带（根宽 w0、尖宽 w1）。
   * 材质是 DoubleSide，所以单面就够（背面自动翻转法线）。
   */
  blade(
    bx: number, by: number, bz: number,
    tx: number, ty: number, tz: number,
    sx: number, sy: number, sz: number,
    w0: number, w1: number,
    nx: number, ny: number, nz: number,
    color: RGB,
  ): void {
    const a = this.vertex(bx - sx * w0, by - sy * w0, bz - sz * w0, nx, ny, nz, color);
    const b = this.vertex(bx + sx * w0, by + sy * w0, bz + sz * w0, nx, ny, nz, color);
    const c = this.vertex(tx + sx * w1, ty + sy * w1, tz + sz * w1, nx, ny, nz, color);
    const d = this.vertex(tx - sx * w1, ty - sy * w1, tz - sz * w1, nx, ny, nz, color);
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  /**
   * 单三角小叶：根部宽 w0、尖端收成一点（比 blade 省一半三角形）。
   */
  leaf(
    bx: number, by: number, bz: number,
    tx: number, ty: number, tz: number,
    sx: number, sy: number, sz: number,
    w0: number,
    nx: number, ny: number, nz: number,
    color: RGB,
  ): void {
    const a = this.vertex(bx - sx * w0, by - sy * w0, bz - sz * w0, nx, ny, nz, color);
    const b = this.vertex(bx + sx * w0, by + sy * w0, bz + sz * w0, nx, ny, nz, color);
    const c = this.vertex(tx, ty, tz, nx, ny, nz, color);
    this.tri(a, b, c);
  }
  /**
   * 对折叶片：沿中脉分成左右两半，两半各自向外翻 fold（法线与边缘都翻），
   * 所以同一片叶子上能看出中脉的明暗折线，而不是一整片同一种灰。
   */
  foldedLeaf(
    bx: number, by: number, bz: number,
    mx: number, my: number, mz: number,
    tx: number, ty: number, tz: number,
    sx: number, sy: number, sz: number,
    wBase: number, wMid: number, fold: number,
    color: RGB,
  ): void {
    for (const s of [-1, 1]) {
      let nx = s * sx * fold;
      let ny = 1;
      let nz = s * sz * fold;
      const nl = Math.hypot(nx, ny, nz);
      nx /= nl;
      ny /= nl;
      nz /= nl;
      const drop = fold * wMid * 0.6;
      const b0 = this.vertex(bx, by, bz, nx, ny, nz, color);
      const b1 = this.vertex(
        bx + s * sx * wBase, by + s * sy * wBase - drop * 0.4, bz + s * sz * wBase, nx, ny, nz, color,
      );
      const m0 = this.vertex(mx, my, mz, nx, ny, nz, color);
      const m1 = this.vertex(
        mx + s * sx * wMid, my + s * sy * wMid - drop, mz + s * sz * wMid, nx, ny, nz, color,
      );
      const t0 = this.vertex(tx, ty, tz, nx, ny, nz, color);
      this.tri(b0, b1, m1);
      this.tri(b0, m1, m0);
      this.tri(m0, m1, t0);
    }
  }

  /**
   * 沿折线扫掠的圆管（每个点一个半径）：茎干 / 叶柄。
   * 标架用整条折线的弦向选参考轴，逐点重建，接缝处不会扭曲。
   */
  tube(
    points: readonly (readonly [number, number, number])[],
    radii: readonly number[],
    seg: number,
    color: RGB,
  ): void {
    const first = points[0]!;
    const last = points[points.length - 1]!;
    let cx = last[0] - first[0];
    let cy = last[1] - first[1];
    let cz = last[2] - first[2];
    const cl = Math.hypot(cx, cy, cz) || 1;
    cx /= cl;
    cy /= cl;
    cz /= cl;
    // 参考轴：弦向接近竖直时改用 x 轴，避免叉积退化
    const rx = Math.abs(cy) > 0.9 ? 1 : 0;
    const ry = Math.abs(cy) > 0.9 ? 0 : 1;
    const rings: number[][] = [];
    for (let i = 0; i < points.length; i++) {
      const p = points[i]!;
      const a = points[Math.max(0, i - 1)]!;
      const b = points[Math.min(points.length - 1, i + 1)]!;
      let tx = b[0] - a[0];
      let ty = b[1] - a[1];
      let tz = b[2] - a[2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl;
      ty /= tl;
      tz /= tl;
      let ux = -tz * ry;
      let uy = tz * rx;
      let uz = tx * ry - ty * rx;
      const ul = Math.hypot(ux, uy, uz) || 1;
      ux /= ul;
      uy /= ul;
      uz /= ul;
      const vx = ty * uz - tz * uy;
      const vy = tz * ux - tx * uz;
      const vz = tx * uy - ty * ux;
      const radius = radii[i]!;
      const ring: number[] = [];
      for (let k = 0; k <= seg; k++) {
        const ang = (k / seg) * Math.PI * 2;
        const c = Math.cos(ang);
        const s = Math.sin(ang);
        const nx = ux * c + vx * s;
        const ny = uy * c + vy * s;
        const nz = uz * c + vz * s;
        ring.push(this.vertex(p[0] + nx * radius, p[1] + ny * radius, p[2] + nz * radius, nx, ny, nz, color));
      }
      rings.push(ring);
    }
    for (let i = 0; i < rings.length - 1; i++) {
      const r0 = rings[i]!;
      const r1 = rings[i + 1]!;
      for (let k = 0; k < seg; k++) {
        this.tri(r0[k]!, r1[k]!, r1[k + 1]!);
        this.tri(r0[k]!, r1[k + 1]!, r0[k + 1]!);
      }
    }
  }
  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute('aPropCenter', new THREE.Float32BufferAttribute(this.centers, 3));
    geometry.setAttribute('aBob', new THREE.Float32BufferAttribute(this.bobs, 2));
    // 装饰是哑面：不画瓷砖格（与板底同一开关）
    geometry.setAttribute('aMatte', new THREE.Float32BufferAttribute(new Float32Array(this.positions.length / 3).fill(1), 1));
    geometry.setIndex(this.indices);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/** 确定性 hash → 0..1（禁止 Math.random）。 */
function hash01(a: number, b: number): number {
  let h = (a * 374761393 + b * 668265263) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const BOB_PARS = [
  'attribute vec3 aPropCenter;',
  'attribute vec2 aBob;',
  'uniform float uTime;',
].join('\n');

/** 泳圈 / 鸭子的极慢起伏与自转（SPEC §1.6）。aBob.x = 起伏幅度（m），aBob.y = 相位。 */
const BOB_VERTEX = [
  '{',
  '	float rfAngle = sin( uTime * 0.11 + aBob.y ) * 0.6;',
  '	float rfC = cos( rfAngle );',
  '	float rfS = sin( rfAngle );',
  '	vec3 rfRel = transformed - aPropCenter;',
  '	transformed = aPropCenter + vec3(',
  '		rfRel.x * rfC - rfRel.z * rfS,',
  '		rfRel.y + sin( uTime * 0.55 + aBob.y ) * aBob.x,',
  '		rfRel.x * rfS + rfRel.z * rfC',
  '	);',
  '}',
].join('\n');

/** CRT 屏幕的雪花噪点：确定性 hash 噪声，每隔几帧换一次。 */
function createStaticTexture(size: number): { texture: THREE.DataTexture; refill(frame: number): void } {
  const data = new Uint8Array(size * size * 4);
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  const refill = (frame: number): void => {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const v = Math.round((0.25 + 0.75 * hash01(x + frame * 131, y + frame * 71)) * 255);
        const o = (y * size + x) * 4;
        data[o] = v;
        data[o + 1] = v;
        data[o + 2] = Math.min(255, v + 12);
        data[o + 3] = 255;
      }
    }
    texture.needsUpdate = true;
  };
  refill(0);
  return { texture, refill };
}

/**
 * 盆：12 边锥形盆身 + 带顶盖的盆沿 + 略高于盆沿的土面。
 */
function addPot(soup: PropSoup, x: number, y: number, z: number, pot: RGB, soil: RGB): void {
  soup.cylinder(x, z, 0.2, 0.29, y, y + 0.4, 12, false, false, pot);
  soup.cylinder(x, z, 0.31, 0.32, y + 0.36, y + 0.45, 12, true, false, pot);
  soup.cylinder(x, z, 0.27, 0.27, y + 0.45, y + 0.456, 12, true, false, soil);
}

/**
 * 一枝棕榈羽状叶：叶轴从 (ox,oy,oz) 沿 yaw 方向、仰角 pitch 出发并逐渐下垂，
 * 两侧各排一列窄长小叶（中段最长、向两端收短，长度带确定性抖动）。
 * 小叶是单三角，但法线沿各自方向外翻，所以相邻小叶受光不同、不会糊成一片。
 * 全部程序化，没有外部模型。
 */
function addFrond(
  soup: PropSoup,
  ox: number, oy: number, oz: number,
  yaw: number, pitch: number, length: number, droop: number,
  pairs: number,
  leaf: RGB, rachis: RGB, seed: number,
): void {
  const dirX = Math.cos(yaw);
  const dirZ = Math.sin(yaw);
  const step = length / pairs;
  let px = ox;
  let py = oy;
  let pz = oz;
  for (let i = 0; i < pairs; i++) {
    const t0 = i / pairs;
    const e0 = pitch - droop * t0;
    const nx = px + dirX * Math.cos(e0) * step;
    const ny = py + Math.sin(e0) * step;
    const nz = pz + dirZ * Math.cos(e0) * step;
    // 叶轴：向叶尖收细
    const w = 0.02 - 0.008 * t0;
    soup.blade(px, py, pz, nx, ny, nz, -dirZ, 0, dirX, w, w * 0.6, 0, 1, 0, rachis);
    // 小叶：两侧各一片
    const mid = (i + 0.5) / pairs;
    const jitter = 0.84 + hash01(seed, 120 + i) * 0.32;
    const leafLen = (0.2 + 0.38 * Math.sin(Math.PI * Math.min(1, mid * 1.08))) * (length / 1.3) * jitter;
    const half = 0.012 + leafLen * 0.034;
    for (const side of [-1, 1]) {
      const lx = -dirZ * side * 0.8 + dirX * 0.45;
      const lz = dirX * side * 0.8 + dirZ * 0.45;
      const ly = -0.22 - 0.42 * mid;
      const len = Math.hypot(lx, ly, lz);
      const ux = lx / len;
      const uy = ly / len;
      const uz = lz / len;
      // 法线：朝上再沿小叶方向外翻
      let nxn = ux * 0.55;
      let nyn = 1 + uy * 0.55;
      let nzn = uz * 0.55;
      const nl = Math.hypot(nxn, nyn, nzn);
      nxn /= nl;
      nyn /= nl;
      nzn /= nl;
      soup.leaf(
        nx, ny, nz,
        nx + ux * leafLen, ny + uy * leafLen, nz + uz * leafLen,
        dirX, 0, dirZ,
        half,
        nxn, nyn, nzn,
        leaf,
      );
    }
    px = nx;
    py = ny;
    pz = nz;
  }
  // 叶尖收尾的一片
  soup.leaf(px, py, pz, px + dirX * 0.24, py - 0.1, pz + dirZ * 0.24, -dirZ, 0, dirX, 0.03, 0, 1, 0, leaf);
}
/**
 * 丛生棕榈：3 根弧形茎（沿二次曲线外倾的连续圆管，茎顶略膨大），每根茎顶 3 枝羽状叶。
 */
function addPalm(
  soup: PropSoup, x: number, y: number, z: number, id: number,
  pot: RGB, soil: RGB, trunk: RGB, leaf: RGB, rachis: RGB,
): void {
  addPot(soup, x, y, z, pot, soil);
  const stems = 3;
  for (let s = 0; s < stems; s++) {
    const yaw = (s / stems) * Math.PI * 2 + hash01(id, 10 + s) * 1.1;
    const lean = 0.12 + hash01(id, 20 + s) * 0.2;
    const h = 1.0 + hash01(id, 30 + s) * 0.9;
    const y0 = y + 0.45;
    const points: [number, number, number][] = [];
    const radii: number[] = [];
    const RINGS = 3;
    for (let i = 0; i <= RINGS; i++) {
      const t = i / RINGS;
      const out = 0.05 + lean * h * t * t;
      points.push([x + Math.cos(yaw) * out, y0 + h * t, z + Math.sin(yaw) * out]);
      // 茎顶一圈略粗：叶基膨大，把叶轴起点包住
      radii.push(i === RINGS ? 0.036 : 0.05 - 0.022 * t);
    }
    soup.tube(points, radii, 5, trunk);
    const top = points[RINGS]!;
    for (let f = 0; f < 3; f++) {
      const fyaw = yaw + (f - 1) * 1.45 + (hash01(id, 40 + s * 7 + f) - 0.5) * 0.7;
      const pitch = 0.35 + hash01(id, 50 + s * 7 + f) * 0.6;
      const length = 1.15 + hash01(id, 60 + s * 7 + f) * 0.55;
      const droop = 1.0 + hash01(id, 70 + s * 7 + f) * 0.6;
      addFrond(soup, top[0], top[1] + 0.02, top[2], fyaw, pitch, length, droop, 12, leaf, rachis, id * 31 + s * 7 + f);
    }
  }
}

/**
 * 阔叶盆栽：9 片卵形大叶，叶柄先外展再上扬、叶片下垂并沿中脉对折。
 */
function addBroadleaf(
  soup: PropSoup, x: number, y: number, z: number, id: number,
  pot: RGB, soil: RGB, stem: RGB, leaf: RGB,
): void {
  addPot(soup, x, y, z, pot, soil);
  const leaves = 9;
  const y0 = y + 0.45;
  for (let i = 0; i < leaves; i++) {
    const yaw = (i / leaves) * Math.PI * 2 + hash01(id, 80 + i) * 0.5;
    const h = 0.5 + hash01(id, 90 + i) * 0.75;
    const out = 0.18 + hash01(id, 100 + i) * 0.3;
    const sideX = -Math.sin(yaw);
    const sideZ = Math.cos(yaw);
    const sx = x + Math.cos(yaw) * 0.06;
    const sz = z + Math.sin(yaw) * 0.06;
    const mx = x + Math.cos(yaw) * out * 0.45;
    const mz = z + Math.sin(yaw) * out * 0.45;
    const my = y0 + h * 0.6;
    const bx = x + Math.cos(yaw) * out;
    const bz = z + Math.sin(yaw) * out;
    const by = y0 + h;
    soup.blade(sx, y0, sz, mx, my, mz, sideX, 0, sideZ, 0.014, 0.012, 0, 1, 0, stem);
    soup.blade(mx, my, mz, bx, by, bz, sideX, 0, sideZ, 0.012, 0.012, 0, 1, 0, stem);
    const len = 0.42 + hash01(id, 110 + i) * 0.22;
    const w = len * 0.34;
    const cx = bx + Math.cos(yaw) * len * 0.4;
    const cz = bz + Math.sin(yaw) * len * 0.4;
    const cy = by - len * 0.1;
    const tx = bx + Math.cos(yaw) * len * 0.85;
    const tz = bz + Math.sin(yaw) * len * 0.85;
    const ty = by - len * 0.42;
    soup.foldedLeaf(bx, by, bz, cx, cy, cz, tx, ty, tz, sideX, 0, sideZ, 0.02, w, 0.5, leaf);
  }
}
export function createProps(options: PropsOptions): Props {
  const cfg = options.cfg ?? dreamConfig;
  const { scene, spec, materials } = options;
  const period = spec.period;
  const base = cfg.palette.tileWhite;
  const white = tint(cfg.palette.tileWhite, base);
  const grout = tint(cfg.palette.tileGrout, base);
  const green = tint(cfg.palette.plantGreen, base);
  const coral = tint(cfg.palette.ringCoral, base);
  const yellow = tint(cfg.palette.duckYellow, base);
  const lavender = tint(cfg.palette.lavender, base);
  const rose = tint(cfg.palette.roseWash, base);
  const violet = tint(cfg.palette.deepViolet, base);

  const soup = new PropSoup();
  const counts: Record<string, number> = {};
  const screens: { x: number; y: number; z: number }[] = [];

  const place = (anchor: AnchorSpec, bob: [number, number]): void => {
    soup.center = [anchor.x, anchor.y, anchor.z];
    soup.bob = bob;
    counts[anchor.kind] = (counts[anchor.kind] ?? 0) + 1;
  };

  for (const anchor of spec.anchors) {
    const x = anchor.x;
    const y = anchor.y;
    const z = anchor.z;

    switch (anchor.kind) {
      case 'plant':
        place(anchor, [0, 0]);
        // 约六成是丛生棕榈，其余是阔叶盆栽；叶色按 id 做轻微抖动
        const shade = 0.86 + hash01(anchor.id, 9) * 0.26;
        const leaf: RGB = [green[0] * shade, green[1] * shade, green[2] * shade];
        // 茎干 / 叶轴 / 土面都由叶绿与砖缝色调配，不新增色板项
        const trunk: RGB = [green[0] * 0.5 + grout[0] * 0.25, green[1] * 0.5 + grout[1] * 0.25, green[2] * 0.5 + grout[2] * 0.25];
        const rachis: RGB = [green[0] * 0.8, green[1] * 0.8, green[2] * 0.8];
        const soil: RGB = [grout[0] * 0.5, grout[1] * 0.5, grout[2] * 0.5];
        if (hash01(anchor.id, 5) < 0.6) addPalm(soup, x, y, z, anchor.id, grout, soil, trunk, leaf, rachis);
        else addBroadleaf(soup, x, y, z, anchor.id, grout, soil, rachis, leaf);
        break;

      case 'ring':
        place(anchor, [0.05, hash01(anchor.id, 7) * 6.283]);
        soup.torus(x, y + 0.05, z, 0.45, 0.13, 12, 5, coral);
        break;

      case 'duck':
        place(anchor, [0.04, hash01(anchor.id, 11) * 6.283]);
        soup.sphere(x, y + 0.12, z, 0.3, 0.2, 0.22, 7, 4, yellow);
        soup.sphere(x + 0.2, y + 0.3, z, 0.13, 0.13, 0.13, 6, 4, yellow);
        soup.box(x + 0.3, y + 0.26, z - 0.04, x + 0.4, y + 0.31, z + 0.04, coral);
        break;

      case 'float':
        place(anchor, [0, 0]);
        soup.box(x - 0.95, y, z - 0.45, x + 0.95, y + 0.32, z + 0.45, white);
        soup.box(x - 0.95, y + 0.32, z - 0.45, x + 0.95, y + 0.36, z + 0.45, rose);
        break;

      case 'chair':
        place(anchor, [0, 0]);
        soup.cylinder(x, z, 0.3, 0.3, y, y + 0.06, 10, true, false, grout);
        soup.cylinder(x, z, 0.04, 0.04, y + 0.06, y + 0.48, 6, false, false, grout);
        soup.box(x - 0.25, y + 0.48, z - 0.25, x + 0.25, y + 0.56, z + 0.25, lavender);
        soup.box(x - 0.25, y + 0.56, z - 0.25, x + 0.25, y + 1.05, z - 0.19, lavender);
        break;

      case 'exit':
        place(anchor, [0, 0]);
        soup.box(x - 0.5, y - 0.18, z - 0.04, x + 0.5, y + 0.18, z + 0.04, lavender);
        soup.box(x - 0.3, y - 0.06, z - 0.06, x + 0.1, y + 0.06, z + 0.06, violet);
        soup.box(x - 0.4, y + 0.18, z - 0.02, x - 0.36, y + 0.6, z + 0.02, grout);
        soup.box(x + 0.36, y + 0.18, z - 0.02, x + 0.4, y + 0.6, z + 0.02, grout);
        break;

      case 'clock':
        place(anchor, [0, 0]);
        soup.cylinder(x, z, 0.3, 0.3, y, y + 0.05, 12, true, false, grout);
        soup.cylinder(x, z, 0.03, 0.03, y + 0.05, y + 2.2, 6, false, false, grout);
        soup.box(x - 0.34, y + 1.9, z - 0.04, x + 0.34, y + 2.58, z + 0.04, lavender);
        soup.box(x - 0.3, y + 1.94, z - 0.06, x + 0.3, y + 2.54, z + 0.06, white);
        soup.box(x - 0.02, y + 2.24, z - 0.08, x + 0.02, y + 2.5, z + 0.08, violet);
        soup.box(x - 0.02, y + 2.22, z - 0.08, x + 0.2, y + 2.26, z + 0.08, violet);
        break;

      case 'rail':
        place(anchor, [0, 0]);
        for (const dx of [-0.9, 0, 0.9]) {
          soup.box(x + dx - 0.03, y, z - 0.03, x + dx + 0.03, y + 1.05, z + 0.03, grout);
        }
        soup.box(x - 0.9, y + 0.95, z - 0.02, x + 0.9, y + 1.0, z + 0.02, grout);
        // 断掉的那一道：只到一半
        soup.box(x - 0.9, y + 0.5, z - 0.02, x - 0.1, y + 0.55, z + 0.02, grout);
        break;

      case 'crt':
        place(anchor, [0, 0]);
        soup.box(x - 0.3, y, z - 0.25, x + 0.3, y + 0.5, z + 0.25, grout);
        screens.push({ x, y: y + 0.27, z: z + 0.252 });
        break;

      default:
        // 'shaft'（异向光柱）在 fx/lightShafts.ts 里，不占装饰网格
        break;
    }
  }

  const geometry = soup.build();

  // 双通道烘焙：装饰与结构同一套光场（关灯 / 入夜时跟着变）
  const bake = bakeLight(
    spec,
    cfg,
    geometry.getAttribute('position').array as ArrayLike<number>,
    geometry.getAttribute('normal').array as ArrayLike<number>,
  );
  geometry.setAttribute('aLightBA', new THREE.BufferAttribute(packBake(bake), 2));

  const time = { value: 0 };
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(cfg.palette.tileWhite),
    vertexColors: true,
    roughness: 1,
    metalness: 0,
    // 叶片是单面锥形带，靠双面渲染（背面自动翻转法线）
    side: THREE.DoubleSide,
  });
  applyLightmapPatch(material, materials.uniforms, cfg);
  const patch = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    patch.call(material, shader, renderer);
    shader.uniforms.uTime = time;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + BOB_PARS)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + BOB_VERTEX);
  };

  const mesh = new THREE.InstancedMesh(geometry, material, MAX_TILES);
  mesh.name = 'props';
  mesh.count = 0;
  mesh.frustumCulled = true;
  scene.add(mesh);

  // ── CRT 屏幕：独立的雪花噪点面（唯一的贴图装饰，1 次 draw call）──
  const staticNoise = createStaticTexture(32);
  const screenPositions: number[] = [];
  const screenUvs: number[] = [];
  const screenIndices: number[] = [];
  for (const screen of screens) {
    const b = screenPositions.length / 3;
    const hw = 0.22;
    const hh = 0.17;
    screenPositions.push(
      screen.x - hw, screen.y - hh, screen.z,
      screen.x + hw, screen.y - hh, screen.z,
      screen.x + hw, screen.y + hh, screen.z,
      screen.x - hw, screen.y + hh, screen.z,
    );
    screenUvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    screenIndices.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const screenGeometry = new THREE.BufferGeometry();
  screenGeometry.setAttribute('position', new THREE.Float32BufferAttribute(screenPositions, 3));
  screenGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(screenUvs, 2));
  screenGeometry.setIndex(screenIndices);
  screenGeometry.computeBoundingBox();
  screenGeometry.computeBoundingSphere();
  const screenMaterial = new THREE.MeshBasicMaterial({
    name: 'CrtStatic',
    map: staticNoise.texture,
    side: THREE.DoubleSide,
  });
  const screenMesh = new THREE.InstancedMesh(screenGeometry, screenMaterial, MAX_TILES);
  screenMesh.name = 'crt-screen';
  screenMesh.count = 0;
  screenMesh.frustumCulled = true;
  if (screens.length > 0) scene.add(screenMesh);

  const offset = new THREE.Matrix4();
  let frame = 0;

  return {
    counts,
    triangles: (geometry.index ? geometry.index.count : 0) / 3,
    update(tiles: readonly TileRef[], now: number): void {
      let count = 0;
      for (const tile of tiles) {
        if (count >= MAX_TILES) break;
        offset.makeTranslation(tile.tx * period, 0, tile.tz * period);
        mesh.setMatrixAt(count, offset);
        screenMesh.setMatrixAt(count, offset);
        count++;
      }
      mesh.count = count;
      screenMesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
      screenMesh.instanceMatrix.needsUpdate = true;
      if (count > 0) {
        mesh.computeBoundingSphere();
        screenMesh.computeBoundingSphere();
      }

      time.value = now;
      // 雪花每 6 帧换一次（确定性 hash，不占 CPU）
      if (frame++ % 6 === 0) staticNoise.refill(frame);
    },
    dispose(): void {
      scene.remove(mesh);
      scene.remove(screenMesh);
      mesh.dispose();
      screenMesh.dispose();
      geometry.dispose();
      screenGeometry.dispose();
      material.dispose();
      screenMaterial.dispose();
      staticNoise.texture.dispose();
    },
  };
}
