#!/usr/bin/env node
/**
 * S10 验收：调试模式 + 演示时间线。
 *
 * 断言（SPEC §6.2 S10）：
 *   1. F 键 pick 出物件 id / 世界坐标（对着一只橡皮鸭按 F，必须命中 duck#…）；
 *   2. G 键 dump 当前 tile 的 ModuleSpec（window.__RF_DUMP 可解析）；
 *   3. P 键 dump 当前帧参数（seed / tile / t / L / T）；
 *   4. B 键结构盒线框可开可关；
 *   5. 调试读数一行常驻（含 programs）；
 *   6. 60 s 演示时间线可启动，播放中相机与面板值都在变；
 *   7. 正式路径零 UI：不带 ?debug=1 时没有调试面板、没有 window.__RF。
 *
 * 用法（先 npm run dev）：npm run check:s10
 */

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { isDiscreteGPU, launch, probeGL } from './browser.mjs';

const BASE = 'http://127.0.0.1:5173/';
const outDir = 'shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { browser } = await launch({ width: 1920, height: 1080 });
let exitCode = 0;

try {
  await mkdir(outDir, { recursive: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}?debug=1`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__RF_READY === true', { timeout: 30000 });
  await sleep(600);
  const gl = await probeGL(page);
  if (!isDiscreteGPU(gl.renderer)) {
    console.error('未跑在 RTX 4060 上，读数作废。');
    exitCode = 2;
  }

  // ── 1. F 键拾取：对准一只橡皮鸭 ──
  const target = await page.evaluate(() => {
    const rf = window.__RF;
    const duck = rf.spec.anchors.find((a) => a.kind === 'duck' && a.layer === 0);
    if (!duck) return null;
    rf.lookAt(duck.x - 3, duck.y + 1.6, duck.z - 3, duck.x, duck.y, duck.z);
    rf.measure();
    const v = new (rf.engine.camera.position.constructor)(duck.x, duck.y, duck.z);
    v.project(rf.engine.camera);
    return {
      id: duck.id,
      world: [duck.x, duck.y, duck.z],
      px: [(v.x * 0.5 + 0.5) * window.innerWidth, (-v.y * 0.5 + 0.5) * window.innerHeight],
    };
  });
  await sleep(300);
  await page.mouse.move(target.px[0], target.px[1]);
  await sleep(100);
  await page.keyboard.press('KeyF');
  await sleep(200);
  const pick = await page.evaluate(() => {
    const p = window.__RF.inspector.lastPick;
    return p
      ? { id: p.id, name: p.name, world: p.worldPosition.toArray(), tile: p.tile, detail: p.detail }
      : null;
  });
  await page.screenshot({ path: path.join(outDir, 's10-pick.png'), type: 'png' });

  // ── 2/3/4/5. dump / 线框 / 读数 ──
  await page.keyboard.press('KeyG');
  await sleep(150);
  const dump = await page.evaluate(() => {
    const raw = window.__RF_DUMP;
    if (!raw) return null;
    const spec = JSON.parse(raw);
    return { bytes: raw.length, columns: spec.columns.length, pools: spec.pools.length, anchors: spec.anchors.length };
  });
  await page.keyboard.press('KeyP');
  await sleep(150);
  const readout = await page.evaluate(() => document.getElementById('rf-inspector')?.textContent ?? '');
  await page.keyboard.press('KeyB');
  await sleep(200);
  const boxesOn = await page.evaluate(() => !!window.__RF.engine.scene.getObjectByName('debug-structure-boxes'));
  await page.keyboard.press('KeyB');
  await sleep(200);
  const boxesOff = await page.evaluate(() => !window.__RF.engine.scene.getObjectByName('debug-structure-boxes'));

  // ── 6. 演示时间线 ──
  const demo = await page.evaluate(async () => {
    const rf = window.__RF;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const before = rf.snapshot();
    rf.demo.start();
    await wait(1500);
    const mid = rf.snapshot();
    const seconds = rf.demo.seconds;
    const running = rf.demo.running;
    rf.demo.stop();
    return {
      duration: rf.demo.duration,
      seconds,
      running,
      moved: Math.hypot(mid.x - before.x, mid.y - before.y, mid.z - before.z),
      panelTime: rf.panel.values.time,
    };
  });

  // ── 7. 正式路径零 UI ──
  const plain = await browser.newPage();
  const plainErrors = [];
  plain.on('pageerror', (e) => plainErrors.push(e.message));
  await plain.goto(BASE, { waitUntil: 'load', timeout: 60000 });
  await plain.waitForFunction('window.__RF_READY === true', { timeout: 30000 });
  await sleep(500);
  const clean = await plain.evaluate(() => ({
    hasHandle: typeof window.__RF !== 'undefined',
    hasInspector: !!document.getElementById('rf-inspector'),
    panelInputs: document.querySelectorAll('input').length,
  }));
  await plain.close();

  const checks = {
    pickHitsDuck:
      !!pick && pick.id === `duck#${target.id}` && Math.hypot(pick.world[0] - target.world[0], pick.world[1] - target.world[1], pick.world[2] - target.world[2]) < 0.6,
    pickHasTileAndDetail: !!pick && typeof pick.tile.tx === 'number' && !!pick.detail,
    dumpSpecParses: !!dump && dump.columns > 0 && dump.pools > 0 && dump.anchors > 0,
    dumpFrameLogged: readout.includes('dump frame') && readout.includes('seed='),
    readoutHasPrograms: readout.includes('programs='),
    boxesToggle: boxesOn && boxesOff,
    demoRuns: demo.running && demo.seconds > 0.5 && demo.moved > 0.2 && demo.duration === 60,
    cleanPathHasNoDebugUI: !clean.hasHandle && !clean.hasInspector && clean.panelInputs === 4,
    noPageError: errors.length === 0 && plainErrors.length === 0,
  };

  console.log(JSON.stringify({ renderer: gl.renderer, target, pick, dump, demo, clean, checks }, null, 2));
  for (const [name, ok] of Object.entries(checks)) {
    if (!ok) {
      console.error(`断言未通过: ${name}`);
      exitCode = exitCode || 1;
    }
  }
  if (exitCode === 0) console.log('S10 验收通过。');
} catch (err) {
  console.error('[check:s10] 失败:', err instanceof Error ? err.message : String(err));
  exitCode = exitCode || 1;
} finally {
  await browser.close();
}

process.exit(exitCode);
