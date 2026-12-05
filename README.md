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

## 目录

| 路径 | 内容 |
|---|---|
| `SPEC.md` | 作品设计说明 + 生成规格 |
| `AGENT.md` | 硬约束（每次生成代码前必读） |
| `memory-bank/` | 实施计划 / 架构 / 进度验收记录 / 视觉笔记 |
| `src/core/dreamConfig.ts` | 所有审美与尺度参数的唯一真源 |
| `src/world/` | 周期模块结构生成与校验（纯数据，纯 Node 可跑） |
| `scripts/checkS2.mjs` | 结构不变量验收（`npm run check:s2`） |

## 当前进度

S0 仓库骨架、S1 空场景与后处理链、S2 结构生成与校验已完成；
S3 起把结构数据变成可飞行的平铺巨构。逐 Sprint 的验收读数见 `memory-bank/progress.md`。
