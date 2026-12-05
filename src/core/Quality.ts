import { dreamConfig, type DreamConfig } from './dreamConfig';

export type QualityTier = 'high' | 'medium' | 'low';

export const QUALITY = dreamConfig.quality;
export type QualityPreset = (typeof QUALITY)[QualityTier];

/** 各档位的帧时间预算（ms，p95）：桌面 60 fps，移动端 30 fps（SPEC §5）。 */
export const FRAME_BUDGET_MS: Record<QualityTier, number> = {
  high: 1000 / 60,
  medium: 1000 / 60,
  low: 1000 / 30,
};

const ORDER: QualityTier[] = ['high', 'medium', 'low'];

/**
 * 设备检测 + URL 覆盖（`?q=high|medium|low`）。
 *
 * 判定只看"能不能扛住填充率"：移动端 → low；小内存 / 少核 → medium；其余 high。
 * 显式写了 `?q=` 就不再自动降级（用户明确要这一档）。
 */
export function detectQuality(search: string): { tier: QualityTier; auto: boolean } {
  const override = new URLSearchParams(search).get('q');
  if (override === 'high' || override === 'medium' || override === 'low') {
    return { tier: override, auto: false };
  }

  const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  if (mobile) return { tier: 'low', auto: true };

  const nav = navigator as Navigator & { deviceMemory?: number };
  const memory = nav.deviceMemory ?? 8;
  const cores = nav.hardwareConcurrency ?? 8;
  if (memory <= 4 || cores <= 4) return { tier: 'medium', auto: true };
  return { tier: 'high', auto: true };
}

export interface AutoDegrade {
  /** 每帧喂一次帧时间（ms）。 */
  update(frameMs: number): void;
  readonly tier: QualityTier;
  /** 关闭后不再降级（`?q=` 显式指定档位时用）。 */
  enabled: boolean;
  /** 调试 / 验收：喂合成帧时间，返回降级后的档位。 */
  simulate(frameMs: number, frames?: number): QualityTier;
}

/**
 * 运行期自动降级（SPEC §5 / §9）：p95 帧时间超预算就降一档，**只降不升**（避免来回抖）。
 *
 * 降级只动 render target / uniform / 可见性，不增删光源、不改材质注入，
 * 所以 `renderer.info.programs.length` 在降级前后不变。
 */
export function createAutoDegrade(
  initial: QualityTier,
  apply: (tier: QualityTier) => void,
  cfg: DreamConfig = dreamConfig,
): AutoDegrade {
  let tier: QualityTier = initial;
  let window: number[] = [];
  let elapsed = 0;
  let cooldown = 3; // 启动头几秒在编译 shader / 烘焙，读数不算

  const step = (frameMs: number): void => {
    if (!controller.enabled) return;
    if (cooldown > 0) {
      cooldown -= frameMs / 1000;
      return;
    }
    window.push(frameMs);
    elapsed += frameMs / 1000;
    if (elapsed < 2 || window.length < 30) return;

    const sorted = [...window].sort((a, b) => a - b);
    const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]!;
    window = [];
    elapsed = 0;

    if (p95 <= FRAME_BUDGET_MS[tier]) return;
    const index = ORDER.indexOf(tier);
    if (index >= ORDER.length - 1) return;
    tier = ORDER[index + 1]!;
    cooldown = 2;
    apply(tier);
  };

  const controller: AutoDegrade = {
    get tier(): QualityTier {
      return tier;
    },
    enabled: true,
    update(frameMs: number): void {
      step(Math.min(frameMs, 250));
    },
    simulate(frameMs: number, frames = 120): QualityTier {
      const was = controller.enabled;
      controller.enabled = true;
      cooldown = 0;
      for (let i = 0; i < frames; i++) step(frameMs);
      cooldown = 0;
      controller.enabled = was;
      return tier;
    },
  };

  // cfg 目前只用于读预算表；保留参数以便以后按档位调阈值
  void cfg;
  return controller;
}
