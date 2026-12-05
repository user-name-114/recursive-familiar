export interface Variant {
  /** 板/墙在 tileWhite / lavender / roseWash 之间偏移。 */
  tint: string;
  lampTemp: 'cold' | 'neutral' | 'sick';
  /** 水面偏移（m）；'dry' 表示干涸（水面降到池底）。 */
  waterLevel: number | 'dry';
  propSeed: number;
  signage: number;
  fogBias: number;
}

/**
 * variant = hash(tx, tz, seed)：坐标即记忆（SPEC §2.4）。
 * 纯函数、可回看；**只改外观与装饰层，绝不改结构层**。
 */
export function variantAt(_tx: number, _tz: number, _seed: number): Variant {
  throw new Error('variantAt 未实现：S7');
}
