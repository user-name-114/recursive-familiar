import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { DreamConfig } from '../core/dreamConfig';
import { cellIndex, inRect, type ModuleSpec } from './moduleSpec';

/** 实例变换：单位几何 × 缩放 + 平移（平铺时再叠加 tile 偏移）。 */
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
  columnUnit: THREE.BufferGeometry;
  stairUnit: THREE.BufferGeometry;
  ladderUnit: THREE.BufferGeometry;
  columns: InstanceTransform[];
  stairs: InstanceTransform[];
  ladders: InstanceTransform[];
  triangles: { layers: number[]; roof: number; columns: number; stairs: number; ladders: number };
}

type RGB = readonly [number, number, number];

/** 四边形汤：把大面按 step 细分成网格，带法线与顶点色。 */
class QuadSoup {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];
  private readonly indices: number[] = [];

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

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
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
      // 板底：地面层在地下，不需要
      if (index > 0) {
        soup.quad(x0, yBottom, z0, cell, 0, 0, 0, 0, cell, 0, -1, 0, slabColor, step);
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

  for (const pool of pools) {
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
      // 外壁（法线朝外）
      soup.quad(b.x0, yTop, b.z0, 0, 0, b.z1 - b.z0, 0, oh, 0, -1, 0, 0, poolColor, step);
      soup.quad(b.x1, yTop, b.z0, 0, 0, b.z1 - b.z0, 0, oh, 0, 1, 0, 0, poolColor, step);
      soup.quad(b.x0, yTop, b.z0, b.x1 - b.x0, 0, 0, 0, oh, 0, 0, 0, -1, poolColor, step);
      soup.quad(b.x0, yTop, b.z1, b.x1 - b.x0, 0, 0, 0, oh, 0, 0, 0, 1, poolColor, step);
      // 池沿顶面
      soup.quad(b.x0, pool.rimY, b.z0, b.x1 - b.x0, 0, 0, 0, 0, wall, 0, 1, 0, poolColor, step);
      soup.quad(b.x0, pool.rimY, b.z1 - wall, b.x1 - b.x0, 0, 0, 0, 0, wall, 0, 1, 0, poolColor, step);
      soup.quad(b.x0, pool.rimY, iz0, wall, 0, 0, 0, 0, d, 0, 1, 0, poolColor, step);
      soup.quad(b.x1 - wall, pool.rimY, iz0, wall, 0, 0, 0, 0, d, 0, 1, 0, poolColor, step);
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

  for (let cz = 0; cz < cells; cz++) {
    for (let cx = 0; cx < cells; cx++) {
      if (!solid(cx, cz)) continue;
      const x0 = cx * cell;
      const z0 = cz * cell;
      soup.quad(x0, yTop, z0, cell, 0, 0, 0, 0, cell, 0, 1, 0, slabColor, step);
      soup.quad(x0, yBottom, z0, cell, 0, 0, 0, 0, cell, 0, -1, 0, slabColor, step);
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

/** 单位梯段：升 1、跑 1、宽 1，12 级踏步；实例缩放成实际尺寸。 */
function buildStairUnit(): THREE.BufferGeometry {
  const steps = 12;
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < steps; i++) {
    const height = (i + 1) / steps;
    const box = new THREE.BoxGeometry(1 / steps, height, 1);
    box.translate((i + 0.5) / steps, height / 2, 0.5);
    parts.push(box);
  }
  const merged = mergeGeometries(parts);
  parts.forEach((part) => part.dispose());
  return merged;
}

/** 单位爬梯：升 1、占地 1×1（两根立柱 + 横档）；实例缩放成实际高度。 */
function buildLadderUnit(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (const z of [0.1, 0.9]) {
    const rail = new THREE.BoxGeometry(0.08, 1, 0.08);
    rail.translate(0.04, 0.5, z);
    parts.push(rail);
  }
  const rungs = 16;
  for (let i = 0; i < rungs; i++) {
    const rung = new THREE.BoxGeometry(0.05, 0.02, 0.8);
    rung.translate(0.04, (i + 0.5) / rungs, 0.5);
    parts.push(rung);
  }
  const merged = mergeGeometries(parts);
  parts.forEach((part) => part.dispose());
  return merged;
}

/**
 * ModuleSpec → 几何批次。
 *
 * S3 只做结构层：楼板 / 板侧 / 池体（按层合并）、屋面、柱、梯段、爬梯。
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

  const columnUnit = new THREE.BoxGeometry(1, 1, 1);
  const stairUnit = buildStairUnit();
  const ladderUnit = buildLadderUnit();

  const columns: InstanceTransform[] = spec.columns.map((column) => ({
    x: column.x,
    y: column.yTop / 2,
    z: column.z,
    sx: column.size,
    sy: column.yTop,
    sz: column.size,
  }));

  const stairs: InstanceTransform[] = [];
  const ladders: InstanceTransform[] = [];
  for (const connector of spec.connectors) {
    const f = connector.footprint;
    const transform: InstanceTransform = {
      x: f.x0,
      y: f.y0,
      z: f.z0,
      sx: f.x1 - f.x0,
      sy: f.y1 - f.y0,
      sz: f.z1 - f.z0,
    };
    if (connector.kind === 'stair') stairs.push(transform);
    else ladders.push(transform);
  }

  return {
    layers,
    roof,
    columnUnit,
    stairUnit,
    ladderUnit,
    columns,
    stairs,
    ladders,
    triangles: {
      layers: layers.map(triangleCount),
      roof: triangleCount(roof),
      columns: triangleCount(columnUnit),
      stairs: triangleCount(stairUnit),
      ladders: triangleCount(ladderUnit),
    },
  };
}
