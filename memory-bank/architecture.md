# 架构（实际文件树与模块签名）

> 本文件记录**仓库真实状态**，与 SPEC §4.1 的目标树对应。
> 状态列：`stub`（仅签名/占位）/ `wip` / `done`。

## 文件树

```
Recursive Familiar/
├── SPEC.md                      作品设计说明 + 生成规格（原方案文档）
├── AGENT.md                     硬约束（每次生成前必读）
├── memory-bank/                 implementation-plan / architecture / progress / visual-notes
├── shots/                       每 Sprint 一帧定帧截图 + 演示定帧 + demo.webm
├── scripts/browser.mjs          共享浏览器启动器（强制独立显卡 + GL 探测）
├── scripts/shot.mjs             定帧截图 + 渲染读数
├── scripts/stressS3.mjs         200 tile 压力验收（帧时间 / 内存 / draw calls）
├── scripts/checkS2.mjs          S2 验收：纯 Node 跑 moduleSpec + validate
├── scripts/checkS4.mjs          S4 验收：4 机位 + 通道对照 + 硬边自检 + 周期一致性
├── scripts/checkS5.mjs          S5 验收：镜像实例数 / 镜像 pass 计数 / 倒影结构 / 降级可读性
├── scripts/checkS6.mjs          S6 验收：天窗亮面 / 光柱 quad 数 / 符号次数 / 灯带批次 / 泛光与板缝
├── scripts/checkS7.mjs          S7 验收：飞行 / 章节 / 变体 + 48 tile 变体亮度扫描
├── scripts/checkS8.mjs          S8 验收：三档降级 / 0.5 缩放 / 移动端 UA / 音景各层 / 自动降级
├── scripts/checkS9.mjs          S9 验收：时间曲线 / 灯光轴 / 手电 / 拖滑块压力 / 焦点陷阱
├── scripts/checkS10.mjs         S10 验收：pick / dump / 线框 / 演示 / 正式路径零调试 UI
├── scripts/demo.mjs             演示录制：两张对照定帧 + 6 张时间线定帧 + 60 s WebM
├── scripts/map.mjs              导出某一层的 ASCII 平面图（选机位用）
├── scripts/probe.mjs            运行时扫参（day / lamp / env / hemi / exposure）并出分块读数
├── index.html
├── package.json                 three 锁 0.187.0
├── tsconfig.json
├── vite.config.ts               127.0.0.1:5173 strictPort
└── src/
    ├── main.ts                  只做装配（syncWorld / applyPanel / lightRig / panel / soundscape / autoDegrade / inspector / demo / measure）
    ├── core/                    Engine / Loop / State / Quality / dreamConfig / verify
    ├── world/                   moduleSpec / validate / lightBake / variant / tileField /
    │                            builders / materials / envProbe / water / luminaires / props
    ├── shaders/                 dreamDiffusion.frag.glsl / water.frag.glsl / caustics.frag.glsl
    ├── fx/                      pipeline / DreamDiffusionPass / lightShafts / lightRig / torchCone
    ├── ui/panel.ts
    ├── control/                 flight / collision（暂缓）/ chapters / idle / atmosphere
    ├── interaction/pick.ts
    ├── audio/soundscape.ts
    └── debug/inspector.ts
```

## 模块状态与签名

| 模块 | 状态 | 签名（SPEC §4.2） |
|---|---|---|
| `core/dreamConfig.ts` | done | `dreamConfig`：色板 / 尺度 / 雾 / 曝光 / bloom / 后处理 / 飞行 / 照明曲线 / 质量档 / 章节 / 变体轴 / 音景 / 验收阈值 的唯一真源 |
| `core/Engine.ts` | done（S1/S8） | `createEngine(container, tier, cfg?): Engine` —— renderer（sRGB / ACESFilmic / shadowMap 关 / info.autoReset=false）、scene（背景 fogWhite + FogExp2）、camera、半球光 + 天窗方向光；`setPixelRatioCap(cap)` |
| `core/Loop.ts` | done（S0） | `createLoop(update, render, fixedStep?, maxSubSteps?): Loop` —— RAF + 固定步长；render 收到帧 dt |
| `core/State.ts` | done（S0） | `AppState = boot / flight / idle / debug`、`createStateStore(initial)` |
| `core/Quality.ts` | done（S8） | `detectQuality(search): { tier, auto }`（URL `?q=` 覆盖 + 设备判定：移动端 low；`deviceMemory ≤ 4` 或 `hardwareConcurrency ≤ 4` → medium）、`QUALITY[tier]`、`FRAME_BUDGET_MS`、`createAutoDegrade(onChange)`（2 s 窗口 p95 超预算降一档、只降不升、3 s 启动冷却、`simulate()` 供验收） |
| `core/verify.ts` | done（S4/S8/S9） | `verify(renderer, cfg, rig, ctx?): VerifyReport` —— 显示域亮度直方图、`lumaBand` 四档（白天 / 晨昏 / 夜间有灯 / 夜间）、`topLuma` / `seamStep` 判 fogOK（夜间不套 seamStep）、饱和度判 paletteOK；`drawCallsOK` / `trianglesOK` / `structureViolations` 全进 `pass` |
| `world/moduleSpec.ts` | done（S2） | `buildModule(seed, cfg): ModuleSpec`（纯函数，不 new THREE）—— 层 / 板 mask / 柱 / 连接 / 连桥 / 连拱 / 泳池 / 洞口 / 顶灯 / 天窗 / 锚点 |
| `world/validate.ts` | done（S2） | `validateStructure(spec, cfg): Violation[]`（纯函数）—— SPEC §2.3 全部不变量，违规带坐标 |
| `world/lightBake.ts` | done（S4） | `bakeLight(spec, cfg): { day: Float32Array; lamp: Float32Array }` |
| `world/variant.ts` | done（S7） | `variantAt(tx, tz, seed, cfg?): Variant`（纯函数）—— 四轴 `tint / lampTemp / waterLevel / fogBias`；原点 tile (0,0) 全中性，其余 tile 由 hash 低位决定 1~2 个轴生效 |
| `world/tileField.ts` | done（S3/S5） | `class TileField { sync(camPos, force?); takeRebase(); rebase(); setVariant(v) }` —— 邻域重建（半径 = 雾能见距离）、节流、origin rebase |
| `world/builders.ts` | done（S3/S4） | `buildBatches(spec, cfg): GeometryBatches` —— 每层一个合并网格（板面/板底/板侧/池体/连桥，2 m 细分）+ 屋面 + 竖向构件合并网格 `verticals`（柱 / 梯段 / 爬梯 / 连拱） |
| `world/materials.ts` | done（S4） | `createStructureMaterials(cfg)`（tileWhite 基色 + 顶点色相对染色）、`kelvinToRGB`、`applyLightmapPatch`（emissive 加光注入，结构与装饰共用） |
| `world/envProbe.ts` | done（S4） | `bakeEnvironment(renderer, cfg): Texture` —— 启动时烘焙 IBL cubemap |
| `world/water.ts` | done（S5/S7/S9） | `createWater(options): WaterSurface` —— 单实例 Reflector 复用 + 水面 shader；`setMirrorEnabled` / `setLevel(offset, dry)` / `setMirrorHook(hook)`（镜像 pass 前后的钩子）/ `nearestDistance()` / `countReflectors()` |
| `world/luminaires.ts` | done（S6/S9） | `createLuminaires(options): Luminaires` —— 全部顶灯 1 个网格（`uLayerGain[6]` / `aDead`）+ 天窗磨砂玻璃圆盘；`skyColor` / `fixtureColor`（熄灭灯面板跟随光照水平） |
| `world/props.ts` | done（S6） | `createProps(options): Props` —— 全部装饰与符号（盆栽是程序化的丛生棕榈与阔叶盆栽）合并成 1 个模块空间网格（实例 = tile 偏移）+ CRT 屏幕单独 `InstancedMesh`；复用 `applyLightmapPatch` |
| `fx/pipeline.ts` | done（S1/S5/S8/S9） | `createPipeline(renderer, scene, camera, cfg, tier): Pipeline` —— HalfFloat + 显式 samples 的 RT → RenderPass → DreamDiffusionPass → UnrealBloomPass → OutputPass；主 pass 读数在 RenderPass 之后单独快照；`setWhiteBalance(r,g,b)` / `setQuality(tier)`（重建 RT + bloom 半分辨率） |
| `fx/DreamDiffusionPass.ts` | done（S1） | `createDreamDiffusionPass(cfg): ShaderPass` —— 单 pass：扩散 / 色差 / 颗粒 / 暗角 / 白平衡，强度全 uniform |
| `fx/lightShafts.ts` | done（S6/S8） | `createLightShafts({ scene, spec, cfg, tier }): LightShafts` —— 六边形光筒 + 异向光柱符号，additive；按档位 `full`（6 quad）/ `half`（3 quad）/ `none`（0）；`setEnabled` |
| `fx/lightRig.ts` | done（S9） | `dayFactor(t)` / `kelvinAt(t)`（纯函数）+ `createLightRig(scene, materials, cfg, options)` —— `setTime` / `setLamp` / `setTorch` / `setTorchGain` / `setManual` / `update` / `snapshot`；雾与曝光在这里合成（章节偏置 × 时间端点），手电挂在相机右下并带水面镜像钩子 |
| `fx/torchCone.ts` | done（S9） | `createTorchCone(cfg): TorchCone` —— 开口圆锥 + 逐三角形法线 + 掠射角淡出 + 纵向渐变，additive / depthWrite false；**始终 visible**（不透明度 0），`setOpacity` / `setFogDensity` |
| `ui/panel.ts` | done（S9） | `createPanel(cfg, options)` / `createHint(...)` —— 4 个 DOM 控件、Tab 展开/收起、靠近左下角显现、5 s 淡到 0.25、change / pointerup 后 `blur()`；`values` / `setValues` / `setReadout` / `toggle` / `dispose` |
| `control/flight.ts` | done（S7） | `stepFlight(state, input, dt, cfg): FlightState`（纯函数）+ `forwardOf` / `aimAt` |
| `control/collision.ts` | stub（暂缓） | `buildColliders(spec)` / `resolveSphere(pos, radius, grid, period)` —— 只有签名，`main.ts` 不导入；相机可穿板穿柱、飞出屋顶 |
| `control/chapters.ts` | done（S7） | `chapterAt(y, tileCount, cfg): Chapter` / `heightBand(y, cfg)` |
| `control/idle.ts` | done（S7） | `createIdleWatcher(cfg): IdleWatcher` |
| `control/atmosphere.ts` | done（S7/S9） | `createAtmosphere(options): Atmosphere` —— 章节色板权重 + 变体（tint / fogBias / waterLevel / dry）；**不直接写 `scene.fog`**，雾由 lightRig 合成；`state.fogBias` / `state.fogColor` |
| `interaction/pick.ts` | done（S10） | `createPicker(camera, candidates)` —— 锚点（点-射线距离）+ 柱 / 池 / 连桥 AABB 解析求交；锚点优先（盒子需近 2 m 以上才赢）；tile 列表惰性读取 |
| `audio/soundscape.ts` | done（S8） | `createSoundscape(cfg): Soundscape` —— 六层 hum / air / vent / water / echo / shift，mulberry32 确定性 PRNG，各层增益相乘叠加，master → DynamicsCompressor；无 Web Audio 时返回 no-op |
| `debug/inspector.ts` | done（S1/S10） | `installDebugHandle(handle, search)`（`?debug=1` 下挂 `window.__RF`，含 `measure()`）、`installInspector(handle, search)`（F pick / G dump spec / P dump frame / B 结构盒线框 / N NoClip 说明 / 常驻读数一行含 programs）、`createDemo(handle)`（60 s 关键帧时间线 + `seek`） |
| `shaders/dreamDiffusion.frag.glsl` | done（S1） | 径向扩散 + R/B 色差 + 颗粒 + 暗角 + 线性域白平衡 |
| `shaders/water.frag.glsl` | done（S5） | 覆盖 Reflector 的 shader（S5） |
| `shaders/caustics.frag.glsl` | done（S5） | 池底滚动焦散（S5） |

## 结构层判据的三处解释（SPEC 未明确或互相冲突，S2 定的口径）

1. **支撑判据 = 层与层之间必须有贯通柱**（作者口径）。
   断言：柱从地面贯通到屋面、层 L 的柱是层 L−1 柱的超集、每层至少 `structure.minColumnsPerLayer` 根贯通柱。
   不要求任意实心格 8 m 内有柱 —— 那与"水域不压柱格 + 地面层 24×16 m 大池"在几何上无法同时成立（池心距最近柱 12 m）。
   柱可以穿过中庭与四角镂空（直立地面、全高贯通），只排除水域格块。
2. **连拱 / 拱廊不算内部隔墙**。沿中庭边缘的一圈连拱是通透的边缘构件，写进 `ModuleSpec.arcades`，
   有独立校验（拱脚站在实心板上、拱段在连桥处断开）；`spec.walls` 仍然恒为空。
3. **头顶是洞的格子不参与灯覆盖判据**。中庭与四角镂空下方由天窗自然光照亮，不该再要求 8 m 内有灯；
   洞口上方挂不了灯时，生成器会在最近的实心天花格上**补灯**，直到覆盖达标。
   顶层仍然有灯（挂在屋面的实心部分），不需要整层去灯。

## 关键不变量（写代码时随时对照）

1. 结构层唯一数据源是 `ModuleSpec`：几何、碰撞、烘焙都从它来，不各自算坐标。
2. 变体只改外观与装饰层，不改结构层；按相机所在 tile 全局生效，2.5 s 插值；原点 tile (0,0) 是基准大厅（四轴全中性）。
3. 照明交互只写 uniform 与材质属性，`renderer.info.programs.length` 恒定（high / medium 19，low 17）。
4. 双通道烘焙注入走 emissive（加光），不走 `vertexColors` 乘 albedo。
5. 烘焙值上限 ≤ 1.0，正好落在 bloom 阈值之下；bloom 阈值在线性域 ≥ 1.0。
6. 真实光源总数恒定 ≤ 3 且启动后全部存在；`shadowMap` 全程关闭。
7. 全场只允许 1 个 `Reflector`；反射相机只渲染结构层（结构批次与真实光源都 `layers.enable(1)`，反射相机 `layers.set(1)`；
   水面自身、装饰、半透明面只在 layer 0）。反射相机是 `Reflector.getReflectionCamera(camera)` 的克隆，**必须在启动时预先取出并改 layers**，
   否则第一次渲染时才克隆，会带着主相机的 layers 跑一遍。
8. `camera.far` 恒定 90 m（< 周期 128 m），雾能见距离 60 m；**邻域重建半径取雾能见距离**（60 < 周期/2 = 64 → 最多 2×2 个 tile）。
9. origin rebase 只平移相机：tile 偏移由相机坐标推出，不另记原点账（否则会多减一次）。
10. 后处理链固定为 RenderPass → DreamDiffusion → Bloom → Output，不新增全屏 pass。
11. 顶灯灯面进镜像层（layer 1，多 1 次镜像 draw call）；装饰、CRT 屏幕、天窗玻璃、光柱只在 layer 0。
12. 灯面与天窗玻璃是自写 `ShaderMaterial`：逐层增益 / 天窗增益 / 灯面强度都只写 uniform，不改材质属性、不重编译。
13. 装饰全部合并成 1 个模块空间网格，泳圈 / 鸭的起伏自转在顶点着色器里做（`aPropCenter` + `aBob`），不逐帧改 CPU 数据。
14. 连桥并入所在层的网格、连拱并入 `verticals`：它们与楼板、柱共用同一份 `ModuleSpec`，几何 / 烘焙 / 碰撞都不各自算坐标。
15. 手电光锥 mesh 始终 `visible`（关手电只是不透明度 0）：按可见性开关会让 program 在第一次开手电时现场编译。
16. 验收脚本与调试改参数必须走 `lightRig.setManual({...})`；直接写 `materials.uniforms` / `luminaires.layerGain` / `shafts.gain` 会被参数链每帧覆盖。
17. `measure()` 读数前必须 `syncWorld(true)` + `applyPanel()` + `lightRig.update(0)`，否则跨 tile / 跨档位的读数取自旧邻域、是假读数。
18. 曝光补偿跟随"实际光照水平" `max(dayness, lampGain × lamp.envShare)`，不是只看时间——0 点 + 灯亮时房间并不暗。
19. 拾取器对锚点优先（盒子需近 2 m 以上才赢），且 tile 列表惰性读取（邻域重建会换掉数组引用）。
20. 碰撞暂缓：`control/collision.ts` 只有签名、未接入 `main.ts`；调试面板 `N` 键只显示 NoClip 说明。
