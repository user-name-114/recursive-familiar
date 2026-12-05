/**
 * dreamConfig.ts —— 所有审美与尺度参数的唯一真源。
 *
 * 依据：SPEC §1.2 色板、§1.5 尺度与模数、§2.2 周期平铺、§2.7 飞行、
 *       §2.9 照明参数链、§3.2 后处理、§3.5 面板、§5 性能预算与三档降级。
 *
 * 规则：**改数值 = 改风格或改尺度，不改逻辑。**
 * 调审美时只改这里，不要顺手改渲染或结构代码。
 * 标了「S<N> 调」的初值是占位默认值，由对应 Sprint 的体验式调参收敛。
 */

export const palette = {
  tileWhite: '#EDEDF2', // 瓷砖基色（主导 ~55%，不取纯白）
  tileGrout: '#DCDCE6', // 砖缝 / 板底 / 凹槽
  fogWhite: '#F1F0F4', // 雾色 / 背景 / 远景消隐
  poolBlue: '#CFE0E6', // 池水 / 池底瓷砖（15~25%）
  lampWhite: '#FBFCFF', // 顶灯 emissive（<5%）
  skyWhite: '#F6F9FF', // 天窗磨砂玻璃 / 自然光（<8%）
  lavender: '#B8A9CE', // 烘焙暗端 / 章节 II 加权（10%）
  roseWash: '#E9C9D6', // 局部光斑 / 章节 II·III（5%）
  sickGreen: '#DCE8B4', // 仅章节 III 的灯管（<3%）
  deepViolet: '#2B2438', // 仅深水池底 / 井道底部（<5%）
  plantGreen: '#9DBA93', // 盆栽（<3%）
  duckYellow: '#F2D98A', // 橡皮鸭（<1%）
  ringCoral: '#E9A6A0', // 泳圈（<1%）
  nightFog: '#22242E', // 仅 0 点前后的雾色 / 背景（不是纯黑）
  moonBlue: '#8E9BC4', // 深夜天窗色 / 月光方向光色
  sunWarm: '#FFE6C4', // 日出日落色温端点
  torchWarm: '#FFF2DC', // 手电光锥（约 4300K）
} as const;

export const world = {
  seed: 20261105,
  /** 周期模块 P（m）。必须被结构模数、砖模数、灯带间距整除。 */
  period: 128,
  /** 结构模数（m）：所有构件落在 4 m 网格上。 */
  module: 4,
  /** 砖模数（m）：世界锚定 UV 用。 */
  tile: 0.2,
  /** 每层占用 mask 的格数（32×32，4 m 格）。 */
  gridCells: 32,
  layerCount: 6,
  layerHeights: [9, 8, 8, 7, 7, 7] as readonly number[],
  slabThickness: 0.7,
  /** 柱网间距（m）。 */
  columnGrid: 8,
  columnSize: [1.2, 2.0] as readonly number[],
  /** 大面几何细分步长（m）：顶点烘焙的分辨率来源，不降级。 */
  subdivision: 2,
  groundPool: { width: 24, depth: 16, waterDepth: 1.8, waterOffset: -0.15 },
  skylight: { width: 4, length: 32, coverage: [0.12, 0.2] as readonly number[], clearance: 12 },
  lamp: { grid: 8, width: 0.6, length: 1.2, maxDistance: 8, deadRatioMax: 0.15 },
  /** 'infinite' 周期平铺；'bounded' 单 tile + 外圈高窗边界墙（low 档默认）。 */
  tiling: 'infinite' as 'infinite' | 'bounded',
  /** 每 N 个 tile 做一次 origin rebase，消除 float32 精度漂移。 */
  rebaseEvery: 512,
} as const;

export const render = {
  fov: 60,
  near: 0.1,
  /** 恒定 90 m，必须 < period（128 m）：任意时刻最多触及 2×2 个 tile。 */
  far: 90,
  /** 雾能见距离（m）：P ≥ 2 × fogDist，重复不可见。 */
  fogDist: 60,
  fogDensityDay: 0.021,
  fogDensityNight: 0.021, // S9 时间曲线定稿
  exposureDay: 1.08,
  exposureNight: 1.3,
  bloom: { strength: 0.35, radius: 0.5, threshold: 1.0 },
  /** 灯面 emissive 区间（HDR > 1 才喂得动 bloom）。 */
  lampEmissive: [2.6, 3.4] as readonly number[],
  /** 顶点烘焙上限：正好落在 bloom 阈值之下，烘焙亮面不会自己泛光。 */
  bakeMax: 1.0,
  hemisphere: { sky: '#FFFFFF', ground: palette.tileGrout, intensity: 0.45 },
  sunIntensityMax: 0.25,
  envMapIntensity: 0.55,
  mirror: { size: 512, color: '#B9C4CC', clipBias: 0.003, multisample: 0 },
  /** 自写扩散 pass 的强度（dreamDiffusion.frag.glsl 的 uniform 默认值）。 */
  post: { diffusion: 0.35, aberrationPx: 1.5, grain: 0.012, vignette: 0.18, whiteBalanceMax: 0.06 },
  /** 相机侧极缓漂移（代替顶点呼吸扰动，SPEC §2.8）。 */
  drift: { yawDeg: 0.15, offsetM: 0.02 },
} as const;

export const flight = {
  /** 相机碰撞球半径（m）。 */
  radius: 0.55,
  yawRateDeg: 110,
  pitchRateDeg: 110,
  pitchClampDeg: 85,
  turnSmoothMs: 120,
  cruiseSpeed: 6,
  boostSpeed: 18,
  /** 速度 ramp（s）：不用瞬时速度，避免眩晕。 */
  accelRamp: 0.25,
  idleAfterSec: 20,
  /** 贴水飞行时相机 y 的软夹净空（m）。 */
  waterClearance: 0.2,
} as const;

export const lighting = {
  time: { min: 0, max: 24, step: 0.1, default: 13.0 },
  /** dayGain = floor + span · k^exponent，k = (1 − cos(2πt/24)) / 2。 */
  day: { floor: 0.02, span: 0.98, exponent: 1.6 },
  kelvin: { noon: 6200, dusk: 3400, midnight: 7800, lutSteps: 97 },
  /** 天窗 emissive = kelvinRGB × (base + gain · dayGain)。 */
  skylight: { base: 0.05, gain: 1.35 },
  /** 光柱透明度 ∝ dayGain^shaftExponent。 */
  shaftExponent: 1.5,
  lamp: { default: 0.85, gainExp: 1.0 },
  torch: {
    on: false,
    gain: 0.6,
    maxCandela: 620,
    gainExp: 2.2,
    angle: 0.35,
    penumbra: 0.45,
    decay: 2,
    distance: 45,
    coneLength: 22,
    coneHalfAngle: 0.3,
  },
} as const;

/**
 * 结构生成参数（S2）。
 *
 * 柱必须从地面贯通到屋面（层 L 的柱是层 L−1 柱的超集 → 柱只能全高），
 * 水域不能与柱格重叠，因此水域所在处是**全层无柱区**：
 * - shaftBay（64×32 m）：地面层是水池，1~5 层开洞成通天竖井，屋面正上方是全部天窗；
 * - poolBay（48×32 m）：每一层都是水池（上层为架高池体，地面层为下沉池体）。
 *
 * 支撑判据只要求**层与层之间有贯通柱**（作者口径）。
 * SPEC §2.3 里"任意实心格 8 m 内有柱"那条已按作者意见取消 ——
 * 它与"水域不压柱格 + 24×16 m 大池"在几何上无法同时成立。
 *
 * 水面占比：地面层 = 竖井湾 2048 + 泳池湾 1536 = 3584 m²（21.9%）；
 * 上层 = 泳池湾 1536 m²（9.4%）。两者都在 8~22% 内。
 */
export const structure = {
  shaftBay: { cx0: 8, cz0: 8, cx1: 24, cz1: 16 },
  poolBay: { cx0: 18, cz0: 22, cx1: 30, cz1: 30 },
  /** 每层至少要有多少根贯通柱（"层与层之间必须有柱子"）。 */
  minColumnsPerLayer: 16,
  columnSizes: [1.2, 1.6, 2.0] as readonly number[],
  /** 柱网抽稀概率：只在不破坏"实心格 8 m 内有柱"的前提下才允许抽掉。 */
  thinProbability: 0.12,
  stairsPerPair: 2,
  laddersPerPair: 1,
  /** "通向自身的楼梯"：视觉闭环，两端仍各自连着相邻两层。 */
  selfLoopStairs: 1,
  extraHolesPerLayer: 2,
  extraHoleCells: 2,
  plantsPerLayer: 6,
  ringsPerPool: 2,
  ducksPerPool: 1,
  floats: 2,
  chairs: 2,
  deadLampRatio: 0.08,
  /** 梯段/爬梯两端的平台净宽（m）。 */
  landing: 1.2,
  /** 上层架高池体：池壁高出楼板、池底略高于楼板（避免出现悬空结构）。 */
  raisedPool: { rim: 0.6, floor: 0.1, water: 0.45 },
  /** 地面层非大池的池深范围（m）。 */
  groundPoolDepth: [1.0, 1.8] as readonly number[],
} as const;

/** 三档降级链（SPEC §5）。顶点烘焙与细分密度任何档位都不降级。 */
export const quality = {
  high: { tiling: 'infinite', mirror: true, mirrorSize: 512, msaa: 4, shafts: 'full', far: 90, pixelRatioCap: 1.5, bloomHalfRes: false },
  medium: { tiling: 'infinite', mirror: true, mirrorSize: 256, msaa: 2, shafts: 'half', far: 75, pixelRatioCap: 1.5, bloomHalfRes: false },
  low: { tiling: 'bounded', mirror: false, mirrorSize: 0, msaa: 0, shafts: 'none', far: 90, pixelRatioCap: 1.0, bloomHalfRes: true },
} as const;

/**
 * 章节曲线（S7 调）：只动色板权重 / 雾密度 / 后处理强度 / 音景，
 * 绝不碰时间轴与灯光轴（SPEC §1.1 合成规则：相乘，不覆盖）。
 */
export const chapters = {
  order: ['ARRIVAL', 'RECOGNITION', 'SLIP', 'RETURN'] as readonly string[],
  blendSeconds: [2, 4] as readonly number[],
  curves: {
    ARRIVAL: { fogBias: 0.85, lavender: 0.0, roseWash: 0.0, sickGreen: 0.0, post: 0.3 },
    RECOGNITION: { fogBias: 1.0, lavender: 0.35, roseWash: 0.2, sickGreen: 0.0, post: 0.45 },
    SLIP: { fogBias: 1.25, lavender: 0.2, roseWash: 0.3, sickGreen: 0.6, post: 0.7 },
    RETURN: { fogBias: 0.95, lavender: 0.05, roseWash: 0.05, sickGreen: 0.0, post: 0.35 },
  },
} as const;

/** 变体轴取值表（S7 调）：一次只让 1~2 个轴生效。 */
export const variantAxes = {
  tint: [palette.tileWhite, palette.lavender, palette.roseWash],
  lampTemp: ['cold', 'neutral', 'sick'] as readonly string[],
  waterLevel: [-0.3, 0, 0.3, 'dry'] as readonly (number | 'dry')[],
  fogBias: [0.85, 1.0, 1.15],
} as const;

/** verify.ts 的断言阈值（SPEC §1.2 / §5）。 */
export const verify = {
  saturationRatioMax: 0.03,
  lumaDay: [0.7, 0.82] as readonly number[],
  pureWhiteRatioMax: 0.08,
  lumaNight: [0.06, 0.22] as readonly number[],
  /** day < 该值时按夜间档位取值。 */
  nightDayThreshold: 0.15,
  /** 高饱和判定：HSV 饱和度 > saturationMax 且明度 > saturationValueMin 才算高饱和像素。 */
  saturationMax: 0.5,
  saturationValueMin: 0.2,
  /** fogOK 判据一：画面最上方 10%（远景）平均亮度 ≥ 该值 —— 远景不许融进黑。 */
  fogMinLuma: 0.5,
  /** fogOK 判据二：相邻两行平均亮度的最大跳变 ≤ 该值 —— 远景不许有硬边（几何被 far 切断处）。 */
  seamMaxStep: 0.02,
  drawCallsMainMax: 60,
  drawCallsMirrorMax: 40,
  trianglesMax: 1_200_000,
} as const;

export const dreamConfig = {
  palette,
  world,
  render,
  flight,
  lighting,
  structure,
  quality,
  chapters,
  variantAxes,
  verify,
} as const;

export type DreamConfig = typeof dreamConfig;

/** 第 i 层楼板顶面的世界高度（m）。层高含板厚。 */
export function layerBaseY(index: number, cfg: DreamConfig = dreamConfig): number {
  let y = 0;
  for (let i = 0; i < index && i < cfg.world.layerHeights.length; i++) {
    y += cfg.world.layerHeights[i]!;
  }
  return y;
}

/** 屋面顶高度（m）：SPEC §1.5 要求 ≤ 52 m。 */
export function roofY(cfg: DreamConfig = dreamConfig): number {
  return layerBaseY(cfg.world.layerCount, cfg);
}
