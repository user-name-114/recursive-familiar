import * as THREE from 'three';
import type { DreamConfig } from '../core/dreamConfig';
import type { Variant } from '../world/variant';
import type { Chapter } from './chapters';

/**
 * atmosphere.ts —— 章节曲线 + 变体轴 → 场景参数（SPEC §1.1 / §2.4）。
 *
 * 章节只动"色板权重 / 雾偏置 / 后处理强度"，变体只动"外观与装饰层"；
 * 两者都只写 uniform 与材质属性，`renderer.info.programs.length` 恒定。
 * 切换全部走 2~4 s 的指数插值，不做硬切。
 *
 * **雾的最终值由 lightRig 合成**（章节偏置 × 时间端点，SPEC §1.1 的相乘规则）：
 * 这里只产出"昼间雾色"与"雾偏置"，不直接写 scene.fog —— 否则时间轴一拨就把章节覆盖掉。
 */

export interface AtmosphereOptions {
  cfg: DreamConfig;
  /** 结构材质基色（tint 轴 + 章节色板权重写这里）。 */
  tint: THREE.Color;
  /** 灯面颜色（lampTemp 轴 + 章节 sickGreen 写这里）。 */
  lampColor: THREE.Color;
  /** 水面高度偏移与干涸开关（waterLevel 轴）。 */
  setWaterLevel(offset: number, dry: boolean): void;
}

export interface AtmosphereState {
  /** 雾密度偏置（章节 fogBias × 变体 fogBias）；lightRig 把它乘到昼 / 夜端点上。 */
  fogBias: number;
  /** 昼间雾色（fogWhite + 章节色板权重）；lightRig 把它与 nightFog 按时间混合。 */
  fogColor: THREE.Color;
  tint: THREE.Color;
  lamp: THREE.Color;
  waterLevel: number;
  dry: boolean;
}

export interface Atmosphere {
  update(dt: number, chapter: Chapter, variant: Variant): void;
  readonly state: AtmosphereState;
}

export function createAtmosphere(options: AtmosphereOptions): Atmosphere {
  const { cfg } = options;
  const p = cfg.palette;
  const v = cfg.variant;

  const white = new THREE.Color(p.tileWhite);
  const fogWhite = new THREE.Color(p.fogWhite);
  const lavender = new THREE.Color(p.lavender);
  const rose = new THREE.Color(p.roseWash);
  const sick = new THREE.Color(p.sickGreen);
  const moon = new THREE.Color(p.moonBlue);
  const lampWhite = new THREE.Color(p.lampWhite);

  const state: AtmosphereState = {
    fogBias: 1,
    fogColor: fogWhite.clone(),
    tint: white.clone(),
    lamp: lampWhite.clone(),
    waterLevel: 0,
    dry: false,
  };
  const targetTint = new THREE.Color();
  const targetFog = new THREE.Color();
  const targetLamp = new THREE.Color();
  const targetTintColor = new THREE.Color();

  return {
    state,
    update(dt: number, chapter: Chapter, variant: Variant): void {
      const curve = cfg.chapters.curves[chapter];
      const k = 1 - Math.exp(-dt / v.blendSeconds);

      // 结构基色：变体 tint + 章节色板权重（都只混一部分，亮度不能掉出白天档）
      targetTintColor.set(variant.tint);
      targetTint
        .copy(white)
        .lerp(targetTintColor, v.tintStrength)
        .lerp(lavender, curve.lavender * v.paletteStrength)
        .lerp(rose, curve.roseWash * v.paletteStrength);
      state.tint.lerp(targetTint, k);
      options.tint.copy(state.tint);

      // 昼间雾色与雾偏置（章节 × 变体）；最终雾由 lightRig 合成
      targetFog
        .copy(fogWhite)
        .lerp(lavender, curve.lavender * v.fogPalette)
        .lerp(rose, curve.roseWash * v.fogPalette);
      state.fogColor.lerp(targetFog, k);
      const targetBias = curve.fogBias * variant.fogBias;
      state.fogBias += (targetBias - state.fogBias) * k;

      // 灯色：变体 lampTemp + 章节 sickGreen
      targetLamp.copy(lampWhite);
      if (variant.lampTemp === 'cold') targetLamp.lerp(moon, 0.12);
      if (variant.lampTemp === 'sick') targetLamp.lerp(sick, 0.85);
      targetLamp.lerp(sick, curve.sickGreen * 0.85);
      state.lamp.lerp(targetLamp, k);
      options.lampColor.copy(state.lamp);

      // 水位：干涸时先下沉，沉到一半后隐藏水面（露出池底瓷砖）
      const dry = variant.waterLevel === 'dry';
      const targetLevel = dry ? -v.drySink : (variant.waterLevel as number);
      state.waterLevel += (targetLevel - state.waterLevel) * k;
      state.dry = dry && state.waterLevel < -v.drySink * 0.5;
      options.setWaterLevel(state.waterLevel, state.dry);
    },
  };
}
