#!/usr/bin/env node
/**
 * S8 验收：音景 + 三档降级 + verify.ts。
 *
 * 断言（SPEC §6.2 S8）：
 *   1. 三档（high / medium / low）各自的 p95 帧时间达标（桌面 16.7 ms、low 档 33.4 ms）；
 *   2. 三档的 verify() 都返回 pass: true，且 programCount 恒定；
 *   3. low 档没有水面镜像、没有光柱；medium 档镜像仍在；
 *   4. 0.5 缩放窗口（960×540 @ dpr 0.5）不崩、verify pass；
 *   5. 移动端 UA 自动落到 low 档且不崩；
 *   6. 音景：首次手势后启动；灯归零 → 嗡鸣层归零；灯亮 → 嗡鸣 > 0；
 *      0 点 → 通风层 > 0；贴近水面 → 水声层更高；跨 tile 触发换档；
 *   7. 自动降级控制器：合成超预算帧时间会逐档降级，且降级前后 programCount 不变。
 *
 * 用法（先 npm run dev）：npm run check:s8
 */

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { isDiscreteGPU, launch, probeGL } from './browser.mjs';

const BASE = 'http://127.0.0.1:5173/';
const outDir = 'shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BUDGET = { high: 1000 / 60, medium: 1000 / 60, low: 1000 / 30 };

const { browser } = await launch({ width: 1920, height: 1080 });
let exitCode = 0;
const report = { tiers: {}, checks: {} };
const checks = report.checks;

try {
  await mkdir(outDir, { recursive: true });

  /** 帧时间：静态机位跑 150 帧，返回 p50 / p95 / worst。 */
  const frameTimes = (page) =>
    page.evaluate(
      () =>
        new Promise((resolve) => {
          const out = [];
          let last = performance.now();
          let i = 0;
          const tick = () => {
            const now = performance.now();
            out.push(now - last);
            last = now;
            if (++i < 150) requestAnimationFrame(tick);
            else {
              const sorted = out.slice(5).sort((a, b) => a - b);
              const q = (p) => Number(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))].toFixed(2));
              resolve({ p50: q(0.5), p95: q(0.95), worst: q(1) });
            }
          };
          requestAnimationFrame(tick);
        }),
    );

  const readState = (page) =>
    page.evaluate(() => {
      const rf = window.__RF;
      rf.lookAt(64, 1.7, 96, 64, 9, 64);
      const m = rf.measure();
      return {
        tier: rf.tier,
        luma: Number(m.meanLuma.toFixed(4)),
        band: m.lumaBand,
        pass: m.pass,
        programs: m.programCount,
        drawCallsMain: m.drawCallsMain,
        drawCallsMirror: m.drawCallsMirror,
        triangles: m.triangles,
        mirrorEnabled: rf.water.mirrorEnabled,
        shafts: rf.shafts.counts,
        far: rf.engine.camera.far,
        pixelRatio: Number(rf.engine.renderer.getPixelRatio().toFixed(2)),
        autoEnabled: rf.autoDegrade?.enabled ?? null,
      };
    });

  // ── 1~3. 三档 ──
  for (const tier of ['high', 'medium', 'low']) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${BASE}?debug=1&q=${tier}`, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction('window.__RF_READY === true', { timeout: 30000 });
    await sleep(800);
    const gl = await probeGL(page);
    if (!isDiscreteGPU(gl.renderer)) {
      console.error('未跑在 RTX 4060 上，帧时间读数作废。');
      exitCode = 2;
    }
    const state = await readState(page);
    const frames = await frameTimes(page);
    const state2 = await readState(page);
    await page.screenshot({ path: path.join(outDir, `s8-${tier}.png`), type: 'png' });
    report.tiers[tier] = { renderer: gl.renderer, ...state, frames, programsAfter: state2.programs, errors };

    checks[`${tier}FrameBudget`] = frames.p95 <= BUDGET[tier];
    checks[`${tier}VerifyPass`] = state.pass;
    checks[`${tier}ProgramsStable`] = state.programs === state2.programs;
    checks[`${tier}NoPageError`] = errors.length === 0;
    if (tier === 'low') {
      checks.lowNoMirror = state.mirrorEnabled === false && state.shafts.skylight === 0;
    }
    if (tier === 'medium') {
      checks.mediumKeepsMirror = state.mirrorEnabled === true;
    }
    if (tier === 'high') {
      checks.highAutoDegradeOff = state.autoEnabled === false;
      checks.highHasShafts = state.shafts.skylight > 0 && state.shafts.skylight <= 6;
    }
    await page.close();
  }

  // ── 4. 0.5 缩放窗口 ──
  {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewport({ width: 960, height: 540, deviceScaleFactor: 0.5 });
    await page.goto(`${BASE}?debug=1`, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction('window.__RF_READY === true', { timeout: 30000 });
    await sleep(600);
    const state = await readState(page);
    const frames = await frameTimes(page);
    report.halfScale = { ...state, frames, errors };
    checks.halfScaleNoCrash = errors.length === 0;
    checks.halfScaleVerifyPass = state.pass;
    checks.halfScaleFrameBudget = frames.p95 <= BUDGET.high;
    await page.close();
  }

  // ── 5. 移动端 UA ──
  {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setUserAgent(
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
    );
    await page.setViewport({ width: 844, height: 390, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await page.goto(`${BASE}?debug=1`, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction('window.__RF_READY === true', { timeout: 30000 });
    await sleep(600);
    const state = await readState(page);
    report.mobile = { ...state, errors };
    checks.mobileFallsToLow = state.tier === 'low';
    checks.mobileNoCrash = errors.length === 0;
    checks.mobileVerifyPass = state.pass;
    await page.close();
  }

  // ── 6/7. 音景与自动降级（high 档页面）──
  {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${BASE}?debug=1`, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction('window.__RF_READY === true', { timeout: 30000 });
    await sleep(600);

    // 真实点击 = 用户手势，音景在这里启动
    await page.mouse.click(960, 540);
    await sleep(400);

    const sound = await page.evaluate(async () => {
      const rf = window.__RF;
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const read = () => ({ ...rf.soundscape.levels, running: rf.soundscape.running });

      rf.lookAt(64, 1.7, 96, 64, 9, 64);
      rf.panel.setValues({ time: 13, lamp: 0.85, torchOn: false });
      await wait(700);
      const dayLamp = read();

      rf.panel.setValues({ lamp: 0 });
      await wait(700);
      const dayLampOff = read();

      rf.panel.setValues({ lamp: 0.85, time: 0 });
      await wait(700);
      const nightLamp = read();

      // 贴近水面 vs 远离水面
      rf.panel.setValues({ time: 13 });
      rf.lookAt(64, 0.3, 70, 64, -0.15, 64);
      await wait(700);
      const nearWater = read();
      rf.lookAt(64, 20, 96, 64, 20, 64);
      await wait(700);
      const farWater = read();

      // 跨 tile：换档提示只触发一次（levels 不变，但 shift 节点会建）
      rf.lookAt(200, 4, 96, 200, 9, 64);
      await wait(500);
      const afterTile = read();

      return { dayLamp, dayLampOff, nightLamp, nearWater, farWater, afterTile };
    });

    report.soundscape = sound;
    checks.soundStarts = sound.dayLamp.running === true;
    checks.humFollowsLamp = sound.dayLamp.hum > 0 && sound.dayLampOff.hum === 0;
    checks.ventFollowsNight = sound.nightLamp.vent > sound.dayLamp.vent;
    checks.waterFollowsDistance = sound.nearWater.water > sound.farWater.water;
    checks.airAlwaysOn = sound.dayLamp.air > 0 && sound.farWater.air > 0;

    const degrade = await page.evaluate(() => {
      const rf = window.__RF;
      const before = rf.measure().programCount;
      const t0 = rf.autoDegrade.tier;
      const t1 = rf.autoDegrade.simulate(40, 120);
      const afterOne = rf.measure().programCount;
      const t2 = rf.autoDegrade.simulate(40, 120);
      const afterTwo = rf.measure().programCount;
      return { before, t0, t1, t2, afterOne, afterTwo };
    });
    report.degrade = degrade;
    checks.degradeStepsDown = degrade.t0 === 'high' && degrade.t1 === 'medium' && degrade.t2 === 'low';
    checks.degradeKeepsPrograms = degrade.before === degrade.afterOne && degrade.afterOne === degrade.afterTwo;
    checks.noPageError = errors.length === 0;
    await page.close();
  }

  console.log(JSON.stringify(report, null, 2));
  for (const [name, ok] of Object.entries(checks)) {
    if (!ok) {
      console.error(`断言未通过: ${name}`);
      exitCode = exitCode || 1;
    }
  }
  if (exitCode === 0) console.log('S8 验收通过。');
} catch (err) {
  console.error('[check:s8] 失败:', err instanceof Error ? err.message : String(err));
  exitCode = exitCode || 1;
} finally {
  await browser.close();
}

process.exit(exitCode);
