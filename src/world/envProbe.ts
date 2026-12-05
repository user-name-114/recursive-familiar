import * as THREE from 'three';
import type { DreamConfig } from '../core/dreamConfig';

/** 线性空间里把色板颜色乘一个增益，再编码回 sRGB 的 CSS 颜色。 */
function css(hex: string, gain: number): string {
  const c = new THREE.Color(hex);
  return '#' + new THREE.Color(c.r * gain, c.g * gain, c.b * gain).getHexString();
}

/**
 * 启动时用 Canvas 画一张程序化等距全景（白色室内 + 顶灯带 + 天窗渐变）→
 * PMREMGenerator 处理一次 → scene.environment。
 *
 * 这是瓷砖与水面的反射来源（SPEC §1.4-3）。运行期只用 scene.environmentIntensity 缩放，
 * **拖滑块绝不重建 PMREM**。
 *
 * 室内的漫反射辐照度也要由这张图给出，所以墙 / 地面的亮度按**场景里的实际辐亮度**画（偏暗），
 * 只有灯带与天窗是过曝的亮面 —— 这样既不会把整场环境光抬到过曝，瓷砖上又能反射出灯带。
 */
export function bakeEnvironment(renderer: THREE.WebGLRenderer, cfg: DreamConfig): THREE.Texture {
  const width = 1024;
  const height = 512;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas 不可用，无法烘焙环境探针');

  const p = cfg.palette;
  // 等距全景：y = 0 是天顶，y = height/2 是地平线，y = height 是天底
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0.0, css(p.skyWhite, 1.0));
  sky.addColorStop(0.08, css(p.skyWhite, 0.7));
  sky.addColorStop(0.3, css(p.tileWhite, 0.3));
  sky.addColorStop(0.5, css(p.fogWhite, 0.42));
  sky.addColorStop(0.66, css(p.tileWhite, 0.24));
  sky.addColorStop(0.84, css(p.tileGrout, 0.18));
  sky.addColorStop(1.0, css(p.tileGrout, 0.14));
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  // 天窗：天顶一块过曝亮面
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height * 0.045);

  // 顶灯带：仰角 35°~55° 的两排亮条（反射里能认出灯带）
  for (let i = 0; i < 12; i++) {
    const x = ((i + 0.25) / 12) * width;
    ctx.fillRect(x, height * 0.19, width / 24, height * 0.035);
    ctx.fillRect(x + width / 48, height * 0.3, width / 24, height * 0.03);
  }

  // 柱：地平线上下各一排竖向暗带，让反射里有结构而不是一片白
  ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
  for (let i = 0; i < 16; i++) {
    const x = ((i + 0.5) / 16) * width;
    ctx.fillRect(x - width / 90, height * 0.36, width / 45, height * 0.34);
  }

  const equirect = new THREE.CanvasTexture(canvas);
  equirect.mapping = THREE.EquirectangularReflectionMapping;
  equirect.colorSpace = THREE.SRGBColorSpace;

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromEquirectangular(equirect);
  equirect.dispose();
  pmrem.dispose();
  return target.texture;
}
