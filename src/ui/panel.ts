import type { DreamConfig } from '../core/dreamConfig';

export interface PanelValues {
  time: number;
  lamp: number;
  torchOn: boolean;
  torchGain: number;
}

export interface Panel {
  /** 控件值是唯一真源：lightRig 只读它、不回写。 */
  readonly values: PanelValues;
  dispose(): void;
}

/**
 * SPEC §3.5 照明面板：DOM 实现，4 个控件，默认收起，Tab 展开/收起，
 * 5 s 无操作淡到 opacity 0.25，拖完滑块必须 blur()（否则方向键被 input 抢走）。
 */
export function createPanel(_cfg: DreamConfig): Panel {
  throw new Error('createPanel 未实现：S9');
}
