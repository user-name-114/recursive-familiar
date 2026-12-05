import type { DreamConfig } from '../core/dreamConfig';

export interface Soundscape {
  /** 首次点击后启动（浏览器自动播放策略）。 */
  start(): void;
  update(params: { dayGain: number; lampGain: number; waterDistance: number; height: number }): void;
}

/**
 * Web Audio 现场合成，不引入音频文件：荧光灯嗡鸣 + 极慢滤波噪声 +
 * 稀疏远距金属回响 + 水面拍击。嗡鸣层与照明面板绑定（灯归零则嗡鸣消失）。
 */
export function createSoundscape(_cfg: DreamConfig): Soundscape {
  throw new Error('createSoundscape 未实现：S8');
}
