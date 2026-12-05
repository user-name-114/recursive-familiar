# AGENT.md —— 每次生成代码前必读的硬约束

> 本文件与 `SPEC.md`、`memory-bank/` 一起构成每次让 AI agent 生成代码前的上下文。
> `SPEC.md` 讲"作品是什么、参数是多少"；本文件讲"不许怎么做、必须怎么验收"。
> 冲突时优先级：**本文件的禁令 > SPEC 的默认值 > 任何"看起来更好看"的临时想法**。

## 0. 一句话

你在一座白色泳池巨构里做无限室内漫游。所有数值只在 `src/core/dreamConfig.ts` 定义一次；
所有几何、碰撞、光照烘焙都来自同一份 `ModuleSpec`；所有照明交互只改 uniform 与材质属性。
任何"为了效果更好"而绕过这三条的改动，视为违规。

## 1. 禁忌清单（最高优先级，违反即回滚）

1. 禁止 `OrbitControls` 或任何轨道控制器 —— 必须是无人机视角自由飞行。
2. 禁止物理引擎（rapier / ammo / cannon）；禁止对 `InstancedMesh` 逐帧 `Raycaster` 做碰撞 —— 用稀疏 AABB 网格。
3. 禁止 `GridHelper` / `AxesHelper` / 渲染器默认背景色 / Demo 味彩色立方体（夜间雾色 `#22242E` 是设计值，不在此列）。
4. 禁止硬阴影、`shadowMap`、高对比度、明确太阳。
5. 禁止多个 `Reflector` 同时在场；禁止 `MeshPhysicalMaterial.transmission`；禁止 `SSRPass`。
6. 禁止纯白基色（`#FFFFFF` 作为 albedo）；平均亮度必须落在当前时间档的区间内（SPEC §1.2）。
7. 禁止水印与屏幕调试文字（调试模式除外）。**唯一允许的 UI 是 SPEC §3.5 的照明面板**：
   4 个控件、默认收起、无彩色无 emoji、5 s 无操作自动淡出；此外首屏只有一句极淡操作提示。
8. 禁止用 `Math.random()` 驱动生成 —— 一切随机必须是 `seed` 的确定性函数，包括 `variant`。
9. 禁止外部 glTF / 贴图 / 音频素材。纹理全部运行时程序化生成（Canvas / DataTexture）。
10. 禁止把所有逻辑塞进单个 HTML 文件。
11. 禁止改写已通过验收的模块（开闭原则）；新增能力用新文件或配置扩展。
12. 照明交互必须**只改 uniform / 材质属性**：禁止在拖动滑块或勾选手电时增删光源、
    切换 `light.visible`、切换 `castShadow`、重建 PMREM 或重建几何。验收见 `programCount` 断言。
13. 禁止自动曝光与任何随画面内容自适应的亮度补偿：亮度只由 SPEC §2.9 的手动曲线决定。
14. 禁止内部竖直隔墙（`wall` 类构件）—— 只有柱、楼板、屋面、池壁、梯段与栏杆。

## 2. 技术选型与版本锁

- 主线：**WebGL2 + `WebGLRenderer` + `three/addons` EffectComposer + 原生 GLSL `ShaderMaterial`**。
- `three` 锁死 `0.187.0`（`package.json` 里写死、不用 `^`）。升级前必须读 Migration Guide。
- 不使用 `WebGPURenderer` / TSL：手写 GLSL 在其下不运行，会静默失效。
- 不新增运行时依赖（UI 库、物理引擎、后处理库、动画库一律不引）。
  `pmndrs/postprocessing` 只作为 SPEC §3.2 提到的性能备选，需先说明理由再引入。
- **禁用旧 API 名单**（写错就是 bug）：
  - `outputEncoding` → `outputColorSpace`
  - `mergeBufferGeometries` → `mergeGeometries`
  - `renderer.physicallyCorrectLights` → 已移除，不要用
  - `THREE.Clock` 的旧用法 → 用 `Loop` 里的固定步长 dt
- r187 注意：绑定离屏 render target 时 `setScissor` / `setViewport` 不再自动乘 DPR；自写 pass 用到 scissor 必须按版本核对。

## 3. 工作方式（Vibe Coding 纪律）

1. **一次只做一个 Sprint 步骤**，且只允许新增/修改 `implementation-plan.md` 里该步骤列出的文件。
2. **签名先行**：新增模块先写导出签名与类型，再填实现。SPEC §4.2 已给出签名，不要擅自改。
3. **纯函数优先**：`buildModule / validateStructure / bakeLight / variantAt / dayFactor / kelvinAt / stepFlight`
   同输入必同输出，不 new THREE 对象、不读全局状态 —— 这样不起浏览器就能单测。
4. **不把代码贴回对话**，直接写入文件；回复里只说改了什么、怎么验收、`dreamConfig` 动了哪些数值。
5. **每一步结束必须留下可运行产物**：`npm run dev` 起得来、`npm run typecheck` 通过、
   `npm run shot` 能出 `shots/sprint<N>.png`。
6. **每一步在 `memory-bank/progress.md` 追加一条验收记录**（含读数，不含形容词）。
7. 调审美只改 `dreamConfig.ts` 的数值，不改逻辑；并在 `visual-notes.md` 记"原话 → 改了哪个参数"。
8. 拿不准时**先读 SPEC 对应章节**，不要凭印象补默认值；SPEC 没写的数值一律进 `dreamConfig.ts`。

## 4. 确定性与可复现

- 任意一帧画面必须能由 `(seed, tile, t, L, T)` 五个数完全复现。
- 截图与预期对不上时，先按这五个数重放，再怀疑代码。
- `variant` 只改外观与装饰层，**绝不改结构层**（柱、板、洞口、池体位置固定）。

## 5. 性能测量前置条件（不满足就不要报数字）

本机是双显卡笔记本（RTX 4060 Laptop + Intel UHD）。**无头浏览器默认走核显甚至软件渲染**，
直接测出来的是假数据。测量必须满足：

1. 用 `npm run shot`（`scripts/shot.mjs`）启动浏览器，它固定带上
   `--use-angle=d3d11 --force_high_performance_gpu --ignore-gpu-blocklist`；
   读数里的 renderer 字符串必须包含 `RTX 4060`，否则本次测量作废。
2. **插电**，且电源计划切到"高性能"；离电 + 均衡模式下 60fps 结论不可信。
3. 记录 **p50 / p95 / worst 帧时间**，不要用平均 FPS。
4. 启用后处理时设 `renderer.info.autoReset = false` 并每帧手动 reset；主 pass 与镜像 pass 分开计数。
5. `renderer.info.programs.length` 是照明交互的专用哨兵：拖时间/灯光滑块、勾选手电的整个过程中
   **必须恒定不变**。它一变，说明某处动了光源数量 / `light.visible` / `castShadow` / 注入内容。

## 6. 验收红线（出问题先回这里，不要加特效）

- 画面出现"赛博朋克味 / 展厅样板间味 / Demo 味" → 回到 SPEC §1.2 色板与 §1.4 光照重新对齐。
- "飞起来不对"（穿帮、晕、找不到方向）→ 先查 SPEC §2.7 碰撞与飞行，不要加 post。
- "拨滑块没反应 / 拨滑块卡一下" → 先查 SPEC §2.9 通道划分与 `programCount`，不要加过渡动画。
- 白空间全炸成 1.0 或半夜黑成一片 → 查 SPEC §1.2 的亮度直方图断言与曝光曲线。

## 7. 调试模式

全部调试能力只在 `?debug=1` 下可达，正式体验路径除 §3.5 面板外零 UI：
F 键 pick 物件 id / 世界坐标 / 所在 tile 与 variant；`N` NoClip；碰撞盒线框；
dump 当前 tile 的 `ModuleSpec` 为 JSON；照明读数一行（`t / day / K / L / T / programs`）；
dump 当前帧参数（`seed / tile / t / L / T`）。

## 8. 文件树归属

```
src/main.ts                 只做装配，不写业务逻辑
src/core/                   Engine / Loop / State / Quality / dreamConfig / verify
src/world/                  moduleSpec / validate / lightBake / variant / tileField / builders /
                            materials / envProbe / water / luminaires / props
src/shaders/                dreamDiffusion.frag.glsl / water.frag.glsl / caustics.frag.glsl
src/fx/                     pipeline / DreamDiffusionPass / lightShafts / lightRig / torchCone
src/ui/panel.ts             §3.5 照明面板（DOM，只做输入与显示）
src/control/                flight / collision / chapters / idle
src/interaction/pick.ts     注视拾取（只对 prop/symbol 层）
src/audio/soundscape.ts     Web Audio 现场合成
src/debug/inspector.ts      ?debug=1 下的全部调试能力
```

改某个目录的行为，就只改那个目录；跨目录的"顺手重构"一律拒绝。
