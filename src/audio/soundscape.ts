import type { DreamConfig } from '../core/dreamConfig';
import type { Chapter } from '../control/chapters';

/**
 * soundscape.ts —— 生成式音景（SPEC §3.4）：Web Audio 现场合成，不引入任何音频文件、
 * 不请求任何外部资源。所有"随机"（噪声 buffer、脉冲响应、触发间隔、方位）都来自固定常数种子的
 * mulberry32，因此同一串帧参数得到同一串声音。
 *
 * 层与 SPEC §3.4 的对应：
 *   hum   荧光灯嗡鸣：基频 hum.fundamental + hum.harmonics 次谐波（逐级略小），每条谐波两路
 *         振荡器相差 hum.detuneCents（拍频）。增益 = 章节权重 × lampGain^hum.lampExp；
 *         灯归零后嗡鸣消失，只留 hum.residual 的窄带高频电流残音（独立小层）。
 *   air   空气：确定性噪声 → 低通（air.cutoff，被 air.lfoHz 的极慢 LFO 调制）。
 *         增益 = 章节权重 × 高度轴（越高越空旷）。
 *   vent  通风：dayGain < vent.threshold 时按 smoothstep 淡入（越暗越响），截止 vent.cutoff，
 *         LFO 比 air 更慢。增益 = 时间轴。
 *   water 水面拍击：带通噪声（water.bandHz）+ 两路慢速幅度调制，模拟水拍池壁。
 *         增益 = 章节权重 × 距离轴 1 / (1 + (d / water.refDistance)²)；
 *         每 water.slapEvery 秒区间内的一个确定性时刻补一次快速衰减的带通噪声 burst。
 *   echo  稀疏远距金属回响：不谐和衰减正弦 + 短促带通噪声 → 卷积混响（脉冲响应 = 确定性噪声 ×
 *         echo.decay 指数包络）+ 反馈延迟 → StereoPanner（按 yaw 给方位）。增益 = 章节权重。
 *   shift 跨 tile 换档：tileCount 变化时一次极轻的低频下滑音 + 滤波咔哒（shift.gain）。
 *
 * 合成规则（SPEC §1.1 / §3.4）：每层增益都是"章节权重 × 灯光轴 × 时间轴 × 距离"的乘积
 * （product(...)），没有任何一层用后赋值覆盖前一个系数；master 单独走 master gain + 限幅器。
 *
 * levels 是各层**归一化**的目标调制值（0..1，不含各层基础增益 air.gain / water.gain 等），
 * 由 update() 的参数直接算出，不读 AudioParam 瞬时值，headless 下也能读数。
 */

export interface SoundscapeParams {
  /** 时间轴 dayGain，0.02（0 点）~ 1（正午）。 */
  dayGain: number;
  /** 灯光轴：0 = 灯全关，1 = 全亮。嗡鸣层跟随它。 */
  lampGain: number;
  /** 相机到最近水面的距离（m），0 = 贴水。 */
  waterDistance: number;
  /** 相机高度（m）。 */
  height: number;
  /** 当前章节。 */
  chapter: Chapter;
  /** 已穿越的 tile 数：变化时触发一次极轻的"换档"。 */
  tileCount: number;
  /** 相机水平朝向（弧度，yaw），用于给回响做方位感。 */
  yaw: number;
}

export interface Soundscape {
  /** 首次用户手势后调用；必须幂等（重复调用不重建图）。 */
  start(): void;
  /** 每帧调用，必须便宜（只写 AudioParam 目标值，不建新节点）。 */
  update(params: SoundscapeParams): void;
  /** 是否已真正出声（AudioContext 处于 running）。 */
  readonly running: boolean;
  /** 当前各层的目标增益（0..1 归一化后的实际值），供自动化验收读数。 */
  readonly levels: { hum: number; air: number; vent: number; water: number; echo: number };
  dispose(): void;
}

/** 固定种子：噪声 buffer / 脉冲响应 / 拍击 / 回响各一条独立流，互不干扰。 */
const SEED_NOISE = 0x5f3759df;
const SEED_IR = 0xc2b2ae35;
const SEED_SLAP = 0x1b873593;
const SEED_ECHO = 0x85ebca6b;

const NOISE_SECONDS = 5;
/** 三个常驻噪声源在 buffer 里的确定性起点（错开，避免各层噪声相关）。 */
const NOISE_OFFSET_AIR = 0;
const NOISE_OFFSET_VENT = 1.37;
const NOISE_OFFSET_WATER = 3.11;
const NOISE_OFFSET_RESIDUAL = 2.71;

const HUM_BASE_GAIN = 0.06;
const HUM_HARMONIC_WEIGHT = 0.6;
const HUM_DETUNE_WEIGHT = 0.35;
const RESIDUAL_HZ = 6400;
const RESIDUAL_Q = 14;

const AIR_LFO_DEPTH = 0.3;
const AIR_HEIGHT_FLOOR = 0.85;
const AIR_HEIGHT_REF = 30;
const VENT_LFO_RATIO = 0.35;
const VENT_LFO_DEPTH = 0.25;

const WATER_BAND_Q = 1.1;
const WATER_AM_BASE = 0.55;
const WATER_AM_HZ_A = 0.13;
const WATER_AM_HZ_B = 0.19;
const WATER_AM_DEPTH_A = 0.3;
const WATER_AM_DEPTH_B = 0.15;
const SLAP_PEAK = 0.9;
const SLAP_ATTACK = 0.012;
const SLAP_TAU = 0.09;
const SLAP_LIFE = 0.7;

const ECHO_DELAY_SECONDS = 0.37;
const ECHO_FEEDBACK = 0.42;
const ECHO_FEEDBACK_CUTOFF = 1800;
const ECHO_WET = 0.9;
const ECHO_WET_DELAY = 0.5;
const ECHO_PAN_WIDTH = 0.85;
const ECHO_BASE_HZ = [260, 420] as const;
const ECHO_RATIOS = [1, 2.76, 5.4, 8.93] as const;
const ECHO_PARTIAL_GAINS = [1, 0.6, 0.35, 0.2] as const;
const ECHO_PARTIAL_TAUS = [1, 0.6, 0.35, 0.2] as const;
const ECHO_HIT_PEAK = 0.5;
const ECHO_HIT_TAU = 0.03;
const ECHO_HIT_LIFE = 0.3;

const SHIFT_START_HZ = 150;
const SHIFT_END_HZ = 72;
const SHIFT_GLIDE = 0.22;
const SHIFT_LIFE = 0.6;
const SHIFT_CLICK_HZ = 1800;
const SHIFT_CLICK_PEAK = 0.6;

const MAX_FRAME_DT = 0.25;
const SMOOTH_TAU = 0.25;
const PAN_TAU = 0.3;

type Rng = () => number;

/** mulberry32：32 位状态的确定性 PRNG，固定种子 → 固定序列。 */
function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep01(v: number): number {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
}

/** 增益一律相乘叠加：任何一个系数都不覆盖别的系数。 */
function product(...factors: number[]): number {
  let out = 1;
  for (const f of factors) out *= f;
  return out;
}

/** 区间 [lo, hi] 内的确定性取值（来自固定种子流）。 */
function pickInRange(rng: Rng, range: readonly number[]): number {
  const lo = range[0]!;
  const hi = range[1]!;
  return lo + (hi - lo) * rng();
}

/** 目标值没变就不写 AudioParam，省掉每帧的调度开销。 */
function smoothTo(param: AudioParam, cache: { value: number }, target: number, now: number, tau: number): void {
  if (Math.abs(target - cache.value) < 1e-5) return;
  cache.value = target;
  param.setTargetAtTime(target, now, tau);
}

function disconnectAll(nodes: readonly AudioNode[]): void {
  for (const node of nodes) {
    try {
      node.disconnect();
    } catch {
      // 已经断开 / 上下文已关闭：清理路径不需要再报错。
    }
  }
}

type AudioContextConstructor = new (options?: AudioContextOptions) => AudioContext;

function resolveAudioContextConstructor(): AudioContextConstructor | null {
  if (typeof window === 'undefined') return null;
  const scope = window as unknown as {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

/** Web Audio 不可用时的降级：全部 no-op，running 恒为 false，levels 全 0。 */
function createSilentSoundscape(): Soundscape {
  const levels = { hum: 0, air: 0, vent: 0, water: 0, echo: 0 };
  return {
    start(): void {},
    update(_params: SoundscapeParams): void {},
    get running(): boolean {
      return false;
    },
    get levels() {
      return levels;
    },
    dispose(): void {},
  };
}

export function createSoundscape(cfg: DreamConfig): Soundscape {
  const Ctor = resolveAudioContextConstructor();
  if (!Ctor) return createSilentSoundscape();

  let ctx: AudioContext;
  try {
    try {
      ctx = new Ctor({ latencyHint: 'interactive' });
    } catch {
      ctx = new Ctor();
    }
  } catch {
    return createSilentSoundscape();
  }

  try {
    return buildSoundscape(ctx, cfg);
  } catch {
    try {
      void ctx.close().catch(() => {});
    } catch {
      // 关闭失败也不影响调用方：返回静音降级对象即可。
    }
    return createSilentSoundscape();
  }
}

function buildSoundscape(ctx: AudioContext, cfg: DreamConfig): Soundscape {
  const s = cfg.soundscape;
  const t0 = ctx.currentTime;

  /** 常驻节点：dispose 时统一停掉 / 断开。 */
  const persistentSources: AudioScheduledSourceNode[] = [];
  const persistentNodes: AudioNode[] = [];
  const keep = <T extends AudioNode>(node: T): T => {
    persistentNodes.push(node);
    return node;
  };
  const run = <T extends AudioScheduledSourceNode>(node: T): T => {
    persistentSources.push(node);
    return node;
  };

  // ── master：soundscape.master → 限幅器 → 输出 ────────────────────────────────
  const master = keep(ctx.createGain());
  master.gain.value = s.master;
  const limiter = keep(ctx.createDynamicsCompressor());
  limiter.threshold.value = -12;
  limiter.knee.value = 6;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.004;
  limiter.release.value = 0.25;
  master.connect(limiter);
  limiter.connect(ctx.destination);

  // ── 确定性噪声 buffer（所有噪声层共用，各自错开起点）────────────────────────
  const noiseRng = mulberry32(SEED_NOISE);
  const noiseLength = Math.max(1, Math.floor(ctx.sampleRate * NOISE_SECONDS));
  const noiseBuffer = ctx.createBuffer(1, noiseLength, ctx.sampleRate);
  const noiseData = noiseBuffer.getChannelData(0);
  for (let i = 0; i < noiseLength; i++) noiseData[i] = noiseRng() * 2 - 1;

  const loopNoise = (offset: number): AudioBufferSourceNode => {
    const src = run(ctx.createBufferSource());
    src.buffer = noiseBuffer;
    src.loop = true;
    src.start(t0, offset % NOISE_SECONDS);
    return src;
  };

  const lfo = (hz: number, depth: number, param: AudioParam): void => {
    const osc = run(ctx.createOscillator());
    osc.type = 'sine';
    osc.frequency.value = hz;
    const amount = keep(ctx.createGain());
    amount.gain.value = depth;
    osc.connect(amount);
    amount.connect(param);
    osc.start(t0);
  };

  // ── hum：基频 + 谐波，每条两路失谐振荡器 ──────────────────────────────────
  const humBus = keep(ctx.createGain());
  humBus.gain.value = 0;
  humBus.connect(master);

  const partials: number[] = [1, ...s.hum.harmonics];
  for (let i = 0; i < partials.length; i++) {
    const freq = s.hum.fundamental * partials[i]!;
    const weight = i === 0 ? 1 : HUM_HARMONIC_WEIGHT / i;
    for (let k = 0; k < 2; k++) {
      const osc = run(ctx.createOscillator());
      osc.type = 'sine';
      osc.frequency.value = freq;
      if (k === 1) osc.detune.value = s.hum.detuneCents;
      const g = keep(ctx.createGain());
      g.gain.value = weight * (k === 0 ? 0.5 : HUM_DETUNE_WEIGHT);
      osc.connect(g);
      g.connect(humBus);
      osc.start(t0);
    }
  }

  // 灯归零后剩下的电流残音：一条很窄的高频噪声带，恒定极轻。
  const residualFilter = keep(ctx.createBiquadFilter());
  residualFilter.type = 'bandpass';
  residualFilter.frequency.value = RESIDUAL_HZ;
  residualFilter.Q.value = RESIDUAL_Q;
  const residualGain = keep(ctx.createGain());
  residualGain.gain.value = s.hum.residual;
  loopNoise(NOISE_OFFSET_RESIDUAL).connect(residualFilter);
  residualFilter.connect(residualGain);
  residualGain.connect(master);

  // ── air：低通噪声，截止被极慢 LFO 调制 ───────────────────────────────────
  const airFilter = keep(ctx.createBiquadFilter());
  airFilter.type = 'lowpass';
  airFilter.frequency.value = s.air.cutoff;
  airFilter.Q.value = 0.6;
  lfo(s.air.lfoHz, s.air.cutoff * AIR_LFO_DEPTH, airFilter.frequency);
  const airBus = keep(ctx.createGain());
  airBus.gain.value = 0;
  loopNoise(NOISE_OFFSET_AIR).connect(airFilter);
  airFilter.connect(airBus);
  airBus.connect(master);

  // ── vent：更闷更慢，dayGain 低于阈值才淡入 ───────────────────────────────
  const ventFilter = keep(ctx.createBiquadFilter());
  ventFilter.type = 'lowpass';
  ventFilter.frequency.value = s.vent.cutoff;
  ventFilter.Q.value = 0.5;
  lfo(s.air.lfoHz * VENT_LFO_RATIO, s.vent.cutoff * VENT_LFO_DEPTH, ventFilter.frequency);
  const ventBus = keep(ctx.createGain());
  ventBus.gain.value = 0;
  loopNoise(NOISE_OFFSET_VENT).connect(ventFilter);
  ventFilter.connect(ventBus);
  ventBus.connect(master);

  // ── water：带通噪声 + 慢速幅度调制 ───────────────────────────────────────
  const waterFilter = keep(ctx.createBiquadFilter());
  waterFilter.type = 'bandpass';
  waterFilter.frequency.value = s.water.bandHz;
  waterFilter.Q.value = WATER_BAND_Q;
  const waterAm = keep(ctx.createGain());
  waterAm.gain.value = WATER_AM_BASE;
  lfo(WATER_AM_HZ_A, WATER_AM_DEPTH_A, waterAm.gain);
  lfo(WATER_AM_HZ_B, WATER_AM_DEPTH_B, waterAm.gain);
  const waterBus = keep(ctx.createGain());
  waterBus.gain.value = 0;
  loopNoise(NOISE_OFFSET_WATER).connect(waterFilter);
  waterFilter.connect(waterAm);
  waterAm.connect(waterBus);
  waterBus.connect(master);

  // ── echo：卷积混响（确定性脉冲响应）+ 反馈延迟 → 方位 ─────────────────────
  const irRng = mulberry32(SEED_IR);
  const irLength = Math.max(1, Math.floor(ctx.sampleRate * s.echo.decay));
  const irBuffer = ctx.createBuffer(2, irLength, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = irBuffer.getChannelData(ch);
    for (let i = 0; i < irLength; i++) {
      data[i] = (irRng() * 2 - 1) * Math.exp((-6.9 * i) / irLength);
    }
  }

  const echoBus = keep(ctx.createGain());
  echoBus.gain.value = 0;
  echoBus.connect(master);

  const echoIn = keep(ctx.createGain());
  const convolver = keep(ctx.createConvolver());
  convolver.buffer = irBuffer;
  const wet = keep(ctx.createGain());
  wet.gain.value = ECHO_WET;
  const delay = keep(ctx.createDelay(1));
  delay.delayTime.value = ECHO_DELAY_SECONDS;
  const fbFilter = keep(ctx.createBiquadFilter());
  fbFilter.type = 'lowpass';
  fbFilter.frequency.value = ECHO_FEEDBACK_CUTOFF;
  const fbGain = keep(ctx.createGain());
  fbGain.gain.value = ECHO_FEEDBACK;
  const wetDelay = keep(ctx.createGain());
  wetDelay.gain.value = ECHO_WET_DELAY;

  echoIn.connect(convolver);
  convolver.connect(wet);
  echoIn.connect(delay);
  delay.connect(fbFilter);
  fbFilter.connect(fbGain);
  fbGain.connect(delay); // 反馈环（环内含 DelayNode）
  fbFilter.connect(wetDelay);

  const panner = typeof ctx.createStereoPanner === 'function' ? keep(ctx.createStereoPanner()) : null;
  if (panner) {
    wet.connect(panner);
    wetDelay.connect(panner);
    panner.connect(echoBus);
  } else {
    wet.connect(echoBus);
    wetDelay.connect(echoBus);
  }

  // ── 一次性触发器：到点才建短命节点，播完即 disconnect ───────────────────
  const slapRng = mulberry32(SEED_SLAP);
  const echoRng = mulberry32(SEED_ECHO);

  const triggerSlap = (when: number): void => {
    const temp: AudioNode[] = [];
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = s.water.bandHz * (0.8 + 0.6 * slapRng());
    filter.Q.value = 2.5;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, when);
    env.gain.linearRampToValueAtTime(SLAP_PEAK, when + SLAP_ATTACK);
    env.gain.setTargetAtTime(0, when + SLAP_ATTACK, SLAP_TAU);
    src.connect(filter);
    filter.connect(env);
    env.connect(waterBus);
    temp.push(src, filter, env);
    src.onended = () => disconnectAll(temp);
    src.start(when, slapRng() * (NOISE_SECONDS - 1));
    src.stop(when + SLAP_LIFE);
  };

  const triggerEcho = (when: number): void => {
    const temp: AudioNode[] = [];
    const strike = ctx.createGain();
    strike.connect(echoIn);
    temp.push(strike);

    const base = pickInRange(echoRng, ECHO_BASE_HZ);
    const decayScale = 0.8 + 0.6 * echoRng();
    echoAzimuth = (echoRng() * 2 - 1) * Math.PI;

    for (let i = 0; i < ECHO_RATIOS.length; i++) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = base * ECHO_RATIOS[i]!;
      const env = ctx.createGain();
      const tau = ECHO_PARTIAL_TAUS[i]! * decayScale;
      env.gain.setValueAtTime(0, when);
      env.gain.linearRampToValueAtTime(ECHO_PARTIAL_GAINS[i]!, when + 0.004);
      env.gain.setTargetAtTime(0, when + 0.004, tau);
      osc.connect(env);
      env.connect(strike);
      temp.push(osc, env);
      if (i === 0) osc.onended = () => disconnectAll(temp);
      osc.start(when);
      osc.stop(when + tau * 7 + 0.05);
    }

    const hit = ctx.createBufferSource();
    hit.buffer = noiseBuffer;
    const hitFilter = ctx.createBiquadFilter();
    hitFilter.type = 'bandpass';
    hitFilter.frequency.value = base * 3.1;
    hitFilter.Q.value = 3;
    const hitEnv = ctx.createGain();
    hitEnv.gain.setValueAtTime(0, when);
    hitEnv.gain.linearRampToValueAtTime(ECHO_HIT_PEAK, when + 0.002);
    hitEnv.gain.setTargetAtTime(0, when + 0.002, ECHO_HIT_TAU);
    hit.connect(hitFilter);
    hitFilter.connect(hitEnv);
    hitEnv.connect(strike);
    temp.push(hit, hitFilter, hitEnv);
    hit.start(when, echoRng() * (NOISE_SECONDS - 1));
    hit.stop(when + ECHO_HIT_LIFE);
  };

  const triggerShift = (when: number): void => {
    const temp: AudioNode[] = [];
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(SHIFT_START_HZ, when);
    osc.frequency.exponentialRampToValueAtTime(SHIFT_END_HZ, when + SHIFT_GLIDE);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, when);
    env.gain.linearRampToValueAtTime(s.shift.gain, when + 0.01);
    env.gain.setTargetAtTime(0, when + 0.01, 0.09);
    osc.connect(env);
    env.connect(master);
    temp.push(osc, env);
    osc.onended = () => disconnectAll(temp);
    osc.start(when);
    osc.stop(when + SHIFT_LIFE);

    const click = ctx.createBufferSource();
    click.buffer = noiseBuffer;
    const clickFilter = ctx.createBiquadFilter();
    clickFilter.type = 'bandpass';
    clickFilter.frequency.value = SHIFT_CLICK_HZ;
    clickFilter.Q.value = 4;
    const clickEnv = ctx.createGain();
    clickEnv.gain.setValueAtTime(0, when);
    clickEnv.gain.linearRampToValueAtTime(s.shift.gain * SHIFT_CLICK_PEAK, when + 0.003);
    clickEnv.gain.setTargetAtTime(0, when + 0.003, 0.02);
    click.connect(clickFilter);
    clickFilter.connect(clickEnv);
    clickEnv.connect(master);
    temp.push(click, clickFilter, clickEnv); // 滑音 osc 最后结束，统一在它的 onended 里断开
    click.start(when, 0.5);
    click.stop(when + 0.2);
  };

  // ── 每帧状态 ────────────────────────────────────────────────────────────
  const levels = { hum: 0, air: 0, vent: 0, water: 0, echo: 0 };
  const humCache = { value: Number.NaN };
  const airCache = { value: Number.NaN };
  const ventCache = { value: Number.NaN };
  const waterCache = { value: Number.NaN };
  const echoCache = { value: Number.NaN };
  const panCache = { value: Number.NaN };

  let disposed = false;
  let lastClock = t0;
  let elapsed = 0;
  let echoAzimuth = 0;
  let nextSlapAt = pickInRange(slapRng, s.water.slapEvery);
  let nextEchoAt = pickInRange(echoRng, s.echo.every);
  let lastTileCount: number | null = null;

  return {
    start(): void {
      if (disposed) return;
      // 幂等：图只在 createSoundscape 里建一次，这里只负责把被自动播放策略挂起的上下文唤醒。
      if (ctx.state !== 'running') {
        void ctx.resume().catch(() => {
          // 仍被策略拒绝：等下一次用户手势再调 start()。
        });
      }
    },

    update(params: SoundscapeParams): void {
      if (disposed) return;
      const now = ctx.currentTime;
      const isRunning = ctx.state === 'running';
      const dt = isRunning ? Math.min(Math.max(now - lastClock, 0), MAX_FRAME_DT) : 0;
      lastClock = now;
      elapsed += dt;

      const chapter = s.chapters[params.chapter];

      // 各轴系数（都在 0..1），随后相乘叠加。
      const lampAxis = Math.pow(clamp01(params.lampGain), s.hum.lampExp);
      const dayAxis = smoothstep01((s.vent.threshold - params.dayGain) / s.vent.threshold);
      const ratio = params.waterDistance / s.water.refDistance;
      const distanceAxis = clamp01(1 / (1 + ratio * ratio));
      const heightAxis = AIR_HEIGHT_FLOOR + (1 - AIR_HEIGHT_FLOOR) * clamp01(params.height / AIR_HEIGHT_REF);

      const humTarget = clamp01(product(chapter.hum, lampAxis));
      const airTarget = clamp01(product(chapter.air, heightAxis));
      const ventTarget = clamp01(product(dayAxis));
      const waterTarget = clamp01(product(chapter.water, distanceAxis));
      const echoTarget = clamp01(product(chapter.echo));

      levels.hum = humTarget;
      levels.air = airTarget;
      levels.vent = ventTarget;
      levels.water = waterTarget;
      levels.echo = echoTarget;

      smoothTo(humBus.gain, humCache, HUM_BASE_GAIN * humTarget, now, SMOOTH_TAU);
      smoothTo(airBus.gain, airCache, s.air.gain * airTarget, now, SMOOTH_TAU);
      smoothTo(ventBus.gain, ventCache, s.vent.gain * ventTarget, now, SMOOTH_TAU);
      smoothTo(waterBus.gain, waterCache, s.water.gain * waterTarget, now, SMOOTH_TAU);
      smoothTo(echoBus.gain, echoCache, s.echo.gain * echoTarget, now, SMOOTH_TAU);
      if (panner) {
        const pan = Math.sin(echoAzimuth - params.yaw) * ECHO_PAN_WIDTH;
        smoothTo(panner.pan, panCache, pan, now, PAN_TAU);
      }

      // 触发时刻 = 累计时间 + PRNG 决定的间隔（不逐帧掷骰子）。
      if (elapsed >= nextSlapAt) {
        triggerSlap(now);
        nextSlapAt = elapsed + pickInRange(slapRng, s.water.slapEvery);
      }
      if (elapsed >= nextEchoAt) {
        triggerEcho(now);
        nextEchoAt = elapsed + pickInRange(echoRng, s.echo.every);
      }
      if (lastTileCount !== null && params.tileCount !== lastTileCount) triggerShift(now);
      lastTileCount = params.tileCount;
    },

    get running(): boolean {
      return !disposed && ctx.state === 'running';
    },

    get levels() {
      return levels;
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const src of persistentSources) {
        try {
          src.stop();
        } catch {
          // 未 start 或已停：忽略。
        }
      }
      disconnectAll(persistentSources);
      disconnectAll(persistentNodes);
      try {
        void ctx.close().catch(() => {});
      } catch {
        // 上下文已关闭：忽略。
      }
    },
  };
}
