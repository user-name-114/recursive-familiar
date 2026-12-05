import type { DreamConfig } from '../core/dreamConfig';

export interface IdleWatcher {
  /** 任意输入立刻交还控制权。 */
  poke(): void;
  update(dt: number): boolean;
  readonly idle: boolean;
}

/** 空闲 20 s 进入展示模式：缓慢前飞 + 微转（展会循环播放需要）。 */
export function createIdleWatcher(cfg: DreamConfig): IdleWatcher {
  let idle = false;
  let quiet = 0;
  return {
    get idle(): boolean {
      return idle;
    },
    poke(): void {
      quiet = 0;
      idle = false;
    },
    update(dt: number): boolean {
      quiet += dt;
      if (!idle && quiet >= cfg.flight.idleAfterSec) idle = true;
      return idle;
    },
  };
}
