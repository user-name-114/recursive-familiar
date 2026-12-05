import type { DreamConfig } from '../core/dreamConfig';

export interface FlightState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  /** 当前推进速度（m/s），0.25 s ramp。 */
  speed: number;
}

export interface FlightInput {
  /** −1..1：← → */
  yaw: number;
  /** −1..1：↑ ↓ */
  pitch: number;
  /** 鼠标左键按住 */
  thrust: boolean;
  /** Shift */
  boost: boolean;
}

/** 纯函数状态机：无人机视角，无重力、无翻滚，pitch 钳制 ±85°。 */
export function stepFlight(
  _state: FlightState,
  _input: FlightInput,
  _dt: number,
  _cfg: DreamConfig,
): FlightState {
  throw new Error('stepFlight 未实现：S7');
}
