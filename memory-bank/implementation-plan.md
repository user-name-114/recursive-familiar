# 实施计划（Sprint 清单）

> 状态：`todo` / `wip` / `done`。每步的验收断言必须**全部通过**才能进下一步。
> 依据 SPEC §6.2；每步的"允许修改文件"是本计划的强约束，agent 不得越界。

| # | 目标 | 允许新增/修改的文件 | 验收断言 | 状态 |
|---|---|---|---|---|
| S0 | 仓库骨架 + `AGENT.md` + 锁版本 + 截图工具链 | 根配置、`AGENT.md`、`memory-bank/`、`src/**`（仅 stub）、`scripts/shot.mjs` | `npm run dev` 起得来；文件树齐全；`main.ts` 无业务逻辑；`three` 版本 = `0.187.0`；`npm run typecheck` / `build` 通过；`npm run shot` 在独显上出帧 | done |
| S1 | 空场景：色板 / 雾 / 曝光 / 一块细分白板 | `core/Engine.ts`、`core/dreamConfig.ts`、`fx/pipeline.ts`、`fx/DreamDiffusionPass.ts`、`shaders/dreamDiffusion.frag.glsl`、`core/verify.ts`、`world/s1Slab.ts`（S3 删除）、`debug/inspector.ts`（measure 钩子）、`main.ts` | 截图无渲染器默认背景、无 GridHelper、远景泛白消失；`verify()` 在当前时间档的 `meanLuma` 区间内、`pureWhiteRatio < 8%`；`OrbitControls` 零引用 | done |
| S2 | `moduleSpec` + `validate`（纯数据，无渲染） | `world/moduleSpec.ts`、`world/validate.ts`、`core/dreamConfig.ts`、`scripts/checkS2.mjs`、`package.json`（check:s2 脚本） | `validateStructure()` 返回空数组；同 seed 两次输出逐字节一致；断言含"无悬空板、每层有水面、地面层有大池、连接不跨层、无内部竖直隔墙"；纯 Node 可跑 | done |
| S3 | `builders` + `tileField`：平铺与邻域重建 | `world/builders.ts`、`world/tileField.ts`、`world/materials.ts`（仅结构材质）、`src/main.ts`、`src/debug/inspector.ts`、`scripts/browser.mjs`、`scripts/shot.mjs`、`scripts/stressS3.mjs`、`package.json`；**删除** `src/world/s1Slab.ts` | 跨 tile 边界接缝无断线无重影；主 pass drawCalls ≤ 60；连飞 200 个 tile 后 `renderer.info.memory.geometries` 不增长；p95 无尖峰 | done |
| S4 | 瓷砖材质 + 世界锚定 UV + IBL + 双通道顶点烘焙 | `world/materials.ts`、`world/envProbe.ts`、`world/lightBake.ts` | 掠射角贴地飞不闪噪；灯下/板角有明显亮度梯度；`day`/`lamp` 两通道能分别置 0 且各自产生可见变化；无外部资源请求；关掉烘焙的对照截图能看出差距 | done |
| S5 | 泳池与水面：单 Reflector + Fresnel + 池底 caustics | `world/water.ts`、`shaders/water.frag.glsl`、`shaders/caustics.frag.glsl` | 全场同时只有 1 个镜像实例；倒影里能认出上层楼板；medium 档关闭后仍有可读水面；镜像 pass drawCalls 单列可读 | done |
| S6 | 天窗自然光 + 灯带批次 + 装饰/符号实例化 | `world/luminaires.ts`、`world/props.ts`、`fx/lightShafts.ts`、`core/dreamConfig.ts`、`debug/inspector.ts`、`main.ts`、`scripts/checkS6.mjs`、`package.json`（check:s6 脚本） | 顶层天窗有圆形亮面与 ≤6 个光柱 quad；同符号每 tile ≤2 次；灯带泛光但板缝仍清晰 | done |
| S7 | 飞行 + 章节 + 变体（碰撞暂缓） | `control/flight.ts`、`control/chapters.ts`、`control/idle.ts`、`control/atmosphere.ts`、`world/variant.ts`、`scripts/checkS7.mjs`、`package.json`（check:s7） | 方向键不滚动页面；水面可穿；每穿一个周期可复现地出现 1~2 处变体差异；来回飞同一 tile 差异一致；变体不改结构（同一机位三角形数一致）；48 个 tile 的亮度扫描全部落在白天区间内 | done |
| S8 | 音景 + 三档降级 + `verify.ts` | `audio/soundscape.ts`、`core/Quality.ts`、`core/verify.ts`、`fx/lightShafts.ts`、`fx/pipeline.ts`、`scripts/checkS8.mjs`、`package.json`（check:s8） | 三档各自 p95 帧时间达标；`verify()` 返回 `pass: true`；移动端真机或 0.5 缩放窗口不崩 | done |
| S9 | 照明交互：时间曲线 / 灯光滑块 / 手电 | `fx/lightRig.ts`、`fx/torchCone.ts`、`ui/panel.ts`、`world/luminaires.ts`、`world/water.ts`、`control/atmosphere.ts`、`scripts/checkS9.mjs`、`package.json`（check:s9） | `dayFactor(0)` 是全场最小值且 > 0；`L=0` 时灯面 `uLayerGain[6]` 全置 0 且烘焙 lamp 通道归零；`T` 关闭时 `intensity=0` 而 `light.visible` 保持 true；连续拖滑块 3 s 内 `programCount` 增量 0、p95 无尖峰；拖完滑块后方向键仍能转视角；0 点 + 灯 0 时手电能读出柱与水面轮廓 | done |
| S10 | 调试模式 + 体验式调参 + 演示录制 | `debug/inspector.ts`、`interaction/pick.ts`、`scripts/checkS10.mjs`、`scripts/demo.mjs`、`memory-bank/visual-notes.md`、`package.json`（check:s10 / demo） | F 键 pick 出物件 id/世界坐标；产出 60 s 演示与定帧图（含一张 0 点 + 手电、一张正午的对照） | done |

## 当前步骤

**S0~S10 全部完成**（`npm run check:s2 / s4 / s5 / s6 / s7 / s8 / s9 / s10` 与 `npm run stress:s3` 全绿）。碰撞暂缓：`control/collision.ts` 仍为 stub，未接入 `main.ts`。

## 每轮 Prompt 模板

```
阅读 SPEC.md、AGENT.md 与 memory-bank/ 下全部文档。
当前进度见 progress.md，上一轮截图见 shots/sprint<N-1>.png，
上一轮性能读数：[主 pass drawCalls / 镜像 pass drawCalls / triangles / programs / p50 / p95 / worst]。

本步只执行 implementation-plan.md 的第 <N> 步：<目标一句话>。
只允许新增或修改以下文件：<明确列出文件名>。
不得改写已通过验收的模块；结构层数据（ModuleSpec）与其不变量不得为了"看起来更好看"而放宽。

完成后：
1) 保证 npm run dev 可直接运行；
2) 在 progress.md 追加一条验收记录；
3) 输出 shots/sprint<N>.png 的定帧方法说明；
4) 用一句话说明你改动了 dreamConfig 中的哪些参数（若没改就写"无"）。
不要把代码贴回对话，直接写入文件。
```
