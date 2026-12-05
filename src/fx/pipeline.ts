import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { DreamConfig } from '../core/dreamConfig';
import { QUALITY, type QualityTier } from '../core/Quality';
import type { Chapter } from '../control/chapters';
import { createDreamDiffusionPass } from './DreamDiffusionPass';

export interface PipelineStats {
  /** 主 pass（场景）draw calls，不含后处理全屏 pass。 */
  drawCallsMain: number;
  /** 水面镜像 pass draw calls：S5 接入 Reflector 时单独计数。 */
  drawCallsMirror: number;
  triangles: number;
}

/** 水面镜像 pass 的计数器（water.ts 的 WaterSurface.mirror 满足这个形状）。 */
export interface MirrorCounter {
  calls: number;
  triangles: number;
}

export interface Pipeline {
  composer: EffectComposer;
  readonly stats: PipelineStats;
  /**
   * S5：把镜像 pass 的计数器交给 pipeline。
   * Reflector 在主 pass 内部重渲一遍场景，renderer.info 的累加值会把它算进去 ——
   * 交给 pipeline 后 drawCallsMain 才是纯主 pass，镜像 pass 单列可读。
   */
  attachMirror(counter: MirrorCounter | null): void;
  setChapter(chapter: Chapter): void;
  /** 时间白平衡（线性域每通道增益，SPEC §2.8 / §2.9）：只写 uniform。 */
  setWhiteBalance(r: number, g: number, b: number): void;
  /** 运行期降级：换 MSAA samples 与 bloom 分辨率（重建 render target，不碰材质 → programCount 不变）。 */
  setQuality(next: { msaa: number; bloomHalfRes: boolean }): void;
  resize(width: number, height: number): void;
  render(dt: number): void;
}

/**
 * 后处理链（SPEC §3.2）：
 * EffectComposer（HalfFloat + 显式 samples 的 RT）
 *   → RenderPass → DreamDiffusionPass → UnrealBloomPass → OutputPass。
 *
 * 两条硬规则：
 * 1. composer 的 RT 必须显式给 samples —— 走 composer 时 renderer 的 antialias 帮不上忙；
 * 2. bloom 阈值在线性 HDR 域，threshold ≥ 1.0，烘焙上限 1.0 正好落在阈值之下。
 */
export function createPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  cfg: DreamConfig,
  tier: QualityTier = 'high',
): Pipeline {
  const preset = QUALITY[tier];
  const bufferSize = renderer.getDrawingBufferSize(new THREE.Vector2());

  const target = new THREE.WebGLRenderTarget(bufferSize.x, bufferSize.y, {
    type: THREE.HalfFloatType,
    samples: preset.msaa,
    // 每帧全量重绘的后处理场景，官方推荐关掉，省一份带宽。
    storeMultisampledColorBuffer: false,
  });

  const composer = new EffectComposer(renderer, target);
  composer.setPixelRatio(renderer.getPixelRatio());

  const stats: PipelineStats = { drawCallsMain: 0, drawCallsMirror: 0, triangles: 0 };
  let mirrorCounter: MirrorCounter | null = null;

  // 主 pass 读数：在 RenderPass 跑完的瞬间快照，避免把后处理全屏 pass 算进 drawCallsMain。
  const renderPass = new RenderPass(scene, camera);
  const renderScene = renderPass.render.bind(renderPass);
  renderPass.render = (...args: Parameters<typeof renderScene>): void => {
    renderScene(...args);
    const mirrorCalls = mirrorCounter ? mirrorCounter.calls : 0;
    stats.drawCallsMirror = mirrorCalls;
    stats.drawCallsMain = renderer.info.render.calls - mirrorCalls;
    stats.triangles = renderer.info.render.triangles;
  };
  composer.addPass(renderPass);

  const diffusion = createDreamDiffusionPass(cfg);
  composer.addPass(diffusion);

  const bloom = new UnrealBloomPass(
    new THREE.Vector2(bufferSize.x, bufferSize.y),
    cfg.render.bloom.strength,
    cfg.render.bloom.radius,
    cfg.render.bloom.threshold,
  );
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  const uniforms = diffusion.uniforms as unknown as Record<string, { value: unknown }>;
  const resolution = uniforms.uResolution!.value as THREE.Vector2;

  // bloom 分辨率：composer.setSize 会把它一起放大，这里按档位覆盖回去
  let bloomHalfRes: boolean = preset.bloomHalfRes;
  const applyBloomSize = (): void => {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const k = bloomHalfRes ? 0.5 : 1;
    bloom.setSize(Math.max(1, size.x * k), Math.max(1, size.y * k));
  };
  applyBloomSize();

  let time = 0;
  let postStrength: number = cfg.chapters.curves.ARRIVAL.post;
  let postTarget: number = postStrength;

  return {
    composer,
    stats,
    attachMirror(counter: MirrorCounter | null) {
      mirrorCounter = counter;
    },
    setChapter(chapter: Chapter) {
      postTarget = cfg.chapters.curves[chapter].post;
    },
    setWhiteBalance(r: number, g: number, b: number) {
      (uniforms.uWhiteBalance!.value as THREE.Vector3).set(r, g, b);
    },
    setQuality(next: { msaa: number; bloomHalfRes: boolean }) {
      bloomHalfRes = next.bloomHalfRes;
      const size = renderer.getDrawingBufferSize(new THREE.Vector2());
      composer.reset(
        new THREE.WebGLRenderTarget(size.x, size.y, {
          type: THREE.HalfFloatType,
          samples: next.msaa,
          storeMultisampledColorBuffer: false,
        }),
      );
      applyBloomSize();
    },
    resize(width: number, height: number) {
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(width, height);
      const size = renderer.getDrawingBufferSize(new THREE.Vector2());
      resolution.copy(size);
      applyBloomSize();
    },
    render(dt: number) {
      // autoReset = false 时必须手动 reset，否则读数只反映最后一个 pass。
      renderer.info.reset();
      if (mirrorCounter) {
        mirrorCounter.calls = 0;
        mirrorCounter.triangles = 0;
      }
      time += dt;

      // 章节 → 后处理强度，2~4 s 插值，不做硬切（S7 接管驱动量）
      const blend = 1 / Math.max(cfg.chapters.blendSeconds[0], 1e-3);
      postStrength += (postTarget - postStrength) * Math.min(1, dt * blend * 3);

      const post = cfg.render.post;
      (uniforms.uTime!.value as number) = time;
      (uniforms.uDiffusion!.value as number) = post.diffusion * postStrength;
      (uniforms.uAberration!.value as number) = post.aberrationPx * postStrength;
      (uniforms.uGrain!.value as number) = post.grain;
      (uniforms.uVignette!.value as number) = post.vignette * postStrength;

      composer.render(dt);
    },
  };
}
