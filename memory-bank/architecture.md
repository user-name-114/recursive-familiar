# 架构（实际文件树与模块签名）

> 本文件记录**仓库真实状态**，与 SPEC §4.1 的目标树对应。
> 状态列：`stub`（仅签名/占位）/ `wip` / `done`。

## 文件树

```
Recursive Familiar/
├── SPEC.md                      作品设计说明 + 生成规格（原方案文档）
├── AGENT.md                     硬约束（每次生成前必读）
├── memory-bank/                 implementation-plan / architecture / progress / visual-notes
├── shots/                       每 Sprint 一帧定帧截图
├── scripts/browser.mjs          共享浏览器启动器（强制独立显卡 + GL 探测）
├── scripts/shot.mjs             定帧截图 + 渲染读数
├── scripts/stressS3.mjs         200 tile 压力验收（帧时间 / 内存 / draw calls）
├── scripts/checkS4.mjs          S4 验收：4 机位 + 通道对照 + 硬边自检 + 周期一致性
├── scripts/checkS5.mjs          S5 验收：镜像实例数 / 镜像 pass 计数 / 倒影结构 / 降级可读性
├── scripts/checkS6.mjs          S6 验收：天窗亮面 / 光柱 quad 数 / 符号次数 / 灯带批次 / 泛光与板缝
├── scripts/map.mjs              导出某一层的 ASCII 平面图（选机位用）
├── scripts/probe.mjs            运行时扫参（day / lamp / env / hemi / exposure）并出分块读数
├── scripts/checkS2.mjs          S2 验收：纯 Node 跑 moduleSpec + validate
├── index.html
├── package.json                 three 锁 0.187.0
├── tsconfig.json
├── vite.config.ts               127.0.0.1:5173 strictPort
└── src/
    ├── main.ts                  只做装配
    ├── core/                    Engine / Loop / State / Quality / dreamConfig / verify
    ├── world/                   moduleSpec / validate / lightBake / variant / tileField /
    │                            builders / materials / envProbe / water / luminaires / props
    ├── shaders/                 dreamDiffusion.frag.glsl / water.frag.glsl / caustics.frag.glsl
    ├── fx/                      pipeline / DreamDiffusionPass / lightShafts / lightRig / torchCone
    ├── ui/panel.ts
    ├── control/                 flight / collision / chapters / idle
    ├── interaction/pick.ts
    ├── audio/soundscape.ts
    └── debug/inspector.ts
```

## 模块状态与签名

| 模块 | 状态 | 签名（SPEC §4.2） |
|---|---|---|
| `core/dreamConfig.ts` | done | `dreamConfig`：色板 / 尺度 / 雾 / 曝光 / bloom / 后处理 / 飞行 / 照明曲线 / 质量档 / 章节 / 变体轴 / 验收阈值 的唯一真源 |
| `core/Engine.ts` | wip（S1） | `createEngine(container, tier, cfg?): Engine` —— renderer（sRGB / ACESFilmic / shadowMap 关 / info.autoReset=false）、scene（背景 fogWhite + FogExp2）、camera、半球光 + 天窗方向光 |
| `core/Loop.ts` | done（S0） | `createLoop(update, render, fixedStep?, maxSubSteps?): Loop` —— RAF + 固定步长；render 收到帧 dt |
| `core/State.ts` | done（S0） | `AppState = boot / flight / idle / debug`、`createStateStore(initial)` |
| `core/Quality.ts` | wip | `detectQuality(search): QualityTier`（URL `?q=` 覆盖 + 设备判定）、`QUALITY[tier]`；运行期自动降级待 S8 |
| `core/verify.ts` | wip（S4） | `verify(renderer, cfg, rig, ctx?): VerifyReport` —— 显示域亮度直方图、`topLuma` / `seamStep` 判 fogOK、饱和度判 paletteOK；结构违规数待 S2/S8 |
| `world/moduleSpec.ts` | done（S2） | `buildModule(seed, cfg): ModuleSpec`（纯函数，不 new THREE）—— 层 / 板 mask / 柱 / 连接 / 连桥 / 连拱 / 泳池 / 洞口 / 顶灯 / 天窗 / 锚点 |
| `world/validate.ts` | done（S2） | `validateStructure(spec, cfg): Violation[]`（纯函数）—— SPEC §2.3 全部不变量，违规带坐标 |
| `world/lightBake.ts` | done（S4） | `bakeLight(spec, cfg): { day: Float32Array; lamp: Float32Array }` |
| `world/variant.ts` | stub | `variantAt(tx, tz, seed): Variant` |
| `world/tileField.ts` | done（S3/S5） | `class TileField { sync(camPos, force?); takeRebase(); rebase(); setVariant(v) }` —— 邻域重建（半径 = 雾能见距离）、节流、origin rebase |
| `world/builders.ts` | done（S3/S4） | `buildBatches(spec, cfg): GeometryBatches` —— 每层一个合并网格（板面/板底/板侧/池体/连桥，2 m 细分）+ 屋面 + 竖向构件合并网格 `verticals`（柱 / 梯段 / 爬梯 / 连拱） |
| `world/materials.ts` | done（S4） | `createStructureMaterials(cfg)`（tileWhite 基色 + 顶点色相对染色）、`kelvinToRGB`、`applyLightmapPatch`（emissive 加光注入，结构与装饰共用） |
| `world/envProbe.ts` | done（S4） | `bakeEnvironment(renderer, cfg): Texture` —— 启动时烘焙 IBL cubemap |
| `world/water.ts` | done（S5） | `createWater(cfg): WaterSurface` —— 单实例 Reflector 复用 + 水面 shader |
| `world/luminaires.ts` | done（S6） | `createLuminaires(options): Luminaires` —— 全部顶灯 1 个网格（`uLayerGain[6]` / `aDead`）+ 天窗磨砂玻璃圆盘 |
| `world/props.ts` | done（S6） | `createProps(options): Props` —— 全部装饰与符号（盆栽是程序化的丛生棕榈与阔叶盆栽）合并成 1 个模块空间网格（实例 = tile 偏移）+ CRT 屏幕单独 `InstancedMesh`；复用 `applyLightmapPatch` |
| `fx/pipeline.ts` | done（S1/S5） | `createPipeline(renderer, scene, camera, cfg, tier): Pipeline` —— HalfFloat + 显式 samples 的 RT → RenderPass → DreamDiffusionPass → UnrealBloomPass → OutputPass；主 pass 读数在 RenderPass 之后单独快照 |
| `fx/DreamDiffusionPass.ts` | done（S1） | `createDreamDiffusionPass(cfg): ShaderPass` —— 单 pass：扩散 / 色差 / 颗粒 / 暗角 / 白平衡，强度全 uniform |
| `fx/lightShafts.ts` | done（S6） | `createLightShafts(options): LightShafts` —— 六边形光筒（6 quad/tile）+ 异向光柱符号，additive |
| `fx/lightRig.ts` | stub | `dayFactor(t)` / `kelvinAt(t)` / `createLightRig(scene, materials, cfg)` |
| `fx/torchCone.ts` | stub | `createTorchCone(cfg): TorchCone` —— 手电光锥 mesh（additive，depthWrite false） |
| `ui/panel.ts` | stub | `createPanel(cfg): Panel` —— §3.5 照明面板（DOM，只做输入与显示） |
| `control/flight.ts` | stub | `stepFlight(state, input, dt, cfg): FlightState`（纯函数） |
| `control/collision.ts` | stub | `buildColliders(spec)` / `resolveSphere(pos, radius, grid, period)` |
| `control/chapters.ts` | stub | `chapterAt(y, tileCount, cfg): Chapter` |
| `control/idle.ts` | stub | `createIdleWatcher(cfg): IdleWatcher` |
| `interaction/pick.ts` | stub | `createPicker(camera, candidates)` —— 只对 prop/symbol 层 |
| `audio/soundscape.ts` | stub | `createSoundscape(cfg): Soundscape` —— Web Audio 现场合成 |
| `debug/inspector.ts` | wip | `installDebugHandle(handle, search)`（`?debug=1` 下挂 `window.__RF`，含 `measure()`）已实现；pick / NoClip / 线框 / dump 待 S10 |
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
2. 变体只改外观与装饰层，不改结构层。
3. 照明交互只写 uniform 与材质属性，`renderer.info.programs.length` 恒定。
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
