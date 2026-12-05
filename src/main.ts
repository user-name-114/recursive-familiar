import { createEngine } from './core/Engine';
import { dreamConfig } from './core/dreamConfig';
import { createLoop } from './core/Loop';
import { detectQuality } from './core/Quality';
import { createStateStore } from './core/State';
import { verify } from './core/verify';
import { installDebugHandle } from './debug/inspector';
import { createPipeline } from './fx/pipeline';
import { createS1Slab } from './world/s1Slab';

/**
 * main.ts —— 只做装配，不写业务逻辑。
 * 各模块在对应 Sprint 接入：S3 tileField / S7 flight+collision /
 * S8 soundscape+quality / S9 lightRig+panel / S10 inspector。
 */

const container = document.getElementById('app');
if (!container) throw new Error('#app 容器缺失');

const tier = detectQuality(window.location.search);
const engine = createEngine(container, tier);
const pipeline = createPipeline(engine.renderer, engine.scene, engine.camera, dreamConfig, tier);
const state = createStateStore('boot');

// S1 灰模夹具：S3 由 builders 的真实结构批次取代后删除
engine.scene.add(createS1Slab());
engine.camera.position.set(0, 2, 60);
engine.camera.lookAt(0, 0, 0);

let firstFrame = true;

const loop = createLoop(
  () => {
    // 固定步长 update：S7 起接 stepFlight / collision / chapters / lightRig.update
  },
  (dt) => {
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
    measure: () => {
      pipeline.render(0);
      return verify(engine.renderer, dreamConfig, null, { stats: pipeline.stats, day: 1 });
    },
  },
  window.location.search,
);

loop.start();
