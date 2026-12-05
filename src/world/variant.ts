import { dreamConfig, type DreamConfig } from '../core/dreamConfig';

export type VariantAxis = 'tint' | 'lampTemp' | 'waterLevel' | 'fogBias';

export interface Variant {
  /** 板/墙在 tileWhite / lavender / roseWash 之间偏移。 */
  tint: string;
  lampTemp: 'cold' | 'neutral' | 'sick';
  /** 水面偏移（m）；'dry' 表示干涸（水面降到池底）。 */
  waterLevel: number | 'dry';
  fogBias: number;
  /** 本 tile 生效的轴（1~2 个）；原点 tile 为空 —— 起始大厅是基准。 */
  active: VariantAxis[];
}

/** 确定性整数 hash（禁止 Math.random）。 */
function hash32(a: number, b: number, c: number): number {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263) + Math.imul(c | 0, 1274126177)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 2246822519) >>> 0;
  return (h ^ (h >>> 15)) >>> 0;
}

/**
 * variant = hash(tx, tz, seed)：坐标即记忆（SPEC §2.4）。
 * 纯函数、可回看；**只改外观与装饰层，绝不改结构层**。
 *
 * 起始 tile (0,0) 是基准大厅：四个轴全部取中性值。
 * 其余每个 tile 让 1~2 个轴生效 —— "几乎一样，但有一处不对"。
 */
export function variantAt(tx: number, tz: number, seed: number, cfg: DreamConfig = dreamConfig): Variant {
  const neutral: Variant = {
    tint: cfg.variantAxes.tint[0]!,
    lampTemp: 'neutral',
    waterLevel: 0,
    fogBias: 1,
    active: [],
  };
  if (tx === 0 && tz === 0) return neutral;

  const h = hash32(tx, tz, seed);
  const axes: VariantAxis[] = ['tint', 'lampTemp', 'waterLevel', 'fogBias'];
  const first = axes[h % 4]!;
  const second = axes[(h >>> 8) % 4]!;
  const active: VariantAxis[] = first === second ? [first] : [first, second];

  const v: Variant = { ...neutral, active };
  for (const axis of active) {
    const r = (h >>> (16 + axes.indexOf(axis) * 4)) & 0xf;
    if (axis === 'tint') {
      const list = cfg.variantAxes.tint;
      v.tint = list[1 + (r % (list.length - 1))]!;
    } else if (axis === 'lampTemp') {
      const list = cfg.variantAxes.lampTemp;
      v.lampTemp = (list[r % 2 === 0 ? 0 : list.length - 1] as Variant['lampTemp']) ?? 'neutral';
    } else if (axis === 'waterLevel') {
      const list = cfg.variantAxes.waterLevel;
      v.waterLevel = list[r % 4 === 0 ? list.length - 1 : r % 2 === 0 ? 0 : 2]!;
    } else {
      const list = cfg.variantAxes.fogBias;
      v.fogBias = list[r % 2 === 0 ? 0 : list.length - 1]!;
    }
  }
  return v;
}
