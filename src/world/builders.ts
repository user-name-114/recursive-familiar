import type { DreamConfig } from '../core/dreamConfig';
import type { ModuleSpec } from './moduleSpec';

/**
 * ModuleSpec → 几何批次。S3/S6 填充：
 * slabTop / slabBottom / column / poolWall / poolBottom / lampStrip /
 * stair / ladder / plant / float / symbol / glass / water（≤13 个）。
 */
export interface GeometryBatches {
  readonly count: number;
}

export function buildBatches(_spec: ModuleSpec, _cfg: DreamConfig): GeometryBatches {
  throw new Error('buildBatches 未实现：S3');
}
