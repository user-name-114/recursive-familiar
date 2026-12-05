import type { DreamConfig } from '../core/dreamConfig';
import type { ModuleSpec } from './moduleSpec';

export interface LightBake {
  /** 白天通道：天窗自然光分布 + 环境项 × AO。 */
  day: Float32Array;
  /** 灯光通道：Σ 顶灯衰减（最近 K 盏）× 遮挡 × AO。 */
  lamp: Float32Array;
}

/**
 * 双通道顶点光烘焙（SPEC §1.4-2）。两个通道互不干扰，
 * 打包进一个 vec2 属性 aLightBA（x = day，y = lamp）；只算一个模块，平铺复用。
 * 值域锁在 ≤ 1.0，正好落在 bloom 阈值之下。
 */
export function bakeLight(_spec: ModuleSpec, _cfg: DreamConfig): LightBake {
  throw new Error('bakeLight 未实现：S4');
}
