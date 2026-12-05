import * as THREE from 'three';
import { dreamConfig, type DreamConfig } from '../core/dreamConfig';

/**
 * S3 结构材质（灰模阶段）：只有基色 + 顶点色区分构件。
 * S4 换成程序化瓷砖材质（世界锚定 UV + 粗糙度/法线贴图 + IBL + 双通道烘焙注入）。
 */
export interface StructureMaterials {
  /**
   * 楼板 / 池体 / 屋面。材质 color = tileWhite（不取纯白），
   * 顶点色是**相对 tileWhite 的染色**：板面 1.0、板侧 tileGrout、池体 poolBlue。
   */
  layer: THREE.MeshStandardMaterial;
  column: THREE.MeshStandardMaterial;
  stair: THREE.MeshStandardMaterial;
  ladder: THREE.MeshStandardMaterial;
}

export function createStructureMaterials(cfg: DreamConfig = dreamConfig): StructureMaterials {
  const tile = new THREE.Color(cfg.palette.tileWhite);
  const common = {
    roughness: 0.3,
    metalness: 0,
    envMapIntensity: cfg.render.envMapIntensity,
  } as const;

  return {
    layer: new THREE.MeshStandardMaterial({ color: tile, vertexColors: true, ...common }),
    column: new THREE.MeshStandardMaterial({ color: tile, ...common }),
    // 梯段/爬梯用单位几何按实例缩放，非均匀缩放会扭曲法线 → 用 flatShading
    stair: new THREE.MeshStandardMaterial({ color: tile, flatShading: true, ...common }),
    ladder: new THREE.MeshStandardMaterial({ color: new THREE.Color(cfg.palette.tileGrout), flatShading: true, ...common }),
  };
}

export interface LightmapUniforms {
  uDayGain: { value: number };
  uLampGain: { value: number };
}

/** Kelvin → RGB（Tanner Helland 近似），启动时预生成查找表。S4 实现。 */
export function kelvinToRGB(_kelvin: number): [number, number, number] {
  throw new Error('kelvinToRGB 未实现：S4');
}

/**
 * 双通道烘焙注入（SPEC §1.4-2）：所有结构材质共用同一段 onBeforeCompile 注入，
 * 在 <emissivemap_fragment> 处做加光，**不走 vertexColors 乘 albedo**。S4 实现。
 */
export function applyLightmapPatch(_material: THREE.Material, _uniforms: LightmapUniforms): void {
  throw new Error('applyLightmapPatch 未实现：S4');
}
