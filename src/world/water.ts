import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { dreamConfig, layerBaseY, type DreamConfig } from '../core/dreamConfig';
import causticsChunk from '../shaders/caustics.frag.glsl?raw';
import waterFragmentSource from '../shaders/water.frag.glsl?raw';
import type { LightmapUniforms } from './materials';
import type { ModuleSpec, PoolSpec } from './moduleSpec';

/**
 * water.ts —— 水面：全场唯一一个 Reflector + Fresnel + 池底 caustics（SPEC §2.6）。
 *
 * 三条硬约束：
 * 1. 全场只有 1 个镜像实例：谁离相机最近，唯一的 Reflector 就挪到谁的位置与尺寸；
 * 2. 反射相机只渲染结构层（layers 屏蔽水面、装饰与半透明面），镜像 pass 不进后处理链；
 * 3. 其余所有水面用同一段 shader 的降级路径（程序化倒影渐变 + 池底 + 焦散），关掉镜像也读得出水。
 *
 * 水面是不透明面：池底瓷砖与焦散在 shader 里画（真折射不做），所以不需要排序，也不写 depthWrite:false。
 */

/** 镜像相机只渲染结构层的 layer 号。 */
export const MIRROR_LAYER = 1;

/** 雾球内可能参与的 tile 上限（与 tileField 一致）。 */
const MAX_TILES = 9;

export interface TileRef {
  tx: number;
  tz: number;
}

/** 镜像 pass 的 draw call / 三角形计数（pipeline 用它把主 pass 与镜像 pass 分开）。 */
export interface MirrorStats {
  calls: number;
  triangles: number;
}

export interface MirrorHook {
  /** poolY = 当前镜像池的水面世界高度。 */
  before(poolY: number): void;
  after(): void;
}

export interface WaterTarget {
  poolId: number;
  layer: number;
  shape: string;
  tx: number;
  tz: number;
}

export interface WaterOptions {
  scene: THREE.Scene;
  camera: THREE.Camera;
  spec: ModuleSpec;
  cfg?: DreamConfig;
  /** 双通道增益：与结构材质共享同一组 uniform 对象（关灯 / 入夜时水面跟着变）。 */
  uniforms: LightmapUniforms;
  /** 镜像渲染目标边长（px）；0 = 不建镜像实例（low 档）。 */
  mirrorSize: number;
  mirrorEnabled?: boolean;
  maxAnisotropy?: number;
}

export interface WaterSurface {
  /** 每帧调用：同步 tile 偏移、选最近的池、写时间与雾。 */
  update(camPos: THREE.Vector3, tiles: readonly TileRef[], time: number): void;
  setMirrorEnabled(enabled: boolean): void;
  /** 变体 waterLevel 轴：水面整体升降（m）；dry = 干涸（隐藏水面，露出池底瓷砖）。 */
  setLevel(offset: number, dry: boolean): void;
  /**
   * 镜像 pass 的前后钩子（S9 的手电用）：before 收到当前镜像池的水面高度，
   * 可以把手电灯位沿该水面做 Y 镜像；after 必须把状态还原。
   */
  setMirrorHook(hook: MirrorHook | null): void;
  /**
   * 手电落水（S11）：位置 / 朝向 / 强度（0 = 关）/ 锥角 / 半影。
   * 水面是不透明的程序化着色，池底被它挡住，所以手电在水里的光斑要在这里单独算。
   */
  setTorch(pos: THREE.Vector3, dir: THREE.Vector3, gain: number, angle: number, penumbra: number): void;
  readonly mirror: MirrorStats;
  readonly mirrorEnabled: boolean;
  /** 当前镜像实例挂在哪个池上（调试读数）。 */
  readonly target: WaterTarget | null;
  /** 相机到最近水面的加权距离（m）：音景的水声层按它衰减。 */
  readonly nearestDistance: number;
  /** 场景里的 Reflector 实例数（验收断言用：必须恒为 1）。 */
  countReflectors(): number;
  dispose(): void;
}

const VERTEX_SHADER = [
  'uniform mat4 textureMatrix;',
  'uniform float uDepth;',
  'attribute float aDepth;',
  'varying vec4 vUv;',
  'varying vec3 vWorld;',
  'varying float vViewZ;',
  'varying float vDepth;',
  '',
  '#include <common>',
  '#include <logdepthbuf_pars_vertex>',
  '',
  'void main() {',
  '	vec4 local = vec4( position, 1.0 );',
  '	#ifdef USE_INSTANCING',
  '		local = instanceMatrix * local;',
  '	#endif',
  '	vec4 world = modelMatrix * local;',
  '	vWorld = world.xyz;',
  '	// Reflector 的 textureMatrix 已含自身 matrixWorld，所以这里用本地坐标',
  '	vUv = textureMatrix * vec4( position, 1.0 );',
  '	vec4 mv = viewMatrix * world;',
  '	vViewZ = - mv.z;',
  '	vDepth = aDepth * uDepth;',
  '	gl_Position = projectionMatrix * mv;',
  '	#include <logdepthbuf_vertex>',
  '}',
].join('\n');

const FRAGMENT_SHADER = waterFragmentSource.replace('// {{CAUSTICS}}', causticsChunk);

/** 架高池体的池壁厚度（m）：与 builders.ts 的口径一致，水面要缩进壁厚。 */
function poolWall(pool: PoolSpec, cfg: DreamConfig): number {
  return pool.floorY >= layerBaseY(pool.layer, cfg) ? 0.25 : 0;
}

/** 一个模块里全部泳池的水面（矩形 / 条形 = 四边形，圆池 = 圆盘），按池合并成一个网格。 */
function buildWaterGeometry(spec: ModuleSpec, cfg: DreamConfig): THREE.BufferGeometry {
  const positions: number[] = [];
  const depths: number[] = [];
  const indices: number[] = [];
  const inset = 0.005;

  for (const pool of spec.pools) {
    const base = positions.length / 3;
    const y = pool.waterY;
    const depth = Math.max(0, pool.waterY - pool.floorY);

    if (pool.round) {
      const n = 64;
      const r = pool.round.r - inset;
      positions.push(pool.round.x, y, pool.round.z);
      depths.push(depth);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        positions.push(pool.round.x + r * Math.cos(a), y, pool.round.z + r * Math.sin(a));
        depths.push(depth);
      }
      // 绕序保证法线朝 +Y
      for (let i = 0; i < n; i++) indices.push(base, base + 1 + ((i + 1) % n), base + 1 + i);
      continue;
    }

    const wall = poolWall(pool, cfg) + inset;
    const x0 = pool.bounds.x0 + wall;
    const x1 = pool.bounds.x1 - wall;
    const z0 = pool.bounds.z0 + wall;
    const z1 = pool.bounds.z1 - wall;
    positions.push(x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1);
    depths.push(depth, depth, depth, depth);
    indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aDepth', new THREE.Float32BufferAttribute(depths, 1));
  geometry.setIndex(indices);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/** 给 Reflector 用的单位几何补上 aDepth = 1（水深由 uniform uDepth 给）。 */
function withDepthAttribute<T extends THREE.BufferGeometry>(geometry: T): T {
  const count = geometry.getAttribute('position').count;
  geometry.setAttribute('aDepth', new THREE.BufferAttribute(new Float32Array(count).fill(1), 1));
  return geometry;
}

/**
 * 程序化法线噪声：整数频率的正弦叠加（可平铺），导数即坡度。
 * 存成 RG = 坡度 xy（0..1 编码），着色器里 *2−1 还原。禁止外部贴图。
 */
function createRippleTexture(size: number, anisotropy: number): THREE.DataTexture {
  const waves: [number, number, number, number][] = [
    [1, 2, 0.5, 0.3],
    [3, -1, 0.32, 1.1],
    [-2, 3, 0.28, 2.3],
    [5, 2, 0.16, 0.7],
    [2, -5, 0.14, 4.1],
    [-7, 4, 0.08, 5.3],
  ];
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      let dx = 0;
      let dy = 0;
      for (const [kx, ky, amp, phase] of waves) {
        const c = Math.cos(2 * Math.PI * (kx * u + ky * v) + phase) * amp;
        dx += c * kx;
        dy += c * ky;
      }
      const sx = Math.max(-1, Math.min(1, dx * 0.25));
      const sy = Math.max(-1, Math.min(1, dy * 0.25));
      const o = (y * size + x) * 4;
      data[o] = Math.round((sx * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((sy * 0.5 + 0.5) * 255);
      data[o + 2] = 255;
      data[o + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = Math.max(1, anisotropy);
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** 两个材质共用的 uniform 表（Reflector 构造时会 clone 一份，随后把共享项换回来）。 */
function createUniforms(cfg: DreamConfig, uniforms: LightmapUniforms, noise: THREE.Texture) {
  const p = cfg.palette;
  const w = cfg.water;
  return {
    // Reflector 约定必须有的三个 uniform
    color: { value: new THREE.Color(cfg.render.mirror.color) },
    tDiffuse: { value: null as THREE.Texture | null },
    textureMatrix: { value: new THREE.Matrix4() },
    tNoise: { value: noise },
    uTime: { value: 0 },
    uMirrorOn: { value: 0 },
    uTileScale: { value: 1 / (cfg.world.tile * cfg.surface.tilesPerUnit) },
    uTilesPerUnit: { value: cfg.surface.tilesPerUnit },
    uGrout: { value: w.grout },
    uRipple: { value: w.ripple },
    uCaustics: { value: w.caustics },
    uCausticsPeriod: { value: w.causticsPeriod },
    uDepth: { value: 1 },
    uDeepRange: { value: w.deepRange },
    uDeepMix: { value: w.deepMix },
    uFogDensity: { value: cfg.render.fogDensityDay as number },
    uDayGain: uniforms.uDayGain,
    uLampGain: uniforms.uLampGain,
    uLightDay: { value: w.light.day },
    uLightLamp: { value: w.light.lamp },
    uReflGain: { value: w.reflGain },
    uReflTint: { value: w.reflTint },
    uEnvRef: { value: w.envRef },
    uPoolColor: { value: new THREE.Color(p.poolBlue) },
    uGroutColor: { value: new THREE.Color(p.tileGrout) },
    uDeepColor: { value: new THREE.Color(p.deepViolet) },
    uFogColor: { value: new THREE.Color(p.fogWhite) },
    uCeilColor: { value: new THREE.Color(p.tileWhite) },
    // S11：手电落水（水面挡住池底，光斑必须在水的 shader 里重算）
    uTorchPos: { value: new THREE.Vector3() },
    uTorchDir: { value: new THREE.Vector3(0, 0, -1) },
    uTorchColor: { value: new THREE.Color(p.torchWarm) },
    uTorchGain: { value: 0 },
    uTorchCos: { value: Math.cos(cfg.lighting.torch.angle) },
    uTorchCosInner: { value: Math.cos(cfg.lighting.torch.angle * (1 - cfg.lighting.torch.penumbra)) },
    // S17：天花板灯阵在水面上的高光（没有它，白天只有贴着水面掠射才看得见"反光"）
    uLampPeriod: { value: cfg.world.period / cfg.world.lamp.grid },
    uLampY: { value: 8.3 },
    uLampSpec: { value: 2.6 },
    uLampGloss: { value: 280 },
  };
}

type WaterUniforms = ReturnType<typeof createUniforms>;

/** 相机到池水面的距离（竖直方向加权：同层的池优先于头顶 / 脚下的池）。 */
function poolDistance(
  pool: PoolSpec,
  px: number,
  py: number,
  pz: number,
  ox: number,
  oz: number,
  verticalWeight: number,
): number {
  const dy = (py - pool.waterY) * verticalWeight;
  if (pool.round) {
    const dx = px - (pool.round.x + ox);
    const dz = pz - (pool.round.z + oz);
    return Math.hypot(Math.max(0, Math.hypot(dx, dz) - pool.round.r), dy);
  }
  const b = pool.bounds;
  const dx = Math.max(b.x0 + ox - px, 0, px - (b.x1 + ox));
  const dz = Math.max(b.z0 + oz - pz, 0, pz - (b.z1 + oz));
  return Math.hypot(dx, dz, dy);
}

/**
 * 把结构层与真实光源标到 MIRROR_LAYER 上：镜像相机只渲染它们。
 * 必须**在第一次渲染之前**调用（反射相机是主相机的克隆，layers 要预先改）。
 */
export function markStructureLayer(scene: THREE.Scene): number {
  let count = 0;
  scene.traverse((object) => {
    const light = object as THREE.Light;
    if (light.isLight) {
      object.layers.enable(MIRROR_LAYER);
      count++;
      return;
    }
    const mesh = object as THREE.InstancedMesh;
    if (mesh.isInstancedMesh && object.name.startsWith('tile-')) {
      object.layers.enable(MIRROR_LAYER);
      count++;
    }
  });
  return count;
}

export function createWater(options: WaterOptions): WaterSurface {
  const cfg = options.cfg ?? dreamConfig;
  const { scene, camera, spec } = options;
  const period = spec.period;

  const geometry = buildWaterGeometry(spec, cfg);
  const noise = createRippleTexture(128, options.maxAnisotropy ?? 1);

  // ── 其余水面：一个 InstancedMesh，实例 = tile 偏移 ──
  const fieldUniforms = createUniforms(cfg, options.uniforms, noise);
  const fieldMaterial = new THREE.ShaderMaterial({
    name: 'PoolWaterField',
    uniforms: fieldUniforms,
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
  });
  const field = new THREE.InstancedMesh(geometry, fieldMaterial, MAX_TILES);
  field.name = 'water-field';
  field.count = 0;
  field.frustumCulled = true;
  scene.add(field);

  // ── 唯一的镜像实例 ──
  const mirror: MirrorStats = { calls: 0, triangles: 0 };
  let reflector: Reflector | null = null;
  let mirrorUniforms: WaterUniforms | null = null;
  let mirrorOn = options.mirrorEnabled !== false;
  const rectGeometry = withDepthAttribute(new THREE.PlaneGeometry(1, 1));
  const discGeometry = withDepthAttribute(new THREE.CircleGeometry(1, 64));

  if (options.mirrorSize > 0) {
    reflector = new Reflector(rectGeometry, {
      color: cfg.render.mirror.color,
      textureWidth: options.mirrorSize,
      textureHeight: options.mirrorSize,
      clipBias: cfg.render.mirror.clipBias,
      multisample: cfg.render.mirror.multisample,
      shader: {
        name: 'PoolWaterMirror',
        uniforms: createUniforms(cfg, options.uniforms, noise),
        vertexShader: VERTEX_SHADER,
        fragmentShader: FRAGMENT_SHADER,
      },
    });
    reflector.name = 'water-mirror';
    // 镜像平面的法线取自物体本地 +Z：转到世界 +Y
    reflector.rotation.x = -Math.PI / 2;

    const material = reflector.material as THREE.ShaderMaterial;
    const uniforms = material.uniforms as unknown as WaterUniforms;
    // Reflector 构造时 UniformsUtils.clone 了一遍：把必须共享的换回同一组对象
    uniforms.tNoise.value = noise;
    uniforms.uDayGain = options.uniforms.uDayGain;
    uniforms.uLampGain = options.uniforms.uLampGain;
    uniforms.uMirrorOn.value = 1;
    mirrorUniforms = uniforms;

    // 与降级水面共面：用 polygonOffset 让镜像实例稳稳赢下深度测试
    material.polygonOffset = true;
    material.polygonOffsetFactor = -2;
    material.polygonOffsetUnits = -2;

    // 反射相机必须预先取出并改 layers —— 否则第一次渲染时才克隆，会带着主相机的 layers 跑一遍
    reflector.getReflectionCamera(camera).layers.set(MIRROR_LAYER);

    // 镜像 pass 的 draw call / 三角形单列计数（renderer.info.autoReset = false，累加值可读）
    const base = reflector.onBeforeRender;
    reflector.onBeforeRender = function (
      this: THREE.Object3D,
      renderer: THREE.WebGLRenderer,
      target: THREE.Scene,
      cam: THREE.Camera,
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      group: THREE.Group,
    ): void {
      const calls0 = renderer.info.render.calls;
      const triangles0 = renderer.info.render.triangles;
      const poolY = reflector ? reflector.position.y : 0;
      mirrorHook?.before(poolY);
      base.call(this, renderer, target, cam, geo, mat, group);
      mirrorHook?.after();
      mirror.calls += renderer.info.render.calls - calls0;
      mirror.triangles += renderer.info.render.triangles - triangles0;
    };

    reflector.visible = mirrorOn;
    scene.add(reflector);
  } else {
    mirrorOn = false;
  }

  let current: { pool: PoolSpec; tx: number; tz: number } | null = null;
  let level = 0;
  let dry = false;
  let mirrorHook: MirrorHook | null = null;
  let nearest = Number.POSITIVE_INFINITY;
  const offset = new THREE.Matrix4();

  // ── 手电落水（S11）：两套材质各自持有一份 uniform，这里统一写 ──
  const torch = {
    pos: new THREE.Vector3(),
    dir: new THREE.Vector3(0, 0, -1),
    gain: 0,
    cos: Math.cos(cfg.lighting.torch.angle),
    cosInner: Math.cos(cfg.lighting.torch.angle * (1 - cfg.lighting.torch.penumbra)),
  };
  const writeTorch = (target: WaterUniforms | null): void => {
    if (!target) return;
    target.uTorchPos.value.copy(torch.pos);
    target.uTorchDir.value.copy(torch.dir);
    target.uTorchGain.value = torch.gain;
    target.uTorchCos.value = torch.cos;
    target.uTorchCosInner.value = torch.cosInner;
  };

  const place = (pool: PoolSpec, tx: number, tz: number): void => {
    if (!reflector || !mirrorUniforms) return;
    const ox = tx * period;
    const oz = tz * period;
    if (pool.round) {
      if (reflector.geometry !== discGeometry) reflector.geometry = discGeometry;
      reflector.position.set(pool.round.x + ox, pool.waterY + level, pool.round.z + oz);
      reflector.scale.set(pool.round.r, pool.round.r, 1);
    } else {
      if (reflector.geometry !== rectGeometry) reflector.geometry = rectGeometry;
      const b = pool.bounds;
      const wall = poolWall(pool, cfg);
      reflector.position.set((b.x0 + b.x1) / 2 + ox, pool.waterY + level, (b.z0 + b.z1) / 2 + oz);
      reflector.scale.set(b.x1 - b.x0 - 2 * wall, b.z1 - b.z0 - 2 * wall, 1);
    }
    mirrorUniforms.uDepth.value = Math.max(0, pool.waterY + level - pool.floorY);
  };

  return {
    mirror,
    get mirrorEnabled(): boolean {
      return reflector !== null && mirrorOn;
    },
    get nearestDistance(): number {
      return nearest;
    },
    get target(): WaterTarget | null {
      if (!current) return null;
      return {
        poolId: current.pool.id,
        layer: current.pool.layer,
        shape: current.pool.shape,
        tx: current.tx,
        tz: current.tz,
      };
    },
    setMirrorEnabled(enabled: boolean): void {
      if (!reflector) return;
      mirrorOn = enabled;
      reflector.visible = enabled && !dry;
    },
    setMirrorHook(hook: MirrorHook | null): void {
      mirrorHook = hook;
    },
    setTorch(pos: THREE.Vector3, dir: THREE.Vector3, gain: number, angle: number, penumbra: number): void {
      torch.pos.copy(pos);
      torch.dir.copy(dir).normalize();
      torch.gain = gain > 0 ? gain : 0;
      torch.cos = Math.cos(angle);
      torch.cosInner = Math.cos(angle * (1 - penumbra));
      writeTorch(fieldUniforms);
      writeTorch(mirrorUniforms);
    },
    setLevel(next: number, isDry: boolean): void {
      level = next;
      dry = isDry;
      field.position.y = next;
      field.visible = !isDry;
      if (reflector) reflector.visible = mirrorOn && !isDry;
    },
    countReflectors(): number {
      let count = 0;
      scene.traverse((object) => {
        if ((object as THREE.Object3D & { isReflector?: boolean }).isReflector) count++;
      });
      return count;
    },
    update(camPos: THREE.Vector3, tiles: readonly TileRef[], time: number): void {
      // 1. 其余水面的 tile 偏移（与结构批次同一套偏移）
      let count = 0;
      for (const tile of tiles) {
        if (count >= MAX_TILES) break;
        offset.makeTranslation(tile.tx * period, 0, tile.tz * period);
        field.setMatrixAt(count++, offset);
      }
      field.count = count;
      field.instanceMatrix.needsUpdate = true;
      if (count > 0) field.computeBoundingSphere();

      // 2. 时间与雾（雾色 / 密度由 S9 的 lightRig 改，这里每帧跟着读）
      const fog = scene.fog as THREE.FogExp2 | null;
      fieldUniforms.uTime.value = time;
      if (fog) {
        fieldUniforms.uFogDensity.value = fog.density;
        fieldUniforms.uFogColor.value.copy(fog.color);
      }
      if (mirrorUniforms) {
        mirrorUniforms.uTime.value = time;
        if (fog) {
          mirrorUniforms.uFogDensity.value = fog.density;
          mirrorUniforms.uFogColor.value.copy(fog.color);
        }
      }
      // 手电 uniform 每次 update 重写一遍：镜像材质是 clone 出来的另一组对象
      writeTorch(fieldUniforms);
      writeTorch(mirrorUniforms);

      // 3. 唯一镜像实例跟到最近的池（带滞回，避免在两个等距的池之间来回跳）
      let best: { pool: PoolSpec; tx: number; tz: number; d: number } | null = null;
      let currentDistance = Number.POSITIVE_INFINITY;
      let currentAlive = false;
      for (const tile of tiles) {
        const ox = tile.tx * period;
        const oz = tile.tz * period;
        for (const pool of spec.pools) {
          const d = poolDistance(pool, camPos.x, camPos.y, camPos.z, ox, oz, cfg.water.verticalWeight);
          if (current && current.pool === pool && current.tx === tile.tx && current.tz === tile.tz) {
            currentDistance = d;
            currentAlive = true;
          }
          if (!best || d < best.d) best = { pool, tx: tile.tx, tz: tile.tz, d };
        }
      }
      nearest = best ? best.d : Number.POSITIVE_INFINITY;
      // S17：灯阵在水面上的高光要知道"头顶那层天花板"的高度（水面高光的虚像位置）
      if (best) {
        const heights = cfg.world.layerHeights;
        const clear = (heights[best.pool.layer] ?? heights[0]!) - cfg.world.slabThickness;
        const lampY = layerBaseY(best.pool.layer, cfg) + clear;
        fieldUniforms.uLampY.value = lampY;
        if (mirrorUniforms) mirrorUniforms.uLampY.value = lampY;
      }
      if (!reflector || !mirrorOn || dry || !best) return;
      if (!current || !currentAlive || best.d < currentDistance - cfg.water.hysteresis) {
        current = { pool: best.pool, tx: best.tx, tz: best.tz };
      }
      place(current.pool, current.tx, current.tz);
    },
    dispose(): void {
      scene.remove(field);
      field.dispose();
      geometry.dispose();
      fieldMaterial.dispose();
      noise.dispose();
      if (reflector) {
        scene.remove(reflector);
        reflector.dispose();
      }
      rectGeometry.dispose();
      discGeometry.dispose();
    },
  };
}
