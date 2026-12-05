import type { DreamConfig } from '../core/dreamConfig';
import type { ModuleSpec } from './moduleSpec';

/** 装饰与符号（实例化）：盆栽 / 泳圈 / 鸭 / 浮床 / 办公椅 / EXIT / 挂钟 / 断栏杆 / CRT … */
export interface PropBatches {
  readonly count: number;
}

/** 全部挂在 ModuleSpec 的具名锚点上，禁止随机撒在任意浮点位置。 */
export function buildProps(_spec: ModuleSpec, _cfg: DreamConfig): PropBatches {
  throw new Error('buildProps 未实现：S6');
}
