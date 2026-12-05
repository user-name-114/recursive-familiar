import type { DreamConfig } from '../core/dreamConfig';
import type { Engine } from '../core/Engine';
import type { QualityTier } from '../core/Quality';
import type { VerifyReport } from '../core/verify';
import type { ModuleSpec } from '../world/moduleSpec';
import type { TileField } from '../world/tileField';

/** 自动化/调试句柄：截图与压力脚本通过 window.__RF 读渲染器、配置与自检报告。 */
export interface DebugHandle {
  engine: Engine;
  cfg: DreamConfig;
  tier: QualityTier;
  spec: ModuleSpec;
  tileField: TileField;
  /** 同步渲染一帧并返回自检报告（必须在同一任务内读 drawing buffer）。 */
  measure(): VerifyReport;
  /** 摆相机：位置 + 注视点（S7 飞行接管后仅调试用）。 */
  setCamera(px: number, py: number, pz: number, tx: number, ty: number, tz: number): void;
}

/** 只在 ?debug=1 下挂载；正式体验路径零 UI。 */
export function installDebugHandle(handle: DebugHandle, search: string): void {
  if (!new URLSearchParams(search).has('debug')) return;
  (window as unknown as { __RF?: DebugHandle }).__RF = handle;
}

/**
 * S10 实现：F 键 pick（物件 id / 世界坐标 / 所在 tile 与 variant）、N 键 NoClip、
 * 碰撞盒线框、dump ModuleSpec JSON、照明读数一行、dump 当前帧参数（seed / tile / t / L / T）。
 */
export function installInspector(): void {
  throw new Error('installInspector 未实现：S10');
}
