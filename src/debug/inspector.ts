import type { DreamConfig } from '../core/dreamConfig';
import type { Engine } from '../core/Engine';
import type { QualityTier } from '../core/Quality';
import type { VerifyReport } from '../core/verify';
import type { ModuleSpec } from '../world/moduleSpec';
import type { StructureMaterials } from '../world/materials';
import type { LightShafts } from '../fx/lightShafts';
import type { Luminaires } from '../world/luminaires';
import type { Props } from '../world/props';
import type { TileField } from '../world/tileField';
import type { WaterSurface } from '../world/water';

/** 自动化/调试句柄：截图与压力脚本通过 window.__RF 读渲染器、配置与自检报告。 */
export interface DebugHandle {
  engine: Engine;
  cfg: DreamConfig;
  tier: QualityTier;
  spec: ModuleSpec;
  tileField: TileField;
  /** 结构材质 + 双通道增益 uniform（S4 验收时用来把 day / lamp 通道分别置 0）。 */
  materials: StructureMaterials;
  /** 水面：唯一镜像实例挂在哪个池、镜像 pass 的 draw call（S5 验收用）。 */
  water: WaterSurface;
  /** 灯带批次 + 天窗玻璃（S6 验收用：每层增益 / 天窗增益 / 灯数）。 */
  luminaires: Luminaires;
  /** 天窗光柱（S6 验收用：quad 数与增益）。 */
  shafts: LightShafts;
  /** 装饰与符号（S6 验收用：每类锚点数量）。 */
  props: Props;
  /** 启动时双通道顶点烘焙耗时（ms）。 */
  bakeMs: number;
  /** 烘焙内部统计：采样点数 / 去重后点数 / 去重耗时 / 主循环耗时（ms）。 */
  bakeStats?: { samples: number; unique: number; dedupMs: number; loopMs: number };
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
