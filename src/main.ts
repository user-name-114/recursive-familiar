import { createEngine } from './core/Engine';
import { dreamConfig } from './core/dreamConfig';
import { createLoop } from './core/Loop';
import { detectQuality } from './core/Quality';
import { createStateStore } from './core/State';
import { verify } from './core/verify';
import { installDebugHandle } from './debug/inspector';
import { createPipeline } from './fx/pipeline';
import { buildBatches } from './world/builders';
import { createStructureMaterials } from './world/materials';
import { buildModule } from './world/moduleSpec';
import { TileField } from './world/tileField';

/**
 * main.ts —— 只做装配，不写业务逻辑。
 * 各模块在对应 Sprint 接入：S4 材质与烘焙 / S5 水面 / S6 灯与装饰 /
 * S7 flight+collision / S8 soundscape+quality / S9 lightRig+panel / S10 inspector。
 */

const container = document.getElementById('app');
if (!container) throw new Error('#app 容器缺失');

const tier = detectQuality(window.location.search);
const engine = createEngine(container, tier);
const pipeline = createPipeline(engine.renderer, engine.scene, engine.camera, dreamConfig, tier);
const state = createStateStore('boot');

// 结构层：ModuleSpec（纯数据）→ 几何批次 → 平铺调度
const spec = buildModule(dreamConfig.world.seed, dreamConfig);
const batches = buildBatches(spec, dreamConfig);
const materials = createStructureMaterials(dreamConfig);
const tileField = new TileField({ scene: engine.scene, spec, batches, materials, cfg: dreamConfig });

engine.camera.position.set(10, 2, 70);
engine.camera.lookAt(64, 6, 48);

let firstFrame = true;

const loop = createLoop(
  () => {
    // 固定步长 update：S7 起接 stepFlight / collision / chapters / lightRig.update
  },
  (dt) => {
    // origin rebase：相机与 tile 偏移同步平移，玩家不可见
    const shift = tileField.takeRebase();
    if (shift) engine.camera.position.sub(shift);
    tileField.sync(engine.camera.position);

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
    measure: () => {
      pipeline.render(0);
      return verify(engine.renderer, dreamConfig, null, { stats: pipeline.stats, day: 1 });
    },
    setCamera: (px, py, pz, tx, ty, tz) => {
      engine.camera.position.set(px, py, pz);
      engine.camera.lookAt(tx, ty, tz);
    },
  },
  window.location.search,
);

loop.start();
