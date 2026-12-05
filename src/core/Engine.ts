import * as THREE from 'three';
import { dreamConfig, type DreamConfig } from './dreamConfig';
import { QUALITY, type QualityTier } from './Quality';

export interface Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  resize(): void;
  /** 运行期降级：改 pixelRatio 上限（只改 renderer 状态，不碰材质）。 */
  setPixelRatioCap(cap: number): void;
  render(): void;
  dispose(): void;
}

/**
 * renderer / scene / camera 装配。S0 只做骨架：
 * 色板背景、雾、曝光、细分白板、后处理链路由 S1 接入。
 */
export function createEngine(
  container: HTMLElement,
  tier: QualityTier,
  cfg: DreamConfig = dreamConfig,
): Engine {
  const preset = QUALITY[tier];

  // antialias 故意关闭：走 composer 时 MSAA 由 render target 的 samples 承担（SPEC §3.2）。
  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    stencil: false,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = cfg.render.exposureDay;
  renderer.shadowMap.enabled = false;
  // 手动 reset：否则 renderer.info 只反映最后一个 pass（SPEC §5）。
  renderer.info.autoReset = false;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, preset.pixelRatioCap));

  const scene = new THREE.Scene();
  // 背景接色板 fogWhite：禁止渲染器默认背景色（AGENT.md 禁忌 3）。雾与曝光曲线由 S1 接入。
  scene.background = new THREE.Color(cfg.palette.fogWhite);
  // 雾与曝光是时间的函数（SPEC §2.9）：S1 先取白天档，S9 由 lightRig 接管。
  scene.fog = new THREE.FogExp2(cfg.palette.fogWhite, cfg.render.fogDensityDay);

  // 真实光源总数恒定 ≤ 3 且启动后全部存在：半球光 + 天窗方向光（+ S9 的常驻手电）。
  const hemisphere = new THREE.HemisphereLight(
    cfg.render.hemisphere.sky,
    cfg.render.hemisphere.ground,
    cfg.render.hemisphere.intensity,
  );
  scene.add(hemisphere);

  const skylight = new THREE.DirectionalLight(cfg.palette.skyWhite, cfg.render.sunIntensityMax);
  skylight.position.set(0.2, 1, 0.1);
  skylight.castShadow = false;
  scene.add(skylight);

  const camera = new THREE.PerspectiveCamera(cfg.render.fov, 1, cfg.render.near, preset.far);
  camera.position.set(0, 2, 8);

  container.appendChild(renderer.domElement);

  const resize = (): void => {
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };

  return {
    renderer,
    scene,
    camera,
    resize,
    setPixelRatioCap(cap: number): void {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, cap));
      resize();
    },
    render() {
      renderer.info.reset();
      renderer.render(scene, camera);
    },
    dispose() {
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
