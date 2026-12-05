import type { DreamConfig } from '../core/dreamConfig';

/**
 * panel.ts —— SPEC §3.5 照明控制面板（DOM，只做输入与显示）。
 *
 * 与 SPEC 的对应关系：
 * - §3.5 控件表：4 个控件（时间 range / 顶灯亮度 range / 手电筒 checkbox / 手电亮度 range），
 *   范围与默认值全部取自 `dreamConfig.lighting`，本文件不写死任何审美数值。
 * - §3.5 规则 1：DOM `<input>`，不进 canvas，不引入 UI 库；细白线 + 半透明黑底、
 *   无彩色 / 无图标 / 无 emoji、系统字体栈、小字号、fixed 在左下角。
 * - §3.5 规则 2：`Tab` 展开 / 收起（`keydown` 里 `preventDefault()`，焦点不跑到浏览器 UI），
 *   默认收起；鼠标进入左下角 220×160 px 区域时完全显现。
 * - §3.5 规则 2 / §1.7-7：5 s 无操作淡到 `opacity: 0.25`，任何 pointer / key 交互重新计时。
 * - §3.5 规则 3：**控件值是唯一真源** —— `values` 是 getter，每次读取都从控件解析并夹取；
 *   `lightRig` 只读它、不回写；`setValues` 只写控件（自动化 / 截图复现任意一帧）。
 * - §3.5 规则 4（§6.6 的坑）：**焦点陷阱** —— 滑块 `change` / `pointerup` / `keyup` 之后必须 `blur()`，
 *   否则方向键会被 `<input>` 抢走；checkbox 同理。
 * - §3.5 规则 5：调试模式下多一行等宽小字读数（`t=… L=… T=…`），由 `setReadout` 写入。
 * - §3.3 / §1.7-7：首屏一行极淡操作提示 `createHint`，3 s 后淡出并从 DOM 移除。
 *
 * 不做的事：不在 window 上监听方向键（main.ts 自己监听并 preventDefault）；
 * 不改任何 uniform / 光源（照明交互只改 uniform，见 AGENT.md §1-12）。
 */

export interface PanelValues {
  /** 0~24 h */
  time: number;
  /** 0~1 */
  lamp: number;
  torchOn: boolean;
  /** 0~1 */
  torchGain: number;
}

export interface PanelOptions {
  /** 调试模式：显示一行 `t=… L=… T=…` 小字读数（SPEC §3.5）。默认 false。 */
  debug?: boolean;
  /** 挂载容器，默认 document.body。 */
  container?: HTMLElement;
}

export interface Panel {
  /** 控件值是唯一真源：每帧由 main.ts 读取，lightRig 只读它、不回写。 */
  readonly values: PanelValues;
  /** 调试读数一行（debug 为 false 时是空实现）。 */
  setReadout(text: string): void;
  /** 自动化 / 截图用：把值写回控件（控件仍然是唯一真源）。 */
  setValues(partial: Partial<PanelValues>): void;
  /** 展开 / 收起。 */
  toggle(): void;
  dispose(): void;
}

/** 无操作多久后淡到 opacity 0.25（SPEC §3.5）。 */
const IDLE_MS = 5000;
/** 鼠标离左下角多近算「靠近」（px）：与面板自身尺寸同量级。 */
const NEAR_WIDTH = 220;
const NEAR_HEIGHT = 160;
/** 首屏提示的初始不透明度与淡出时长（SPEC §3.3）。 */
const HINT_OPACITY = 0.35;
const HINT_FADE_MS = 1200;

const FONT_STACK =
  'system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
const MONO_STACK = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

/** 注入的 `<style>` 需要唯一 id：计数器是确定性的（AGENT.md 禁止 Math.random）。 */
let styleSeq = 0;

function injectStyle(doc: Document, id: string, css: string): HTMLStyleElement {
  const el = doc.createElement('style');
  el.id = id;
  el.textContent = css;
  (doc.head ?? doc.documentElement).appendChild(el);
  return el;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** 控件值解析：range 用 parseFloat，非法值回落到配置默认值。 */
function readNumber(el: HTMLInputElement, fallback: number): number {
  const n = parseFloat(el.value);
  return Number.isFinite(n) ? n : fallback;
}

const PANEL_CSS = [
  '.rf-panel {',
  '  position: fixed;',
  '  left: 16px;',
  '  bottom: 16px;',
  '  z-index: 20;',
  '  box-sizing: border-box;',
  '  padding: 9px 12px 10px;',
  '  background: rgba(0, 0, 0, 0.42);',
  '  border: 1px solid rgba(255, 255, 255, 0.26);',
  '  color: rgba(255, 255, 255, 0.6);',
  '  font-family: ' + FONT_STACK + ';',
  '  font-size: 11px;',
  '  line-height: 1.4;',
  '  letter-spacing: 0.06em;',
  '  opacity: 0;',
  '  pointer-events: none;',
  '  user-select: none;',
  '  transition: opacity 0.6s ease;',
  '}',
  '.rf-panel[data-visible="true"] { opacity: 1; pointer-events: auto; }',
  '.rf-panel[data-visible="true"][data-dim="true"] { opacity: 0.25; }',
  '.rf-panel-rows { display: grid; row-gap: 6px; }',
  '.rf-panel-row {',
  '  display: grid;',
  '  grid-template-columns: 78px 108px;',
  '  align-items: center;',
  '  column-gap: 10px;',
  '  cursor: default;',
  '}',
  '.rf-panel-label { opacity: 0.72; white-space: nowrap; }',
  '.rf-panel-range {',
  '  -webkit-appearance: none;',
  '  appearance: none;',
  '  width: 108px;',
  '  height: 12px;',
  '  margin: 0;',
  '  padding: 0;',
  '  background: transparent;',
  '  cursor: pointer;',
  '}',
  '.rf-panel-range::-webkit-slider-runnable-track { height: 1px; background: rgba(255, 255, 255, 0.45); }',
  '.rf-panel-range::-webkit-slider-thumb {',
  '  -webkit-appearance: none;',
  '  appearance: none;',
  '  width: 2px;',
  '  height: 11px;',
  '  margin-top: -5px;',
  '  border: 0;',
  '  border-radius: 0;',
  '  background: rgba(255, 255, 255, 0.85);',
  '}',
  '.rf-panel-range::-moz-range-track { height: 1px; background: rgba(255, 255, 255, 0.45); }',
  '.rf-panel-range::-moz-range-thumb {',
  '  width: 2px;',
  '  height: 11px;',
  '  border: 0;',
  '  border-radius: 0;',
  '  background: rgba(255, 255, 255, 0.85);',
  '}',
  '.rf-panel-check {',
  '  -webkit-appearance: none;',
  '  appearance: none;',
  '  justify-self: start;',
  '  width: 10px;',
  '  height: 10px;',
  '  margin: 0;',
  '  border: 1px solid rgba(255, 255, 255, 0.6);',
  '  border-radius: 0;',
  '  background: transparent;',
  '  cursor: pointer;',
  '}',
  '.rf-panel-check:checked { background: rgba(255, 255, 255, 0.78); }',
  '.rf-panel-readout {',
  '  margin-top: 7px;',
  '  padding-top: 6px;',
  '  border-top: 1px solid rgba(255, 255, 255, 0.16);',
  '  font-family: ' + MONO_STACK + ';',
  '  font-size: 10px;',
  '  letter-spacing: 0;',
  '  color: rgba(255, 255, 255, 0.55);',
  '  white-space: pre;',
  '}',
].join('\n');

const HINT_CSS = [
  '.rf-hint {',
  '  position: fixed;',
  '  left: 50%;',
  '  bottom: 26px;',
  '  transform: translateX(-50%);',
  '  z-index: 19;',
  '  margin: 0;',
  '  padding: 0;',
  '  pointer-events: none;',
  '  user-select: none;',
  '  white-space: nowrap;',
  '  color: rgba(255, 255, 255, 0.92);',
  '  text-shadow: 0 0 6px rgba(0, 0, 0, 0.4);',
  '  font-family: ' + FONT_STACK + ';',
  '  font-size: 12px;',
  '  letter-spacing: 0.12em;',
  '  opacity: ' + String(HINT_OPACITY) + ';',
  '  transition: opacity ' + String(HINT_FADE_MS) + 'ms ease;',
  '}',
  '.rf-hint[data-fading="true"] { opacity: 0; }',
].join('\n');

/** 写 range 控件：非有限值直接忽略（避免把 "NaN" 交给浏览器做值净化）。 */
function writeRange(el: HTMLInputElement, value: number, min: number, max: number): void {
  if (!Number.isFinite(value)) return;
  el.value = String(clamp(value, min, max));
}

/**
 * SPEC §3.5 照明面板：DOM 实现，4 个控件，默认收起，Tab 展开/收起，
 * 5 s 无操作淡到 opacity 0.25，拖完滑块必须 blur()（否则方向键被 input 抢走）。
 *
 * 可见性模型：`open`（Tab 钉住展开）与 `near`（鼠标靠近左下角）任一为真时面板完全显现并接管
 * pointer-events；两者都为假时 `opacity: 0` + `pointer-events: none`，不挡 canvas 上的鼠标推进。
 */
export function createPanel(cfg: DreamConfig, options: PanelOptions = {}): Panel {
  const container = options.container ?? document.body;
  const doc = container.ownerDocument;
  const win = doc.defaultView ?? window;
  const debug = options.debug === true;

  const timeCfg = cfg.lighting.time;
  const lampDefault = cfg.lighting.lamp.default;
  const torchGainDefault = cfg.lighting.torch.gain;

  const style = injectStyle(doc, `rf-panel-style-${++styleSeq}`, PANEL_CSS);

  const root = doc.createElement('div');
  root.className = 'rf-panel';
  root.dataset.visible = 'false';
  root.dataset.dim = 'false';
  root.setAttribute('aria-hidden', 'true');

  const rows = doc.createElement('div');
  rows.className = 'rf-panel-rows';
  root.appendChild(rows);

  const makeRow = (label: string): HTMLLabelElement => {
    const row = doc.createElement('label');
    row.className = 'rf-panel-row';
    const text = doc.createElement('span');
    text.className = 'rf-panel-label';
    text.textContent = label;
    row.appendChild(text);
    rows.appendChild(row);
    return row;
  };

  const makeRange = (
    label: string,
    min: number,
    max: number,
    step: number,
    value: number,
  ): HTMLInputElement => {
    const input = doc.createElement('input');
    input.type = 'range';
    input.className = 'rf-panel-range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(clamp(value, min, max));
    makeRow(label).appendChild(input);
    return input;
  };

  const makeCheck = (label: string, checked: boolean): HTMLInputElement => {
    const input = doc.createElement('input');
    input.type = 'checkbox';
    input.className = 'rf-panel-check';
    input.checked = checked;
    makeRow(label).appendChild(input);
    return input;
  };

  const timeEl = makeRange('时间 / time', timeCfg.min, timeCfg.max, timeCfg.step, timeCfg.default);
  const lampEl = makeRange('顶灯 / lamp', 0, 1, 0.01, lampDefault);
  const torchEl = makeCheck('手电 / torch', cfg.lighting.torch.on);
  const gainEl = makeRange('手电亮度 / gain', 0, 1, 0.01, torchGainDefault);

  let readout: HTMLDivElement | null = null;
  if (debug) {
    readout = doc.createElement('div');
    readout.className = 'rf-panel-readout';
    root.appendChild(readout);
  }

  const teardown: Array<() => void> = [];
  const onWin = <K extends keyof WindowEventMap>(
    type: K,
    handler: (ev: WindowEventMap[K]) => void,
  ): void => {
    win.addEventListener(type, handler);
    teardown.push(() => win.removeEventListener(type, handler));
  };
  const onEl = <K extends keyof HTMLElementEventMap>(
    el: HTMLElement,
    type: K,
    handler: (ev: HTMLElementEventMap[K]) => void,
  ): void => {
    el.addEventListener(type, handler);
    teardown.push(() => el.removeEventListener(type, handler));
  };

  let open = false;
  let near = false;
  let idleTimer: number | null = null;

  const apply = (): void => {
    const visible = open || near;
    root.dataset.visible = visible ? 'true' : 'false';
    root.setAttribute('aria-hidden', visible ? 'false' : 'true');
  };

  /** 任何 pointer / key 交互：回到完全不透明并重新计 5 s。 */
  const touch = (): void => {
    if (idleTimer !== null) win.clearTimeout(idleTimer);
    root.dataset.dim = 'false';
    idleTimer = win.setTimeout(() => {
      idleTimer = null;
      root.dataset.dim = 'true';
    }, IDLE_MS);
  };

  const toggle = (): void => {
    open = !open;
    apply();
    touch();
  };

  /** 焦点陷阱（§3.5）：把焦点从 4 个控件上全部拿掉，方向键留给 main.ts 的视角控制。 */
  const releaseFocus = (): void => {
    timeEl.blur();
    lampEl.blur();
    torchEl.blur();
    gainEl.blur();
  };

  for (const el of [timeEl, lampEl, torchEl, gainEl]) {
    onEl(el, 'change', () => {
      el.blur();
      touch();
    });
    onEl(el, 'keyup', () => {
      el.blur();
      touch();
    });
  }

  // 控件上的 pointerup / pointercancel 冒泡到 window：拖完滑块、点完 checkbox 立刻 blur()。
  onWin('pointerup', () => {
    releaseFocus();
    touch();
  });
  onWin('pointercancel', () => {
    releaseFocus();
  });

  // 只在 window 上监听 keydown，且只处理 Tab：方向键归 main.ts（§3.5 / §6.6）。
  onWin('keydown', (ev) => {
    if (ev.key === 'Tab') {
      ev.preventDefault();
      toggle();
      return;
    }
    touch();
  });

  onWin('pointermove', (ev) => {
    near = ev.clientX <= NEAR_WIDTH && ev.clientY >= win.innerHeight - NEAR_HEIGHT;
    apply();
    touch();
  });
  onWin('pointerdown', () => {
    touch();
  });

  const onLeave = (): void => {
    near = false;
    apply();
  };
  doc.documentElement.addEventListener('pointerleave', onLeave);
  teardown.push(() => doc.documentElement.removeEventListener('pointerleave', onLeave));

  const panel: Panel = {
    get values(): PanelValues {
      return {
        time: clamp(readNumber(timeEl, timeCfg.default), timeCfg.min, timeCfg.max),
        lamp: clamp(readNumber(lampEl, lampDefault), 0, 1),
        torchOn: torchEl.checked,
        torchGain: clamp(readNumber(gainEl, torchGainDefault), 0, 1),
      };
    },
    setReadout(text: string): void {
      if (readout !== null) readout.textContent = text;
    },
    setValues(partial: Partial<PanelValues>): void {
      if (partial.time !== undefined) writeRange(timeEl, partial.time, timeCfg.min, timeCfg.max);
      if (partial.lamp !== undefined) writeRange(lampEl, partial.lamp, 0, 1);
      if (partial.torchOn !== undefined) torchEl.checked = partial.torchOn;
      if (partial.torchGain !== undefined) writeRange(gainEl, partial.torchGain, 0, 1);
      releaseFocus();
      touch();
    },
    toggle,
    dispose(): void {
      if (idleTimer !== null) {
        win.clearTimeout(idleTimer);
        idleTimer = null;
      }
      for (const off of teardown.splice(0)) off();
      root.remove();
      style.remove();
    },
  };

  container.appendChild(root);
  touch();
  return panel;
}

/**
 * 首屏一行极淡的操作提示，3 s 后淡出并从 DOM 移除（SPEC §3.3 / §1.7-7）。
 * 文字内容由调用方给；始终 `pointer-events: none`，不挡 canvas 上的鼠标推进。
 */
export function createHint(
  text: string,
  options: { container?: HTMLElement; fadeAfterMs?: number } = {},
): { dispose(): void } {
  const container = options.container ?? document.body;
  const doc = container.ownerDocument;
  const win = doc.defaultView ?? window;
  const fadeAfterMs = Math.max(0, options.fadeAfterMs ?? 3000);

  const style = injectStyle(doc, `rf-hint-style-${++styleSeq}`, HINT_CSS);
  const el = doc.createElement('div');
  el.className = 'rf-hint';
  el.textContent = text;
  container.appendChild(el);

  let fadeTimer: number | null = null;
  let removeTimer: number | null = null;
  let disposed = false;

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    if (fadeTimer !== null) {
      win.clearTimeout(fadeTimer);
      fadeTimer = null;
    }
    if (removeTimer !== null) {
      win.clearTimeout(removeTimer);
      removeTimer = null;
    }
    el.remove();
    style.remove();
  };

  fadeTimer = win.setTimeout(() => {
    fadeTimer = null;
    el.dataset.fading = 'true';
    removeTimer = win.setTimeout(dispose, HINT_FADE_MS);
  }, fadeAfterMs);

  return { dispose };
}
