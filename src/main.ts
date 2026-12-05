import * as THREE from 'three';
import { createEngine } from './core/Engine';
import { dreamConfig } from './core/dreamConfig';
import { createLoop } from './core/Loop';
import { detectQuality, QUALITY } from './core/Quality';
import { createStateStore } from './core/State';
import { verify } from './core/verify';
import { installDebugHandle } from './debug/inspector';
import { createLightShafts } from './fx/lightShafts';
import { createPipeline } from './fx/pipeline';
import { buildBatches } from './world/builders';
import { bakeEnvironment } from './world/envProbe';
import { bakeLightBatch, packBake } from './world/lightBake';
import { createLuminaires } from './world/luminaires';
import { createStructureMaterials } from './world/materials';
import { buildModule } from './world/moduleSpec';
import { createProps } from './world/props';
import { TileField } from './world/tileField';
import { createWater, markStructureLayer, MIRROR_LAYER } from './world/water';

/**
 * main.ts —— 只做装配，不写业务逻辑。
 * 各模块在对应 Sprint 接入：S4 材质与烘焙 / S5 水面 / S6 灯与装饰 /
 * S7 flight+collision / S8 soundscape+quality / S9 lightRig+panel / S10 inspector。
 */

const container = document.getElementById('app');
if (!container) throw new Error('#app 容器缺失');

const search = window.location.search;
const tier = detectQuality(search);
const preset = QUALITY[tier];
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
// `?mirror=0` 可以强制关掉镜像（验收 medium/low 档的“可读水面”用）。
const water = createWater({
  scene: engine.scene,
  camera: engine.camera,
  spec,
  cfg: dreamConfig,
  uniforms: materials.uniforms,
  mirrorSize: preset.mirrorSize,
  mirrorEnabled: preset.mirror && new URLSearchParams(search).get('mirror') !== '0',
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
const shafts = createLightShafts({ scene: engine.scene, spec, cfg: dreamConfig });
const props = createProps({ scene: engine.scene, spec, cfg: dreamConfig, materials });

engine.camera.position.set(10, 2, 70);
engine.camera.lookAt(64, 6, 48);

let firstFrame = true;
let time = 0;

const loop = createLoop(
  () => {
    // 固定步长 update：S7 起接 stepFlight / collision / chapters / lightRig.update
  },
  (dt) => {
    // origin rebase：相机与 tile 偏移同步平移，玩家不可见
    const shift = tileField.takeRebase();
    if (shift) engine.camera.position.sub(shift);
    tileField.sync(engine.camera.position);

    time += dt;
    water.update(engine.camera.position, tileField.activeTiles, time);
    luminaires.update(tileField.activeTiles, time);
    shafts.update(tileField.activeTiles);
    props.update(tileField.activeTiles, time);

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

installDebugHandle(
  {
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
    measure: () => {
      water.update(engine.camera.position, tileField.activeTiles, time);
      luminaires.update(tileField.activeTiles, time);
      shafts.update(tileField.activeTiles);
      props.update(tileField.activeTiles, time);
      pipeline.render(0);
      return verify(engine.renderer, dreamConfig, null, { stats: pipeline.stats, day: 1 });
    },
    setCamera: (px, py, pz, tx, ty, tz) => {
      engine.camera.position.set(px, py, pz);
      engine.camera.lookAt(tx, ty, tz);
    },
  },
  search,
);

loop.start();
