import * as THREE from 'three';
import { dreamConfig, type DreamConfig } from '../core/dreamConfig';
import type { ModuleSpec } from '../world/moduleSpec';
import type { TileRef } from '../world/water';

/**
 * lightShafts.ts —— 天窗光柱（SPEC §1.4 / §2.8）。
 *
 * 真体积光要 raymarch，不做：每个 tile ≤6 个 additive 大 quad，
 * 软渐变 alpha（横向从中心向两侧衰减、纵向从顶向下衰减），`depthWrite: false`，`renderOrder` 排在水面之后。
 * 透明度跟随时间曲线（S9 写 `gain`）。
 *
 * 另有 1 个“异向光柱”符号（从不可能方向来的光柱，锚点 kind = 'shaft'），单独计数。
 */

const MAX_TILES = 9;

export interface LightShaftsOptions {
  scene: THREE.Scene;
  spec: ModuleSpec;
  cfg?: DreamConfig;
  /** 质量档：'half' 只画 3 个切面，'none' 不建网格（SPEC §5 三档降级链）。 */
  tier?: 'full' | 'half' | 'none';
}

export interface LightShafts {
  update(tiles: readonly TileRef[], camera?: THREE.Camera): void;
  /** 光柱强度（S9 的时间曲线写这里；只改 uniform）。 */
  readonly gain: { value: number };
  /** 运行期降级：关掉光柱（只切 visible，不 dispose → program 不重编译）。 */
  setEnabled(enabled: boolean): void;
  /** 天窗光柱 quad 数（验收断言 ≤ 6）与异向光柱数。 */
  readonly counts: { skylight: number; symbol: number };
  dispose(): void;
}

const VERTEX = [
  'attribute vec2 aShaftUv;',
  'attribute vec3 aShaftNormal;',
  'varying vec2 vShaftUv;',
  'varying float vViewZ;',
  'varying vec3 vPosV;',
  'varying vec3 vNormalV;',
  '#include <common>',
  'void main() {',
  '	vec4 local = vec4( position, 1.0 );',
  '	#ifdef USE_INSTANCING',
  '		local = instanceMatrix * local;',
  '	#endif',
  '	vec4 mv = modelViewMatrix * local;',
  '	vViewZ = - mv.z;',
  '	vShaftUv = aShaftUv;',
  '	// 视图空间下的位置与法线：片元里算 |N·V| 做掠射衰减',
  '	vPosV = mv.xyz;',
  '	vNormalV = normalMatrix * aShaftNormal;',
  '	gl_Position = projectionMatrix * mv;',
  '}',
].join('\n');

const FRAGMENT = [
  'uniform vec3 uColor;',
  'uniform float uGain;',
  'uniform float uFogDensity;',
  'varying vec2 vShaftUv;',
  'varying float vViewZ;',
  'varying vec3 vPosV;',
  'varying vec3 vNormalV;',
  '#include <common>',
  'void main() {',
  '	// u ∈ [-1,1] 横向、v ∈ [0,1] 纵向（0 = 底）',
  '	float across = 1.0 - 0.18 * vShaftUv.x * vShaftUv.x;',
  '	// 底端在 8% 高度内淡到 0：光筒不许在地面上留下硬边/白楔形',
  '	float along = smoothstep( 0.0, 0.08, vShaftUv.y ) * mix( 0.35, 1.0, vShaftUv.y );',
  '	// 掠射项：**只有侧对着镜头**的筒壁才发光。',
  '	// 之前用的是 |N·V|^0.7（正对镜头最亮），结果站进光筒里时整面筒壁被当成一块',
  '	// 竖直的亮平面铺满画面（反馈图2）。光筒应该是个"体积感"，正对着看的时候',
  '	// 什么都看不到，掠射的轮廓边缘才亮——所以取 1-|N·V|。',
  '	float facing = 1.0 - abs( dot( normalize( vNormalV ), normalize( - vPosV ) ) );',
  '	facing = pow( clamp( facing, 0.0, 1.0 ), 1.2 ) * 1.8;',
  '	float fogFactor = 1.0 - exp( - uFogDensity * uFogDensity * vViewZ * vViewZ );',
  '	float alpha = across * along * facing * uGain * ( 1.0 - clamp( fogFactor, 0.0, 1.0 ) );',
  '	if ( alpha <= 0.0005 ) discard;',
  '	gl_FragColor = vec4( uColor, alpha );',
  '	#include <tonemapping_fragment>',
  '	#include <colorspace_fragment>',
  '}',
].join('\n');

export function createLightShafts(options: LightShaftsOptions): LightShafts {
  const cfg = options.cfg ?? dreamConfig;
  const { scene, spec } = options;
  const period = spec.period;
  const shaftCfg = cfg.render.shafts;

  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  const quad = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    dx: number, dy: number, dz: number,
    // 四个顶点的法线（顺序同 a→b→c→d）。给"顶点法线"而不是面法线，
    // 相邻四边形在公共边上法线一致，facing 衰减才不会在缝上跳变。
    n?: [number, number, number][],
  ): void => {
    const base = positions.length / 3;
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
    uvs.push(-1, 0, 1, 0, 1, 1, -1, 1);
    if (n) {
      for (const v of n) normals.push(v[0], v[1], v[2]);
    } else {
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = dx - ax, vy = dy - ay, vz = dz - az;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  // ── 天窗光柱：六个切面围成的光筒（半径 < 天窗半径），从下往上看是一圈光、从侧面看是一根光柱 ──
  // 不能用过轴线的径向竖直面：相机站在竖井轴线上时那些面正好侧对镜头，投影成零面积。
  let skylightQuads = 0;
  const tier = options.tier ?? 'full';
  for (const sky of spec.skylights) {
    if (!sky.round) continue;
    const n = tier === 'half' ? 3 : Math.min(shaftCfg.maxPerTile, 6);
    const r = sky.round.r * shaftCfg.radiusRatio;
    // 内接多边形：顶点落在圆周上，顶点法线就是径向 → 跨面连续
    const half = r * Math.sin(Math.PI / n);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const cx = sky.round.x + Math.cos(a) * r;
      const cz = sky.round.z + Math.sin(a) * r;
      const tx = -Math.sin(a) * half;
      const tz = Math.cos(a) * half;
      const radial = (px: number, pz: number): [number, number, number] => {
        const dx = px - sky.round!.x;
        const dz = pz - sky.round!.z;
        const l = Math.hypot(dx, dz) || 1;
        return [dx / l, 0, dz / l];
      };
      quad(
        cx - tx, 0, cz - tz,
        cx + tx, 0, cz + tz,
        cx + tx, spec.roofY, cz + tz,
        cx - tx, spec.roofY, cz - tz,
        [radial(cx - tx, cz - tz), radial(cx + tx, cz + tz), radial(cx + tx, cz + tz), radial(cx - tx, cz - tz)],
      );
      skylightQuads++;
    }
  }

  // ── 异向光柱符号：从不可能方向斜射下来的一束 ──
  let symbolQuads = 0;
  for (const anchor of spec.anchors) {
    if (anchor.kind !== 'shaft') continue;
    const dir = new THREE.Vector3(0.55, -1, 0.35).normalize();
    const side = new THREE.Vector3(dir.z, 0, -dir.x).normalize();
    const half = shaftCfg.symbolWidth / 2;
    const length = shaftCfg.symbolLength;
    const px = anchor.x;
    const py = anchor.y;
    const pz = anchor.z;
    quad(
      px - side.x * half, py, pz - side.z * half,
      px + side.x * half, py, pz + side.z * half,
      px + side.x * half + dir.x * length, py + dir.y * length, pz + side.z * half + dir.z * length,
      px - side.x * half + dir.x * length, py + dir.y * length, pz - side.z * half + dir.z * length,
    );
    symbolQuads++;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aShaftUv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('aShaftNormal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  const gain = { value: shaftCfg.opacity };
  const fogDensity = { value: cfg.render.fogDensityDay as number };
  const material = new THREE.ShaderMaterial({
    name: 'LightShafts',
    uniforms: {
      uColor: { value: new THREE.Color(cfg.palette.skyWhite) },
      uGain: gain,
      uFogDensity: fogDensity,
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });

  const mesh = new THREE.InstancedMesh(geometry, material, MAX_TILES);
  mesh.name = 'light-shafts';
  mesh.count = 0;
  mesh.frustumCulled = true;
  mesh.renderOrder = 2;
  // 'none' 档：不进场景（顶点烘焙与细分不降级，砍的是半透明叠加的填充率）
  if (tier !== 'none') scene.add(mesh);

  let enabled = true;
  const offset = new THREE.Matrix4();

  return {
    gain,
    counts: { skylight: tier === 'none' ? 0 : skylightQuads, symbol: tier === 'none' ? 0 : symbolQuads },
    setEnabled(next: boolean): void {
      enabled = next;
      if (tier === 'none') return;
      mesh.visible = enabled;
    },
    update(tiles: readonly TileRef[], camera?: THREE.Camera): void {
      if (tier === 'none') return;
      let count = 0;
      for (const tile of tiles) {
        if (count >= MAX_TILES) break;
        offset.makeTranslation(tile.tx * period, 0, tile.tz * period);
        mesh.setMatrixAt(count++, offset);
      }
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
      if (count > 0) mesh.computeBoundingSphere();

      // 站进光筒里就不画：筒壁正对镜头时会被当成一块竖直的亮平面铺满画面
      // （反馈图2）。相机是世界坐标，模块每 period 米重复，先折回模块内再比较。
      if (camera) {
        const wrap = (v: number): number => ((v % period) + period) % period;
        const cx = wrap(camera.position.x);
        const cz = wrap(camera.position.z);
        const inside = spec.skylights.some((sky) => {
          const circle = sky.round;
          if (!circle) return false;
          return Math.hypot(cx - circle.x, cz - circle.z) < circle.r * shaftCfg.radiusRatio - 0.5;
        });
        mesh.visible = enabled && !inside;
      }

      const fog = scene.fog as THREE.FogExp2 | null;
      if (fog) fogDensity.value = fog.density;
    },
    dispose(): void {
      if (tier !== 'none') scene.remove(mesh);
      mesh.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}
