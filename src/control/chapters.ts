import type { DreamConfig } from '../core/dreamConfig';

export type Chapter = 'ARRIVAL' | 'RECOGNITION' | 'SLIP' | 'RETURN';

/**
 * 章节由**相机高度**与**已穿越的周期数**共同驱动，不是隐形触发盒。
 * 切换是 dreamConfig.chapterCurves 的 2~4 s 插值。
 */
export function chapterAt(_y: number, _tileCount: number, _cfg: DreamConfig): Chapter {
  throw new Error('chapterAt 未实现：S7');
}
