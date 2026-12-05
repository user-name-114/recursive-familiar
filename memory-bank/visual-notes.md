# 视觉笔记（体验式反馈 → 参数追溯链）

> 调审美阶段写感受，不写参数；每次反馈落地后，必须在下面记一行
> **原话 → 改了 `dreamConfig.ts` 的哪个参数（改前 → 改后）**。
> 这条链是 Vibe Coding 过程的证据，别省。

## 记录格式

| 日期 | Sprint | 原话（人的感受） | 改动的参数 | 改前 → 改后 | 截图 |
|---|---|---|---|---|---|
| 2026-12-05 | S1 | （agent 自查，非人的原话）白板上的颗粒像噪点，不像胶片颗粒 | `render.post.grain` | 0.02 → 0.012 | shots/sprint1.png |
| 2026-12-05 | S6 | 这个盆栽看着不错，你接着往下做吧 | 无（盆栽保持程序化的丛生棕榈 + 阔叶盆栽） | — | shots/s6-plant.png |
| 2026-12-05 | S9 | （agent 自查）拨到 0 点 + 灯全关时黑得只剩轮廓，读不出结构 | `render.exposureNight` | 1.3 → 2.0 | shots/demo-t45.png |
| 2026-12-05 | S9 | （agent 自查）0 点 + 灯全关时柱与板的轮廓读不出来 | `lighting.nightAmbient` / `lighting.moonFloor` | 无 → 0.018 / 0.3 | shots/demo-t45.png |
| 2026-12-05 | S9 | （agent 自查）正午仰视天窗时纯白贴线，叠加的光柱在显示域里显不出来 | `lighting.skylight.gain` | 1.35 → 1.24 | shots/demo-t25.png |
| 2026-12-05 | S9 | （agent 自查）光柱太淡，看不出天窗在进光 | `render.shafts.opacity` | 0.055 → 0.085 | shots/demo-t25.png |
| 2026-12-05 | S9 | （agent 自查）白天通道偏暗，灯全关时房间掉得太多 | `bake.day`（ambient / skyDirect / skySpill） | ambient 0.103 → 0.108；skyDirect / skySpill 上调至 0.258 / 0.108 | shots/demo-noon.png |
| 2026-12-05 | S9 | （agent 自查）夜里灯还亮着，房间却像没开灯 | `lighting.lamp.envShare` | 无 → 0.9 | shots/demo-t35.png |
| 2026-12-05 | S9 | （agent 自查）雾从夜到昼的过渡太线性 | `lighting.fogMixExp` | 无 → 0.5 | — |
| 2026-12-05 | S9 | （agent 自查）手电在白地面上是一块硬边光斑，不像真手电 | `lighting.torch.penumbra` | 0.45 → 0.85 | shots/demo-night-torch.png |
| 2026-12-05 | S9 | （agent 自查）手电和相机同轴时看不到光束 | `lighting.torch.offset` | 无 → 右 0.22 m / 下 0.28 m | shots/demo-night-torch.png |
| 2026-12-05 | S9 | （agent 自查）光锥太实，像贴着一张亮纸 | `lighting.torch.coneOpacity` / `coneDayFade` | 无 → 0.09 / 0.85 | shots/demo-night-torch.png |
| 2026-12-05 | S9 | （agent 自查）0 点 + 手电照亮近处地面时读数到 0.2~0.25，那仍是暗场 | `verify.lumaNight` | [0.06, 0.22] → [0.06, 0.30] | shots/demo-t45.png |

## 常用感受式反馈（SPEC §6.5）

- 整个空间白成一团了，我要能看出柱子是圆的、地是有砖缝的
- 水像塑料，倒影里没有上面那层楼
- 灯亮得像刚装修完，要有一点"供电多年但没人"的感觉
- 飞起来晕，转视角时像被人晃脑袋
- 这里太空了，不像给人用的建筑，加一排盆栽或几个泳圈
- 拨到半夜时黑得什么都不剩了 / 半夜应该像安全灯下的停车场，不是像关了显示器
- 手电像贴着一张亮纸，照到东西上没有"打上去"的感觉
