import * as THREE from 'three';
import { dreamConfig, type DreamConfig } from '../core/dreamConfig';

/**
 * materials.ts —— 材质工厂 + 程序化纹理（瓷砖三件套）+ kelvinToRGB + lightmapPatch 注入。
 *
 * 三条硬规则（SPEC §1.3 / §1.4）：
 * 1. 纹理全部运行时程序化生成（DataTexture），仓库里没有任何外部贴图；
 * 2. 世界锚定 UV 在着色器里由世界坐标 / 砖单元算出，跨 tile 接缝上砖格连续；
 * 3. 双通道烘焙注入走 emissive（加光），**不走 vertexColors 乘 albedo** ——
 *    手电这类真实直射光在关灯 / 深夜里才照得亮角落。
 */

export interface LightmapUniforms {
  /** 白天通道增益（时间轴）：S9 由 lightRig 写。 */
  uDayGain: { value: number };
  /** 灯光通道增益（每层灯光滑块）：S9 由 lightRig 写。 */
  uLampGain: { value: number };
}

export interface StructureMaterials {
  /** 所有结构批次共用一个材质（同一个 program）：楼板 / 池体 / 屋面 / 柱 / 梯段 / 爬梯。 */
  layer: THREE.MeshStandardMaterial;
  /** 两个通道的增益：所有材质共享同一组 uniform 对象，写一次全场生效。 */
  uniforms: LightmapUniforms;
  textures: { map: THREE.DataTexture; roughnessMap: THREE.DataTexture; normalMap: THREE.DataTexture };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function srgbEncode(v: number): number {
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

/** 确定性 hash → 0..1（禁止 Math.random）。 */
function hash01(a: number, b: number, c: number): number {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Kelvin → RGB（Tanner Helland 近似），返回 sRGB 编码的 0..1。
 * 纯函数；S9 的 lightRig 用它给天窗 / 灯 / 雾上色。
 */
export function kelvinToRGB(kelvin: number): [number, number, number] {
  const t = Math.min(40000, Math.max(1000, kelvin)) / 100;
  let r: number;
  let g: number;
  let b: number;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    b = 255;
  }
  return [clamp01(r / 255), clamp01(g / 255), clamp01(b / 255)];
}

/** 启动时预生成查找表（SPEC §2.9）：返回 kelvin → sRGB 0..1 的线性插值采样器。 */
export function createKelvinLUT(min: number, max: number, steps: number): (kelvin: number) => [number, number, number] {
  const table: [number, number, number][] = [];
  for (let i = 0; i < steps; i++) {
    table.push(kelvinToRGB(min + ((max - min) * i) / Math.max(1, steps - 1)));
  }
  return (kelvin: number): [number, number, number] => {
    const f = clamp01((kelvin - min) / (max - min)) * (steps - 1);
    const i0 = Math.min(steps - 2, Math.floor(f));
    const t = f - i0;
    const a = table[i0]!;
    const c = table[i0 + 1]!;
    return [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t];
  };
}

/**
 * 程序化瓷砖三件套（albedo / roughness / normal），一个重复单元 = tilesPerUnit 块砖。
 *
 * albedo 存的是**相对 tileWhite 的比值**（材质 color 固定为 tileWhite，顶点色再乘相对染色），
 * 所以同一个材质既能出白砖也能出池蓝砖。砖缝比值按线性空间算，再编码成 sRGB 存进贴图。
 */
function createTileTextures(cfg: DreamConfig, maxAnisotropy: number): StructureMaterials['textures'] {
  const size = cfg.surface.textureSize;
  const perUnit = cfg.surface.tilesPerUnit;
  const unit = cfg.world.tile * perUnit;
  const tilePx = size / perUnit;
  const half = Math.max(1, Math.round(((cfg.surface.grout / unit) * size) / 2));
  const bevel = half + 2;
  const jitter = cfg.surface.tileJitter;

  const white = new THREE.Color(cfg.palette.tileWhite);
  const grout = new THREE.Color(cfg.palette.tileGrout);
  // 线性空间的反照率比值：albedo = 材质基色 × 贴图 × 顶点色
  const ratio = [grout.r / white.r, grout.g / white.g, grout.b / white.b];

  const height = new Float32Array(size * size);
  const albedo = new Uint8Array(size * size * 4);
  const rough = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const ty = Math.floor(y / tilePx);
    const fy = y + 0.5 - ty * tilePx;
    const dy = Math.min(fy, tilePx - fy);
    for (let x = 0; x < size; x++) {
      const tx = Math.floor(x / tilePx);
      const fx = x + 0.5 - tx * tilePx;
      const dx = Math.min(fx, tilePx - fx);
      const h = smoothstep(half, bevel, Math.min(dx, dy));
      const i = y * size + x;
      height[i] = h;

      const face = 1 - jitter * hash01(tx, ty, perUnit);
      const o = i * 4;
      albedo[o] = Math.round(srgbEncode(ratio[0]! + (face - ratio[0]!) * h) * 255);
      albedo[o + 1] = Math.round(srgbEncode(ratio[1]! + (face - ratio[1]!) * h) * 255);
      albedo[o + 2] = Math.round(srgbEncode(ratio[2]! + (face - ratio[2]!) * h) * 255);
      albedo[o + 3] = 255;

      // three 读 G 通道作粗糙度（与 ORM 贴图兼容）；B 通道是金属度，保持 0
      const r = cfg.surface.roughness.grout + (cfg.surface.roughness.tile - cfg.surface.roughness.grout) * h;
      rough[o] = 255;
      rough[o + 1] = Math.round(clamp01(r) * 255);
      rough[o + 2] = 0;
      rough[o + 3] = 255;
    }
  }

  // 法线贴图：砖缝是凹下去的（高度 0），砖面是平的（高度 1）
  const normal = new Uint8Array(size * size * 4);
  const slope = cfg.surface.normalScale * 1.5;
  for (let y = 0; y < size; y++) {
    const yu = ((y + 1) % size) * size;
    const yd = ((y - 1 + size) % size) * size;
    for (let x = 0; x < size; x++) {
      const xr = (x + 1) % size;
      const xl = (x - 1 + size) % size;
      const nx = -(height[y * size + xr]! - height[y * size + xl]!) * slope;
      const ny = -(height[yu + x]! - height[yd + x]!) * slope;
      const inv = 1 / Math.hypot(nx, ny, 1);
      const o = (y * size + x) * 4;
      normal[o] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      normal[o + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      normal[o + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      normal[o + 3] = 255;
    }
  }

  const make = (data: Uint8Array, colorSpace: THREE.ColorSpace): THREE.DataTexture => {
    const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    // 白色地面在掠射角下没有各向异性过滤会立刻闪成一片噪点（SPEC §1.3）
    texture.anisotropy = Math.max(1, Math.min(cfg.surface.anisotropy, maxAnisotropy));
    texture.colorSpace = colorSpace;
    texture.needsUpdate = true;
    return texture;
  };

  return {
    // albedo 必须 sRGB；normal / roughness 必须保持 NoColorSpace
    map: make(albedo, THREE.SRGBColorSpace),
    roughnessMap: make(rough, THREE.NoColorSpace),
    normalMap: make(normal, THREE.NoColorSpace),
  };
}

const VERTEX_PARS = /* glsl */ `
attribute vec2 aLightBA;
attribute float aMatte;
uniform float uTileScale;
varying vec2 vRfLight;
varying float vRfMatte;
`;

/**
 * 世界锚定 UV：在着色器里由世界坐标 / 砖单元算出（SPEC §1.3-1）。
 * 减掉实例平移（tile 偏移）是为了 float32 精度：周期是砖单元的整数倍，
 * 所以砖格依然跨 tile 连续，而 UV 数值始终落在 ±160 之内。
 */
const VERTEX_UV = /* glsl */ `
{
	vec4 rfWorld = vec4( position, 1.0 );
	#ifdef USE_INSTANCING
		rfWorld = instanceMatrix * rfWorld;
		rfWorld.xyz -= instanceMatrix[ 3 ].xyz;
	#endif
	rfWorld = modelMatrix * rfWorld;
	vec3 rfAxis = abs( normal );
	vec2 rfUv = ( rfAxis.y >= rfAxis.x && rfAxis.y >= rfAxis.z )
		? rfWorld.xz
		: ( rfAxis.x >= rfAxis.z ? rfWorld.zy : rfWorld.xy );
	rfUv *= uTileScale;
	#ifdef USE_MAP
		vMapUv = rfUv;
	#endif
	#ifdef USE_ROUGHNESSMAP
		vRoughnessMapUv = rfUv;
	#endif
	#ifdef USE_NORMALMAP
		vNormalMapUv = rfUv;
	#endif
}
`;

const FRAGMENT_PARS = /* glsl */ `
uniform float uDayGain;
uniform float uLampGain;
uniform float uMatteRoughness;
varying vec2 vRfLight;
varying float vRfMatte;
`;

const FRAGMENT_MAP = /* glsl */ `
#ifdef USE_MAP
	vec4 sampledDiffuseColor = texture2D( map, vMapUv );
	// 板底是哑面混凝土：不画砖格
	sampledDiffuseColor.rgb = mix( sampledDiffuseColor.rgb, vec3( 1.0 ), vRfMatte );
	diffuseColor *= sampledDiffuseColor;
#endif
`;

const FRAGMENT_ROUGHNESS = /* glsl */ `
float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
	vec4 texelRoughness = texture2D( roughnessMap, vRoughnessMapUv );
	// three 读 G 通道作粗糙度（与 ORM 贴图兼容）
	roughnessFactor *= texelRoughness.g;
#endif
roughnessFactor = mix( roughnessFactor, uMatteRoughness, vRfMatte );
`;

const FRAGMENT_NORMAL = /* glsl */ `
#include <normal_fragment_maps>
normal = normalize( mix( normal, nonPerturbedNormal, vRfMatte ) );
`;

const FRAGMENT_EMISSIVE = /* glsl */ `
#include <emissivemap_fragment>
// 双通道烘焙注入（SPEC §1.4-2）：等价于一张 lightmap 的加光，albedo 保持完整
totalEmissiveRadiance += diffuseColor.rgb * ( vRfLight.x * uDayGain + vRfLight.y * uLampGain );
`;

/**
 * 所有结构材质共用同一段 onBeforeCompile 注入（SPEC §1.4-2）。
 * 注入内容只依赖 uniform，不随交互改变 → programCount 恒定。
 */
export function applyLightmapPatch(material: THREE.Material, uniforms: LightmapUniforms, cfg: DreamConfig): void {
  const unit = cfg.world.tile * cfg.surface.tilesPerUnit;
  const tileScale = { value: 1 / unit };
  const matteRoughness = { value: cfg.surface.roughness.matte };

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uDayGain = uniforms.uDayGain;
    shader.uniforms.uLampGain = uniforms.uLampGain;
    shader.uniforms.uTileScale = tileScale;
    shader.uniforms.uMatteRoughness = matteRoughness;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERTEX_PARS)
      .replace('#include <uv_vertex>', '#include <uv_vertex>\n' + VERTEX_UV)
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n\tvRfLight = aLightBA;\n\tvRfMatte = aMatte;\n',
      );

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAGMENT_PARS)
      .replace('#include <map_fragment>', FRAGMENT_MAP)
      .replace('#include <roughnessmap_fragment>', FRAGMENT_ROUGHNESS)
      .replace('#include <normal_fragment_maps>', FRAGMENT_NORMAL)
      .replace('#include <emissivemap_fragment>', FRAGMENT_EMISSIVE);
  };
}

export function createStructureMaterials(
  cfg: DreamConfig = dreamConfig,
  renderer?: THREE.WebGLRenderer,
): StructureMaterials {
  const unit = cfg.world.tile * cfg.surface.tilesPerUnit;
  if (Math.abs(cfg.world.period / unit - Math.round(cfg.world.period / unit)) > 1e-6) {
    // 周期必须是砖单元的整数倍，否则跨 tile 接缝上砖格会错位（SPEC §2.2）
    throw new Error('world.period (' + cfg.world.period + ') 必须是砖单元 (' + unit + ') 的整数倍');
  }

  const maxAnisotropy = renderer ? renderer.capabilities.getMaxAnisotropy() : 1;
  const textures = createTileTextures(cfg, maxAnisotropy);
  const uniforms: LightmapUniforms = {
    uDayGain: { value: 1 },
    uLampGain: { value: cfg.lighting.lamp.default },
  };

  const layer = new THREE.MeshStandardMaterial({
    // 基色不取纯白，否则反射看不见（SPEC §1.2）
    color: new THREE.Color(cfg.palette.tileWhite),
    map: textures.map,
    roughnessMap: textures.roughnessMap,
    normalMap: textures.normalMap,
    normalScale: new THREE.Vector2(cfg.surface.normalScale, cfg.surface.normalScale),
    // 粗糙度由 roughnessMap 的 G 通道给出（砖面 0.30 / 缝 0.75）
    roughness: 1,
    metalness: 0,
    // 顶点色是相对 tileWhite 的染色（池体 poolBlue / 板底 tileGrout），不是光照
    vertexColors: true,
  });
  applyLightmapPatch(layer, uniforms, cfg);

  return { layer, uniforms, textures };
}
