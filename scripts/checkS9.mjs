#!/usr/bin/env node
/**
 * S9 验收：照明交互（时间曲线 / 灯光滑块 / 手电）+ 照明面板。
 *
 * 断言（SPEC §6.2 S9）：
 *   1. dayFactor(0) 是全场最小值且 > 0；kelvinAt 在 3400~7800 之间，正午 6200K、0 点 7800K；
 *   2. L=0 时灯面 uLayerGain[6] 全置 0 且烘焙 lamp 通道归零，画面明显变暗；
 *   3. T 关闭时 intensity=0 而 light.visible 保持 true；打开时 intensity = 620·g^2.2；
 *   4. 连续拖滑块 3 s（含开关手电）内 programCount 增量 0、p95 无尖峰；
 *   5. 拖完滑块后方向键仍能转视角（焦点陷阱）；
 *   6. 0 点 + 灯 0 时手电能读出柱与水面轮廓（开 / 关手电的亮度差 + 定帧图）；
 *   7. 各时间档的 verify() 都 pass（亮度落在对应档位区间）。
 *
 * 用法（先 npm run dev）：npm run check:s9
 */

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { isDiscreteGPU, launch, probeGL } from './browser.mjs';

const BASE = 'http://127.0.0.1:5173/?debug=1';
const outDir = 'shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { browser } = await launch({ width: 1920, height: 1080 });
let exitCode = 0;

try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => {
    console.error('[pageerror]', e.message);
    exitCode = 3;
  });
  await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__RF_READY === true', { timeout: 30000 });
  await sleep(600);

  const gl = await probeGL(page);
  const discrete = isDiscreteGPU(gl.renderer);
  if (!discrete) {
    console.error('未跑在 RTX 4060 上，帧时间读数作废。');
    exitCode = 2;
  }
  await mkdir(outDir, { recursive: true });

  // ── 1. 时间曲线（纯函数）──
  const curves = await page.evaluate(() => {
    const rf = window.__RF;
    let min = Number.POSITIVE_INFINITY;
    let minT = 0;
    let max = -1;
    let maxT = 0;
    let kMin = Number.POSITIVE_INFINITY;
    let kMax = -1;
    for (let i = 0; i <= 240; i++) {
      const t = i / 10;
      const d = rf.dayFactor(t);
      const k = rf.kelvinAt(t);
      if (d < min) {
        min = d;
        minT = t;
      }
      if (d > max) {
        max = d;
        maxT = t;
      }
      kMin = Math.min(kMin, k);
      kMax = Math.max(kMax, k);
    }
    return {
      dayMin: Number(min.toFixed(4)),
      dayMinT: minT,
      dayMax: Number(max.toFixed(4)),
      dayMaxT: maxT,
      dayAt0: Number(rf.dayFactor(0).toFixed(4)),
      kelvinMin: Math.round(kMin),
      kelvinMax: Math.round(kMax),
      kelvinNoon: Math.round(rf.kelvinAt(12)),
      kelvinMidnight: Math.round(rf.kelvinAt(0)),
      kelvinDawn: Math.round(rf.kelvinAt(5)),
      kelvinDusk: Math.round(rf.kelvinAt(19)),
    };
  });

  // ── 2/3/7. 各档位读数 ──
  const states = await page.evaluate(() => {
    const rf = window.__RF;
    rf.lookAt(64, 1.7, 96, 64, 9, 64);
    const read = () => {
      const m = rf.measure();
      const s = rf.lightRig.snapshot();
      return {
        luma: Number(m.meanLuma.toFixed(4)),
        pureWhite: Number(m.pureWhiteRatio.toFixed(4)),
        topLuma: Number(m.topLuma.toFixed(4)),
        band: m.lumaBand,
        pass: m.pass,
        programs: m.programCount,
        dayGain: Number(s.dayGain.toFixed(4)),
        lampGain: Number(s.lampGain.toFixed(4)),
        exposure: Number(s.exposure.toFixed(3)),
        layerGain: rf.luminaires.layerGain.slice(),
        bakeLampGain: rf.materials.uniforms.uLampGain.value,
        torchIntensity: rf.lightRig.torch.intensity,
        torchVisible: rf.lightRig.torch.visible,
        torchCandela: Number(s.torchCandela.toFixed(2)),
        lightCount: (() => {
          let n = 0;
          rf.engine.scene.traverse((o) => {
            if (o.isLight) n++;
          });
          return n;
        })(),
      };
    };

    const out = {};
    rf.panel.setValues({ time: 13, lamp: 0.85, torchOn: false, torchGain: 0.6 });
    out.noon = read();
    rf.panel.setValues({ lamp: 0 });
    out.noonLamp0 = read();
    rf.panel.setValues({ lamp: 0.85, time: 19 });
    out.dusk = read();
    rf.panel.setValues({ time: 6 });
    out.dawn = read();
    rf.panel.setValues({ time: 0 });
    out.nightLamp = read();
    rf.panel.setValues({ lamp: 0, torchOn: false });
    out.nightDark = read();
    rf.panel.setValues({ torchOn: true, torchGain: 0.6 });
    out.nightTorch = read();
    rf.panel.setValues({ torchOn: true, torchGain: 1 });
    out.nightTorchFull = read();
    rf.panel.setValues({ time: 13, lamp: 0.85, torchOn: false, torchGain: 0.6 });
    return out;
  });

  // ── 6. 定帧图：正午 / 0 点 + 手电 / 0 点 + 灯 ──
  await page.evaluate(() => {
    const rf = window.__RF;
    rf.lookAt(64, 1.7, 96, 64, 9, 64);
    rf.panel.setValues({ time: 13, lamp: 0.85, torchOn: false, torchGain: 0.6 });
    rf.measure();
  });
  await sleep(300);
  await page.screenshot({ path: path.join(outDir, 's9-noon.png'), type: 'png' });

  // 0 点 + 灯 0 + 手电：机位压低看向中庭底池，柱与水面轮廓同框
  await page.evaluate(() => {
    const rf = window.__RF;
    rf.lookAt(64, 1.7, 96, 64, 0.2, 70);
    rf.panel.setValues({ time: 0, lamp: 0, torchOn: true, torchGain: 0.6 });
    rf.measure();
  });
  await sleep(300);
  await page.screenshot({ path: path.join(outDir, 's9-night-torch.png'), type: 'png' });

  await page.evaluate(() => {
    const rf = window.__RF;
    rf.panel.setValues({ time: 0, lamp: 0.85, torchOn: false });
    rf.measure();
  });
  await sleep(300);
  await page.screenshot({ path: path.join(outDir, 's9-night-lamp.png'), type: 'png' });

  // ── 4. 拖滑块压力：3 s 内来回拖时间 + 灯光 + 开关手电 ──
  const drag = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const rf = window.__RF;
        rf.panel.setValues({ time: 13, lamp: 0.85, torchOn: false, torchGain: 0.6 });
        const programs0 = rf.measure().programCount;
        const frames = [];
        let last = performance.now();
        const start = last;
        let i = 0;
        const tick = () => {
          const now = performance.now();
          frames.push(now - last);
          last = now;
          i++;
          const u = (now - start) / 3000;
          // 时间来回扫 0~24，灯光来回扫 0~1，每 20 帧开关一次手电
          rf.panel.setValues({
            time: 12 + 12 * Math.sin(u * Math.PI * 6),
            lamp: 0.5 + 0.5 * Math.cos(u * Math.PI * 8),
            torchOn: Math.floor(i / 20) % 2 === 0,
            torchGain: 0.2 + 0.8 * Math.abs(Math.sin(u * Math.PI * 4)),
          });
          if (now - start < 3000) requestAnimationFrame(tick);
          else {
            const programs1 = rf.measure().programCount;
            const sorted = [...frames].slice(3).sort((a, b) => a - b);
            const q = (p) => Number(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))].toFixed(2));
            rf.panel.setValues({ time: 13, lamp: 0.85, torchOn: false, torchGain: 0.6 });
            resolve({ frames: frames.length, p50: q(0.5), p95: q(0.95), worst: q(1), programs0, programs1 });
          }
        };
        requestAnimationFrame(tick);
      }),
  );

  // ── 5. 焦点陷阱：拖完滑块后方向键仍能转视角 ──
  const focus = await page.evaluate(() => {
    const rf = window.__RF;
    const input = document.querySelector('input[type=range]');
    const before = rf.snapshot();
    // 模拟"拖完滑块"：聚焦 → 改值 → change
    input.focus();
    input.value = '15';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    const activeAfterChange = document.activeElement === input;
    // 再模拟一次指针抬起
    input.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    const activeAfterPointer = document.activeElement === input;
    return {
      hasInput: !!input,
      activeAfterChange,
      activeAfterPointer,
      valueAfter: Number(input.value),
      panelTime: rf.panel.values.time,
      yaw0: before.yaw,
    };
  });
  await page.keyboard.down('ArrowLeft');
  await sleep(500);
  await page.keyboard.up('ArrowLeft');
  const yaw1 = await page.evaluate(() => window.__RF.snapshot().yaw);

  const checks = {
    dayFactorMinAtMidnight: curves.dayMinT === 0 && curves.dayMin > 0 && curves.dayMin < 0.05,
    dayFactorMaxAtNoon: curves.dayMaxT === 12 && curves.dayMax > 0.99,
    kelvinRange: curves.kelvinMin >= 3399 && curves.kelvinMax <= 7801,
    kelvinKeypoints:
      Math.abs(curves.kelvinNoon - 6200) < 30 &&
      Math.abs(curves.kelvinMidnight - 7800) < 30 &&
      Math.abs(curves.kelvinDawn - 3400) < 30 &&
      Math.abs(curves.kelvinDusk - 3400) < 30,
    lampZeroKillsEmissive: states.noonLamp0.layerGain.every((g) => g === 0),
    lampZeroKillsBake: states.noonLamp0.bakeLampGain === 0,
    lampZeroDarkens: states.noon.luma - states.noonLamp0.luma > 0.05,
    torchOffIsIntensityZero: states.nightDark.torchIntensity === 0 && states.nightDark.torchVisible === true,
    torchOnIsCandela:
      states.nightTorch.torchVisible === true &&
      Math.abs(states.nightTorch.torchIntensity - 620 * Math.pow(0.6, 2.2)) < 1e-3,
    lightCountConstant: states.noon.lightCount === 3 && states.nightTorch.lightCount === 3,
    programsConstant: Object.values(states).every((s) => s.programs === states.noon.programs),
    dragProgramsStable: drag.programs0 === drag.programs1 && drag.programs1 === states.noon.programs,
    dragNoP95Spike: drag.p95 <= 16.7,
    focusTrap: focus.hasInput && !focus.activeAfterChange && !focus.activeAfterPointer,
    panelIsSourceOfTruth: Math.abs(focus.panelTime - 15) < 1e-6,
    arrowsStillTurn: Math.abs(yaw1 - focus.yaw0) > 0.05,
    torchReadsGeometry: states.nightTorch.luma - states.nightDark.luma > 0.008,
    allStatesPass: Object.values(states).every((s) => s.pass),
  };

  console.log(JSON.stringify({ renderer: gl.renderer, discreteGPU: discrete, curves, states, drag, focus, yaw1, checks }, null, 2));
  for (const [name, ok] of Object.entries(checks)) {
    if (!ok) {
      console.error(`断言未通过: ${name}`);
      exitCode = exitCode || 1;
    }
  }
  if (exitCode === 0) console.log('S9 验收通过。');
} catch (err) {
  console.error('[check:s9] 失败:', err instanceof Error ? err.message : String(err));
  exitCode = exitCode || 1;
} finally {
  await browser.close();
}

process.exit(exitCode);
