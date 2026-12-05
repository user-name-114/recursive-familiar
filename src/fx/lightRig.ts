import type * as THREE from 'three';
import type { DreamConfig } from '../core/dreamConfig';

/** dayGain = floor + span · k^exponent，k = (1 − cos(2πt/24)) / 2；0 点最低但 > 0。 */
export function dayFactor(_t: number, _cfg: DreamConfig): number {
  throw new Error('dayFactor 未实现：S9');
}

/** 正午 6200K / 晨昏 3400K / 0 点 7800K；纯函数，可单测。 */
export function kelvinAt(_t: number, _cfg: DreamConfig): number {
  throw new Error('kelvinAt 未实现：S9');
}

export interface LightRigSnapshot {
  t: number;
  L: number;
  T: number;
  day: number;
  K: number;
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
}

export function createLightRig(
  _scene: THREE.Scene,
  _materials: unknown,
  _cfg: DreamConfig,
): LightRig {
  throw new Error('createLightRig 未实现：S9');
}
