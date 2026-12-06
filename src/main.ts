import * as THREE from 'three';
import { createEngine } from './core/Engine';
import { dreamConfig } from './core/dreamConfig';
import { createLoop } from './core/Loop';
import { createAutoDegrade, detectQuality, QUALITY, type QualityTier } from './core/Quality';
import { createStateStore } from './core/State';
import { verify } from './core/verify';
import {
  createDemo,
  installDebugHandle,
  installInspector,
  type DebugHandle,
  type FlightSnapshot,
  type Inspector,
} from './debug/inspector';
import { createSoundscape } from './audio/soundscape';
import { createAtmosphere } from './control/atmosphere';
import { chapterAt } from './control/chapters';
import { aimAt, stepFlight, type FlightInput, type FlightState } from './control/flight';
import { createIdleWatcher } from './control/idle';
import { createLightRig, dayFactor, kelvinAt } from './fx/lightRig';
import { createLightShafts } from './fx/lightShafts';
import { createPipeline } from './fx/pipeline';
import { buildBatches } from './world/builders';
import { bakeEnvironment } from './world/envProbe';
import { bakeLightBatch, packBake } from './world/lightBake';
import { createLuminaires } from './world/luminaires';
import { createStructureMaterials } from './world/materials';
import { buildModule } from './world/moduleSpec';
import { validateStructure } from './world/validate';
import { createProps } from './world/props';
import { createHint, createPanel } from './ui/panel';
import { TileField } from './world/tileField';
import { variantAt, type Variant } from './world/variant';
import { createWater, markStructureLayer, MIRROR_LAYER } from './world/water';

/**
 * main.ts —— 只做装配，不写业务逻辑。
 * 各模块在对应 Sprint 接入：S4 材质与烘焙 / S5 水面 / S6 灯与装饰 /
 * S7 flight+chapters+variant / S8 soundscape+quality / S9 lightRig+panel / S10 inspector。
 *
 * 碰撞按作者要求暂缓（S7 剩余项）：相机可以穿过楼板与柱。
 */

const container = document.getElementById('app');
if (!container) throw new Error('#app 容器缺失');

const search = window.location.search;
const debugMode = new URLSearchParams(search).has('debug');
const quality = detectQuality(search);
const tier = quality.tier;
const preset = QUALITY[tier];
const mirrorParam = new URLSearchParams(search).get('mirror') !== '0';
const engine = createEngine(container, tier);
const pipeline = createPipeline(engine.renderer, engine.scene, engine.camera, dreamConfig, tier);
const state = createStateStore('boot');

// 结构层：ModuleSpec（纯数据）→ 几何批次 → 平铺调度
const spec = buildModule(dreamConfig.world.seed, dreamConfig);
const batches = buildBatches(spec, dreamConfig);
const materials = createStructureMaterials(dreamConfig, engine.renderer);

// 双通道顶点烘焙（SPEC §1.4-2）：只算一个模块，平铺复用；写进 vec2 属性 aLightBA
const bakeStart = performance.now();
const bakeTargets = [...batches.layers, batches.roof, batches.verticals];
const bakes = bakeLightBatch(
  spec,
  dreamConfig,
  bakeTargets.map((geometry) => ({
    positions: geometry.getAttribute('position').array as ArrayLike<number>,
    normals: geometry.getAttribute('normal').array as ArrayLike<number>,
  })),
);
bakeTargets.forEach((geometry, i) => {
  geometry.setAttribute('aLightBA', new THREE.BufferAttribute(packBake(bakes[i]!), 2));
});
const bakeMs = performance.now() - bakeStart;
const bakeStats = bakes[0]?.stats;

// IBL：启动时烘焙一次 PMREM；运行期只改 scene.environmentIntensity（一个 uniform）
engine.scene.environment = bakeEnvironment(engine.renderer, dreamConfig);
engine.scene.environmentIntensity = dreamConfig.render.envMapIntensity;

const tileField = new TileField({ scene: engine.scene, spec, batches, materials, cfg: dreamConfig });

// 水面（SPEC §2.6）：全场唯一一个 Reflector 跟到最近的池；其余水面走同一段 shader 的降级路径。
// `?mirror=0` 可以强制关掉镜像（验收 medium/low 档的"可读水面"用）。
const water = createWater({
  scene: engine.scene,
  camera: engine.camera,
  spec,
  cfg: dreamConfig,
  uniforms: materials.uniforms,
  mirrorSize: preset.mirrorSize,
  mirrorEnabled: preset.mirror && mirrorParam,
  maxAnisotropy: engine.renderer.capabilities.getMaxAnisotropy(),
});
// 镜像相机只渲染结构层：必须在第一次渲染之前标好 layers（反射相机是主相机的克隆）
markStructureLayer(engine.scene);
pipeline.attachMirror(water.mirror);

// S6：灯带批次（每层增益走 uniform 数组）+ 天窗磨砂玻璃 + 天窗光柱 + 装饰 / 符号
const luminaires = createLuminaires({
  scene: engine.scene,
  spec,
  cfg: dreamConfig,
  mirrorLayer: MIRROR_LAYER,
});
const shafts = createLightShafts({ scene: engine.scene, spec, cfg: dreamConfig, tier: preset.shafts });
const props = createProps({ scene: engine.scene, spec, cfg: dreamConfig, materials });

// ── S7：飞行 / 章节 / 变体（碰撞暂缓）──
const period = spec.period;
const flight: FlightState = { x: 10, y: 2, z: 70, yaw: 0, pitch: 0, speed: 0, yawRate: 0, pitchRate: 0 };
const idle = createIdleWatcher(dreamConfig);
// 展示模式（静置后自动巡游）只给展会备案：默认关，`?idle=1` 才开。
// 默认开会让静置的观众看到镜头自己前飞、穿墙、转圈（用户反馈的"视角自己乱跑乱晃"）。
let idleEnabled = !debugMode && new URLSearchParams(search).get('idle') === '1';
let tileCount = 0;
let tileX = Math.floor(flight.x / period);
let tileZ = Math.floor(flight.z / period);
let variant: Variant = variantAt(tileX, tileZ, spec.seed);
let chapter = chapterAt(flight.y, tileCount, dreamConfig);
tileField.setVariant(variant);

const atmosphere = createAtmosphere({
  cfg: dreamConfig,
  tint: materials.layer.color,
  lampColor: luminaires.lampColor.value,
  setWaterLevel: (offset, dry) => water.setLevel(offset, dry),
});

// 结构不变量启动时自检一次（S2 的 validateStructure 是纯函数，违规数进 verify 报告）
const structureViolations = validateStructure(spec, dreamConfig).length;

// ── S9：照明面板（控件值是唯一真源）+ 照明参数链 ──
const panel = createPanel(dreamConfig, { debug: debugMode });
// 首屏一行极淡提示，3 s 后自己淡出（SPEC §3.3）
createHint('方向键 / WASD 转视角 · 按住左键前进 · Shift 加速 · Tab 照明面板');
const lightRig = createLightRig(engine.scene, materials, dreamConfig, {
  renderer: engine.renderer,
  camera: engine.camera,
  materials,
  luminaires,
  shafts,
  atmosphere,
  water,
  whiteBalance: pipeline,
});

// ── S8：运行期自动降级（只降不升；只动 render target / uniform / 可见性）──
const applyTier = (next: QualityTier): void => {
  const p = QUALITY[next];
  engine.setPixelRatioCap(p.pixelRatioCap);
  pipeline.setQuality({ msaa: p.msaa, bloomHalfRes: p.bloomHalfRes });
  water.setMirrorEnabled(p.mirror && mirrorParam);
  shafts.setEnabled(p.shafts !== 'none');
  engine.camera.far = p.far;
  engine.camera.updateProjectionMatrix();
};
const autoDegrade = createAutoDegrade(tier, applyTier, dreamConfig);
// 显式写了 ?q= 就不再自动降级（用户明确要这一档）
autoDegrade.enabled = quality.auto;

// ── S8：生成式音景（首次用户手势后启动）──
const soundscape = createSoundscape(dreamConfig);
const wake = (): void => {
  soundscape.start();
  idle.poke();
};

// ── 输入（SPEC §2.7）：方向键 / WASD 转视角，左键推进，Shift 加速，拖拽 = 备用旋转 ──
const keys = new Set<string>();
let thrust = false;
let dragYaw = 0;
let dragPitch = 0;
const DRAG_SENSITIVITY = 0.0028;

const onKeyDown = (e: KeyboardEvent): void => {
  // 方向键与空格必须 preventDefault，否则页面滚动 / 失焦
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  keys.add(e.code);
  wake();
};
const onKeyUp = (e: KeyboardEvent): void => {
  keys.delete(e.code);
};
const onBlur = (): void => {
  keys.clear();
  thrust = false;
};
const onMouseDown = (e: MouseEvent): void => {
  if (e.button !== 0) return;
  e.preventDefault();
  thrust = true;
  wake();
};
const onMouseUp = (): void => {
  thrust = false;
};
const onMouseMove = (e: MouseEvent): void => {
  if (!thrust) return;
  dragYaw -= e.movementX * DRAG_SENSITIVITY;
  dragPitch -= e.movementY * DRAG_SENSITIVITY;
  idle.poke();
};

window.addEventListener('keydown', onKeyDown);
window.addEventListener('keyup', onKeyUp);
window.addEventListener('blur', onBlur);
window.addEventListener('mouseup', onMouseUp);
window.addEventListener('mousemove', onMouseMove);
engine.renderer.domElement.addEventListener('mousedown', onMouseDown);
engine.renderer.domElement.addEventListener('mouseleave', onMouseUp);

const input: FlightInput = { yaw: 0, pitch: 0, thrust: false, boost: false };
let idleClock = 0;

const readInput = (dt: number): FlightInput => {
  if (idleEnabled && idle.update(dt)) {
    // 展示模式：缓慢前飞 + 微转
    idleClock += dt;
    input.yaw = Math.sin(idleClock * 0.21) * 0.22;
    input.pitch = Math.sin(idleClock * 0.13) * 0.08;
    input.thrust = true;
    input.boost = false;
    input.speedScale = 0.45;
    input.dragYaw = 0;
    input.dragPitch = 0;
    state.set('idle');
    return input;
  }
  state.set('flight');
  input.yaw =
    (keys.has('ArrowLeft') || keys.has('KeyA') ? 1 : 0) - (keys.has('ArrowRight') || keys.has('KeyD') ? 1 : 0);
  input.pitch =
    (keys.has('ArrowUp') || keys.has('KeyW') ? 1 : 0) - (keys.has('ArrowDown') || keys.has('KeyS') ? 1 : 0);
  input.thrust = thrust;
  input.boost = keys.has('ShiftLeft') || keys.has('ShiftRight');
  input.speedScale = 1;
  input.dragYaw = dragYaw;
  input.dragPitch = dragPitch;
  dragYaw = 0;
  dragPitch = 0;
  return input;
};

/**
 * 贴水软夹（SPEC §3.3）：只在水面以上 0.2 m 内轻轻托起，不阻止潜入水下。
 * 弹簧很弱（2 /s），俯冲时照样能穿过水面。
 */
const skim = (s: FlightState, dt: number): void => {
  if (s.speed < 0.5 || atmosphere.state.dry) return;
  const clearance = dreamConfig.flight.waterClearance;
  const ox = Math.floor(s.x / period) * period;
  const oz = Math.floor(s.z / period) * period;
  const level = atmosphere.state.waterLevel;
  for (const pool of spec.pools) {
    const wy = pool.waterY + level;
    if (s.y < wy || s.y > wy + clearance) continue;
    const inside = pool.round
      ? Math.hypot(s.x - ox - pool.round.x, s.z - oz - pool.round.z) < pool.round.r
      : s.x >= pool.bounds.x0 + ox &&
        s.x <= pool.bounds.x1 + ox &&
        s.z >= pool.bounds.z0 + oz &&
        s.z <= pool.bounds.z1 + oz;
    if (!inside) continue;
    s.y += (wy + clearance - s.y) * Math.min(1, dt * 2);
    return;
  }
};

/** 推进一步：飞行 → 贴水软夹 → tile 记账 → 章节。碰撞暂缓。 */
const advance = (inp: FlightInput, dt: number): void => {
  const next = stepFlight(flight, inp, dt, dreamConfig);
  skim(next, dt);
  flight.x = next.x;
  flight.y = next.y;
  flight.z = next.z;
  flight.yaw = next.yaw;
  flight.pitch = next.pitch;
  flight.speed = next.speed;
  flight.yawRate = next.yawRate;
  flight.pitchRate = next.pitchRate;

  const tx = Math.floor(flight.x / period);
  const tz = Math.floor(flight.z / period);
  if (tx !== tileX || tz !== tileZ) {
    tileCount++;
    tileX = tx;
    tileZ = tz;
    variant = variantAt(tx, tz, spec.seed);
    tileField.setVariant(variant);
  }
  chapter = chapterAt(flight.y, tileCount, dreamConfig);
};

const snapshot = (): FlightSnapshot => ({
  ...flight,
  tileX,
  tileZ,
  tileCount,
  chapter,
  variant,
});

/** 调试 / 自动化：摆相机（位置 + 注视点），同时同步飞行状态。 */
const lookAt = (px: number, py: number, pz: number, tx: number, ty: number, tz: number): void => {
  const aim = aimAt(px, py, pz, tx, ty, tz);
  flight.x = px;
  flight.y = py;
  flight.z = pz;
  flight.yaw = aim.yaw;
  flight.pitch = aim.pitch;
  flight.speed = 0;
  flight.yawRate = 0;
  flight.pitchRate = 0;
  engine.camera.position.set(px, py, pz);
  engine.camera.rotation.set(flight.pitch, flight.yaw, 0, 'YXZ');
  // 变体 / 章节跟着机位走（调试跳转不计 tileCount，不算"飞过一段路"）
  const ntx = Math.floor(px / period);
  const ntz = Math.floor(pz / period);
  if (ntx !== tileX || ntz !== tileZ) {
    tileX = ntx;
    tileZ = ntz;
    variant = variantAt(ntx, ntz, spec.seed);
    tileField.setVariant(variant);
  }
  chapter = chapterAt(py, tileCount, dreamConfig);
};

/** 调试 / 自动化：按固定步长推进若干秒（不渲染），返回飞行快照。 */
const simulate = (seconds: number, inp?: Partial<FlightInput>): FlightSnapshot => {
  const dt = 1 / 120;
  const steps = Math.max(1, Math.round(seconds / dt));
  const merged: FlightInput = { yaw: 0, pitch: 0, thrust: false, boost: false, ...inp };
  for (let i = 0; i < steps; i++) advance(merged, dt);
  return snapshot();
};

/**
 * origin rebase + 相机位姿 + tile 邻域同步（主循环与同步量测共用）。
 * rebase：相机与 tile 偏移同步平移，玩家不可见。
 */
const syncWorld = (force = false): void => {
  const shift = tileField.takeRebase();
  if (shift) {
    flight.x -= shift.x;
    flight.z -= shift.z;
    tileX -= Math.round(shift.x / period);
    tileZ -= Math.round(shift.z / period);
  }
  engine.camera.position.set(flight.x, flight.y, flight.z);
  engine.camera.rotation.set(flight.pitch, flight.yaw, 0, 'YXZ');
  tileField.sync(engine.camera.position, force);
};

/** 面板控件是唯一真源：读一次交给 lightRig（值改变与渲染之间没有事件耦合）。 */
const applyPanel = (): void => {
  const values = panel.values;
  lightRig.setTime(values.time);
  lightRig.setLamp(values.lamp);
  lightRig.setTorch(values.torchOn);
  lightRig.setTorchGain(values.torchGain);
};

let firstFrame = true;
let time = 0;
/** S10 调试面板：只在 ?debug=1 下创建（见文件末尾），主循环里每帧刷新读数。 */
let inspector: Inspector | null = null;

const loop = createLoop(
  (dt) => {
    advance(readInput(dt), dt);
  },
  (dt) => {
    autoDegrade.update(dt * 1000);
    applyPanel();
    syncWorld();

    time += dt;
    atmosphere.update(dt, chapter, variant);
    pipeline.setChapter(chapter);
    lightRig.update(dt);
    water.update(engine.camera.position, tileField.activeTiles, time);
    luminaires.update(tileField.activeTiles, time);
    shafts.update(tileField.activeTiles, engine.camera);
    props.update(tileField.activeTiles, time);

    // 音景：各层增益跟随灯光轴 / 时间轴 / 章节 / 离水面距离（SPEC §3.4）
    const rig = lightRig.snapshot();
    soundscape.update({
      dayGain: rig.dayGain,
      lampGain: rig.lampGain,
      waterDistance: Number.isFinite(water.nearestDistance) ? water.nearestDistance : 60,
      height: flight.y,
      chapter,
      tileCount,
      yaw: flight.yaw,
    });
    if (debugMode) {
      panel.setReadout(
        `t=${rig.t.toFixed(1)} day=${rig.dayGain.toFixed(2)} K=${Math.round(rig.K)} ` +
          `L=${rig.lampGain.toFixed(2)} T=${rig.torchOn ? rig.torchCandela.toFixed(0) + 'cd' : 'off'} | ` +
          `programs=${engine.renderer.info.programs?.length ?? 0}`,
      );
    }

    inspector?.update();

    pipeline.render(dt);

    if (firstFrame) {
      firstFrame = false;
      state.set('flight');
      // 自动化钩子：截图脚本等这个标志再截帧
      (window as unknown as { __RF_READY?: boolean }).__RF_READY = true;
    }
  },
);

const onResize = (): void => {
  engine.resize();
  pipeline.resize(container.clientWidth, container.clientHeight);
};

onResize();
window.addEventListener('resize', onResize);

const debugHandle: DebugHandle = {
    engine,
    cfg: dreamConfig,
    tier,
    spec,
    tileField,
    materials,
    water,
    luminaires,
    shafts,
    props,
    bakeMs,
    bakeStats,
    flight,
    idle,
    atmosphere,
    lightRig,
    panel,
    soundscape,
    autoDegrade,
    structureViolations,
    dayFactor: (t: number) => dayFactor(t, dreamConfig),
    kelvinAt: (t: number) => kelvinAt(t, dreamConfig),
    variantAt: (tx, tz) => variantAt(tx, tz, spec.seed),
    chapterAt: (y, tiles) => chapterAt(y, tiles, dreamConfig),
    snapshot,
    lookAt,
    simulate,
    setIdleEnabled: (enabled: boolean) => {
      idleEnabled = enabled;
      idle.poke();
    },
    measure: () => {
      // 量测必须先按当前相机重摆 tile 邻域，否则跨 tile 的读数取自旧邻域
      syncWorld(true);
      // 照明参数链按当前面板值 / 手动覆盖重写一遍（dt = 0，不推进插值）
      applyPanel();
      lightRig.update(0);
      water.update(engine.camera.position, tileField.activeTiles, time);
      luminaires.update(tileField.activeTiles, time);
      shafts.update(tileField.activeTiles, engine.camera);
      props.update(tileField.activeTiles, time);
      pipeline.render(0);
      const rig = lightRig.snapshot();
      return verify(engine.renderer, dreamConfig, lightRig, {
        stats: pipeline.stats,
        day: rig.dayGain,
        lamp: rig.lampGain,
        structureViolations,
      });
    },
    setCamera: lookAt,
};

// S10：调试面板（F pick / G dump / P dump frame / B 线框 / N NoClip）与 60 s 演示时间线
const demo = createDemo(debugHandle);
debugHandle.demo = demo;
inspector = installInspector(debugHandle, search);
debugHandle.inspector = inspector;
installDebugHandle(debugHandle, search);

loop.start();
