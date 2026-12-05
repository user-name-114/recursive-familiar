# 《 Recursive Familiar / 似曾相识 》
## 梦核巨构沉浸式 WebGL 作品 · 设计方案 & AI Agent 生成规格

> 本文档同时承担两个角色：**作品设计说明**（审美与叙事）与 **Vibe Coding 的 SPEC.md**（工程契约与生成指令）。
> 使用方式：把它放进仓库根目录，配合 `AGENT.md` 一起作为每次让 AI agent 生成代码前必读的上下文。
> 文中所有数值均为**默认值（写在 `dreamConfig.ts`，可调）**，不是硬编码。

---

## 0. 一句话定位

**一座没有出口、也没有边界的白色泳池巨构：你飞得越远，越像是在回到同一个地方。**

观众以无人机视角在一片白色瓷砖的室内巨构中自由漂流。这里不是一个分隔开的房间序列，而是**一整座通高的巨大室内**：没有竖直隔墙，只有被大规模镂空切开的多层楼板、贯通全高的粗柱、跨中庭的连桥、沿中庭一圈的连拱、楼梯与爬梯，和每一层都有的泳池水域。站在底层就能一眼看到顶层的天窗。空间明亮、过曝、被抽空了人，像一处仍在供电但无人使用的机构性场所。

水平方向**无限**（同一座建筑不断重复），垂直方向**有限**（层数封顶、屋顶有天窗）。无限不是噱头：它是"梦核重复感"的工程实现——每穿过一个周期，同一座大厅会以**几乎一样、但有一处不对**的样貌再出现一次。

第三条交互轴是**供电状态**：观众自己拨时间（0 点最暗，只剩极微弱的月光）、拨每一层的顶灯亮度（可以全部关掉）、打开手电在黑暗里独自行进。同一座建筑在正午是过曝白厅，在凌晨是一片带着水声的灰蓝井道——"仍在供电但无人使用"这件事，由观众亲手维持或亲手切断（§2.9、§3.5）。

作品不追求"怪"，追求 **怪熟（uncanny）**：明明从未到过，却觉得在梦里见过。

### 为什么这个方向适合比赛

- 泳池、瓷砖、日光灯、楼梯间正是阈限空间美学的原型场所：为人群设计、如今只剩水与灯。
- 白色巨构把"技术活"逼到明处——没有特效可藏，全靠几何、光、反射与雾，评委会直接看出来你做了什么。
- 周期平铺 + 顶点烘焙光场 + 单实例平面反射这条链，是**审美与工程完全同向**的方案：既撑起"无限"，也把帧成本压成常数。

---

## 1. 审美设计规范（Design Token）

### 1.1 情绪曲线与四章节

章节不再依赖房间触发区，而由**相机高度**与**已穿越的周期数**共同驱动（见 §2.7、§4.2）：

| 章节 | 名称 | 情绪 | 空间主导 | 视觉变化 |
|---|---|---|---|---|
| I | `ARRIVAL` 到达 | 宁静、好奇 | 地面层大泳池 + 中庭底池 + 柱林 + 板下长廊 | 纯白主导，雾最薄，灯最亮 |
| II | `RECOGNITION` 认出 | 似曾相识 | 中层四边池、跨中庭连桥、连拱回廊、成排盆栽 | 洗紫/粉紫渐入，出现符号物件 |
| III | `SLIP` 错位 | 轻微不安 | 顶层：低矮层高、四角阶梯镂空张到最大、断栏杆、通向自身的一段楼梯 | 雾变浓、色差增强、灯管出现病态黄绿、部分顶灯熄灭 |
| IV | `RETURN` 回返 | 释然、循环 | 再往下穿一层，回到与 I 同构的水面 | 参数渐变回 I，但某一处细节永久改变（由 `variant` 轴保证，见 §2.4） |

章节切换是 `dreamConfig.chapterCurves` 里一组数值的 **2~4 秒插值**（雾密度、色板权重、后处理强度、音景层音量），不做硬切。驱动量是连续的 `y` 与 `tileCount`，因此来回飞会产生平滑的呼吸式变化，而不是踩到某个隐形触发盒。

**章节与时间是两条互不越界的轴**：章节只动"色板权重 / 雾密度 / 后处理强度 / 音景"，时间只动"自然光强度与色温 / 曝光 / 天窗与光柱"（§2.9）。同一参数若两边都要改，必须写成相乘的合成规则（`fog = chapter.fogBias × time.fogScale`），不允许后写的直接覆盖前写的——这是这类交互叠加最容易长出面条代码的地方。灯光亮度滑动条与手电是第三条轴，只动 `lampGain` 与手电本身。

### 1.2 色板（唯一真源：`src/core/dreamConfig.ts`）

白色主导，但**不是纯白**：反射、层次与"被漂白过的照片感"都依赖基色留出余量（见 §1.4）。

| Token | HEX | 用途 | 面积占比 |
|---|---|---|---|
| `tileWhite` | `#EDEDF2` | 瓷砖面（墙/板/柱）基色 | 主导 ~55% |
| `tileGrout` | `#DCDCE6` | 砖缝、板底、凹槽 | 主导 |
| `fogWhite` | `#F1F0F4` | 雾色、背景、远景消隐色 | — |
| `poolBlue` | `#CFE0E6` | 池水、池底瓷砖 | 15~25% |
| `lampWhite` | `#FBFCFF` | 顶灯 emissive（HDR 值 ×3.0） | <5% |
| `skyWhite` | `#F6F9FF` | 天窗磨砂玻璃、自然光 | <8% |
| `lavender` | `#B8A9CE` | 烘焙暗端、章节 II 加权 | 10% |
| `roseWash` | `#E9C9D6` | 局部光斑、章节 II/III | 5% |
| `sickGreen` | `#DCE8B4` | **仅**章节 III 的灯管 | <3% |
| `deepViolet` | `#2B2438` | **仅**深水池底、井道底部 | <5% |
| `plantGreen` | `#9DBA93` | 盆栽 | <3% |
| `duckYellow` | `#F2D98A` | 橡皮鸭 | <1% |
| `ringCoral` | `#E9A6A0` | 泳圈 | <1% |
| `nightFog` | `#22242E` | **仅** 0 点前后的雾色/背景（不是纯黑） | 夜间主导 |
| `moonBlue` | `#8E9BC4` | 深夜天窗色与月光方向光色 | 夜间 |
| `sunWarm` | `#FFE6C4` | 日出/日落色温端点（经 `kelvinToRGB` 校准） | 晨昏 |
| `torchWarm` | `#FFF2DC` | 手电光锥（约 4300K） | — |

时间轴上的色板只改**照明色与雾色**，不改材质基色：同一块瓷砖在正午是 `#EDEDF2`、在 0 点是同一材质被压暗后的冷灰，这样才不需要为夜间重建任何几何或贴图。

硬约束（`verify.ts` 可断言，**阈值按当前时间档位取值**，见 §2.9 表）：
- 高饱和色像素占比 < 3%（点缀物是防单调的盐，不是主菜）；
- 禁止纯黑背景，远景在任何时间点都必须"融进雾"而不是"融进黑"：夜间雾色下限 `#22242E`；
- 纯白（≥0.98）像素占比 **< 8%**（全档位）；平均亮度按**四档**取值（`day` = 自然光增益，`lamp` = 灯光增益）：

| 档位 | 判据 | `meanLuma` 区间 |
|---|---|---|
| 白天 | `day ≥ 0.6` | 0.70 ~ 0.82 |
| 晨昏 | `0.15 ≤ day < 0.6` | 0.45 ~ 0.82 |
| 夜间有灯 | `day < 0.15` 且 `lamp ≥ 0.15` | 0.22 ~ 0.62 |
| 夜间 | `day < 0.15` 且 `lamp < 0.15` | 0.06 ~ 0.30 |

  夜间档即"极微弱但结构仍可辨"。
- 远景硬边判据（相邻两行平均亮度的最大跳变）只在白天与晨昏档套用：夜里远景本来就融进夜色，行跳变读不出几何被 `far` 切断。
- 白空间一旦全炸成 1.0，瓷砖反射、水倒影、层次会同时消失；反过来夜间若跌到 0.03 以下，画面就只是在演示"黑屏"——两端都要用直方图卡住。这是本方案里最容易翻车的一条，S1 就要建好读数。

### 1.3 材质表

| 材质 | 关键参数 | 说明 |
|---|---|---|
| 瓷砖（主） | `roughness 0.30`（缝 0.75）, `metalness 0`, `envMapIntensity 0.32` | 程序化 CanvasTexture：albedo 用 `tileWhite/tileGrout`，**粗糙度用独立 roughnessMap**（缝粗、面滑），法线贴图给出缝的厚度。基色不取纯白，否则反射看不见 |
| 瓷砖（池内） | 同上，`albedo poolBlue` | 池壁与池底，配 caustics 滚动纹理（§2.6） |
| 混凝土哑面（板底） | `roughness 0.72` | 顶面与底面区分，避免整场一种材质 |
| 乳白灯面 | 自写 `ShaderMaterial`：`lampWhite × uEmissive`（2.6~3.4），逐层增益 `uLayerGain[6]`，熄灭灯走顶点属性 `aDead` | HDR 值必须 >1 才喂得动 bloom（§3.2）。全场灯合并成 1 个网格（实例 = tile 偏移），1 次 draw call |
| 磨砂玻璃（天窗） | 自写 `ShaderMaterial`：`skyWhite × uSkyGain`（1.24）、`transparent`、`opacity 0.62`、`depthWrite false`、`renderOrder 1` | 圆盘嵌在屋面板厚中间；不用 `transmission`（会额外做一次 framebuffer 拷贝） |
| 静止水面 | `Reflector` + 自定义 shader（§2.6） | 法线扰动 + Fresnel 混合到池底色 |
| 装饰（盆栽/泳圈/鸭） | 基础几何 + 顶点色，哑面（`aMatte = 1`，不画瓷砖格），复用结构层的双通道烘焙注入 | 全场唯一允许造型感的一层；盆栽是程序化的丛生棕榈（羽状复叶）与阔叶盆栽（叶片沿中脉对折），全部由代码生成、没有外部模型；全部装饰合并成 1 个模块空间网格（实例 = tile 偏移），泳圈/鸭的起伏自转在顶点着色器里做 |

纹理三件套必须**运行时程序化生成**（Canvas / DataTexture），**禁止外部贴图、模型与音频文件**。这样仓库 clone 后 `npm install && npm run dev` 直接能跑，也避开 agent 处理资源路径的高频错误。

瓷砖纹理两条硬规则（不做就会明显露馅）：
1. **世界锚定 UV**：UV 由世界坐标 / 砖模数（默认 0.2 m 一格、0.8 m 一单元）在着色器里算，而不是逐 mesh 展 UV。这样楼板的拼接缝、跨 tile 的接缝上砖格连续不断。
2. **`anisotropy = min(8, maxAnisotropy)` + `RepeatWrapping` + mipmap**。白色地面在掠射角（无人机贴地飞）没有各向异性过滤会立刻闪成一片噪点。albedo 贴图设 `colorSpace = SRGBColorSpace`，**normal / roughness 图必须保持 `NoColorSpace`**（agent 高频错误）。

### 1.4 光照：灯很多，但光源不是灯

一层有几十盏顶灯，整座建筑上百盏，而且它们全部可调（§2.9）。真实光源不可能上百个（每增加一种光源类型/数量都会让所有材质重编译，并叠加逐片元开销）。所以灯的"亮"来自三件事，都不花运行时代价：

1. **emissive 灯面 + bloom**：灯本身是过曝白面，泛光只吃它。
2. **双通道顶点烘焙光场**（`world/lightBake.ts`）：结构生成后，对楼板/柱/池壁的每个顶点分别烘焙两组**互不干扰**的光照，打包进一个 `vec2` 属性 `aLightBA`（x = 白天通道，y = 灯光通道）：
   - `aLightBA.x`：天窗自然光随位置的分布 + 环境项 × AO；
   - `aLightBA.y`：Σ 顶灯衰减（最近 K 盏，`1/(1+d²/r²)`）× 遮挡 × AO。
   AO 用占用格位查表（周围 8 m 内实心格比例）近似，不做光线追踪；AO 已分别乘进两个通道。
   **注入方式走 emissive，不走 `vertexColors` 乘法**：材质用 `onBeforeCompile` 在 `<emissivemap_fragment>` 处做
   `totalEmissiveRadiance += diffuseColor.rgb * (aLightBA.x * uDayGain + aLightBA.y * uLampGain);`
   这样烘焙光等价于一张 lightmap（加光），**而 albedo 保持完整**——手电这样的真实直射光才能在关灯、深夜里照样把角落照亮。若改用 `vertexColors: true` 去乘 albedo，暗部材质色会被压到接近 0，手电打上去也几乎不亮，§2.9 的三条滑块立刻互相打架。
   烘焙值上限锁在 **≤ 1.0**，正好落在 bloom 阈值（§3.2）以下 → 烘焙出来的亮面不会自己泛光，泛光只属于真正的灯面和天窗。
   - 因此所有大面几何必须**按 2 m 细分**（32×32 格 × 6 层 × 上下两面 ≈ 1.2 万顶点 × 2 通道，烘焙一次几毫秒）。细分不足的白空间会像新楼盘样板间。
3. **IBL 环境探针**（`world/envProbe.ts`）：启动时用 Canvas 画一张程序化等距全景（白色室内 + 顶灯带 + 天窗渐变），`PMREMGenerator` 处理一次 → `scene.environment`。这是瓷砖与水面的反射来源（§2.6）。运行期只用 `scene.environmentIntensity`（一个 uniform，连续可调、免费）跟随时间缩放，**拖动滑动条时绝不重建 PMREM**。

其余：
- `HemisphereLight(上 #FFFFFF, 下 #DCDCE6, 0.1)` 打底，强度 = `0.1 × 光照水平 + 0.018 × (1 − dayness)`（0 点 + 灯全关时结构仍读得出轮廓）；天窗方向再加 1 个 `castShadow:false` 的 `DirectionalLight`（强度 = `上限 × (0.3 + 0.7 × dayGain)`，0 点保留三成月光方向感并往 `moonBlue` 偏色）只为给出天窗层的朝向感；1 个常驻 `SpotLight` 做手电（§2.9）。**真实光源总数恒定 ≤3，且启动后就全部存在**——不随交互增删，否则每拨一次开关就重编译一次材质。
- **`shadowMap` 全程关闭**。巨构尺度下阴影贴图的分辨率预算买不到任何东西，层次全靠 bake + 雾。
- 灯的微闪/熄灭**不写 shader**：全场顶灯合并成 1 个网格，逐层增益走 `uniform float uLayerGain[6]`（每帧 <1 µs），熄灭的灯用顶点属性 `aDead` 一次性写死。全层灯同时暗一下正是梦核要的效果。
- 天窗自然光的"进光感"：天窗下方六边形光筒的 `additive` 切面（`opacity 0.085`，软渐变在片元里按高度算，`depthWrite:false`，指定 `renderOrder`），每 tile ≤6 个（medium 档 3 个、low 档 0 个），透明度跟随时间曲线。真体积光需要 raymarch，不做。
- 雾与曝光**是时间的函数**（§2.9 表）：白天 `FogExp2(#F1F0F4, 0.012)`，0 点退化到深灰蓝 `#22242E`；`camera.far = 90` 不变。雾密度从 0.012 过渡到 0.021、雾色按 `dayness^0.5` 在 `nightFog` 与章节雾色之间混合。色调映射 `ACESFilmicToneMapping`，`toneMappingExposure` 白天 1.08、深夜 2.0 以保证暗部可辨，补偿量跟随实际光照水平（不用自动曝光，见 §2.9）。`outputColorSpace = SRGBColorSpace`。

### 1.5 尺度与模数（巨构感的来源）

- **结构模数 4 m**，砖模数 0.2 m；所有构件（板、柱、灯、梯、池）都落在 4 m 网格上，且模数整除平铺周期（§2.2）。
- **周期模块 128 m × 128 m**（水平无限重复的单位）。
- **一整座通高大厅，内部不放任何竖直隔墙**：竖直方向的构件只有柱与连拱的拱脚；水平方向的构件只有楼板、屋面、连桥与池壁。空间的可辨识度靠层、柱网、水面和灯带，不靠墙（§2.3 不变量）。
- **层高有限、建筑限高**：6 层，层高 `[9,8,8,7,7,7]` m，板厚 0.7 m，屋面顶 46.7 m（≤ 52 m）。层数与总高是常量上限，不是无限堆叠——垂直无限会同时消灭天窗自然光和灯的节奏。
- **层与层之间是大规模镂空**：中央是逐层扩大的圆形通高中庭（半径 16→32 m，形成环形退台），四角各有一个阶梯状空洞（铋晶体式的阶梯边，逐层变大），楼板只留下退台、连桥与沿边走道——站在地面层就能一路看到顶层与天窗。
- **粗柱不扣分**：柱截面 1.2~2.0 m，柱网 8 m（部分格抽稀、部分合并成 2×2 大柱）。人在画面里只剩几像素，尺度压迫全靠重复的柱列与板缝。
- **只要撑住就行，不做结构工程可行性**：不要求梁、不要求柱网对齐受力、不要求楼板跨度合理。规则只有一条——**每一层都能追溯到地面层的支撑链**（§2.3）。梦核的巨构本来就该看起来"不太可能但立得住"。
- 主导构图：板下长廊的一点透视、通高中庭的环形退台与连拱、跨中庭的连桥、从地面层一路仰视到天窗的视角。
- 悬浮只允许出现在**道具层**（≤2 m 尺寸的床垫、椅子、鸭子）；**结构层一律有支撑**（§2.3 不变量），这是本作品几何自洽的底线。

### 1.6 梦核符号与装饰清单

防单调的三层内容：

- **水**：每层必有泳池水域；地面层有 24×16 m 大池（深 1.8 m）、中庭底池（半径 13 m 的圆池）和一个 16 m 圆池；上层每层四边各一个池（三个矩形 + 一个圆池，圆池所在边逐层轮换），池体架高在楼板上。
- **装饰（可批量实例化）**：盆栽（板格上，避开柱与洞；程序化的丛生棕榈与阔叶盆栽）、泳圈与橡皮鸭（落在水面，带极慢上下起伏与自转）、浮床与办公椅（章节 II/III）。
- **符号（每 tile ≤2 次，同类型不连排）**：`EXIT` 标牌（箭头指回你来时的方向）/ 无摆的挂钟（挂在独立支架上，不挂墙）/ 断掉的栏杆（非结构件）/ 通向自身的楼梯（视觉闭环，两端仍各自连着两层）/ 干涸的上层池（水面降到池底，只留池底瓷砖）/ 老式 CRT（雪花噪点用 Canvas 动画纹理）/ 一盏永远不亮的灯 / 从不可能方向来的天窗光柱。

关键：符号与装饰都挂在 `ModuleSpec` 的具名锚点上（层号 + 网格坐标 + 类型），可枚举、可测试；禁止随机撒在任意浮点位置。

### 1.7 禁忌清单（写进 `AGENT.md`，最高优先级）

1. 禁止 `OrbitControls` / 任何轨道控制器 —— 必须是无人机视角的自由飞行探索。
2. 禁止引入物理引擎（rapier / ammo / cannon）与"对 InstancedMesh 逐帧 Raycaster"做碰撞 —— 用 §2.7 的稀疏 AABB 网格。
3. 禁止 `GridHelper` / `AxesHelper` / 渲染器默认背景色 / Demo 味彩色立方体（夜间雾色 `#22242E` 是 §1.2 的设计值，不在此列）。
4. 禁止硬阴影、`shadowMap`、高对比度、明确太阳。
5. 禁止多个 `Reflector` 同时在场；禁止 `MeshPhysicalMaterial.transmission`；禁止 `SSRPass`（§2.6）。
6. 禁止纯白基色（`#FFFFFF` 作为 albedo）；平均亮度必须落在 §1.2 的当前时间档区间内。
7. 禁止水印、屏幕调试文字（调试模式除外）。**唯一允许的 UI 是 §3.5 的照明面板**：4 个控件、默认收起、无彩色无 emoji、展开 5 s 无操作自动淡出。除此之外首屏只有一句极淡的操作提示。
8. 禁止用 `Math.random()` 驱动生成 —— 一切随机必须是 `seed` 的确定性函数，包括 `variant`（否则回到来处场景变了，且无法复现 bug）。
9. 禁止外部 glTF / 贴图 / 音频素材。
10. 禁止把所有逻辑塞进单个 HTML 文件。
11. 禁止改写已通过验收的模块（开闭原则）；新增能力用新文件或配置扩展。
12. 照明交互必须**只改 uniform / 材质属性**：禁止在拖动滑动条或勾选手电时增删光源、切换 `light.visible`、切换 `castShadow`、重建 PMREM 或重建几何 —— 这些都会触发材质重编译，表现就是"一拖滑块就掉帧一下"。验收方式见 §5 的 `programCount` 断言。
13. 禁止自动曝光（`auto Exposure`）与任何随画面内容自适应的亮度补偿：亮度只由 §2.9 的手动曲线决定，否则梦核的"过曝照片感"会变成摄像机的自动增益。
14. 禁止内部竖直隔墙（`wall` 类构件）——只有柱、楼板、屋面、池壁、梯段、栏杆，以及沿中庭边缘的连拱（拱廊是通透的边缘构件，不围合空间，不算隔墙）。

---

## 2. 场景工程：白色巨构如何生成

### 2.1 分层管线

```
Seed → ModuleSpec（结构，纯函数） → Validate → LightBake(day/lamp 双通道) → CollisionGrid
                                                                      ↓
              Variant(tile) → TileField（平铺调度 + 邻域重建） → InstancePool → Render
                                                                      ↑
   UI（时间 / 灯 / 手电） → LightRig：每帧只写 uniform 与材质属性 → ─┘
```

### 2.2 无限室内：周期平铺 + 滑动原点

**结论：可以做，而且不牺牲每帧性能**——前提是把"无限"实现为**有限模块的整数偏移平铺**，而不是"边飞边随机生成新内容"。

- 周期 `P = 128 m`。相机使用无界世界坐标；渲染时 `tile = (⌊x/P⌋, ⌊z/P⌋)`，把同一个模块的几何以 `tile·P` 的整数偏移摆放。所有构件落在 4 m 网格上，`128 % 4 == 0`，跨接缝的板与灯带**成对切分**（`x=0` 处留一半、`x=P` 处留另一半）→ 平铺后接缝连续，看不出边界。
- **成本有硬上界**：`camera.far = 90 < P`，雾在 60 m 吃满，因此任意时刻最多触及 2×2 = 4 个 tile。批次数量、实例数量与"飞了多远"完全无关。这就是"无限"不牺牲性能的原因——无限的部分不占内存也不占 GPU。
- **重复不可见**：最近的一次重复在 128 m 外，而雾能见距离 60 m（`P ≥ 2×fogDist`）。
- **重复被变体掩盖**：每个 tile 的 `variant = hash(tx, tz)`（确定性、可回看），于是每穿过一个周期就遇到"同一座大厅，但有一处不对"（§2.4）。无限重复在别的作品里是缺陷，在这里是题材本身。
- **一次生成、全局复用**：结构、碰撞网格、顶点烘焙、环境探针在平铺下处处相同 → 只对**一个模块**计算一次；碰撞查询用 `mod(P)`。这是本方案最重要的简化，也是"随机无限空间"通常做不稳的原因（每帧新内容意味着碰撞与烘焙都要重算）。

必须守住的三条边界条件：
1. **变体只改外观与装饰层，绝不改结构层**（柱、板、洞口、池体位置固定）。一旦变体能改结构，碰撞与 bake 就得每 tile 重算，"零成本无限"立刻破功。
2. **贴图与网格必须整除周期**：砖模数 0.2 m、结构模数 4 m、灯带 8 m 均整除 128 m。
3. **精度**：float32 世界坐标在约 65 km 处误差到 4 mm，会在远处砖面出现闪动 → 每 512 个 tile 做一次 origin rebase（相机与所有 tile 偏移同步减去 `512P`，一次性重定位，玩家不可见）。

有限档（兜底 + 灰模阶段）：`tiling.mode = 'bounded'` 时只渲染中心 tile，四周加一圈**带高窗的边界墙**（窗内是发光的 `skyWhite` 磨砂面，自然光来源不变）。这圈墙属于外壳，不属于 §1.7-14 禁止的内部隔墙；内部依然一块隔墙都不放。`infinite` 与 `bounded` 共用同一套 `ModuleSpec` 与 `lightBake`，只有外圈构件不同。**当前三档全部用 `infinite`**：平铺不花成本（实例数只取决于雾球内的 tile 数），`low` 档砍的是填充率而不是几何；`bounded` 作为兜底方案保留。

### 2.3 结构生成器（`world/moduleSpec.ts`）—— 复杂度核心一

输出是**纯数据**（不 new 任何 Three.js 对象）：`layers[] / slabMask[] / columns[] / connectors[] / bridges[] / arcades[] / pools[] / skylights[] / props[] / lamps[] / anchors[]`。

生成规则与不变量：

| 对象 | 规则 | 可断言的不变量 |
|---|---|---|
| 层 | `N=6`，层高 `[9,8,8,7,7,7]`，板厚 0.7 | 每层净空 ≥ 层高 − 板厚；总高 ≤ 52 m |
| 楼板 | 每层一张 32×32 占用 mask（4 m 格）：中央挖中庭圆洞，四角各挖一个阶梯状空洞，再加连接洞与少量额外洞 | 每层实心面积 ≥ 35%；中庭半径逐层扩大（16→32 m）；四角空洞不侵入中庭、不压水域；tile 边界留实心格，跨 tile 接缝连续 |
| 柱 | **柱必须从地面层贯通向上**，层 L 的柱是层 L−1 柱的超集 | 层与层之间必须有贯通柱：柱从地面贯通到屋面，每层至少 `structure.minColumnsPerLayer` 根；不要求任意实心格 8 m 内有柱；柱可以穿过中庭与四角镂空（直立地面、全高贯通），只排除水域格块 |
| 连接 | `connector = {layer, kind:'stair'|'ladder', cell}`，一律连接 `layer` 与 `layer+1` | ① 每条连接两端各自落在两层板面并各留 1.2 m 平台；② 楼板在梯/爬梯处**必须有洞**，且洞与梯段同时写入几何与碰撞；③ 不出现跨非相邻层的连接；④ 层间不必全部连通（允许某层只能飞着到达）；⑤ 两端出口不得被池壁或柱挡住 |
| 连桥 | 层 2~5 各一条 4 m 宽的轴向连桥，跨过中庭，两端落在实心板上 | 桥面与楼板同厚同高；桥不与连拱的拱脚重叠 |
| 连拱 | 沿层 1~5 中庭边缘一圈连拱：拱脚柱 + 半圆拱券 + 拱顶额枋 | 拱脚必须站在实心板上；拱段在连桥处断开；连拱是通透的边缘构件，不围合空间，不算内部隔墙（`validate` 单列断言） |
| 泳池 | 每层 ≥1 水域（矩形 / 圆形），地面层 ≥1 大池 24×16 m、深 1.8 m、水面 −0.15 m；上层每层四边各一池（架高池体） | ① 每层至少一块水面；② 水域不与柱格、洞口重叠；③ 池边到最近结构开口 ≥1 m；④ 水面面积占该层 8~22% |
| 顶灯 | 8 m 网格上按层布灯，朝下的灯面 0.6×1.2 m；全场灯 1 个合并网格，逐层增益走 `uniform float uLayerGain[6]` | 任意实心板格到最近灯的水平距离 ≤ 8 m（保证烘焙不会出现死暗区）；章节 III 允许指定 ≤15% 的灯为熄灭；某层增益置 0 时该层灯面不发光，全场 `uLampGain = 0` 时烘焙的灯光通道 `aLightBA.y` 同时归零 |
| 天窗 | 仅在屋面板（顶层天花）上：一个覆盖中庭的圆形天窗（半径 32 m，与顶层中庭等大），占屋面 12~20% | 天窗下方 12 m 内不得有实心楼板（中庭逐层扩大，天窗正下方始终是空的） |
| 隔墙 | **不生成任何内部竖直隔墙**；竖直构件只有柱、连拱的拱脚与栏杆 | 场景中不存在 `wall` 类构件（`validate` 断言）；连拱按"非隔墙的边缘构件"单列；栏杆一律挂在板缘，且允许有断口（非结构件） |
| 装饰/符号 | 落在具名锚点：盆栽在实心板格，泳圈/鸭在水域格 | 同类型符号每 tile ≤2 次；不得占用洞口与梯段净空 |

`world/validate.ts` 是**纯函数** `validateStructure(spec, cfg): Violation[]`，把上表全部断言写成可单测的返回值（含违规元素坐标）。S2 的验收就是它返回空数组——这一步不需要跑渲染，agent 就能自我确认。

### 2.4 跨 tile 变体（`world/variant.ts`）—— 复杂度核心二（作品的点睛之笔）

`variantAt(tx, tz) = hash(tx, tz, seed)` 决定该 tile 的外观轴：

| 轴 | 变化 | 约束 |
|---|---|---|
| `tint` | 板/墙在 `tileWhite / lavender / roseWash` 之间偏移 | 平均亮度仍在 0.70~0.82 |
| `lampTemp` | 冷白 → 病态黄绿，含 ≤15% 熄灭灯 | 结构不变 |
| `waterLevel` | 水面 ±0.3 m；极档为"干涸"（水面降到池底） | 池体几何不变 |
| `fogBias` | 雾密度 ±15% | 章节插值之上叠加 |

- 装饰与符号的选点、朝向来自结构层的锚点（`ModuleSpec.anchors`），不随变体改变——变体只动上面四个轴，因此实例数与三角形数在所有 tile 上完全一致。
- `tint` 以 `tintStrength 0.3` 的比例把结构基色往目标色混合（完全替换会掉出白天亮度区间）。
- `waterLevel` 的极档 `dry`：水面先下沉 `drySink 0.45 m`，沉到一半后隐藏水面（池体几何不变）。
- 变体按**相机所在 tile** 全局生效，切换用 2.5 s 插值；结构层与烘焙完全不动。

一次只让 **1~2 个轴**生效（由 `variant` 的低位决定；原点 tile (0,0) 是基准大厅，四个轴全取中性值），保证"几乎一样，但有一处不对"而不是"换了一个房间"。变体是纯函数，所以往回飞 128 m 会回到同一处"不对劲"——循环感是免费的。

**答辩可讲的机制**：结构是唯一的、无限的；"不对劲"是坐标的函数。这两句话把梦核叙事说清楚了，也解释了为什么帧成本是常数。

### 2.5 批次与邻域重建（`world/tileField.ts` + `world/builders.ts`）

- 批次按模块空间几何 + tile 偏移实例组织：一个模块只算一份几何，邻域内的每个 tile 只是一个实例矩阵。
- 楼板 / 板底 / 板侧 / 池体：**按层合并成一个细分网格**（`mergeGeometries()`，r152 起由 `mergeBufferGeometries` 更名），因为它们的形状各不相同、且要携带顶点烘焙色 → 不适合实例化。6 层 + 屋面 = 7 批；跨中庭的连桥并入所在层的网格。
- 柱 / 梯段 / 爬梯 / 连拱合并成 1 个模块空间网格 `verticals`（同样带顶点烘焙色）；顶灯合并成 1 个网格；全部装饰合并成 1 个网格；CRT 屏幕单独 1 个 `InstancedMesh`；水面 1 个 `InstancedMesh` + 唯一镜像实例；光柱 1 个网格；天窗玻璃 1 个网格。主 pass 14~15 次 draw call，镜像 pass 9 次。
- **邻域重建**：以相机为中心，把雾球（半径 = `far`）内的 tile 实例写进各批次的 `instanceMatrix`；相机每移动 ≥4 m 或跨越 tile 时重建一次（20k 实例约 1~3 ms，允许，但要节流到 ≥2 帧一次，别每帧重传）。
- 这样做的两个必要理由：
  1. 一个覆盖全周期的 `InstancedMesh` 的包围球会罩住整个世界（引擎按它做视锥剔除），于是永不剔除；只保留近处实例才能既限定提交量又让包围球有效。
  2. 邻域重建同时是 LOD 开关：远处的 tile 只提交 `slab/column`，不提交 `prop/symbol`。
- 池体几何 + 顶点色 + 光照烘焙**全部只算一次**，tile 之间只是矩阵偏移 → 无限空间不增加任何数据量。

### 2.6 反射：水面与瓷砖 —— 复杂度核心三

两条不同的路，各自都是低成本那一条：

**瓷砖反射 = 静态 IBL**
- `scene.environment` 来自启动时烘焙的程序化 cubemap（§1.4），`PMREMGenerator` 处理一次。粗白瓷砖因此有正确的模糊反射（灯带在板底拉出柔和亮带、水边发亮），**运行期成本 0**。
- 不做 SSR：`SSRPass` 在 WebGL2 需要深度 prepass + 高填充成本，且在大面积白墙上噪声很重，收益不成比例。
- 不做逐池动态探针：`CubeCamera` 一次刷新是 6 次全场景渲染，在只有白色重复结构的空间里视觉差别极小，不值得。

**水面反射 = 单实例平面镜像**
- 水面对象共享**一个** `Reflector`（`three/addons/objects/Reflector.js`），随相机切换目标：谁离相机最近的大池，这唯一的 Reflector 就挪到谁的位置与尺寸上。medium/low 档：关掉镜像，退化为 `envMap` 反射 + 一张程序化"倒影"渐变。
- 参数：`textureWidth/Height 512`、`multisample 0`、`color #B2D4E0`（默认 0x7F7F7F 会把水映得太暗）、`clipBias 0.003`。
- 关键约束：`Reflector` 每帧**重渲一遍场景**。因此 ① 全场只能有一个实例；② 反射相机只渲染 layer 1（结构批次、真实光源与顶灯灯面；道具、半透明与水面本身只在 layer 0）；③ 反射 pass 里没有后处理（色差与颗粒不会出现在倒影里——把它当风格，别去修）。
- 自定义 `shader` 注入：扰动法线（程序化噪声 DataTexture）、Fresnel（掠射角更镜面）、以及把 `1−F` 混合到池底颜色 + 滚动 caustics。这就是"看得见池底"的实现——**真折射不做**。
- 参考但不照搬 `addons/objects/Water.js`：它依赖外部 `waternormals.jpg` 且带太阳高光，两者都与本作品冲突；沿用它与 `Reflector` 的协作方式，法线图改程序化生成。
- 水面是**不透明面**：池底瓷砖与焦散在 shader 里画，所以不写 `depthWrite: false`、不需要排序；唯一镜像实例用 `polygonOffset(-2, -2)` 压过共面的降级水面。半透明面（天窗玻璃、光柱）一律 `depthWrite: false` 并固定 `renderOrder`。
- 池底亮度是 uniform 近似（`water.light` × 两个通道增益），不逐池读烘焙值：水面不跟随灯下亮、柱脚暗的烘焙梯度，但关灯 / 入夜时跟着两个通道一起变暗。

### 2.7 无人机飞行与碰撞（碰撞暂缓）

**本轮暂不实现碰撞**：`control/collision.ts` 只有签名、未接入 `main.ts`，相机可以穿板、穿柱、飞出屋顶。下面是保留待接回的方案。

所有碰撞体都是轴对齐盒子（板、柱、池壁、池底、梯段、屋面板、天窗玻璃）。生成阶段把 `ModuleSpec` 里的盒子写进稀疏网格 `Map<cellKey(4 m), AABB[]>`；每帧只测相机周围 27 个格子里登记的盒子（通常 <10 个）。这是纯 CPU 的几十次比较，不需要物理引擎、不需要 `Raycaster`、不需要 BVH，也不占 GPU。而且因为世界是平铺的，碰撞网格**只建一次**（查询时坐标 `mod P`）。

- 相机 = 半径 0.55 m 球；**分轴推进**（先 X 再 Y 再 Z，各自检测并推出）→ 沿柱面和板面自然滑动，不会卡死。
- 参与碰撞：楼板、天花板/屋面板、柱、池壁与池底、梯段与爬梯框、磨砂玻璃天窗（不让你飞出限高）。
- 不参与碰撞：水面（可穿过，配合章节 III 的"水升到脚踝"）、灯带 emissive 面、盆栽、泳圈、橡皮鸭。
- 调试模式 `N` 键显示 NoClip 说明（当前没有碰撞体，相机本来就自由穿行）。
- 碰撞体与几何**共用同一份 `ModuleSpec`**，绝不各自算一遍坐标（这是"看着有墙、飞过去穿帮"的根因）。

控制方案（无人机视角，无重力、无翻滚）：

| 输入 | 行为 |
|---|---|
| ← → | yaw，110°/s，120 ms 平滑 |
| ↑ ↓ | pitch，110°/s，钳制 ±85° |
| 鼠标左键（按住） | 沿视线方向推进，默认 6 m/s |
| `Shift`（推进时按住） | 加速至 18 m/s |
| 鼠标拖拽（备用） | 与方向键等效的旋转（评委常本能地拖） |

- 不做 `requestPointerLock`：本项目用按键转视角，锁指针会带来退出与焦点问题；`mousedown` 上 `preventDefault()` 防止选中文本/拖出窗口，`blur` 与 `mouseleave` 立即清零推进输入。
- **`keydown` 必须 `preventDefault()`** 方向键与空格，否则页面滚动/失焦（第一次试玩就会撞上）。
- 加速度用 0.25 s 的 ramp（不要用瞬时速度，会晕）；pitch 钳制避免翻转；章节 III 可给 ±0.15° 的极缓镜头漂移代替原来的顶点呼吸扰动（§2.8）。
- 空闲 20 s 自动进入 `idle` 展示模式（缓慢前飞 + 微转），任意输入立刻交还控制权——展会循环播放需要它。

### 2.8 自写 Shader 清单

| 文件 | 作用 | 风险边界 |
|---|---|---|
| `shaders/dreamDiffusion.frag.glsl` | 径向扩散 + R/B 1~2px 色差 + 细颗粒 + 暗角 + 时间白平衡（±6% 每通道增益），**合成一个 pass** | 强度全部由 uniform 控制，章节与时间插值只调参、不改写 shader |
| `shaders/water.frag.glsl` | 覆盖 `Reflector` 的 `shader`：扰动法线 + Fresnel + 池底/caustics 混合 | 只作用于水面；降级档退回纯色 + envMap |
| `shaders/caustics.frag.glsl` | 池底滚动焦散（两频噪声） | 与瓷砖纹理共用 UV，不做屏幕空间 |
| `fx/lightShafts.ts` 内联的 `ShaderMaterial`（非独立 .glsl） | 天窗光柱：六边形光筒（6 个切面围成的光筒）+ 异向光柱符号，`AdditiveBlending`、`depthWrite: false`、`renderOrder 2`，强度走 `uGain`；按质量档取 `full`（6 quad）/ `half`（3 quad）/ `none` | 光筒不能用过轴线的径向竖直面——相机站在中庭轴线上时径向面正好侧对镜头、投影成零面积 |
| `world/materials.ts` 里的 `lightmapPatch`（`onBeforeCompile` 注入片段，非独立 .glsl） | 声明 `attribute vec2 aLightBA`（x = 白天通道，y = 灯光通道）→ varying，在 `<emissivemap_fragment>` 处做 `totalEmissiveRadiance += diffuseColor.rgb * (vLightBA.x*uDayGain + vLightBA.y*uLampGain)` | 所有结构材质共用**同一段注入**；注入失败必须能整体回退（关掉 patch，只留 HemisphereLight + envMap）并在 `verify()` 里报出。禁止为每层各写一份注入 |
| `fx/torchCone.ts` 内联的 `ShaderMaterial`（非独立 .glsl） | 手电光锥：开口圆锥 + 逐三角形法线，掠射角淡出（`pow(facing, 1.4)`）+ 纵向渐变（`smoothstep(0, 0.14, vT) · (1 − vT)^1.4`），`AdditiveBlending`、`depthWrite: false` | mesh **始终 `visible`**（关手电时只是不透明度为 0），保证 program 在首帧就编好；开关手电不得触发重编译 |
| `shaders/diffusion.frag` 之外的全屏 pass | 不新增 | 多一个 pass = 多一次全屏读写，白场景尤其敏感 |

**没有 `breath.vert`**：顶点呼吸扰动会破坏砖格接缝、与 §2.7 的碰撞体错位（视觉与交互不一致），并且给每个结构材质增加一套 shader 变体（编译时间与 agent 出错率都上升）。同样的梦境感改用 ①相机侧极慢漂移 ±0.15°/±0.02 m，②全屏 `dreamDiffusion` 的径向扩散实现，成本更低且不会让墙"离开"它的碰撞体。

### 2.9 时间 · 灯 · 手电：一条连续的照明参数链 —— 复杂度核心四

三条交互轴，全部落在"每帧只写 uniform 与材质属性"这一条路上：

| 轴 | 输入 | 每帧影响对象 | 成本 |
|---|---|---|---|
| 时间 `t` ∈ [0,24]，步长 0.1 h | §3.5 滑动条 | `uDayGain`、天窗 emissive 色与强度、方向光色与强度、`scene.environmentIntensity`、雾色与雾密度、曝光、后处理白平衡（线性域 ±6%，按 dayness 缩放）、半球光与方向光下限 | 10 次赋值 |
| 灯光 `L` ∈ [0,1] | §3.5 滑动条 | 灯面 `uLayerGain[6]`（逐层）、结构烘焙 `uLampGain`（全场一个） | 2 次赋值 |
| 手电 `T`（开关 + 亮度） | §3.5 勾选 + 滑动条 | 常驻 `SpotLight.intensity`、光锥 mesh 透明度 | 2 次 |

**时间曲线**（`fx/lightRig.ts`，纯函数 `dayFactor(t)` / `kelvinAt(t)`，可单测）：

- `k = (1 − cos(2π·t/24)) / 2` → 0 点为 0、12 点为 1；
- `dayGain = 0.02 + 0.98 · k^1.6` → **0 点附近只剩约 2% 自然光**；6 点约 34%、20 点约 13%。极微弱但不为零。
- `kelvinAt(t)`：正午 6200K、晨昏（5 点 / 19 点）3400K、0 点 7800K；用 `kelvinToRGB`（Tanner Helland 近似）在启动时算成 97 点查找表（每 15 min 一档），运行期只做线性插值。**夜间是"冷且极暗"而不是"暖且暗"**：暖暗会被读成应急灯，冷暗才是空场凌晨。
- 天窗玻璃 `emissive = kelvinToRGB(t) × (0.05 + 1.24·dayGain)`：0 点仍保留 0.05 余量，让屋顶在夜里是一块可辨的暗蓝面，而不是洞。
- 光柱 quad 透明度 ∝ `dayGain^1.5`（入夜迅速消失，避免"没有光源却有光柱"）。
- 曝光补偿 `toneMappingExposure = mix(2.0, 1.08, max(dayness, lampGain × 0.9))`，**不做自动曝光**（§1.7-13）。补偿跟随**实际光照水平**而不是时间本身：0 点 + 灯还亮着时房间并不暗，不该按深夜补偿。

**灯光轴与双通道烘焙的关系**（本节真正的技术点）：

- 白天通道与灯光通道在 `lightBake` 阶段就分开写进同一个 `vec2` 属性的两个分量（§1.4-2），运行期各持一个增益 → 把灯拉到 0 只让 `aLightBA.y` 分量失效，天窗带来的明暗过渡、AO、柱脚暗部**完整保留**；反过来时间拨到 0 点也不会让顶灯的烘焙变暗。只有一份烘焙时，这两个滑块会互相抹掉对方的效果。
- `L = 0` 时"完全不亮"是**两件事同时成立**：灯面 `uLayerGain[6]` 全置 0（不再发光、不再喂 bloom）**且** 结构烘焙 `uLampGain = 0`（不再给环境加光）。只关前者会留下"灯灭了房间还亮着"的破绽。
- 结构材质全场共用一份（不按层 clone）；逐层差异只存在于灯面网格的 `uLayerGain[6]` → **不新增 shader 变体**，只多一次 uniform 数组写入。

**手电筒**：

- 一个**常驻** `SpotLight` 挂在相机右下方（局部偏移：右 0.22 m、下 0.28 m——与相机完全同轴时镜头就在光锥里，光束在屏幕上投影成零面积），`target` 也在相机局部坐标 `(0,0,−1)`：`angle 0.35 rad`、`penumbra 0.85`（0.45 在白地面上是一块硬边光斑）、`decay 2`、`distance 45 m`（略大于雾能见距离——再远的地方本来就融进雾里，照了也看不见）、`castShadow false`。
- 面板 0~1 映射为 `intensity = 620 · gain^2.2` cd（现代 three 的聚光/点光用坎德拉，线性映射会让人觉得"滑块前半段没反应"）。
- **关闭 = `intensity = 0`，不是 `visible = false`**：把灯从场景里摘掉会改变光源数量，触发全场材质重编译，表现就是每勾一次开关卡一下。灯在启动时就存在，并配合 `compileAsync` 预编译掉首次卡顿。
- 光锥本身要看得见才像手电：一个开口圆锥 mesh，`AdditiveBlending`、`depthWrite:false`、`side:DoubleSide`、长 22 m、半角 0.30 rad、不透明度上限 `0.09`（亮场按 `coneDayFade 0.85` 淡掉，介质被照亮的假象只该出现在暗场），渐变在片元里算（掠射角淡出 + 纵向渐变，不用 alpha 纹理），跟随相机、`renderOrder` 排在水面之后；mesh **始终 `visible`**，关手电只是不透明度为 0，这样它的 program 在首帧就编好。它是"介质被照亮"的假象；真体积光要 raymarch，不做。
- **倒影里的手电**：`Reflector` 用镜像相机重渲场景（§2.6），而手电跟着真实相机 → 水面光斑与倒影对不上。修法是在该 Reflector 的 `onBeforeRender` 里把手电位置沿该泳池水面做 Y 镜像（`y' = 2·poolY − y`，方向向量同步取反）、渲完还原（一次算术，成本可忽略），同时把光锥 mesh 从反射层剔除（它是屏幕假象，不该出现在倒影里）。
- 手电与深夜是**互证关系**：0 点 + 灯 0 时画面必须靠手电才读得出几何。这既是最有冲击力的一段体验，也是"烘焙走 emissive 注入而不是乘 albedo"（§1.4-2）唯一能被肉眼验收的地方。

---

## 3. 渲染管线

### 3.1 技术选型决策（写给人、也写给 agent 看）

**主线锁定 WebGL2 + `WebGLRenderer` + `three/addons` EffectComposer + 原生 GLSL `ShaderMaterial`，`three` 锁 `0.187.0`（2026-10-30 发布的当前版，写死、不用 `^`）。**

理由不是"WebGPU 不好"，而是 Vibe Coding 的胜负手是 **AI 出错率**：

- Three.js 的 WebGPU 渲染器自 r171（2025-09）起生产可用，此后 r183~r187 持续引入节点化 RenderPipeline、强化 TSL/SSR/SSGI（例如 SSGI 是 TSL 节点，不是 WebGL2 能用的东西）、并在 r187 重建了基于 cube render target 的 PMREM 环境贴图管线。能力确实强。
- 但**手写 GLSL `ShaderMaterial` 在 `WebGPURenderer` 下不运行**，必须移植成 `THREE.Fn()` 的 TSL 节点；旧 EffectComposer pass 会静默失效，KTX2 纹理可能变黑。对"让 agent 一次生成就能跑起来"是致命的。
- 原生 GLSL + EffectComposer 是 AI 训练数据最密集的写法，示例最多、最不容易写错。

→ **比赛主线用 WebGL2**；把"迁移到 WebGPU/TSL 后可换 SSGI、真 SSR 与 CUBE LUT 调色"作为架构预留与答辩谈资。这个取舍本身就是可讲的工程判断。

版本相关的两个具体注意点：
- r187 起 `setScissor` / `setViewport` 在绑定离屏 render target 时不再自动乘 DPR——自写 pass 若用到 scissor 要按版本核对（升级 three 前必读 `Migration Guide`）。
- API 名以锁定的版本文档为准：`outputColorSpace`（非 `outputEncoding`）、`mergeGeometries`（非 `mergeBufferGeometries`）。`AGENT.md` 里列出禁用旧 API 名单。

### 3.2 Pass 顺序

```
EffectComposer(renderer, new WebGLRenderTarget(w*dpr, h*dpr, {
    type: HalfFloatType, samples: 4, storeMultisampledColorBuffer: false }))
  → RenderPass
  → DreamDiffusionPass      (自写单 pass：扩散/色差/颗粒/暗角 + 时间白平衡)
  → UnrealBloomPass         (strength 0.35, radius 0.5, threshold 1.0)
  → OutputPass              (ACESFilmic + sRGB，读 renderer 的 toneMapping/exposure)
```

- **composer 的默认 render target 是 `HalfFloatType` 但没有 MSAA**（`samples` 默认 0）。白色瓷砖 + 密集板缝 + 柱列是全屏直线，走 composer 时 `renderer` 构造函数的 `antialias:true` 帮不上忙——必须显式给 composer 传带 `samples: 4` 的 RT（WebGL2 有效）。`storeMultisampledColorBuffer: false` 省一份带宽，官方文档明确推荐用于"每帧全量重绘的后处理场景 pass"。low 档 `samples: 0` 并接受锯齿（或改用 `SMAAPass`，注意它必须排在 `OutputPass` **之后**，因为需要 sRGB 输入）。
- **bloom 阈值工作在 tone mapping 之前的线性 HDR 空间**：`OutputPass` 才做色调映射，所以 `threshold 0.82` + `emissiveIntensity 0.9` 会让被照亮的白瓷砖本身也进泛光，整屏糊掉。正确做法：**threshold ≥ 1.0，灯面 emissive 2.6~3.4，strength ≤ 0.4**。验证方法：某盏灯 emissive 设 1.0 与 3.0 各截一帧，光晕只应出现在后者。
- **不用 `AfterimagePass`**：无人机自由飞行 + 转视角时，`damp 0.88` 会把整片白色拖成脏影，且每帧多一次全屏拷贝。眩晕感由 §2.8 的扩散 pass 与相机漂移承担。
- **烘焙光上限 1.0 与 bloom 阈值 1.0 是刻意对齐的**：§1.4 的双通道烘焙注入 emissive，值域锁在 ≤1.0，正好落在阈值之下 → 房间被"照亮"但不会自己泛光；夜里灯拉到 0，泛光来源只剩天窗与手电打到的 specular 高光，画面自然干净。
- **色温主要由光源与天窗的 emissive 颜色承载**，后处理里的白平衡只留 ±6% 的轻微全局增益，用来把整体氛围统一起来。增益必须放在线性域（`DreamDiffusionPass` 内、`OutputPass` 之前）；夜里不要加大白平衡，否则会把 §2.9 里那束 `torchWarm` 暖光一起拉蓝。
- `resize` 时 **renderer、composer、每个 pass 都要 setSize**，否则拉伸。
- 性能不足时的备选：换 `pmndrs/postprocessing`，把多个 effect 合进单个 `EffectPass`，显著减少全屏 draw。

### 3.3 交互与相机

- **默认自由探索**（§2.7 的无人机控制）：方向键转视角、左键前进、Shift 加速。首屏一行极淡提示，3 s 后淡出。
- 空闲 20 s → `idle` 自动漂流展示模式；任意输入交还控制。
- 注视（Raycaster + 停留计时）：只对 `prop/symbol` 层做拾取（**层过滤 + 每 tile 少量候选**，绝不对 `InstancedMesh` 全量 raycast）。触发符号物件的 emissive 轻微响应。
- 贴水飞行：相机 y 软夹到"最近水面 + 0.2 m"并轻微减速，制造倒影镜头；不做物理浮力与阻力模拟。
- 章节切换见 §1.1：由相机高度与穿越 tile 数驱动，不是隐形触发盒。

### 3.4 生成式音景

Web Audio 现场合成，不引入音频文件（`audio/soundscape.ts`）。六层：`hum` 荧光灯嗡鸣（基频 100 Hz + 2/3/5 次谐波；灯归零时只剩 `0.004` 的电流残音）、`air` 极慢低通噪声、`vent` 深夜通风噪声（`dayGain < 0.2` 淡入）、`water` 水面拍击（按相机到最近水面的距离衰减，`refDistance 6 m`）、`echo` 稀疏远距金属回响、`shift` 跨 tile 换档。

各层增益**相乘叠加**（章节权重 × 灯光轴 × 时间轴 × 距离），不做覆盖式赋值；所有随机量（拍击与回响的时刻）走 mulberry32 确定性 PRNG，任意一帧可复现。master 之后接一个 `DynamicsCompressorNode`。首次点击后启动（遵守浏览器自动播放策略）；没有 Web Audio 的环境返回 no-op（`levels` 全 0、`start()` 不抛）。
跨 tile 时触发一次 `shift` 层（穿过周期时有一次极轻的"换档"），这是听觉上的跨 tile 变体提示。
**嗡鸣层与照明面板绑定**：`hum` 的 gain 跟随 §2.9 的灯光轴（灯归零则嗡鸣消失，只剩水声与极轻的电流残音），并在 `dayGain < 0.2` 时叠加一层更慢的通风噪声——拨滑块时"听得见变化"，这是评委试玩时最直接的反馈。

### 3.5 照明控制面板

UI 是交互性的载体，但必须保持"没有 UI 也能看完整场"：

| 控件 | 类型 | 范围/步长 | 默认 | 映射 |
|---|---|---|---|---|
| 时间 | range | 0~24 h / 0.1 h | 13.0 | `lightRig.setTime()` → §2.9 时间曲线 |
| 顶灯亮度 | range | 0~1 / 0.01 | 0.85 | `lightRig.setLamp()` → 各层 `uLampGain` 与灯面 emissive |
| 手电筒 | checkbox | 开/关 | 关 | `lightRig.setTorch(on)` → intensity 0 ↔ 上次亮度 |
| 手电亮度 | range | 0~1 / 0.01 | 0.6 | `lightRig.setTorchGain()` → `620·g^2.2` cd |

规则：

- DOM 实现（`<input type=range>`），不进 canvas，不引入 UI 库。样式：细白线、半透明黑底、无彩色无图标无 emoji；`Tab` 展开/收起，默认收起，5 s 无操作自动淡到 `opacity 0.25`。
- 面板只在鼠标靠近左下角落或按 `Tab` 时完全显现，保证定帧截图干净。
- **控件值是唯一真源**，`lightRig` 只读它、不回写；每帧把值传给曲线函数，因此值改变与渲染之间没有事件耦合（可以脚本注入复现任意一帧）。
- **焦点陷阱**：滑块拖完之后必须 `blur()`。否则方向键会被 `<input>` 抢走——转视角突然变成调亮度，是这类面板必然踩的第一个坑（写进 §6.6）。
- 三个轴的当前值在调试模式里以一行小字显示（`t=23.4 L=0.00 T=0.62`），便于把截图与参数对上。
- 面板与"章节"互不覆盖（§1.1 合成规则）：时间只动自然光相关量，章节只动色板/雾/后处理权重。

---

## 4. 工程架构（给 AI agent 的接口契约）

### 4.1 文件树

```
dreamcore-megastructure/
├── SPEC.md                      # 本文档
├── AGENT.md                     # 每次生成前必读的硬约束
├── memory-bank/
│   ├── implementation-plan.md   # Sprint 清单（见 §6）
│   ├── architecture.md          # 实际文件树与模块签名
│   ├── progress.md              # 每轮验收记录
│   └── visual-notes.md          # 截图 + 体验式反馈原话
├── shots/                       # 每 Sprint 一帧定帧截图
├── index.html
├── package.json                 # three 版本锁死 0.187.0
└── src/
    ├── main.ts                  # 只做装配，不写业务逻辑
    ├── core/
    │   ├── Engine.ts            # renderer / scene / camera / composer 装配
    │   ├── Loop.ts              # RAF + 固定步长 update
    │   ├── State.ts             # Boot→Flight→Idle（+ 调试态）
    │   ├── Quality.ts           # 三档预设 + 设备检测
    │   ├── dreamConfig.ts       # 所有审美与尺度参数的唯一真源
    │   └── verify.ts            # 运行时自检
    ├── world/
    │   ├── moduleSpec.ts        # 周期模块结构生成（纯函数）：层/板/柱/连接/泳池/锚点
    │   ├── validate.ts          # 结构不变量自检（纯函数，返回违规列表）
    │   ├── lightBake.ts         # 双通道顶点光烘焙（day / lamp，含 AO；纯函数）
    │   ├── variant.ts           # hash(tile) → 外观变体（纯函数）
    │   ├── tileField.ts         # 平铺调度、滑动原点、邻域重建、rebase
    │   ├── builders.ts          # ModuleSpec → 几何批次（merge / Instanced）
    │   ├── materials.ts         # 材质工厂 + 程序化纹理（瓷砖/缝/法线/池底/水波/磨砂）+ kelvinToRGB + lightmapPatch 注入
    │   ├── envProbe.ts          # 启动时烘焙的 IBL cubemap
    │   ├── water.ts             # 单实例 Reflector 复用 + 水面 shader
    │   ├── luminaires.ts        # 顶灯批次 + 天窗磨砂玻璃（自写 ShaderMaterial）
    │   └── props.ts             # 盆栽/泳圈/鸭/符号（实例化）
    ├── shaders/  dreamDiffusion.frag.glsl / water.frag.glsl / caustics.frag.glsl
    ├── fx/       pipeline.ts / DreamDiffusionPass.ts / lightShafts.ts / lightRig.ts / torchCone.ts
    ├── ui/       panel.ts             # §3.5 照明面板（DOM，只做输入与显示）
    ├── control/  flight.ts / collision.ts（暂缓）/ chapters.ts / idle.ts / atmosphere.ts
    ├── interaction/  pick.ts
    ├── audio/    soundscape.ts
    └── debug/    inspector.ts   # F 键 pick，输出 id / 坐标
```

### 4.2 模块契约（签名先行，agent 一次只改一个模块）

```ts
// moduleSpec.ts —— 纯函数，同 seed 同结果；不 new THREE 对象
buildModule(seed: number, cfg: DreamConfig): ModuleSpec

// validate.ts —— 纯函数；S2 的验收就是它返回空数组
validateStructure(spec: ModuleSpec, cfg: DreamConfig): Violation[]   // 悬空板 / 跨层连接 / 缺水面 / 池柱冲突 / 出网格 等

// lightBake.ts —— 纯函数；两个独立通道，都是"每顶点一个 float"（只算一个模块，平铺复用）
bakeLight(spec: ModuleSpec, cfg: DreamConfig): { day: Float32Array; lamp: Float32Array }

// variant.ts —— 纯函数；结构层永不改变
variantAt(tx: number, tz: number, seed: number): Variant            // { tint, lampTemp, waterLevel, fogBias }；原点 tile (0,0) 四轴全中性
//   注意合成顺序：灯的最终 emissive = kelvin(variant.lampTemp) × panelLampGain × chapterFlicker
//   三个轴相乘，任何"覆盖式"写法（后赋值直接盖掉前一个）都算违规

// collision.ts —— 一次性构建，查询 O(1)；本轮暂缓，只有签名、未接入 main.ts
buildColliders(spec: ModuleSpec): ColliderGrid                      // Map<cellKey, AABB[]>，查询按 mod(P)
resolveSphere(pos: Vector3, radius: number, grid: ColliderGrid, period: number): Vector3

// tileField.ts
// luminaires.ts —— 顶灯批次 + 天窗玻璃（自写 ShaderMaterial；逐层增益只写 uniform）
createLuminaires(options: { scene; spec; cfg?; mirrorLayer?: number }): Luminaires

// lightShafts.ts —— 天窗光柱（additive，≤6 quad/tile + 异向光柱符号）
createLightShafts(options: { scene; spec; cfg? }): LightShafts

// props.ts —— 装饰与符号：全部合并成 1 个模块空间网格（实例 = tile 偏移）
createProps(options: { scene; spec; cfg?; materials }): Props

class TileField { sync(camPos: Vector3, force?: boolean): void; setVariant(v: Variant): void; rebase(): void }

// fx/lightRig.ts —— 照明参数链的唯一持有者；纯查询函数可单测
dayFactor(t: number): number            // 0.02 ~ 1.0，0 点最低
kelvinAt(t: number): number             // 3400 ~ 7800
createLightRig(scene, materials, cfg): {
  setTime(h: number): void;             // 只写 uniform / 颜色 / 曝光 / 雾
  setLamp(g: number): void;             // 灯面 uLayerGain[6] + 结构烘焙 uLampGain
  setTorch(on: boolean): void;          // intensity 0 ↔ last，禁止改 light.visible
  setTorchGain(g: number): void;        // 620 · g^2.2 cd
  setManual(o: Partial<LightManual>): void; // 验收脚本与调试用：绕过面板直接给值
  update(dt: number): void;             // 平滑插值 + 手电位置随相机 + Reflector 镜像挂钩
  snapshot(): { t: number; L: number; T: number; day: number; K: number }
}

// fx/pipeline.ts
createPipeline(renderer, scene, camera, cfg, tier): { composer; attachMirror(counter): void; setChapter(c: Chapter): void; resize(w: number, h: number): void; render(dt: number): void }

// control/flight.ts —— 纯函数状态机
stepFlight(state: FlightState, input: Input, dt: number, cfg: DreamConfig): FlightState

// core/verify.ts —— 返回自检报告，不抛异常中断渲染
verify(renderer, cfg, rig): { drawCallsMain: number; drawCallsMirror: number; triangles: number;
                              programCount: number; meanLuma: number; pureWhiteRatio: number;
                              paletteOK: boolean; fogOK: boolean; lumaOK: boolean; lumaBand: [number, number];
                              drawCallsOK: boolean; trianglesOK: boolean;
                              structureViolations: number; pass: boolean }
```

**纯函数约束的意义**：`buildModule / validateStructure / bakeLight / variantAt / dayFactor / kelvinAt / stepFlight` 同输入必同输出，于是"无限 + 变体 + 时间"都不需要任何运行时状态——任意一帧画面可以由 `(seed, tile, t, L, T)` 五个数完全复现，截图对不上时直接按数重放。也方便 agent 单独写测试（不起浏览器就能验收结构是否合法、时间曲线是否在 0 点取到最小）。

**`programCount` 是照明交互的专用哨兵**：拖动时间/灯光滑块、勾选手电的整个过程中 `renderer.info.programs.length` 必须**恒定不变**。它一变，就说明某处动了光源数量、`light.visible`、`castShadow` 或 `onBeforeCompile` 的注入内容，表现就是"一拖滑块就卡一下"。这条断言写进 §6.2 的 S10。

### 4.3 配置驱动

所有审美与尺度参数只在 `dreamConfig.ts` 定义一次：色板（含夜间 token）、周期与模数、层数与层高、中庭半径与连拱、四角阶梯镂空、连桥、池布局与池尺寸、灯间距与 emissive 区间、雾/曝光/bloom 参数、飞行速度与转视角速率、章节插值曲线、变体轴取值表、**时间曲线（`dayCurve` / `kelvinCurve`）与三层滑块的默认值和映射指数（`lampGainExp` / `torchGainExp` / `torchMaxCandela`）**。**改数值 = 改风格或改尺度，不改逻辑。** 这样调审美时 agent 不会顺手改坏渲染或结构代码，章节与时间的变化都只是数值插值。

---

## 5. 性能预算与降级

| 指标 | 目标 |
|---|---|
| 主 pass draw calls | ≤ 60（≤4 tile × ≤13 批）+ 手电光锥 1 批 |
| 水面镜像 pass | ≤ 40（只渲染结构层；全场仅 1 个 Reflector） |
| 三角形（含镜像重走） | ≤ 1.2M |
| 启动期一次性成本 | IBL 烘焙 ≤ 60 ms、双通道光场 bake ≤ 100 ms（实测 60~95 ms）、`kelvinToRGB` 查表 ≤ 2 ms、shader `compileAsync` 预编译 |
| 邻域重建 | ≤ 3 ms，且节流为"位移 ≥4 m 或跨 tile"才做 |
| 照明参数更新（三条滑块） | ≤ 0.05 ms/帧，且 `renderer.info.programs.length` 增量 **= 0** |
| 桌面 | 60 fps @1080p（MSAA 4） |
| 移动端 | 30 fps，`pixelRatio` cap 1.0（桌面 cap 1.5）、`samples 0`、手电光锥保留（它是暗场唯一可读性来源） |

- 记录 **p50 / p95 / worst 帧时间**，不要用平均 FPS（会掩盖卡顿）。启用后处理时设 `renderer.info.autoReset = false` 并每帧手动 reset，否则读数只反映最后一个 pass；主 pass 与镜像 pass 分开计数。
- **专门测一次"拖滑块压力"**：连续 3 秒来回拖动时间滑块，p95 帧时间与 `programCount` 都必须平稳。这是本项目最容易藏卡顿的一步，而且卡顿只在交互时出现，日常试玩很容易漏掉。
- 加载阶段用 `renderer.compileAsync()` 预编译，避免新 tile 首次进入视野时卡一帧。手电灯从启动起就以 `intensity 0` 存在于场景中，确保它的 shader 变体在第一帧就编好。
- 白巨构的真实瓶颈是**填充率**（多层板 + 水 + 半透明面叠在一起），不是模型细节。移动端先砍全屏效果与像素数，再砍实例数量；不要先减几何。
- 三档降级链：
  - `high`：infinite 平铺 + Reflector 水面 + MSAA 4 + 全 shader + 天窗光柱
  - `medium`：水面镜像降到 256²、光柱数量减半、MSAA 2、far 75 m
  - `low`：仍然无限平铺（平铺本身不花成本：实例数只取决于雾球内的 tile 数，与飞了多远无关）、关水面镜像（改 envMap 反射）、不要光柱、`samples 0`、半分辨率 bloom、pixelRatio 1.0
- **自动降级**（`core/Quality.ts`）：2 s 窗口内 p95 帧时间超过帧预算就降一档，只降不升；启动后 3 s 冷却；URL `?q=high|medium|low` 固定档位时关闭自动降级。降级不重编译任何 program（`renderer.info.programs.length` 不变）。
- 顶点烘焙（vertex colors）**任何档位都不降级**——它几乎是免费画质，而它是白空间唯一的层次来源。细分密度也不降。

---

## 6. Vibe Coding 执行手册（最关键的落地部分）

### 6.1 核心心法

**不要一次性让 agent 生成"一个梦核巨构作品"。** 正确姿势是：人当指挥者（决定做什么、怎么分步、怎么验收），AI 负责怎么做。先写规格，再按依赖顺序逐模块生成，每步都必须留下可运行、可截图、可读数的产物。

三件套：`SPEC.md`（本文件）+ `AGENT.md`（硬约束）+ `memory-bank/`（分步计划、进度、视觉笔记）。每轮固定把 **上一轮截图 + 控制台读数 + 本步指令** 一起喂给 agent，视觉上下文比纯文字描述有效得多。

### 6.2 Sprint 清单

| # | 目标 | 喂给 agent 的上下文 | 验收断言（必须全部通过才进下一步） |
|---|---|---|---|
| S0 | 仓库骨架 + `AGENT.md` + 锁版本 | §1.7、§3.1、§4.1 | `npm run dev` 起得来；文件树齐全；`main.ts` 无业务逻辑；three 版本 = `0.187.0` |
| S1 | 空场景：色板 / 雾 / 曝光 / 一块细分白板 | §1.2、§1.4 | 截图无渲染器默认背景、无 GridHelper、远景泛白消失；`verify()` 在当前时间档的 `meanLuma` 区间内、`pureWhiteRatio < 8%`；`OrbitControls` 零引用 |
| S2 | `moduleSpec` + `validate`（纯数据，无渲染） | §2.3 不变量表 + 签名 | `validateStructure()` 返回空数组；同 seed 两次输出逐字节一致；断言含"无悬空板、每层有水面、地面层有大池、连接不跨层、无内部竖直隔墙"；纯 Node 可跑，不起浏览器 |
| S3 | `builders` + `tileField`：平铺与邻域重建 | §2.2、§2.5 | 相机跨过 tile 边界时接缝无断线、无重影；主 pass drawCalls ≤ 60；连续飞 200 个 tile 后 `renderer.info.memory.geometries` 不增长；帧时间 p95 无尖峰 |
| S4 | 瓷砖材质 + 世界锚定 UV + IBL + 双通道顶点烘焙 | §1.3、§1.4 | 掠射角飞贴地不闪噪；灯下/板角有明显亮度梯度；`day`/`lamp` 两通道能分别置 0 并各自产生可见变化；无外部资源请求；关掉烘焙的对照截图能看出差距 |
| S5 | 泳池与水面：单 Reflector + Fresnel + 池底 caustics | §2.6 | 全场同时只有 1 个镜像实例；倒影里能认出上层楼板；medium 档关闭后仍有可读水面；镜像 pass drawCalls 单列可读 |
| S6 | 天窗自然光 + 灯带批次 + 装饰/符号实例化 | §1.4、§1.6 | 顶层天窗有圆形亮面与 ≤6 个光柱 quad；同符号每 tile ≤2 次；灯带泛光但板缝仍清晰 |
| S7 | 飞行 + 章节 + 变体（碰撞暂缓） | §2.7、§1.1、§2.4 | 方向键不滚动页面；水面可穿；每穿过一个周期可复现地出现 1~2 处变体差异；来回飞同一 tile 差异一致；变体不改结构（同一机位三角形数不变）；48 个 tile 的亮度扫描全部落在白天区间内 |
| S8 | 音景 + 三档降级 + `verify.ts` | §3.4、§5 | 三档各自 p95 帧时间达标；`verify()` 返回 `pass: true`；移动端真机或 0.5 缩放窗口不崩 |
| S9 | 照明交互：时间曲线 / 灯光滑块 / 手电（`lightRig` + `ui/panel`） | §2.9、§3.5、§1.4 | `dayFactor(0)` 是全场最小值且 > 0；`L=0` 时灯面 `uLayerGain[6]` 全置 0 且烘焙 lamp 通道归零；`T` 关闭时 `intensity=0` 而 `light.visible` 保持 true；连续拖滑块 3 s 内 `programCount` 增量 0、p95 无尖峰；拖完滑块后方向键仍能转视角；0 点 + 灯 0 时手电能读出柱与水面轮廓 |
| S10 | 调试模式 + 体验式调参 + 演示录制 | §6.4、§6.5 | F 键 pick 出物件 id/世界坐标；产出 60 s 演示与定帧图（含一张 0 点 + 手电、一张正午的对照） |

### 6.3 每轮 Prompt 模板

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

### 6.4 调试模式（建议在 S3 之前就埋好）

AI agent 生成 3D 场景后，最难的是"说不清哪个物体坏了"。让 agent 提前实现 F 键调试模式：点选 → 左上角显示物件 `name / id / 世界坐标 / 所在 tile 与 variant`。这样"第二层靠东那个池子边的第三根柱子里那个钟穿模了"会变成精确的 `id` 与坐标。另外提供（键位）：
- `F` 点选：解析求交（锚点优先，柱 / 池 / 连桥走 AABB），左上角显示 `id / name / 世界坐标 / 所在 tile / 细节`；
- `G` 一次性 dump 当前 tile 的 `ModuleSpec` 为 JSON，便于把结构 bug 直接贴回对话；
- `P` dump 当前帧参数（`seed / tile / t / L / T`）到控制台，截图对不上时按这五个数原样重放；
- `B` 结构盒线框开关（板 / 柱 / 池 / 连桥的 AABB，只画相机周围 32 m 内的）；
- `N` 显示 NoClip 说明（碰撞暂缓，相机本来就自由穿行）；
- **照明读数一行**：`t=23.4 day=0.02 K=7800 L=0.00 T=0.62(410cd) | programs=19`。`programs` 数字在任何交互中都必须不变——把它常驻显示，拖一次滑块就能当场证明有没有重编译；
以上全部只在 `?debug=1` 下可达，正式体验路径除 §3.5 面板外零 UI。

### 6.5 体验式反馈 > 技术规格

调审美阶段，不要写"把 bloom threshold 从 0.82 调到 1.0"，写：

- "整个空间白成一团了，我要能看出柱子是圆的、地是有砖缝的"
- "水像塑料，倒影里没有上面那层楼"
- "灯亮得像刚装修完，要有一点'供电多年但没人'的感觉"
- "飞起来晕，转视角时像被人晃脑袋"
- "这里太空了，不像给人用的建筑，加一排盆栽或几个泳圈"
- "拨到半夜时黑得什么都不剩了 / 半夜应该像安全灯下的停车场，不是像关了显示器"
- "手电像贴着一张亮纸，照到东西上没有'打上去'的感觉"

LLM 对这类感受式描述的理解与落实往往比参数指令更好。但**每次反馈落地后，改动必须收敛到 `dreamConfig.ts` 的具体数值**，并在 `visual-notes.md` 记下"原话 → 改了哪个参数"，形成可追溯的审美决策链。这条链本身就是 Vibe Coding 比赛里很好的过程材料。

### 6.6 高频坑清单

| 坑 | 对策 |
|---|---|
| agent 输出 Demo 味默认场景（彩色立方体 + 轨道控制器 + 灰蓝背景） | §1.7 写进 `AGENT.md` 最高优先级，S1 就卡死 |
| 全白 + 高曝光 → 反射、倒影、层次一起消失 | §1.2 亮度直方图断言（按时间档）+ §2.9 曝光曲线 + 基色不取纯白 |
| bloom 把整个白空间糊掉 | 线性域 threshold ≥ 1.0，灯面 emissive 2.6~3.4，strength ≤ 0.4，烘焙上限 1.0（§3.2） |
| 后处理链路开了 `antialias:true` 却发现没用 | composer 的 RT 默认无 MSAA，显式传 `samples`（§3.2） |
| 每帧多份场景重渲（多个水面各自镜像） | 全场只允许 1 个 Reflector + 只渲染结构层（§2.6） |
| 一拖滑块就掉帧一下 | 增删光源 / 切 `light.visible` / 重建 PMREM 都会重编译。灯常驻 + 只改 uniform，用 `programCount` 断言（§2.9、§5） |
| 关灯后房间还亮着 / 拉时间后灯还亮着 | 必须双通道烘焙：`day` 与 `lamp` 各自独立增益（§1.4-2、§2.9） |
| 手电在暗场里"照不亮任何东西" | 烘焙不能走 `vertexColors` 乘 albedo（会把直射光一起吃掉）；改 emissive 注入（§1.4-2） |
| 水面上手电光斑和倒影错位 | Reflector 渲染前把灯位沿该水面 Y 镜像、渲完还原；光锥 mesh 不进反射层（§2.9） |
| 半夜黑到看不出在渲染 | 夜间 `meanLuma` 下限 0.06 + 曝光补偿曲线；禁止纯黑雾（§1.2、§2.9） |
| 拖完滑块方向键去调亮度了 | 滑块 `change`/`pointerup` 后 `blur()`；键盘事件走 `window`（§3.5） |
| 越玩越卡 / 内存持续涨 | 邻域重建只保留雾球内实例；批次复用不新建；盯 `renderer.info.memory` 曲线（§2.5） |
| 跨 tile 接缝处砖格错位 | 世界锚定 UV + 模数整除周期 + 跨缝构件成对切分（§1.3、§2.2） |
| 看着有墙、飞过去穿帮 | 碰撞与几何共用同一份 `ModuleSpec`；洞口同时写进两边（§2.7） |
| 方向键滚动页面 / 焦点丢失 | `keydown` 对方向键与空格 `preventDefault`（§2.7） |
| 变体改了结构导致碰撞与 bake 失效 | 变体轴白名单（§2.2 边界条件 1） |
| 旧/新 API 混用（`outputEncoding`、`mergeBufferGeometries`） | 锁死 three 版本；`AGENT.md` 列禁用 API 名单；升级前读 Migration Guide |
| 被 WebGPU/TSL 新特性吸引，主线翻车 | §3.1：主线固定 WebGL2 + GLSL |
| 抽象到评委看不懂 | 叙事锚点兜底：EXIT 标牌、断栏杆、干涸池、"再飞 128 m 回到同一处不对" |
| 代码量膨胀后 agent 上下文爆炸 | 一次只改一个模块；签名先行；禁止整仓重写 |

---

## 7. 评委视角：可讲的七个复杂度亮点

1. **零成本的无限室内**：周期平铺 + 滑动原点，把"无限"变成整数偏移。`far < P` 让批次与实例数有硬上界，重复距离又大于雾能见距离——无限是免费的，因为无限的那部分不占任何内存。
2. **规则约束的结构生成**：楼板占用 mask（通高中庭 + 四角阶梯镂空）+ 连桥 + 连拱 + "层与层之间必须有贯通柱" + "每条连接必须完整抵达相邻两层" + "每层必有水面" + "不放任何内部隔墙"，全部由 `validateStructure()` 断言。不是随机撒盒子，而且合法性可以在纯 Node 里验收。
3. **坐标即记忆**：`variant = hash(tile)` 让同一座大厅每 128 m 以"有一处不对"的样貌重现。把"怪熟"从形容词变成可复现的纯函数，回飞同一个 tile 差异一模一样。
4. **白巨构的照明工程**：上百盏灯只用 ≤3 个真实光源；亮度来自 `emissive` + HDR 域 bloom + 启动时一次性**双通道顶点光场与 AO 烘焙** + PMREM IBL。逐帧成本近似为零，而层次与反射都看得见。
5. **三条可拖的照明轴，零次重编译**：时间（色温 + 强度曲线）、每层灯光增益、手电聚光。双通道烘焙让"关灯"与"入夜"互不覆盖，烘焙注入走 emissive 让手电在 0 点的黑场里照样打得亮，而 `renderer.info.programs.length` 全程不变——这是"交互性没有偷走性能"的硬证据。
6. **水面与瓷砖的两条反射路线**：静态 IBL 负责瓷砖（0 运行成本），单实例 `Reflector` + Fresnel + 池底 caustics 负责水（每帧只多一次结构层重渲），并把手电灯位镜像进倒影。同时说明为什么不用 SSR、不用 `transmission`、不用多镜像。
7. **完整的 AI 协作闭环**：SPEC → 分步 Sprint → 每轮截图与分 pass 性能读数 → 可单测的结构不变量 → 体验式调参追溯。这一条在 Vibe Coding 比赛里和作品本身同等重要。

---

## 8. 排期建议（3 周）

- **第 1 周（S0~S3）**：骨架、空场景色板、`moduleSpec` + `validate`、平铺与邻域重建。目标是"一座能飞通、尺度对、雾对、接缝看不出来"的灰模巨构，不加任何特效。
- **第 2 周（S4~S6）**：瓷砖材质与世界锚定 UV、双通道烘焙、IBL、泳池与水面反射、天窗自然光、装饰与符号。这周结束时作品应该已经"成立"。
- **第 3 周（S7~S10）**：飞行与碰撞、章节与变体、音景、三档降级、照明面板（时间/灯/手电）、`verify.ts`、调试模式、体验式调参、演示录制与答辩材料。照明面板建议排在降级之前做——它会反向要求材质注入早点写对，越晚补越贵。

**验收红线**：任何时候画面出现"赛博朋克味""展厅样板间味""Demo 味"，回到 §1.2 色板与 §1.4 光照重新对齐，而不是继续加特效。任何时候"飞起来不对"（穿帮、晕、找不到方向），先查 §2.7 而不是加 post。任何时候"拨滑块没反应 / 拨滑块卡一下"，先查 §2.9 的通道划分与 `programCount`，而不是加过渡动画。

---

## 9. 风险与兜底

| 风险 | 兜底 |
|---|---|
| 无限平铺被评委看出重复 | `P ≥ 2×雾距` + 每 tile 变体轴 + 符号锚点不同；必要时把 P 提到 160 m（批次仍受 `far` 约束） |
| 大面积白导致构图单调 | 三层内容填充（水面 / 装饰 / 符号）+ 章节色温漂移；单调时优先加"水的形状变化"而不是加特效 |
| 水面镜像 pass 拖帧 | `medium` 把镜像降到 256²、`low` 关闭镜像退回 envMap + 静态倒影；p95 超帧预算时自动降一档 |
| Shader 在部分设备编译失败 | 每个自写 shader 有 `enabled` 开关，失败自动回退标准材质；`lightmapPatch` 注入失败时回退"仅 HemisphereLight + envMap + 灯面 emissive"并在 `verify()` 报出 |
| 结构盒与几何不一致导致穿帮 | 唯一数据源 `ModuleSpec` + `validate` 断言 + 调试模式 `B` 结构盒线框抽查 |
| 照明拖动引发卡顿 | 灯常驻 + 只写 uniform；`programCount` 与 p95 哨兵断言（§4.2、§5、S9） |
| 夜间黑到无内容 / 白天过曝无层次 | §1.2 分档亮度区间 + `dayGain` 2% 下限 + 曝光补偿曲线 + 手电兜底 |
| 三条滑块互相打架（关灯把天窗效果也关了） | 双通道烘焙 + §1.1 合成规则 + 单轴置 0 的对照截图（S4、S9） |
| UI 破坏作品感 | 面板默认收起、5 s 淡出、无彩色；答辩演示只截展开前的画面（§3.5） |
| agent 某步生成跑不起来 | 每 Sprint 都可独立运行；只回滚该模块，不整仓重来 |
| 后处理吃满移动端 | 三档降级 + 半分辨率 bloom + 砍全屏 pass + 关水面镜像与光柱 |

---

## 10. 参考与依据

- 梦核 / 阈限空间美学：Curio 设计风格库《什么是 Dreamcore Liminal》；百度百科「梦核」；萌娘百科「梦核」；《四川戏剧》「怀旧、怪熟与未来：当下国产电影的梦核风格」
- Three.js 版本与渲染后端：three.js r187（2026-10-30，当前最新）与 r182~r186 发布说明；r187 的 PMREM/cube render target 重建与离屏 scissor/viewport 的 DPR 语义变更；Three.js WebGPU renderer 生产可用性与迁移坑（BitSoul 3D、r171 起）；utsubo《What's New in Three.js (2026)》
- 官方 API 文档页：`RenderTarget`（`samples`、`storeMultisampledColorBuffer`）、`InstancedMesh`（`computeBoundingSphere` 用于视锥剔除与射线拾取）、`Reflector`（`textureWidth/Height`、`clipBias`、`multisample`、每帧重渲反射相机）、`OutputPass`（色调映射与色彩空间在链尾执行）、`SpotLight` 与 `Scene.environmentIntensity`、`Material.onBeforeCompile`（lightmap 式注入）、`Data3DTexture`、`BufferGeometryUtils.mergeGeometries`
- 色温：Kelvin → RGB 采用 Tanner Helland 近似公式，启动时预生成查找表（§2.9）
- 后处理：`three/addons` EffectComposer / RenderPass / UnrealBloomPass / ShaderPass / OutputPass / SMAAPass；pmndrs/postprocessing 单 EffectPass 合并实践
- 性能：Three.js 官方 InstancedMesh / BatchedMesh 文档；Glitchless《Three.js performance optimization: measure first, then fix》；实例化批次按区域拆分以保住视锥剔除的工程实践（CSDN 渲染管线/剔除系列）
- Vibe Coding 方法论：模块化硬约束与调试模式实践、memory-bank + 分步实施计划、"从 Builder 到 Conductor"、体验式反馈优于技术规格的实战总结

> 备注：Three.js 版本持续迭代，落地时以 `package.json` 实际锁定版本的文档为准；本方案的架构不依赖任何单一版本的独有 API。
