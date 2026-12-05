import * as THREE from 'three';
import { dreamConfig, type DreamConfig } from '../core/dreamConfig';

/**
 * S1 灰模夹具：一块按 2 m 细分的白板，用来建立色板 / 雾 / 曝光的读数基线。
 * 细分密度对齐 SPEC §1.4（顶点烘焙的分辨率来源，后续不降级）。
 * S3 由 world/builders.ts 的真实结构批次取代后**删除本文件**。
 */
export function createS1Slab(cfg: DreamConfig = dreamConfig): THREE.Mesh {
  const size = cfg.world.period;
  const segments = Math.round(size / cfg.world.subdivision);

  const geometry = new THREE.PlaneGeometry(size, size, segments, segments);
  geometry.rotateX(-Math.PI / 2);

  // 基色取 tileWhite（不取纯白），S4 换成程序化瓷砖材质。
  const material = new THREE.MeshStandardMaterial({
    color: cfg.palette.tileWhite,
    roughness: 0.3,
    metalness: 0,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 's1-slab';
  return mesh;
}
