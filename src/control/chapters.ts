import { layerBaseY, type DreamConfig } from '../core/dreamConfig';

export type Chapter = 'ARRIVAL' | 'RECOGNITION' | 'SLIP' | 'RETURN';

/**
 * 高度带：0 = 地面层，1 = 中层（第 1~2 层），2 = 顶层（第 3~5 层）。
 * 章节由**相机高度**与**已穿越的周期数**共同驱动，不是隐形触发盒（SPEC §1.1）。
 */
export function heightBand(y: number, cfg: DreamConfig): 0 | 1 | 2 {
  if (y < layerBaseY(1, cfg)) return 0;
  if (y < layerBaseY(3, cfg)) return 1;
  return 2;
}

/**
 * 章节 = 高度带的函数；地面层再按"已穿越周期数 mod 4"区分 ARRIVAL 与 RETURN：
 * 每穿过 3 个周期回到地面层时是 RETURN（参数渐变回 I，但变体轴保证某一处永久不同）。
 */
export function chapterAt(y: number, tileCount: number, cfg: DreamConfig): Chapter {
  const band = heightBand(y, cfg);
  if (band === 1) return 'RECOGNITION';
  if (band === 2) return 'SLIP';
  return (((tileCount % 4) + 4) % 4) === 3 ? 'RETURN' : 'ARRIVAL';
}
