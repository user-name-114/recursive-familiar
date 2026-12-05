import * as THREE from 'three';
import { dreamConfig, type DreamConfig } from '../core/dreamConfig';
import type { ModuleSpec } from './moduleSpec';
import type { TileRef } from './water';

/**
 * luminaires.ts —— 灯带批次 + 天窗磨砂玻璃（SPEC §1.3 / §1.4 / §2.9）。
 *
 * 灯很多但光源不是灯（SPEC §1.4）：全场 1234 盏顶灯合并成**一个**网格、**一次** draw call，
 * 亮度来自 emissive 面 + bloom；每层增益走 `uniform float uLayerGain[6]`，
 * 拖灯光滑块只写 uniform，`renderer.info.programs.length` 不变。
 *
 * 天窗是磨砂玻璃面：transparent + depthWrite false + emissive，**不用 transmission**（会多一次 framebuffer 拷贝）。
 */

const MAX_TILES = 9;

export interface LuminairesOptions {
  scene: THREE.Scene;
  spec: ModuleSpec;
  cfg?: DreamConfig;
  /** 灯带要不要进镜像层（灯带在水面的倒影是白泳池最重要的反射之一）。 */
  mirrorLayer?: number;
}

export interface Luminaires {
  /** 每帧：同步 tile 偏移与雾。 */
  update(tiles: readonly TileRef[], time: number): void;
  /** 每层灯光增益（S9 的灯光滑块写这里）。长度恒为层数。 */
  readonly layerGain: number[];
  /** 天窗 emissive 增益（S9 的时间曲线写这里）。 */
  readonly skyGain: { value: number };
  /** 天窗颜色（S9 的时间曲线按 kelvinToRGB 写这里；只改 uniform）。 */
  readonly skyColor: { value: THREE.Color };
  /** 灯面 emissive 强度（HDR > 1 才喂得动 bloom）。 */
  readonly lampEmissive: { value: number };
  /** 灯面颜色（变体 lampTemp 轴与章节 sickGreen 写这里；只改 uniform，不重编译）。 */
  readonly lampColor: { value: THREE.Color };
  /** 熄灭灯的灯具面板颜色：S9 的 lightRig 按当前光照水平缩放它（0 点关灯时面板不能还发白）。 */
  readonly fixtureColor: { value: THREE.Color };
  /** 灯数 / 熄灭灯数（验收读数）。 */
  readonly counts: { lamps: number; dead: number; skylights: number };
  dispose(): void;
}

const LAMP_VERTEX = [
  'attribute float aLayer;',
  'attribute float aDead;',
  'uniform float uLayerGain[ 6 ];',
  'varying float vGain;',
  'varying float vViewZ;',
  '',
  '#include <common>',
  '',
  'void main() {',
  '	vec4 local = vec4( position, 1.0 );',
  '	#ifdef USE_INSTANCING',
  '		local = instanceMatrix * local;',
  '	#endif',
  '	vec4 mv = modelViewMatrix * local;',
  '	vViewZ = - mv.z;',
  '	vGain = uLayerGain[ int( aLayer + 0.5 ) ] * ( 1.0 - aDead );',
  '	gl_Position = projectionMatrix * mv;',
  '}',
].join('\n');

const LAMP_FRAGMENT = [
  'uniform vec3 uLampColor;',
  'uniform vec3 uFixture;',
  'uniform float uEmissive;',
  'uniform vec3 uFogColor;',
  'uniform float uFogDensity;',
  'varying float vGain;',
  'varying float vViewZ;',
  '',
  '#include <common>',
  '',
  'void main() {',
  '	// 熄灭的灯仍留一块灯具面板（“一盏永远不亮的灯”要看得见）',
  '	vec3 lit = uLampColor * uEmissive * vGain;',
  '	vec3 col = mix( uFixture, lit, clamp( vGain, 0.0, 1.0 ) );',
  '	float fogFactor = 1.0 - exp( - uFogDensity * uFogDensity * vViewZ * vViewZ );',
  '	col = mix( col, uFogColor, clamp( fogFactor, 0.0, 1.0 ) );',
  '	gl_FragColor = vec4( col, 1.0 );',
  '	#include <tonemapping_fragment>',
  '	#include <colorspace_fragment>',
  '}',
].join('\n');

const SKY_VERTEX = [
  'varying float vViewZ;',
  '#include <common>',
  'void main() {',
  '	vec4 local = vec4( position, 1.0 );',
  '	#ifdef USE_INSTANCING',
  '		local = instanceMatrix * local;',
  '	#endif',
  '	vec4 mv = modelViewMatrix * local;',
  '	vViewZ = - mv.z;',
  '	gl_Position = projectionMatrix * mv;',
  '}',
].join('\n');

const SKY_FRAGMENT = [
  'uniform vec3 uSkyColor;',
  'uniform float uSkyGain;',
  'uniform float uOpacity;',
  'uniform vec3 uFogColor;',
  'uniform float uFogDensity;',
  'varying float vViewZ;',
  '#include <common>',
  'void main() {',
  '	vec3 col = uSkyColor * uSkyGain;',
  '	float fogFactor = 1.0 - exp( - uFogDensity * uFogDensity * vViewZ * vViewZ );',
  '	col = mix( col, uFogColor, clamp( fogFactor, 0.0, 1.0 ) );',
  '	gl_FragColor = vec4( col, uOpacity );',
  '	#include <tonemapping_fragment>',
  '	#include <colorspace_fragment>',
  '}',
].join('\n');

/** 全部顶灯合并成一个网格：每盏灯一块朝下的四边形，带层号与熄灭标记。 */
function buildLampGeometry(spec: ModuleSpec): THREE.BufferGeometry {
  const positions: number[] = [];
  const layers: number[] = [];
  const deads: number[] = [];
  const indices: number[] = [];
  const drop = 0.02;

  for (const lamp of spec.lamps) {
    const base = positions.length / 3;
    const hx = lamp.lengthX / 2;
    const hz = lamp.lengthZ / 2;
    const y = lamp.y - drop;
    positions.push(lamp.x - hx, y, lamp.z - hz, lamp.x + hx, y, lamp.z - hz, lamp.x + hx, y, lamp.z + hz, lamp.x - hx, y, lamp.z + hz);
    for (let i = 0; i < 4; i++) {
      layers.push(lamp.layer);
      deads.push(lamp.dead ? 1 : 0);
    }
    // 绕序让法线朝 -Y（从下往上看得到）
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('aLayer', new THREE.Float32BufferAttribute(layers, 1));
  geometry.setAttribute('aDead', new THREE.Float32BufferAttribute(deads, 1));
  geometry.setIndex(indices);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/** 天窗磨砂玻璃：圆盘（法线朝下），嵌在屋面板厚中间。 */
function buildSkylightGeometry(spec: ModuleSpec, cfg: DreamConfig): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const y = spec.roofY + cfg.world.slabThickness * 0.5;

  for (const sky of spec.skylights) {
    if (!sky.round) continue;
    const base = positions.length / 3;
    const n = 64;
    positions.push(sky.round.x, y, sky.round.z);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      positions.push(sky.round.x + sky.round.r * Math.cos(a), y, sky.round.z + sky.round.r * Math.sin(a));
    }
    for (let i = 0; i < n; i++) indices.push(base, base + 1 + i, base + 1 + ((i + 1) % n));
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

export function createLuminaires(options: LuminairesOptions): Luminaires {
  const cfg = options.cfg ?? dreamConfig;
  const { scene, spec } = options;
  const period = spec.period;

  const layerGain: number[] = Array.from({ length: cfg.world.layerCount }, () => cfg.lighting.lamp.default);
  const skyGain = { value: cfg.render.skylightEmissive };
  const lampEmissive = {
    value: (cfg.render.lampEmissive[0] + cfg.render.lampEmissive[1]) / 2,
  };

  const fogColor = { value: new THREE.Color(cfg.palette.fogWhite) };
  const fogDensity = { value: cfg.render.fogDensityDay as number };

  const lampGeometry = buildLampGeometry(spec);
  const lampMaterial = new THREE.ShaderMaterial({
    name: 'LampBatch',
    uniforms: {
      uLayerGain: { value: layerGain },
      uLampColor: { value: new THREE.Color(cfg.palette.lampWhite) },
      uFixture: { value: new THREE.Color(cfg.palette.tileGrout).multiplyScalar(0.55) },
      uEmissive: lampEmissive,
      uFogColor: fogColor,
      uFogDensity: fogDensity,
    },
    vertexShader: LAMP_VERTEX,
    fragmentShader: LAMP_FRAGMENT,
  });
  const lamps = new THREE.InstancedMesh(lampGeometry, lampMaterial, MAX_TILES);
  lamps.name = 'tile-lamps';
  lamps.count = 0;
  lamps.frustumCulled = true;
  if (options.mirrorLayer !== undefined) lamps.layers.enable(options.mirrorLayer);
  scene.add(lamps);

  const skyGeometry = buildSkylightGeometry(spec, cfg);
  const skyMaterial = new THREE.ShaderMaterial({
    name: 'SkylightGlass',
    uniforms: {
      uSkyColor: { value: new THREE.Color(cfg.palette.skyWhite) },
      uSkyGain: skyGain,
      uOpacity: { value: cfg.surface.skylightOpacity },
      uFogColor: fogColor,
      uFogDensity: fogDensity,
    },
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const sky = new THREE.InstancedMesh(skyGeometry, skyMaterial, MAX_TILES);
  sky.name = 'skylight-glass';
  sky.count = 0;
  sky.frustumCulled = true;
  sky.renderOrder = 1;
  scene.add(sky);

  const offset = new THREE.Matrix4();

  return {
    layerGain,
    skyGain,
    skyColor: skyMaterial.uniforms.uSkyColor as { value: THREE.Color },
    lampEmissive,
    lampColor: lampMaterial.uniforms.uLampColor as { value: THREE.Color },
    fixtureColor: lampMaterial.uniforms.uFixture as { value: THREE.Color },
    counts: {
      lamps: spec.lamps.length,
      dead: spec.lamps.filter((lamp) => lamp.dead).length,
      skylights: spec.skylights.length,
    },
    update(tiles: readonly TileRef[], _time: number): void {
      let count = 0;
      for (const tile of tiles) {
        if (count >= MAX_TILES) break;
        offset.makeTranslation(tile.tx * period, 0, tile.tz * period);
        lamps.setMatrixAt(count, offset);
        sky.setMatrixAt(count, offset);
        count++;
      }
      lamps.count = count;
      sky.count = count;
      lamps.instanceMatrix.needsUpdate = true;
      sky.instanceMatrix.needsUpdate = true;
      if (count > 0) {
        lamps.computeBoundingSphere();
        sky.computeBoundingSphere();
      }

      const fog = scene.fog as THREE.FogExp2 | null;
      if (fog) {
        fogDensity.value = fog.density;
        fogColor.value.copy(fog.color);
      }
    },
    dispose(): void {
      scene.remove(lamps);
      scene.remove(sky);
      lamps.dispose();
      sky.dispose();
      lampGeometry.dispose();
      skyGeometry.dispose();
      lampMaterial.dispose();
      skyMaterial.dispose();
    },
  };
}
