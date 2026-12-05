import * as THREE from 'three';
import { dreamConfig, type DreamConfig } from '../core/dreamConfig';

export interface TorchCone {
  readonly mesh: THREE.Mesh;
  /** 光锥不透明度（0 = 完全不可见；只写 uniform）。 */
  setOpacity(opacity: number): void;
  /** 雾密度（光锥要跟着雾一起淡出，否则远端会浮在雾前面）。 */
  setFogDensity(density: number): void;
  dispose(): void;
}

const VERTEX = [
  'attribute float aT;',
  'varying float vT;',
  'varying float vViewZ;',
  'varying vec3 vNormalV;',
  'varying vec3 vViewDir;',
  '#include <common>',
  'void main() {',
  '\tvT = aT;',
  '\tvec4 mv = modelViewMatrix * vec4( position, 1.0 );',
  '\tvViewZ = - mv.z;',
  '\tvNormalV = normalize( normalMatrix * normal );',
  '\tvViewDir = normalize( - mv.xyz );',
  '\tgl_Position = projectionMatrix * mv;',
  '}',
].join('\n');

const FRAGMENT = [
  'uniform vec3 uColor;',
  'uniform float uOpacity;',
  'uniform float uFogDensity;',
  'varying float vT;',
  'varying float vViewZ;',
  'varying vec3 vNormalV;',
  'varying vec3 vViewDir;',
  '#include <common>',
  'void main() {',
  '\t// 纵向：靠近相机处淡入（否则起点是一块硬三角），远端淡出',
  '\t// pow 的底数必须先夹到 >= 0：vT 在锥口正好是 1.0，pow(0.0, 1.4) 在部分驱动上返回 NaN，',
  '\t// NaN 的 alpha 参与加性混合会把 NaN 写进 HalfFloat RT，OutputPass 之后变成一串纯黑虚线。',
  '\tfloat along = smoothstep( 0.0, 0.14, vT ) * pow( max( 1.0 - vT, 0.0 ), 1.4 );',
  '\t// 掠射角淡出：光锥的轮廓线正好是面与视线平行的地方，不淡掉就是一条硬边',
  '\tfloat facing = abs( dot( normalize( vNormalV ), normalize( vViewDir ) ) );',
  '\tfloat edge = pow( max( facing, 0.0 ), 1.4 );',
  '\tfloat fogFactor = 1.0 - exp( - uFogDensity * uFogDensity * vViewZ * vViewZ );',
  '\tfloat alpha = clamp( uOpacity * along * edge * ( 1.0 - clamp( fogFactor, 0.0, 1.0 ) ), 0.0, 1.0 );',
  '\tgl_FragColor = vec4( uColor, alpha );',
  '\t#include <tonemapping_fragment>',
  '\t#include <colorspace_fragment>',
  '}',
].join('\n');

/**
 * 手电光锥（SPEC §2.9）：开口圆锥 mesh，AdditiveBlending / depthWrite false / DoubleSide，
 * 顶点在手电位置、沿视线方向张开。它是"介质被照亮"的假象（真体积光要 raymarch，不做），
 * 所以它不进镜像层（layer 0 only），也不参与任何碰撞。
 *
 * 渐变在片元里算（纵向 aT + 掠射角淡出），不额外建贴图。
 * 顶点按三角形拆开、各自带法线：圆锥的轮廓线必须靠法线朝向淡出，否则是一块硬边几何板。
 */
export function createTorchCone(cfg: DreamConfig = dreamConfig): TorchCone {
  const t = cfg.lighting.torch;
  const length = t.coneLength;
  const half = t.coneHalfAngle;
  const radius = length * Math.tan(half);
  const segments = 32;
  const cosHalf = Math.cos(half);
  const sinHalf = Math.sin(half);

  const positions: number[] = [];
  const normals: number[] = [];
  const ts: number[] = [];

  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const am = (a0 + a1) / 2;
    // 顶点：取两条棱法线的平均
    positions.push(0, 0, 0);
    normals.push(Math.cos(am) * cosHalf, Math.sin(am) * cosHalf, sinHalf);
    ts.push(0);
    // 开口端两点
    positions.push(Math.cos(a0) * radius, Math.sin(a0) * radius, -length);
    normals.push(Math.cos(a0) * cosHalf, Math.sin(a0) * cosHalf, sinHalf);
    ts.push(1);
    positions.push(Math.cos(a1) * radius, Math.sin(a1) * radius, -length);
    normals.push(Math.cos(a1) * cosHalf, Math.sin(a1) * cosHalf, sinHalf);
    ts.push(1);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('aT', new THREE.Float32BufferAttribute(ts, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  const opacity = { value: 0 };
  const fogDensity = { value: cfg.render.fogDensityDay as number };
  const material = new THREE.ShaderMaterial({
    name: 'TorchCone',
    uniforms: {
      uColor: { value: new THREE.Color(cfg.palette.torchWarm) },
      uOpacity: opacity,
      uFogDensity: fogDensity,
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'torch-cone';
  mesh.renderOrder = 3;
  mesh.frustumCulled = false;
  // 始终可见：关着手电时只是不透明度 0。若按不透明度切 visible，
  // 第一次打开手电会现场编译一个 program —— 违反"交互不触发重编译"（SPEC §2.9）。
  mesh.visible = true;

  return {
    mesh,
    setOpacity(value: number): void {
      opacity.value = value;
    },
    setFogDensity(density: number): void {
      fogDensity.value = density;
    },
    dispose(): void {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}
