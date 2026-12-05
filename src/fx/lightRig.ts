import * as THREE from 'three';
import { dreamConfig, type DreamConfig } from '../core/dreamConfig';
import type { Atmosphere } from '../control/atmosphere';
import type { Luminaires } from '../world/luminaires';
import { createKelvinLUT, type StructureMaterials } from '../world/materials';
import { MIRROR_LAYER, type WaterSurface } from '../world/water';
import { createTorchCone, type TorchCone } from './torchCone';

/**
 * lightRig.ts —— 照明参数链的唯一持有者（SPEC §2.9 / §3.5）。
 *
 * 三条交互轴（时间 / 灯光 / 手电）每帧只写 uniform 与材质属性：
 * 不增删光源、不切 light.visible、不改 castShadow、不重建 PMREM / 几何，
 * 因此 `renderer.info.programs.length` 在整个交互过程中恒定。
 *
 * 合成规则（SPEC §1.1）：章节与时间是两条互不越界的轴，凡两边都要改的量一律相乘：
 *   雾密度 = mix(夜, 昼, dayness) × atmosphere.fogBias
 *   雾色   = mix(nightFog, atmosphere.fogColor, dayness^fogMixExp)
 * 章节只动色板权重 / 雾偏置 / 后处理强度；时间只动自然光、曝光与雾的昼夜端点。
 */

/** dayGain = floor + span · k^exponent，k = (1 − cos(2πt/24)) / 2；0 点最低但 > 0。 */
export function dayFactor(t: number, cfg: DreamConfig = dreamConfig): number {
  const d = cfg.lighting.day;
  const k = (1 - Math.cos((2 * Math.PI * t) / 24)) / 2;
  return d.floor + d.span * Math.pow(Math.max(0, k), d.exponent);
}

/** 正午 6200K / 晨昏 3400K / 0 点 7800K；纯函数，可单测。 */
export function kelvinAt(t: number, cfg: DreamConfig = dreamConfig): number {
  const k = cfg.lighting.kelvin;
  const h = ((t % 24) + 24) % 24;
  const keys: [number, number][] = [
    [0, k.midnight],
    [k.dawnHour, k.dusk],
    [12, k.noon],
    [k.duskHour, k.dusk],
    [24, k.midnight],
  ];
  for (let i = 0; i < keys.length - 1; i++) {
    const [h0, k0] = keys[i]!;
    const [h1, k1] = keys[i + 1]!;
    if (h >= h0 && h <= h1) {
      const u = h1 > h0 ? (h - h0) / (h1 - h0) : 0;
      const s = u * u * (3 - 2 * u);
      return k0 + (k1 - k0) * s;
    }
  }
  return k.midnight;
}

export interface LightRigSnapshot {
  t: number;
  L: number;
  T: number;
  day: number;
  K: number;
  /** 实际写进 uniform 的两个通道增益。 */
  dayGain: number;
  lampGain: number;
  skyGain: number;
  shaftGain: number;
  exposure: number;
  envIntensity: number;
  torchOn: boolean;
  torchCandela: number;
}

/** 验收 / 调参用：直接指定某几个量（null = 恢复由滑块驱动）。 */
export interface LightRigManual {
  dayGain?: number;
  lampGain?: number;
  skyGain?: number;
  shaftGain?: number;
  envIntensity?: number;
  hemiIntensity?: number;
  exposure?: number;
}

/** 后处理白平衡的写入端（pipeline 满足这个形状）。 */
export interface WhiteBalanceSink {
  setWhiteBalance(r: number, g: number, b: number): void;
}

export interface LightRigOptions {
  renderer: THREE.WebGLRenderer;
  camera: THREE.Camera;
  materials: StructureMaterials;
  luminaires: Luminaires;
  shafts: { readonly gain: { value: number } };
  atmosphere: Atmosphere;
  water?: WaterSurface;
  whiteBalance?: WhiteBalanceSink;
}

/** 照明参数链的唯一持有者：每帧只写 uniform 与材质属性，真实光源数量恒定。 */
export interface LightRig {
  setTime(hours: number): void;
  setLamp(gain: number): void;
  /** 关闭 = intensity 0，禁止改 light.visible。 */
  setTorch(on: boolean): void;
  setTorchGain(gain: number): void;
  update(dt: number): void;
  snapshot(): LightRigSnapshot;
  setManual(manual: LightRigManual | null): void;
  readonly torch: THREE.SpotLight;
  readonly cone: TorchCone;
  dispose(): void;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function createLightRig(
  scene: THREE.Scene,
  materials: StructureMaterials,
  cfg: DreamConfig = dreamConfig,
  options: LightRigOptions,
): LightRig {
  const L = cfg.lighting;
  const lut = createKelvinLUT(L.kelvin.dusk, L.kelvin.midnight, L.kelvin.lutSteps);

  const nightFog = new THREE.Color(cfg.palette.nightFog);
  const moonBlue = new THREE.Color(cfg.palette.moonBlue);
  const fogColor = new THREE.Color(cfg.palette.fogWhite);
  const skyColor = new THREE.Color(cfg.palette.skyWhite);
  const sunColor = new THREE.Color(cfg.palette.skyWhite);
  const fixtureBase = new THREE.Color(cfg.palette.tileGrout).multiplyScalar(0.55);

  // 真实光源：半球光 + 天窗方向光由 Engine 装配，这里只找出来改强度 / 颜色（不新增不删除）
  let hemisphere: THREE.HemisphereLight | null = null;
  let sun: THREE.DirectionalLight | null = null;
  scene.traverse((object) => {
    if ((object as THREE.HemisphereLight).isHemisphereLight) hemisphere = object as THREE.HemisphereLight;
    else if ((object as THREE.DirectionalLight).isDirectionalLight) sun = object as THREE.DirectionalLight;
  });

  // 常驻手电：启动时就存在（intensity 0），它的 shader 变体在第一帧就编好
  const torch = new THREE.SpotLight(
    cfg.palette.torchWarm,
    0,
    L.torch.distance,
    L.torch.angle,
    L.torch.penumbra,
    L.torch.decay,
  );
  torch.name = 'torch';
  torch.castShadow = false;
  torch.layers.enable(MIRROR_LAYER);
  const target = new THREE.Object3D();
  target.name = 'torch-target';
  scene.add(torch);
  scene.add(target);
  torch.target = target;

  const cone = createTorchCone(cfg);
  scene.add(cone.mesh);

  // 倒影里的手电：镜像 pass 之前把灯位沿该池水面做 Y 镜像，渲完还原（SPEC §2.9）
  const savedTorch = new THREE.Vector3();
  const savedTarget = new THREE.Vector3();
  options.water?.setMirrorHook({
    before(poolY: number): void {
      savedTorch.copy(torch.position);
      savedTarget.copy(target.position);
      torch.position.y = 2 * poolY - torch.position.y;
      target.position.y = 2 * poolY - target.position.y;
      torch.updateMatrixWorld(true);
      target.updateMatrixWorld(true);
    },
    after(): void {
      torch.position.copy(savedTorch);
      target.position.copy(savedTarget);
      torch.updateMatrixWorld(true);
      target.updateMatrixWorld(true);
    },
  });

  let hours: number = L.time.default;
  let lampSlider: number = L.lamp.default;
  let torchOn: boolean = L.torch.on;
  let torchGain: number = L.torch.gain;
  let manual: LightRigManual | null = null;

  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const snap: LightRigSnapshot = {
    t: hours,
    L: lampSlider,
    T: torchGain,
    day: 1,
    K: L.kelvin.noon,
    dayGain: 1,
    lampGain: lampSlider,
    skyGain: cfg.render.skylightEmissive,
    shaftGain: cfg.render.shafts.opacity,
    exposure: cfg.render.exposureDay,
    envIntensity: cfg.render.envMapIntensity,
    torchOn,
    torchCandela: 0,
  };

  return {
    torch,
    cone,
    setTime(h: number): void {
      hours = Math.min(L.time.max, Math.max(L.time.min, h));
    },
    setLamp(gain: number): void {
      lampSlider = clamp01(gain);
    },
    setTorch(on: boolean): void {
      torchOn = on;
    },
    setTorchGain(gain: number): void {
      torchGain = clamp01(gain);
    },
    setManual(next: LightRigManual | null): void {
      manual = next;
    },
    update(_dt: number): void {
      const day = dayFactor(hours, cfg);
      const kelvin = kelvinAt(hours, cfg);
      const [kr, kg, kb] = lut(kelvin);

      const dayGain = manual?.dayGain ?? day;
      const lampGain = manual?.lampGain ?? Math.pow(lampSlider, L.lamp.gainExp);
      // 灯亮着时房间仍有反射与打底光（IBL 探针里本来就有灯带）
      const lightLevel = clamp01(Math.max(dayGain, lampGain * L.lamp.envShare));
      const dayness = clamp01((dayGain - L.day.floor) / L.day.span);
      const mix = Math.pow(dayness, L.fogMixExp);

      // ── 双通道烘焙的两个增益（SPEC §1.4-2 / §2.9）──
      materials.uniforms.uDayGain.value = dayGain;
      materials.uniforms.uLampGain.value = lampGain;

      // ── 灯面：逐层增益只写 uniform 数组；L=0 时全置 0（不再发光、不再喂 bloom）──
      const layerGain = options.luminaires.layerGain;
      for (let i = 0; i < layerGain.length; i++) layerGain[i] = lampGain;

      // 熄灭灯的灯具面板跟着房间亮度走（0 点关灯时面板不能还发白）
      options.luminaires.fixtureColor.value
        .copy(fixtureBase)
        .multiplyScalar(Math.max(lightLevel, 0.04));

      // ── 天窗：emissive = kelvinRGB × (base + gain · dayGain) ──
      const skyGain = manual?.skyGain ?? L.skylight.base + L.skylight.gain * dayGain;
      options.luminaires.skyGain.value = skyGain;
      skyColor.setRGB(kr, kg, kb, THREE.SRGBColorSpace);
      options.luminaires.skyColor.value.copy(skyColor);

      // ── 光柱：∝ dayGain^1.5，入夜迅速消失 ──
      const shaftGain =
        manual?.shaftGain ?? cfg.render.shafts.opacity * Math.pow(dayGain, L.shaftExponent);
      options.shafts.gain.value = shaftGain;

      // ── IBL / 半球光 / 方向光：只改强度与颜色 ──
      const envIntensity = manual?.envIntensity ?? cfg.render.envMapIntensity * lightLevel;
      scene.environmentIntensity = envIntensity;
      if (hemisphere) {
        hemisphere.intensity =
          manual?.hemiIntensity ??
          cfg.render.hemisphere.intensity * lightLevel + L.nightAmbient * (1 - dayness);
      }
      if (sun) {
        sun.intensity = cfg.render.sunIntensityMax * (L.moonFloor + (1 - L.moonFloor) * dayGain);
        sunColor.setRGB(kr, kg, kb, THREE.SRGBColorSpace).lerp(moonBlue, 1 - clamp01(dayness / 0.25));
        sun.color.copy(sunColor);
      }

      // ── 雾与曝光：章节偏置 × 时间端点（相乘，不覆盖）──
      fogColor.copy(nightFog).lerp(options.atmosphere.state.fogColor, mix);
      const density =
        (cfg.render.fogDensityNight + (cfg.render.fogDensityDay - cfg.render.fogDensityNight) * dayness) *
        options.atmosphere.state.fogBias;
      const fog = scene.fog as THREE.FogExp2 | null;
      if (fog) {
        fog.color.copy(fogColor);
        fog.density = density;
      }
      if (scene.background instanceof THREE.Color) scene.background.copy(fogColor);
      cone.setFogDensity(density);

      // 曝光补偿跟随**实际光照水平**（自然光与灯光取较大者），不是只看时间：
      // 0 点 + 灯全关才是"极暗"（曝光抬到夜里那档）；0 点但灯还亮着时房间并不暗，
      // 再抬曝光会把灯照的面推回白天亮度。仍然是两条轴的合成规则，不看画面内容（SPEC §1.7-13）。
      const exposureMix = clamp01(Math.max(dayness, lampGain * L.lamp.envShare));
      const exposure =
        manual?.exposure ??
        cfg.render.exposureNight + (cfg.render.exposureDay - cfg.render.exposureNight) * exposureMix;
      options.renderer.toneMappingExposure = exposure;

      // ── 时间白平衡（线性域 ±6%）：夜里不加大，否则会把 torchWarm 暖光一起拉蓝 ──
      if (options.whiteBalance) {
        const avg = Math.max(1e-4, (kr + kg + kb) / 3);
        const max = cfg.render.post.whiteBalanceMax;
        const gain = (v: number): number =>
          1 + max * Math.max(-1, Math.min(1, (v / avg - 1) / 0.05)) * dayness;
        options.whiteBalance.setWhiteBalance(gain(kr), gain(kg), gain(kb));
      }

      // ── 手电：常驻 SpotLight，关闭 = intensity 0（绝不改 visible）──
      // 灯挂在相机右下方（SPEC §2.9"挂在相机下"）：与相机同轴时看不到光束，偏移后才像手里拿着的手电
      options.camera.getWorldDirection(forward);
      right.set(1, 0, 0).applyQuaternion(options.camera.quaternion);
      up.set(0, 1, 0).applyQuaternion(options.camera.quaternion);
      torch.position
        .copy(options.camera.position)
        .addScaledVector(right, L.torch.offset.right)
        .addScaledVector(up, -L.torch.offset.down);
      target.position.copy(torch.position).addScaledVector(forward, 10);
      const candela = torchOn ? L.torch.maxCandela * Math.pow(torchGain, L.torch.gainExp) : 0;
      torch.intensity = candela;
      torch.updateMatrixWorld(true);
      target.updateMatrixWorld(true);

      cone.mesh.position.copy(torch.position);
      cone.mesh.quaternion.copy(options.camera.quaternion);
      cone.setOpacity(torchOn ? L.torch.coneOpacity * torchGain * (1 - L.torch.coneDayFade * lightLevel) : 0);

      // 手电落水（S11）：水面是不透明程序化着色，池底的真实受光被挡住，光斑要单独传给水
      options.water?.setTorch(
        torch.position,
        forward,
        torchOn ? torchGain : 0,
        torch.angle,
        torch.penumbra,
      );

      snap.t = hours;
      snap.L = lampSlider;
      snap.T = torchGain;
      snap.day = day;
      snap.K = kelvin;
      snap.dayGain = dayGain;
      snap.lampGain = lampGain;
      snap.skyGain = skyGain;
      snap.shaftGain = shaftGain;
      snap.exposure = exposure;
      snap.envIntensity = envIntensity;
      snap.torchOn = torchOn;
      snap.torchCandela = candela;
    },
    snapshot(): LightRigSnapshot {
      return { ...snap };
    },
    dispose(): void {
      options.water?.setMirrorHook(null);
      scene.remove(torch);
      scene.remove(target);
      torch.dispose();
      cone.dispose();
    },
  };
}
