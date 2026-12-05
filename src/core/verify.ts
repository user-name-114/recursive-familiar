import type * as THREE from 'three';
import type { PipelineStats } from '../fx/pipeline';
import type { DreamConfig } from './dreamConfig';

/** 运行时自检报告：返回报告，不抛异常中断渲染（SPEC §4.2）。 */
export interface VerifyReport {
  drawCallsMain: number;
  drawCallsMirror: number;
  triangles: number;
  programCount: number;
  meanLuma: number;
  pureWhiteRatio: number;
  /** 扩展字段（SPEC 未列，便于调参时对数）。 */
  saturationRatio: number;
  /** 画面最上方 10%（远景）的平均亮度：用来卡"禁止纯黑背景"。 */
  topLuma: number;
  /**
   * 硬边突刺量：远景（画面上方 seamFarFraction）里某一行相对上下两行的"额外跳变"的最大值。
   * 掠射角下雾梯度本身很陡（相邻行跳变可以到 0.02+），但那是连续坡度；
   * 真正的硬边（几何被 far 平面切断露出来）会表现为单行突刺。
   */
  seamStep: number;
  /** 上述最大突刺所在的行（0 = 画面顶部），便于定位是哪条边露出来了。 */
  seamRow: number;
  paletteOK: boolean;
  fogOK: boolean;
  lumaOK: boolean;
  /** 本次实际取用的亮度区间（白天 / 夜间 / 夜间有灯）。 */
  lumaBand: readonly number[];
  drawCallsOK: boolean;
  trianglesOK: boolean;
  structureViolations: number;
  pass: boolean;
}

export interface VerifyContext {
  /** pipeline.stats：主 pass / 镜像 pass 分开计数。 */
  stats?: PipelineStats;
  /** 当前 dayGain，决定亮度区间取白天档还是夜间档。 */
  day?: number;
  /** 当前灯光通道增益：夜间但灯还亮着时走"夜间有灯"档。 */
  lamp?: number;
  /** validateStructure() 的违规数（main 启动时算一次传进来）。 */
  structureViolations?: number;
  /** 采样分辨率，默认 320×180。 */
  width?: number;
  height?: number;
}

const REC709 = [0.2126, 0.7152, 0.0722] as const;
const PURE_WHITE_8BIT = 250;

/**
 * 亮度读数在**显示域（sRGB 编码后的 0..1）**上取，符合 SPEC §1.2 的"白天 0.70~0.82 / 夜间 0.06~0.22"。
 *
 * fogOK 的两条判据（都是显示域，不拿色调映射后的颜色去比设计 HEX）：
 * 1. topLuma ≥ fogMinLuma —— 远景不是黑（SPEC §1.2：禁止纯黑背景）；
 * 2. seamStep ≤ seamMaxStep —— 远景没有硬边：几何被 far 平面切断处若露出来，
 *    会在相邻两行的平均亮度上留下跳变。
 *
 * 必须在**渲染之后的同一个任务里**调用（drawing buffer 尚未被合成器清空）。
 * S8：补齐结构违规数、draw call / 三角形预算与三档降级下的断言（全部进 `pass`）。
 */
export function verify(
  renderer: THREE.WebGLRenderer,
  cfg: DreamConfig,
  _rig: unknown,
  ctx: VerifyContext = {},
): VerifyReport {
  const width = ctx.width ?? 320;
  const height = ctx.height ?? 180;

  const probe = document.createElement('canvas');
  probe.width = width;
  probe.height = height;
  const c2d = probe.getContext('2d', { willReadFrequently: true });

  let meanLuma = 0;
  let pureWhiteRatio = 0;
  let saturationRatio = 0;
  let topLuma = 0;
  let seamStep = 1;
  let seamRow = 0;

  if (c2d) {
    c2d.drawImage(renderer.domElement, 0, 0, width, height);
    const data = c2d.getImageData(0, 0, width, height).data;

    const topRows = Math.max(1, Math.round(height * 0.1));
    const rowLuma = new Float32Array(height);
    let sumLuma = 0;
    let pureWhite = 0;
    let saturated = 0;
    const count = width * height;

    for (let y = 0; y < height; y++) {
      let rowSum = 0;
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const r = data[i]! / 255;
        const g = data[i + 1]! / 255;
        const b = data[i + 2]! / 255;

        const luma = REC709[0] * r + REC709[1] * g + REC709[2] * b;
        rowSum += luma;
        sumLuma += luma;

        if (data[i]! >= PURE_WHITE_8BIT && data[i + 1]! >= PURE_WHITE_8BIT && data[i + 2]! >= PURE_WHITE_8BIT) {
          pureWhite++;
        }

        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const saturation = max > 0 ? (max - min) / max : 0;
        if (saturation > cfg.verify.saturationMax && max > cfg.verify.saturationValueMin) saturated++;
      }
      rowLuma[y] = rowSum / width;
    }

    meanLuma = sumLuma / count;
    pureWhiteRatio = pureWhite / count;
    saturationRatio = saturated / count;

    let topSum = 0;
    for (let y = 0; y < topRows; y++) topSum += rowLuma[y]!;
    topLuma = topSum / topRows;

    // 相邻行跳变 → 突刺量 = step[y] − max(step[y−1], step[y+1])
    // 只在画面上方 seamFarFraction（远景）里找：近处地面的砖缝是真实几何，不是 far 切断。
    const steps = new Float32Array(height);
    for (let y = 1; y < height; y++) steps[y] = Math.abs(rowLuma[y]! - rowLuma[y - 1]!);

    seamStep = 0;
    const farRows = Math.max(3, Math.round(height * cfg.verify.seamFarFraction));
    for (let y = 2; y < Math.min(height - 1, farRows); y++) {
      const spike = steps[y]! - Math.max(steps[y - 1]!, steps[y + 1]!);
      if (spike > seamStep) {
        seamStep = spike;
        seamRow = y;
      }
    }
  }

  const day = ctx.day ?? 1;
  const lamp = ctx.lamp ?? 1;
  let band: readonly number[] = cfg.verify.lumaDay;
  if (day < cfg.verify.nightDayThreshold) {
    band = lamp >= cfg.verify.nightLampThreshold ? cfg.verify.lumaNightLamp : cfg.verify.lumaNight;
  } else if (day < cfg.verify.twilightDayThreshold) {
    band = cfg.verify.lumaTwilight;
  }
  const [lo, hi] = band;
  const lumaOK = meanLuma >= lo && meanLuma <= hi;
  const paletteOK = saturationRatio < cfg.verify.saturationRatioMax;
  const night = day < cfg.verify.nightDayThreshold;
  // seamStep 是**白天**的远景硬边探测器（几何被 far 平面切断）。夜里画面被雾吃掉、
  // 手电在暗墙上打出的光斑边缘又会被算成"硬边"，所以夜间只卡"远景不许融进黑"。
  const fogOK =
    topLuma >= (night ? cfg.verify.fogMinLumaNight : cfg.verify.fogMinLuma) &&
    (night || seamStep <= cfg.verify.seamMaxStep);
  const stats = ctx.stats;
  const drawCallsMain = stats?.drawCallsMain ?? renderer.info.render.calls;
  const drawCallsMirror = stats?.drawCallsMirror ?? 0;
  const triangles = stats?.triangles ?? renderer.info.render.triangles;
  const drawCallsOK =
    drawCallsMain <= cfg.verify.drawCallsMainMax && drawCallsMirror <= cfg.verify.drawCallsMirrorMax;
  const trianglesOK = triangles <= cfg.verify.trianglesMax;
  const structureViolations = ctx.structureViolations ?? 0;

  return {
    drawCallsMain,
    drawCallsMirror,
    triangles,
    programCount: renderer.info.programs?.length ?? 0,
    meanLuma,
    pureWhiteRatio,
    saturationRatio,
    topLuma,
    seamStep,
    seamRow,
    paletteOK,
    fogOK,
    lumaOK,
    lumaBand: band,
    drawCallsOK,
    trianglesOK,
    structureViolations,
    pass:
      paletteOK &&
      fogOK &&
      lumaOK &&
      pureWhiteRatio < cfg.verify.pureWhiteRatioMax &&
      drawCallsOK &&
      trianglesOK &&
      structureViolations === 0,
  };
}
