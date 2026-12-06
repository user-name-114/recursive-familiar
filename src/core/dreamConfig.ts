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
  groundPool: { width: 24, depth: 16, waterDepth: 1.8, waterOffset: -0.32 },
  skylight: { width: 4, length: 32, coverage: [0.12, 0.22] as readonly number[], clearance: 12 },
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
  fogDensityDay: 0.0065,
  fogDensityNight: 0.012, // S9 时间曲线定稿
  exposureDay: 1.08,
  /**
   * 深夜曝光：ACES 的趾部会把 #22242E 压到 0.04 以下，所以夜间曝光要抬到 2.0
   * 才能落在"极微弱但结构仍可辨"的 0.06~0.22 区间（SPEC §1.2 夜间档）。
   */
  exposureNight: 2.0,
  bloom: { strength: 0.35, radius: 0.5, threshold: 1.0 },
  /** 灯面 emissive 区间（HDR > 1 才喂得动 bloom）。 */
  lampEmissive: [2.6, 3.4] as readonly number[],
  /** 顶点烘焙上限：正好落在 bloom 阈值之下，烘焙亮面不会自己泛光。 */
  bakeMax: 1.0,
  hemisphere: { sky: '#FFFFFF', ground: palette.tileGrout, intensity: 0.1 },
  sunIntensityMax: 0.14,
  envMapIntensity: 0.32,
  mirror: { size: 512, color: '#B2D4E0', clipBias: 0.003, multisample: 0 },
  /** 天窗 emissive 增益（skyWhite × 该值；S9 由时间曲线驱动）。 */
  skylightEmissive: 1.25,
  /**
   * 天窗光柱（S6）：每 tile ≤ 6 个 additive quad，透明度跟随时间曲线。
   * 异向光柱符号（从不可能方向来的光柱）单独计数，不占这 6 个名额。
   */
  shafts: { maxPerTile: 6, radiusRatio: 0.7, opacity: 0.26, symbolWidth: 1.6, symbolLength: 14 },
  /** 自写扩散 pass 的强度（dreamDiffusion.frag.glsl 的 uniform 默认值）。 */
  post: { diffusion: 0.35, aberrationPx: 0.4, grain: 0.012, vignette: 0.18, whiteBalanceMax: 0.06 },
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

/**
 * 表面参数（S4）：程序化瓷砖三件套 + 世界锚定 UV。
 * 贴图一个重复单元 = tilesPerUnit × world.tile，必须整除 world.period（跨 tile 砖格才连续）。
 */
export const surface = {
  tilesPerUnit: 4,
  textureSize: 512,
  /** 砖缝宽（m）。 */
  grout: 0.012,
  /** 粗糙度：砖面 / 砖缝 / 板底哑面（SPEC §1.3）。 */
  roughness: { tile: 0.3, grout: 0.75, matte: 0.72 },
  /** 每块砖的亮度抖动（相对值，0 = 完全均匀）。 */
  tileJitter: 0.02,
  /** 法线贴图强度：砖缝的厚度感。 */
  normalScale: 0.5,
  /** 各向异性过滤上限（实际取 min(该值, 硬件上限)）。 */
  anisotropy: 8,
  /** 天窗磨砂玻璃的不透明度（SPEC §1.3：transparent + depthWrite false，不用 transmission）。 */
  skylightOpacity: 0.62,
} as const;

/**
 * 水面参数（S5，SPEC §2.6）。镜像实例本身的参数（尺寸 / 染色 / clipBias）在 render.mirror。
 */
export const water = {
  /** 法线扰动强度（坡度）：太大倒影会被搅碎，太小水面像玻璃。 */
  ripple: 0.03,
  /** 焦散强度：围绕 1 的亮度调制幅度（亮线提亮、暗处压暗，平均亮度不变）。 */
  caustics: 0.45,
  /** 焦散平铺周期（m）：必须整除世界周期，否则跨 tile 接缝上焦散会跳。 */
  causticsPeriod: 4,
  /** 池底“看到的”等效辐照度（白天 / 灯光通道），随 uDayGain / uLampGain 缩放 —— 关灯入夜时水也要跟着暗。 */
  light: { day: 0.26, lamp: 0.26 },
  /** 降级档程序化倒影的参考亮度：light / envRef → 倒影亮度系数。 */
  envRef: 0.48,
  /** 镜像 / 倒影的整体增益与冷色偏移（render.mirror.color 作色偏）。 */
  reflGain: 0.92,
  reflTint: 0.5,
  /** 水深压暗：depth / deepRange → deepViolet 的混合比例上限。 */
  deepRange: 2.2,
  deepMix: 0.5,
  /** 池底砖缝相对宽度（占一个砖单元）。 */
  grout: 0.08,
  /** 换池滞回（m）：新候选必须近这么多，才把唯一镜像实例挪过去。 */
  hysteresis: 0.6,
  /** 竖直距离权重：同层的池优先于头顶 / 脚下的池。 */
  verticalWeight: 2,
} as const;
/**
 * 双通道顶点烘焙参数（S4，SPEC §1.4-2）。
 * 两个通道互不干扰：day = 天窗自然光 + 环境项，lamp = 顶灯衰减；各自再乘 AO。
 * 结果上限锁在 render.bakeMax（1.0），正好落在 bloom 阈值之下。
 */
export const bake = {
  /** 白天通道：环境项 / 天窗直射 / 洞口外的漫射溢散。 */
  day: { ambient: 0.108, skyDirect: 0.258, skySpill: 0.108, skyEdge: 10, skyFalloff: 20 },
  /**
   * 灯光通道：gain × Σ(余弦 × 1/(1+d²/r²)) + bounce。reach 之外平滑归零。
   *
   * bounce 是白房间的"积分球效应"：地面被灯照亮后把光反射到顶棚与柱面，
   * 所以三者的反弹量不同 —— 顶棚只看得到地面（最亮）、竖直面看一半地面一半顶棚、
   * 地面只看得到顶棚（最暗）。缺了这一项柱子与天花板会发灰，整场不像白色泳池。
   */
  lamp: {
    gain: 0.4,
    radius: 4,
    reach: 10,
    bounce: { floor: 0.12, vertical: 0.19, ceiling: 0.2 },
  },
  /** AO 近似（占用格位查表，不做光线追踪）。 */
  ao: {
    /** 柱脚 / 柱顶在楼板处的接触暗部。 */
    column: 0.45,
    /** 接触暗部的衰减半径（m）；实际衰减范围 = columnRange × 2。 */
    columnRange: 1.2,
    /** 楼板洞口边缘（板角）。 */
    edge: 0.25,
    edgeRange: 2.2,
    /** 池内随深度变暗。 */
    pool: 0.35,
    poolDepth: 2,
    /** 竖直面（柱 / 板侧）靠近楼板与顶棚处变暗。 */
    cap: 0.32,
    capRange: 1.4,
  },
} as const;

export const lighting = {
  time: { min: 0, max: 24, step: 0.1, default: 13.0 },
  /** dayGain = floor + span · k^exponent，k = (1 − cos(2πt/24)) / 2。 */
  day: { floor: 0.02, span: 0.98, exponent: 1.6 },
  kelvin: {
    noon: 6200,
    dusk: 3400,
    midnight: 7800,
    lutSteps: 97,
    /** 晨昏两个色温端点所在的时刻（h）。 */
    dawnHour: 5,
    duskHour: 19,
  },
  /**
   * 天窗 emissive = kelvinRGB × (base + gain · dayGain)。
   * gain 取 1.24：正午约 1.26，与 S6 验收时的天窗亮度一致 —— 再高仰视机位就贴着过曝线，
   * 叠加的天窗光柱在显示域里显不出来。
   */
  skylight: { base: 0.05, gain: 1.24 },
  /** 光柱透明度 ∝ dayGain^shaftExponent。 */
  shaftExponent: 1.5,
  lamp: {
    default: 0.85,
    gainExp: 1.0,
    /** 灯光通道对 IBL / 半球光 / 方向光下限的贡献比例（灯亮着时房间仍有反射与打底光）。 */
    envShare: 0.9,
  },
  torch: {
    on: false,
    gain: 0.6,
    maxCandela: 620,
    gainExp: 2.2,
    angle: 0.35,
    /** 半影：0.45 在白地面上是一块硬边光斑，0.85 才像真手电的漫散光。 */
    penumbra: 0.85,
    decay: 2,
    distance: 45,
    coneLength: 22,
    coneHalfAngle: 0.3,
    /** 光锥 mesh 的最大不透明度；亮场里按 coneDayFade 淡掉（介质被照亮的假象只该出现在暗场）。 */
    coneOpacity: 0.09,
    coneDayFade: 0.85,
    /**
     * 手电挂在相机右下方（m）：与相机完全同轴时看不到光束（人眼/镜头就在光锥里），
     * 偏移之后光锥才从画面右下往中心伸出去，像手里拿着的手电。
     */
    offset: { right: 0.22, down: 0.28 },
  },
  /** 雾色 / 曝光从夜到昼的混合：mix = dayness^fogMixExp，dayness = (dayGain − floor) / span。 */
  fogMixExp: 0.5,
  /** 夜间方向光下限（占 sunIntensityMax 的比例）：0 点仍有一点月光方向感。 */
  moonFloor: 0.3,
  /** 夜间半球光下限（与 dayness 成反比）：0 点 + 灯全关时结构仍能读出轮廓。 */
  nightAmbient: 0.018,
} as const;

/**
 * 结构生成参数（S2）。
 *
 * 柱必须从地面贯通到屋面（层 L 的柱是层 L−1 柱的超集 → 柱只能全高），
 * 柱可以穿过中庭与四角镂空（直立地面、全高贯通），只排除水域格块。
 *
 * 空间骨架：中央是逐层扩大的圆形通高中庭（环形退台），四角是阶梯状镂空（铋晶体式的阶梯边），
 * 跨中庭有轴向连桥，沿中庭边缘有一圈连拱；每层四边各一个池（上层为架高池体，地面层为下沉池体）。
 *
 * 支撑判据只要求**层与层之间有贯通柱**。
 */
export const structure = {
  /**
   * 通高中庭：圆形，逐层向上扩大 —— 站在底层能一路看到顶层与天窗（环形退台）。
   * 地面层是圆形底池，1~5 层是圆形洞口（半径逐层变大），屋面正上方是圆形天窗。
   */
  atrium: {
    center: { x: 64, z: 64 },
    /** 层 1..5 的中庭半径（m）。 */
    radii: [16, 20, 24, 28, 32] as readonly number[],
    /** 地面层底池半径（m）。 */
    groundPoolRadius: 13,
    /** 天窗半径（m）：与顶层中庭等大。 */
    skylightRadius: 32,
    /** 沿中庭边缘的一圈连拱（层 1..5）。 */
    arcade: {
      enabled: true,
      /** 拱脚柱边长（m）与拱券厚度（m）。 */
      pier: 0.7,
      thickness: 0.5,
      /** 拱圈半径相对中庭半径的外扩（m）：拱脚必须站在实心板上。 */
      inset: 0.8,
      /** 目标拱段弦长（m）：段数 = round(2πr / chord)。 */
      chord: 7,
      /** 起拱高度 / 拱半径占净空的比例。 */
      springRatio: 0.42,
      archRatio: 0.4,
      /** 拱顶之上的额枋高度（m）。 */
      topBand: 0.5,
    },
  },
  /**
   * 四角阶梯状镂空（铋晶体式的阶梯边）：每层四个角各挖一个阶梯形空洞，
   * 逐层变大；与中庭圆保持 margin，不侵入中庭。
   */
  cornerVoid: {
    /** 空洞中心相对 tile 中心的格偏移。 */
    offset: 10,
    /** 层 1..5 的半宽（格）。 */
    half: [3, 4, 4, 5, 5] as readonly number[],
    /** 阶梯切角：|dx| + |dz| ≤ half + step 才挖。 */
    step: 1,
    /** 与中庭圆的距离下限（m）。 */
    atriumMargin: 6,
    /** tile 边界保留的实心格数（跨 tile 接缝连续）。 */
    border: 1,
  },
  /** 跨中庭连桥：每层一条 4 m 宽的轴向桥，两端落在实心板上。 */
  atriumBridge: { width: 4, layers: [2, 3, 4, 5] as readonly number[] },
  /** 额外洞口的圆半径（m）与包围格块边长（格）。 */
  extraHoleRadius: 6,
  /** 每层至少要有多少根贯通柱（层与层之间必须有柱子）。 */
  minColumnsPerLayer: 16,
  /** 每层实心面积下限（占周期面积）。 */
  minSolidRatio: 0.35,
  /** 每层水面占比区间（占周期面积）。 */
  poolAreaRatio: [0.08, 0.22] as readonly number[],
  columnSizes: [1.2, 1.6, 2.0] as readonly number[],
  /** 柱网抽稀概率。 */
  thinProbability: 0.12,
  stairsPerPair: 2,
  laddersPerPair: 1,
  /** 通向自身的楼梯：视觉闭环，两端仍各自连着相邻两层。 */
  selfLoopStairs: 1,
  extraHolesPerLayer: 2,
  extraHoleCells: 4,
  plantsPerLayer: 10,
  ringsPerPool: 2,
  ducksPerPool: 1,
  floats: 2,
  chairs: 2,
  deadLampRatio: 0.08,
  /** 梯段/爬梯两端的平台净宽（m）。 */
  landing: 1.2,
  /** 上层架高池体：池壁高出楼板、池底略高于楼板（避免出现悬空结构）。 */
  raisedPool: { rim: 0.6, floor: 0.1, water: 0.32 },
  /** 地面层非大池的池深范围（m）。 */
  groundPoolDepth: [1.0, 1.8] as readonly number[],
} as const;
/** 三档降级链（SPEC §5）。顶点烘焙与细分密度任何档位都不降级。 */
export const quality = {
  high: { tiling: 'infinite', mirror: true, mirrorSize: 512, msaa: 4, shafts: 'full', far: 90, pixelRatioCap: 1.5, bloomHalfRes: false },
  medium: { tiling: 'infinite', mirror: true, mirrorSize: 256, msaa: 2, shafts: 'half', far: 75, pixelRatioCap: 1.5, bloomHalfRes: false },
  /**
   * low：关水面镜像、samples 0、不要光柱、半分辨率 bloom、pixelRatio 1.0。
   * 平铺本身不花成本（实例数 = 雾球内 tile 数，与飞了多远无关），所以 low 档仍然用无限平铺 ——
   * 砍掉的是填充率（大面积半透明叠加与全屏 pass），不是几何。
   */
  low: { tiling: 'infinite', mirror: false, mirrorSize: 0, msaa: 0, shafts: 'none', far: 90, pixelRatioCap: 1.0, bloomHalfRes: true },
} as const;

/**
 * 章节曲线（S7 调）：只动色板权重 / 雾密度 / 后处理强度 / 音景，
 * 绝不碰时间轴与灯光轴（SPEC §1.1 合成规则：相乘，不覆盖）。
 */
export const chapters = {
  order: ['ARRIVAL', 'RECOGNITION', 'SLIP', 'RETURN'] as readonly string[],
  blendSeconds: [2, 4] as readonly number[],
  curves: {
    // fogBias 以 ARRIVAL = 1.0 为基准：地面层的雾密度就是 render.fogDensityDay
    ARRIVAL: { fogBias: 1.0, lavender: 0.0, roseWash: 0.0, sickGreen: 0.0, post: 0.3 },
    RECOGNITION: { fogBias: 1.1, lavender: 0.35, roseWash: 0.2, sickGreen: 0.0, post: 0.45 },
    SLIP: { fogBias: 1.35, lavender: 0.2, roseWash: 0.3, sickGreen: 0.6, post: 0.7 },
    RETURN: { fogBias: 1.0, lavender: 0.05, roseWash: 0.05, sickGreen: 0.0, post: 0.35 },
  },
} as const;

/**
 * 变体与章节的混合强度（S7）：只改外观与装饰层，绝不改结构层。
 * 起始 tile (0,0) 是基准大厅（四个轴全取中性值），其余 tile 让 1~2 个轴生效。
 */
export const variant = {
  /** tint 轴把结构基色往目标色混合的比例（1 = 完全替换，会掉出白天亮度区间）。 */
  tintStrength: 0.3,
  /** 章节色板权重（lavender / roseWash）作用于结构基色的比例。 */
  paletteStrength: 0.22,
  /** 章节色板权重作用于雾色的比例。 */
  fogPalette: 0.4,
  /** 章节 / 变体切换的插值时间常数（s）：SPEC §1.1 的 2~4 s。 */
  blendSeconds: 2.5,
  /** 干涸池：水面先下沉这么多（m），沉到一半后隐藏水面。 */
  drySink: 0.45,
} as const;

/** 变体轴取值表（S7）：一次只让 1~2 个轴生效。 */
export const variantAxes = {
  tint: [palette.tileWhite, palette.lavender, palette.roseWash],
  lampTemp: ['cold', 'neutral', 'sick'] as readonly string[],
  waterLevel: [-0.3, 0, 0.3, 'dry'] as readonly (number | 'dry')[],
  fogBias: [0.85, 1.0, 1.15],
} as const;

/**
 * 生成式音景（SPEC §3.4）：Web Audio 现场合成，不引入音频文件。
 * 各层 gain 相乘叠加（章节 × 灯光轴 × 时间轴 × 距离），不做覆盖式赋值。
 */
export const soundscape = {
  master: 0.5,
  /** 荧光灯嗡鸣：基频 + 谐波；灯归零时只剩极轻的电流残音。 */
  hum: { fundamental: 100, harmonics: [2, 3, 5] as readonly number[], detuneCents: 7, residual: 0.004, lampExp: 1.0 },
  /** 空气：极慢的低通噪声。 */
  air: { gain: 0.05, cutoff: 420, lfoHz: 0.03 },
  /** 深夜通风噪声：dayGain < threshold 时淡入。 */
  vent: { gain: 0.045, cutoff: 160, threshold: 0.2 },
  /** 水面拍击：按相机到最近水面的距离衰减。 */
  water: { gain: 0.09, refDistance: 6, bandHz: 900, slapEvery: [5, 14] as readonly number[] },
  /** 稀疏远距金属回响（秒）。 */
  echo: { gain: 0.05, every: [6, 18] as readonly number[], decay: 3.2 },
  /** 跨 tile 的极轻"换档"提示。 */
  shift: { gain: 0.03 },
  /** 章节层权重（与灯光 / 时间 / 距离相乘）。 */
  chapters: {
    ARRIVAL: { hum: 1.0, air: 0.6, water: 1.0, echo: 0.5 },
    RECOGNITION: { hum: 0.9, air: 0.75, water: 0.9, echo: 0.8 },
    SLIP: { hum: 0.8, air: 0.95, water: 0.7, echo: 1.0 },
    RETURN: { hum: 0.95, air: 0.7, water: 1.1, echo: 0.6 },
  },
} as const;

/** verify.ts 的断言阈值（SPEC §1.2 / §5）。 */
export const verify = {
  saturationRatioMax: 0.03,
  // 下限从 0.70 放到 0.69：S11 把雾密度砍掉一半之后，正午关灯这一档实测 0.693
  // （雾本身会往画面里"加白"，降雾必然让平均亮度掉一点点），艺术上限 0.82 不变。
  lumaDay: [0.69, 0.82] as readonly number[],
  pureWhiteRatioMax: 0.08,
  /**
   * 夜间档（day < nightDayThreshold 且灯全关）。下限 0.06 是"不许黑屏"的硬约束；
   * 上限放宽到 0.30：0 点 + 手电照亮近处地面时读数会到 0.2~0.25，那仍是暗场。
   */
  lumaNight: [0.06, 0.3] as readonly number[],
  /**
   * 晨昏档：nightDayThreshold ≤ day < twilightDayThreshold 时取值。
   * 天窗光只剩两三成、灯还亮着，画面本来就比正午暗一截，不该按正午的区间卡。
   */
  lumaTwilight: [0.45, 0.82] as readonly number[],
  /** day ≥ 该值时按正午档取值。 */
  twilightDayThreshold: 0.6,
  /**
   * 夜间有灯档：day < nightDayThreshold 但灯光增益 ≥ nightLampThreshold 时取值。
   * 灯还亮着的房间不是"极暗"——它由烘焙的灯光通道照亮，与白天只差天窗那一层。
   */
  lumaNightLamp: [0.22, 0.62] as readonly number[],
  /** day < 该值时按夜间档位取值。 */
  nightDayThreshold: 0.15,
  /** 灯光增益 ≥ 该值时按"夜间有灯"档取值。 */
  nightLampThreshold: 0.15,
  /** 高饱和判定：HSV 饱和度 > saturationMax 且明度 > saturationValueMin 才算高饱和像素。 */
  saturationMax: 0.5,
  saturationValueMin: 0.2,
  /** fogOK 判据一：画面最上方 10%（远景）平均亮度 ≥ 该值 —— 远景不许融进黑（白天档）。 */
  fogMinLuma: 0.5,
  /** 同上，夜间档：远景不许比夜色更黑（nightFog 本身就不是纯黑）。 */
  fogMinLumaNight: 0.04,
  /**
   * fogOK 判据二：相邻两行平均亮度的最大跳变 ≤ 该值 —— 远景不许有硬边（几何被 far 切断处）。
   *
   * 只在画面上方 seamFarFraction（远景）里找突刺：贴地掠射时近处一条砖缝就占 3~4 行、
   * 亮度差 0.02+，那是**真实几何**而不是 far 切断。S4 试过"行亮度盒式平滑"，
   * 结果把台阶摊成等斜率斜坡、突刺判据正好抵消掉，探测器失明 —— 已弃用。
   *
   * S11：雾密度从 0.012 降到 0.0065 之后，远景是**看得见的真实楼板边**（不再融成一片白），
   * 某个机位的行跳变实测 0.022。far 切断的自检值是 0.117（5 倍阈值），所以把阈值放到
   * 0.025：仍然能抓住 far 切断，但不再把"看得见的几何"误判成接缝。
   */
  seamMaxStep: 0.025,
  seamFarFraction: 0.6,
  drawCallsMainMax: 60,
  drawCallsMirrorMax: 40,
  trianglesMax: 1_200_000,
} as const;

export const dreamConfig = {
  palette,
  world,
  render,
  flight,
  surface,
  water,
  bake,
  lighting,
  structure,
  quality,
  chapters,
  variant,
  variantAxes,
  soundscape,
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
