import { dreamConfig } from './dreamConfig';

export type QualityTier = 'high' | 'medium' | 'low';

export const QUALITY = dreamConfig.quality;
export type QualityPreset = (typeof QUALITY)[QualityTier];

/**
 * 设备检测 + URL 覆盖（`?q=high|medium|low`）。
 * S8 补齐真机判定与运行期自动降级。
 */
export function detectQuality(search: string): QualityTier {
  const override = new URLSearchParams(search).get('q');
  if (override === 'high' || override === 'medium' || override === 'low') return override;

  const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
  if (mobile) return 'low';

  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  if (memory <= 4) return 'medium';
  return 'high';
}
