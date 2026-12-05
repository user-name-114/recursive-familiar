import type { DreamConfig } from '../core/dreamConfig';

export interface FlightState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  /** 当前推进速度（m/s），0.25 s ramp。 */
  speed: number;
  /** 平滑后的转向角速度（°/s）：视角转动带 120 ms 惯性，不做硬切。 */
  yawRate: number;
  pitchRate: number;
}

export interface FlightInput {
  /** −1..1：← →（+1 = 左转）。 */
  yaw: number;
  /** −1..1：↑ ↓（+1 = 抬头）。 */
  pitch: number;
  /** 鼠标左键按住。 */
  thrust: boolean;
  /** Shift。 */
  boost: boolean;
  /** 推进速度倍率（idle 展示模式用 0.45）。缺省 1。 */
  speedScale?: number;
  /** 鼠标拖拽带来的视角增量（弧度），在本步直接加到 yaw / pitch 上。 */
  dragYaw?: number;
  dragPitch?: number;
}

const DEG = Math.PI / 180;

/**
 * 视线方向单位向量。yaw = 0 时朝 −Z（与 three.js 相机一致），yaw 增大 = 左转。
 */
export function forwardOf(yaw: number, pitch: number): [number, number, number] {
  const cp = Math.cos(pitch);
  return [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
}

/** 由"位置 + 注视点"反推 yaw / pitch（调试句柄与自动化脚本用）。 */
export function aimAt(
  px: number, py: number, pz: number,
  tx: number, ty: number, tz: number,
): { yaw: number; pitch: number } {
  const dx = tx - px;
  const dy = ty - py;
  const dz = tz - pz;
  const len = Math.hypot(dx, dy, dz) || 1;
  return {
    yaw: Math.atan2(-dx, -dz),
    pitch: Math.asin(Math.max(-1, Math.min(1, dy / len))),
  };
}

/** 纯函数状态机：无人机视角，无重力、无翻滚，pitch 钳制 ±85°。 */
export function stepFlight(
  state: FlightState,
  input: FlightInput,
  dt: number,
  cfg: DreamConfig,
): FlightState {
  const f = cfg.flight;
  // 转向：角速度向目标值指数平滑（时间常数 turnSmoothMs）
  const turn = 1 - Math.exp(-dt / (f.turnSmoothMs / 1000));
  const yawRate = state.yawRate + (input.yaw * f.yawRateDeg - state.yawRate) * turn;
  const pitchRate = state.pitchRate + (input.pitch * f.pitchRateDeg - state.pitchRate) * turn;

  let yaw = state.yaw + yawRate * DEG * dt + (input.dragYaw ?? 0);
  let pitch = state.pitch + pitchRate * DEG * dt + (input.dragPitch ?? 0);
  const clamp = f.pitchClampDeg * DEG;
  pitch = Math.max(-clamp, Math.min(clamp, pitch));
  yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));

  // 推进：速度向目标值指数平滑（时间常数 accelRamp），不用瞬时速度
  const scale = input.speedScale ?? 1;
  const target = input.thrust ? (input.boost ? f.boostSpeed : f.cruiseSpeed) * scale : 0;
  const speed = state.speed + (target - state.speed) * (1 - Math.exp(-dt / f.accelRamp));

  const [fx, fy, fz] = forwardOf(yaw, pitch);
  return {
    x: state.x + fx * speed * dt,
    y: state.y + fy * speed * dt,
    z: state.z + fz * speed * dt,
    yaw,
    pitch,
    speed,
    yawRate,
    pitchRate,
  };
}
