# Recursive Familiar / 似曾相识

梦核巨构沉浸式 WebGL 作品：一座没有出口、也没有边界的白色泳池巨构。
Three.js r187 + WebGL2 + 原生 GLSL，纹理与音景全部运行时程序化生成，无外部贴图 / 模型 / 音频。

## 运行

```bash
npm install
npm run dev          # http://127.0.0.1:5173
npm run typecheck
npm run build
```

## 验收脚本

| 命令 | 内容 |
|---|---|
| `npm run check:s2` | 结构不变量（纯 Node，6 个 seed 全 0 违规） |
| `npm run check:s4` | 材质 / 双通道烘焙 / 硬边自检 / 周期一致性 |
| `npm run check:s5` | 水面：单镜像实例 / 倒影结构 / 降级可读性 |
| `npm run check:s6` | 天窗 / 光柱 / 灯带批次 / 装饰与符号 |
| `npm run check:s7` | 飞行 / 章节 / 变体 + 48 tile 变体亮度扫描 |
| `npm run check:s8` | 三档降级 / 0.5 缩放 / 移动端 UA / 音景 / 自动降级 |
| `npm run check:s9` | 时间曲线 / 灯光轴 / 手电 / 拖滑块压力 / 焦点陷阱 |
| `npm run check:s10` | pick / dump / 线框 / 演示 / 正式路径零调试 UI |
| `npm run stress:s3 -- --tiles 200` | 200 tile 压力（帧时间 / 三角形 / programs / geometries） |
| `npm run demo` | 两张对照定帧 + 6 张时间线定帧 + 60 s WebM（`shots/demo.webm`） |
| `npm run shot -- --out shots/x.png --eval "<js>"` | 任意机位定帧 + 渲染读数 |

URL 参数：`?q=high|medium|low`（固定档位并关闭自动降级）、`?mirror=0`、`?debug=1`（挂 `window.__RF` 调试句柄）。

## 目录

| 路径 | 内容 |
|---|---|
| `SPEC.md` | 作品设计说明 + 生成规格 |
| `AGENT.md` | 硬约束（每次生成代码前必读） |
| `memory-bank/` | 实施计划 / 架构 / 进度验收记录 / 视觉笔记 |
| `src/core/dreamConfig.ts` | 所有审美与尺度参数的唯一真源 |
| `src/world/` | 周期模块结构生成与校验（纯数据，纯 Node 可跑）、几何批次、材质、水面、灯与装饰 |
| `src/fx/` | 后处理链 / 光柱 / 照明参数链 / 手电光锥 |
| `src/control/` | 飞行 / 章节 / 空闲 / 大气（碰撞暂缓） |
| `src/ui/panel.ts` | 照明控制面板（时间 / 顶灯亮度 / 手电开关与亮度） |
| `src/audio/soundscape.ts` | Web Audio 现场合成音景（六层） |
| `src/interaction/pick.ts`、`src/debug/inspector.ts` | 调试拾取 / 调试面板 / 演示时间线 |
| `scripts/` | 验收脚本、截图工具、演示录制 |

## 当前进度

S0~S10 全部完成并通过验收：骨架、空场景与后处理链、结构生成与校验、平铺巨构、瓷砖材质与双通道烘焙、
泳池与水面、灯带与装饰、飞行 / 章节 / 变体、音景与三档降级、照明交互（时间 / 灯光 / 手电）、调试模式与演示录制。
当前结构是通高中庭 + 四角阶梯镂空 + 跨中庭连桥 + 沿中庭连拱；**碰撞按作者要求暂缓**（`src/control/collision.ts` 仍为 stub）。
逐 Sprint 的验收读数见 `memory-bank/progress.md`，调参链见 `memory-bank/visual-notes.md`。
