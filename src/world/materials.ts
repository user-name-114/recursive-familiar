import type * as THREE from 'three';
import type { DreamConfig } from '../core/dreamConfig';

/** 结构材质集合：瓷砖 / 池内瓷砖 / 混凝土哑面 / 灯面 / 磨砂玻璃。S4 填充。 */
export interface StructureMaterials {
  readonly count: number;
}

/** 程序化纹理 + 材质工厂（禁止外部贴图）。 */
export function createMaterials(_cfg: DreamConfig): StructureMaterials {
  throw new Error('createMaterials 未实现：S4');
}

/** Kelvin → RGB（Tanner Helland 近似），启动时预生成查找表。 */
export function kelvinToRGB(_kelvin: number): [number, number, number] {
  throw new Error('kelvinToRGB 未实现：S4');
}

export interface LightmapUniforms {
  uDayGain: { value: number };
  uLampGain: { value: number };
}

/**
 * 双通道烘焙注入（SPEC §1.4-2）：所有结构材质共用同一段 onBeforeCompile 注入，
 * 在 <emissivemap_fragment> 处做加光，**不走 vertexColors 乘 albedo**。
 * 注入失败必须能整体回退并在 verify() 里报出。
 */
export function applyLightmapPatch(_material: THREE.Material, _uniforms: LightmapUniforms): void {
  throw new Error('applyLightmapPatch 未实现：S4');
}
