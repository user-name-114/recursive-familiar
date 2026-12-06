import * as THREE from 'three';
import type { DreamConfig } from '../core/dreamConfig';
import type { Engine } from '../core/Engine';
import type { AutoDegrade, QualityTier } from '../core/Quality';
import type { VerifyReport } from '../core/verify';
import type { Chapter } from '../control/chapters';
import type { Atmosphere } from '../control/atmosphere';
import type { FlightInput, FlightState } from '../control/flight';
import type { IdleWatcher } from '../control/idle';
import type { ModuleSpec } from '../world/moduleSpec';
import type { StructureMaterials } from '../world/materials';
import type { LightShafts } from '../fx/lightShafts';
import type { LightRig } from '../fx/lightRig';
import type { Luminaires } from '../world/luminaires';
import type { Props } from '../world/props';
import type { TileField } from '../world/tileField';
import type { Variant } from '../world/variant';
import type { WaterSurface } from '../world/water';
import type { Panel } from '../ui/panel';
import type { Soundscape } from '../audio/soundscape';
import { createPicker, type PickResult } from '../interaction/pick';

/** 飞行快照（S7 自动化读数）。 */
export interface FlightSnapshot extends FlightState {
  tileX: number;
  tileZ: number;
  /** 已穿越的周期数（章节的第二个驱动量）。 */
  tileCount: number;
  chapter: Chapter;
  variant: Variant;
}

/** 自动化/调试句柄：截图与压力脚本通过 window.__RF 读渲染器、配置与自检报告。 */
export interface DebugHandle {
  engine: Engine;
  cfg: DreamConfig;
  tier: QualityTier;
  spec: ModuleSpec;
  tileField: TileField;
  /** 结构材质 + 双通道增益 uniform（S4 验收时用来把 day / lamp 通道分别置 0）。 */
  materials: StructureMaterials;
  /** 水面：唯一镜像实例挂在哪个池、镜像 pass 的 draw call（S5 验收用）。 */
  water: WaterSurface;
  /** 灯带批次 + 天窗玻璃（S6 验收用：每层增益 / 天窗增益 / 灯数）。 */
  luminaires: Luminaires;
  /** 天窗光柱（S6 验收用：quad 数与增益）。 */
  shafts: LightShafts;
  /** 装饰与符号（S6 验收用：每类锚点数量）。 */
  props: Props;
  /** 启动时双通道顶点烘焙耗时（ms）。 */
  bakeMs: number;
  /** 烘焙内部统计：采样点数 / 去重后点数 / 去重耗时 / 主循环耗时（ms）。 */
  bakeStats?: { samples: number; unique: number; dedupMs: number; loopMs: number };
  /** S7：飞行状态（只读引用）与 idle 监视器。 */
  flight?: FlightState;
  idle?: IdleWatcher;
  atmosphere?: Atmosphere;
  /** S9：照明参数链（时间 / 灯光 / 手电）与照明面板。 */
  lightRig?: LightRig;
  panel?: Panel;
  /** S8：生成式音景（各层增益读数）与运行期自动降级控制器。 */
  soundscape?: Soundscape;
  autoDegrade?: AutoDegrade;
  /** validateStructure() 的违规数（启动时算一次）。 */
  structureViolations?: number;
  /** S10：调试面板与 60 s 演示时间线。 */
  inspector?: Inspector | null;
  demo?: Demo;
  /** S9 时间曲线（纯函数）：0 点最低但 > 0；kelvin 在 3400~7800 之间。 */
  dayFactor?(t: number): number;
  kelvinAt?(t: number): number;
  variantAt?(tx: number, tz: number): Variant;
  chapterAt?(y: number, tileCount: number): Chapter;
  snapshot?(): FlightSnapshot;
  /** 摆相机：位置 + 注视点（S7 飞行接管后仅调试用）。 */
  lookAt?(px: number, py: number, pz: number, tx: number, ty: number, tz: number): void;
  /** 按固定步长推进若干秒（不渲染），返回飞行快照。 */
  simulate?(seconds: number, input?: Partial<FlightInput>): FlightSnapshot;
  setIdleEnabled?(enabled: boolean): void;
  /** 同步渲染一帧并返回自检报告（必须在同一任务内读 drawing buffer）。 */
  measure(): VerifyReport;
  /** 摆相机：位置 + 注视点（等价于 lookAt）。 */
  setCamera(px: number, py: number, pz: number, tx: number, ty: number, tz: number): void;
}

/** 只在 ?debug=1 下挂载；正式体验路径零 UI。 */
export function installDebugHandle(handle: DebugHandle, search: string): void {
  if (!new URLSearchParams(search).has('debug')) return;
  (window as unknown as { __RF?: DebugHandle }).__RF = handle;
}

// ───────────────────────── S10：调试面板 ─────────────────────────

export interface Inspector {
  /** 每帧调用：刷新读数一行。 */
  update(): void;
  /** 最近一次 F 键拾取结果（自动化读数）。 */
  readonly lastPick: PickResult | null;
  dispose(): void;
}

const STYLE_ID = 'rf-inspector-style';

/**
 * 调试模式（SPEC §6.4）：只在 `?debug=1` 下可达，正式体验路径零 UI。
 *
 * - `F`：按鼠标位置拾取 → 左上角显示 id / 世界坐标 / 所在 tile 与 variant；
 * - `G`：dump 当前 tile 的 ModuleSpec（JSON，console + window.__RF_DUMP）；
 * - `P`：dump 当前帧参数（seed / tile / t / L / T），截图对不上时按这五个数原样重放；
 * - `B`：结构盒线框（柱 / 池 / 连桥，只画相机周围 32 m）；
 * - `N`：NoClip —— 碰撞按作者要求暂缓，相机恒可穿行，此键只显示状态；
 * - 常驻一行照明读数 `t / day / K / L / T | programs`：拖滑块时当场证明没有重编译。
 */
export function installInspector(handle: DebugHandle, search: string): Inspector | null {
  if (!new URLSearchParams(search).has('debug')) return null;

  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = [
    '#rf-inspector {',
    '  position: fixed; top: 12px; left: 12px; z-index: 20;',
    '  font: 11px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;',
    '  color: #f4f4f6; background: rgba(0, 0, 0, 0.45); padding: 6px 9px;',
    '  white-space: pre; pointer-events: none; max-width: 70vw;',
    '}',
  ].join('\n');
  document.head.appendChild(style);

  const box = document.createElement('div');
  box.id = 'rf-inspector';
  document.body.appendChild(box);

  const ndc = new THREE.Vector2(0, 0);
  let lastPick: PickResult | null = null;
  let note = '';
  let boxes: THREE.LineSegments | null = null;
  let boxTile = '';

  const picker = createPicker(handle.engine.camera, handle.spec, () => handle.tileField.activeTiles);

  const dumpSpec = (): void => {
    const json = JSON.stringify(handle.spec, (_key, value) =>
      ArrayBuffer.isView(value) ? Array.from(value as Uint8Array) : value,
    );
    (window as unknown as { __RF_DUMP?: string }).__RF_DUMP = json;
    console.log('[dump ModuleSpec]', json);
    note = `dump ModuleSpec: ${(json.length / 1024).toFixed(0)} KB → console / window.__RF_DUMP`;
  };

  const dumpFrame = (): void => {
    const rig = handle.lightRig?.snapshot();
    const snap = handle.snapshot?.();
    const params = {
      seed: handle.spec.seed,
      tile: snap ? [snap.tileX, snap.tileZ] : null,
      t: rig?.t ?? null,
      L: rig?.L ?? null,
      T: rig ? (rig.torchOn ? rig.T : 0) : null,
      chapter: snap?.chapter ?? null,
      variant: snap?.variant ?? null,
      camera: handle.engine.camera.position.toArray().map((v) => Number(v.toFixed(3))),
      programs: handle.engine.renderer.info.programs?.length ?? 0,
    };
    console.log('[dump frame]', JSON.stringify(params));
    note = 'dump frame: ' + JSON.stringify(params);
  };

  const toggleBoxes = (): void => {
    if (boxes) {
      handle.engine.scene.remove(boxes);
      boxes.geometry.dispose();
      (boxes.material as THREE.Material).dispose();
      boxes = null;
      note = '结构盒线框：关';
      return;
    }
    const positions: number[] = [];
    const period = handle.spec.period;
    const cam = handle.engine.camera.position;
    const tx = Math.floor(cam.x / period);
    const tz = Math.floor(cam.z / period);
    const ox = tx * period;
    const oz = tz * period;
    const RANGE = 32;
    const push = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void => {
      const c = [
        [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1],
        [x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1],
      ];
      const e = [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7];
      for (let i = 0; i < e.length; i += 2) {
        const a = c[e[i]!]!;
        const b = c[e[i + 1]!]!;
        positions.push(a[0]!, a[1]!, a[2]!, b[0]!, b[1]!, b[2]!);
      }
    };
    for (const column of handle.spec.columns) {
      const x = column.x + ox;
      const z = column.z + oz;
      if (Math.hypot(x - cam.x, z - cam.z) > RANGE) continue;
      const h = column.size / 2;
      push(x - h, column.yBottom, z - h, x + h, column.yTop, z + h);
    }
    for (const pool of handle.spec.pools) {
      const b = pool.bounds;
      const cx = (b.x0 + b.x1) / 2 + ox;
      const cz = (b.z0 + b.z1) / 2 + oz;
      if (Math.hypot(cx - cam.x, cz - cam.z) > RANGE) continue;
      push(b.x0 + ox, pool.floorY, b.z0 + oz, b.x1 + ox, pool.rimY, b.z1 + oz);
    }
    for (const bridge of handle.spec.bridges) {
      const b = bridge.box;
      push(b.x0 + ox, b.y0, b.z0 + oz, b.x1 + ox, b.y1, b.z1 + oz);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const material = new THREE.LineBasicMaterial({ color: 0x2b2438 });
    boxes = new THREE.LineSegments(geometry, material);
    boxes.name = 'debug-structure-boxes';
    boxes.frustumCulled = false;
    handle.engine.scene.add(boxes);
    boxTile = `${tx},${tz}`;
    note = `结构盒线框：开（tile ${boxTile}，${positions.length / 6} 条边）`;
  };

  const onKey = (e: KeyboardEvent): void => {
    if (e.code === 'KeyF') {
      lastPick = picker.pick(ndc);
      note = lastPick
        ? `pick: ${lastPick.id} ${lastPick.name} @ (${lastPick.worldPosition.x.toFixed(2)}, ${lastPick.worldPosition.y.toFixed(2)}, ${lastPick.worldPosition.z.toFixed(2)}) tile ${lastPick.tile.tx},${lastPick.tile.tz} ${JSON.stringify(lastPick.detail)}`
        : 'pick: 无命中';
      console.log('[pick]', lastPick);
    } else if (e.code === 'KeyG') {
      dumpSpec();
    } else if (e.code === 'KeyP') {
      dumpFrame();
    } else if (e.code === 'KeyB') {
      toggleBoxes();
    } else if (e.code === 'KeyN') {
      note = 'NoClip：碰撞暂缓（S7 简化），相机恒可穿行';
    }
  };
  const camDir = new THREE.Vector3();
  const onMove = (e: MouseEvent): void => {
    ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('mousemove', onMove);

  return {
    get lastPick(): PickResult | null {
      return lastPick;
    },
    update(): void {
      const rig = handle.lightRig?.snapshot();
      const snap = handle.snapshot?.();
      const programs = handle.engine.renderer.info.programs?.length ?? 0;
      // S18：相机位置必须能读出来 —— 反馈问题时报"哪个 tile 的哪个位置"才定位得了。
      // 模块每 period 米重复一次，所以额外给出"模块内坐标"（0~128），
      // 这个坐标对每个重复的模块都是同一个位置。
      const cam = handle.engine.camera;
      cam.getWorldDirection(camDir);
      const period = handle.cfg.world.period;
      const wrap = (v: number): number => ((v % period) + period) % period;
      const yaw = (Math.atan2(-camDir.x, -camDir.z) * 180) / Math.PI;
      const pitch = (Math.asin(Math.min(1, Math.max(-1, camDir.y))) * 180) / Math.PI;
      const camLine =
        `cam=(${cam.position.x.toFixed(1)}, ${cam.position.y.toFixed(1)}, ${cam.position.z.toFixed(1)})` +
        ` 模块内=(${wrap(cam.position.x).toFixed(1)}, ${wrap(cam.position.z).toFixed(1)})` +
        ` yaw=${yaw.toFixed(0)}° pitch=${pitch.toFixed(0)}°`;
      const lines = [
        'F pick · G dump spec · P dump frame · B 结构盒线框 · N NoClip',
        rig
          ? `t=${rig.t.toFixed(1)} day=${rig.dayGain.toFixed(2)} K=${Math.round(rig.K)} L=${rig.lampGain.toFixed(2)} T=${rig.torchOn ? rig.torchCandela.toFixed(0) + 'cd' : 'off'} | programs=${programs}`
          : `programs=${programs}`,
        snap
          ? `seed=${handle.spec.seed} tile=(${snap.tileX},${snap.tileZ}) tiles=${snap.tileCount} ${snap.chapter} variant=[${snap.variant.active.join('+') || 'none'}]`
          : '',
        camLine,
        note,
      ];
      box.textContent = lines.filter(Boolean).join('\n');
    },
    dispose(): void {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousemove', onMove);
      box.remove();
      style.remove();
      if (boxes) {
        handle.engine.scene.remove(boxes);
        boxes.geometry.dispose();
        (boxes.material as THREE.Material).dispose();
      }
    },
  };
}

// ───────────────────────── S10：演示时间线 ─────────────────────────

export interface Demo {
  start(): void;
  stop(): void;
  /** 跳到某一时刻并摆好相机与面板值（定帧图用；不改变播放状态）。 */
  seek(seconds: number): void;
  readonly running: boolean;
  /** 已播放秒数。 */
  readonly seconds: number;
  readonly duration: number;
}

interface DemoKey {
  /** 时刻（s）。 */
  at: number;
  pos: [number, number, number];
  look: [number, number, number];
  /** 时间轴（h，不回绕：24 之后继续往上加，24 = 0 点）。 */
  hours: number;
  lamp: number;
  torch: number;
}

/** 60 s 演示：地面层 → 中层 → 顶层 → 俯冲回底池 → 0 点 + 手电 → 清晨。 */
const DEMO_KEYS: DemoKey[] = [
  { at: 0, pos: [20, 2, 96], look: [60, 4, 96], hours: 13, lamp: 0.85, torch: 0 },
  { at: 10, pos: [64, 1.7, 96], look: [64, 9, 64], hours: 13, lamp: 0.85, torch: 0 },
  { at: 20, pos: [64, 12, 96], look: [64, 12, 64], hours: 13, lamp: 0.85, torch: 0 },
  { at: 30, pos: [64, 28, 100], look: [64, 26, 64], hours: 19, lamp: 0.6, torch: 0 },
  { at: 40, pos: [64, 6, 84], look: [64, -0.1, 66], hours: 22, lamp: 0.3, torch: 0 },
  { at: 47, pos: [64, 1.7, 96], look: [64, 0.2, 70], hours: 24, lamp: 0, torch: 0.6 },
  { at: 54, pos: [64, 1.7, 96], look: [64, 0.2, 70], hours: 24, lamp: 0, torch: 0.6 },
  { at: 60, pos: [64, 1.7, 96], look: [64, 9, 64], hours: 30, lamp: 0.85, torch: 0 },
];

const DEMO_DURATION = 60;

/** 演示时间线：只在调试句柄上可用；每帧摆相机 + 写面板值（面板仍是唯一真源）。 */
export function createDemo(handle: DebugHandle): Demo {
  let running = false;
  let seconds = 0;
  let last = 0;
  let raf = 0;

  const apply = (t: number): void => {
    let i = 0;
    while (i < DEMO_KEYS.length - 2 && t > DEMO_KEYS[i + 1]!.at) i++;
    const a = DEMO_KEYS[i]!;
    const b = DEMO_KEYS[i + 1]!;
    const u = Math.min(1, Math.max(0, (t - a.at) / Math.max(1e-3, b.at - a.at)));
    const s = u * u * (3 - 2 * u);
    const mix = (x: number, y: number): number => x + (y - x) * s;
    handle.lookAt?.(
      mix(a.pos[0], b.pos[0]),
      mix(a.pos[1], b.pos[1]),
      mix(a.pos[2], b.pos[2]),
      mix(a.look[0], b.look[0]),
      mix(a.look[1], b.look[1]),
      mix(a.look[2], b.look[2]),
    );
    handle.panel?.setValues({
      time: mix(a.hours, b.hours) % 24,
      lamp: mix(a.lamp, b.lamp),
      torchOn: mix(a.torch, b.torch) > 0.01,
      torchGain: Math.max(0.01, mix(a.torch, b.torch)),
    });
  };

  const tick = (now: number): void => {
    if (!running) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    seconds += dt;
    if (seconds >= DEMO_DURATION) {
      apply(DEMO_DURATION);
      running = false;
      return;
    }
    apply(seconds);
    raf = requestAnimationFrame(tick);
  };

  return {
    get running(): boolean {
      return running;
    },
    get seconds(): number {
      return seconds;
    },
    duration: DEMO_DURATION,
    seek(at: number): void {
      seconds = Math.min(DEMO_DURATION, Math.max(0, at));
      apply(seconds);
    },
    start(): void {
      if (running) return;
      running = true;
      seconds = 0;
      last = performance.now();
      apply(0);
      raf = requestAnimationFrame(tick);
    },
    stop(): void {
      running = false;
      cancelAnimationFrame(raf);
    },
  };
}
