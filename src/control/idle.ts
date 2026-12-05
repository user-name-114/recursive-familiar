import type { DreamConfig } from '../core/dreamConfig';

export interface IdleWatcher {
  /** 任意输入立刻交还控制权。 */
  poke(): void;
  update(dt: number): boolean;
}

/** 空闲 20 s 进入展示模式：缓慢前飞 + 微转（展会循环播放需要）。 */
export function createIdleWatcher(_cfg: DreamConfig): IdleWatcher {
  throw new Error('createIdleWatcher 未实现：S7');
}
