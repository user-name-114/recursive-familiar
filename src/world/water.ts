import type { DreamConfig } from '../core/dreamConfig';

/** 水面控制器：全场共享唯一一个 Reflector，随相机挪到最近的大池。 */
export interface WaterSurface {
  /** 把唯一镜像实例挪到离相机最近的大池。 */
  attachNearest(): void;
  setMirrorEnabled(enabled: boolean): void;
}

/** 单实例 Reflector + Fresnel + 池底 caustics（SPEC §2.6）。 */
export function createWater(_cfg: DreamConfig): WaterSurface {
  throw new Error('createWater 未实现：S5');
}
