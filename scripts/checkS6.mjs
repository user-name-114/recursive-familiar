#!/usr/bin/env node
/**
 * S6 验收：天窗自然光 + 灯带批次 + 装饰 / 符号实例化 + 光柱（SPEC §1.4 / §1.6 / §6.2）。
 *
 * 断言：
 *   1. 顶层天窗有亮面（天窗 emissive 增益置 0 时画面可测地变暗）；
 *   2. 天窗光柱 quad ≤ 6 / tile，且增益置 0 时画面可测地变暗；
 *   3. 同符号每 tile ≤ 2 次（EXIT / 挂钟 / 断栏杆 / CRT / 异向光柱）；
 *   4. 灯带是 1 个批次（1 次 draw call），熄灭比例 ≤ 15%；
 *   5. 灯带泛光（关灯后过曝像素归零）但板缝仍清晰（关灯前后地面局部对比不塌）；
 *   6. 改每层灯光增益 / 天窗增益 / 光柱增益都不改变 programCount；
 *   7. 装饰不进镜像层；主 pass ≤ 60、三角形 ≤ 1.2M；无外部资源请求。
 *
 * 用法（先 npm run dev）：npm run check:s6
 */

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { isDiscreteGPU, launch, probeGL } from './browser.mjs';

const BASE = 'http://127.0.0.1:5173/?debug=1';
const outDir = 'shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { browser } = await launch({ width: 1920, height: 1080 });
let exitCode = 0;
const report = {};
const checks = {};

const shoot = (page, cam) =>
  page.evaluate((c) => {
    const rf = window.__RF;
    rf.setCamera(...c);
    rf.tileField.sync(rf.engine.camera.position, true);
    const m = rf.measure();
    const cv = document.createElement('canvas');
    cv.width = 320;
    cv.height = 180;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(rf.engine.renderer.domElement, 0, 0, 320, 180);
    const d = ctx.getImageData(0, 0, 320, 180).data;
    const grid = [];
    for (let gy = 0; gy < 18; gy++) {
      const row = [];
      for (let gx = 0; gx < 32; gx++) {
        let s = 0;
        let n = 0;
        for (let y = gy * 10; y < (gy + 1) * 10; y++) {
          for (let x = gx * 10; x < (gx + 1) * 10; x++) {
            const i = (y * 320 + x) * 4;
            s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
            n++;
          }
        }
        row.push(s / n / 255);
      }
      grid.push(row);
    }
    return {
      meanLuma: Number(m.meanLuma.toFixed(4)),
      pureWhite: Number(m.pureWhiteRatio.toFixed(4)),
      topLuma: Number(m.topLuma.toFixed(4)),
      seamStep: Number(m.seamStep.toFixed(4)),
      saturation: Number(m.saturationRatio.toFixed(4)),
      programs: m.programCount,
      drawCallsMain: m.drawCallsMain,
      drawCallsMirror: m.drawCallsMirror,
      triangles: m.triangles,
      grid,
    };
  }, cam);

const regionStats = (grid, r0, r1, c0, c1) => {
  const values = [];
  for (let y = r0; y < r1; y++) for (let x = c0; x < c1; x++) values.push(grid[y][x]);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + (b - mean) * (b - mean), 0) / values.length;
  return {
    mean: Number(mean.toFixed(4)),
    std: Number(Math.sqrt(variance).toFixed(4)),
    min: Number(Math.min(...values).toFixed(4)),
    max: Number(Math.max(...values).toFixed(4)),
  };
};

try {
  const requests = [];
  const page = await browser.newPage();
  page.on('request', (r) => requests.push(r.url()));
  page.on('pageerror', (e) => {
    console.error('[pageerror]', e.message);
    exitCode = 3;
  });
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') console.error(`[page:${m.type()}]`, m.text());
  });
  await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__RF_READY === true', { timeout: 30000 });
  await sleep(800);

  const gl = await probeGL(page);
  const discrete = isDiscreteGPU(gl.renderer);
  if (!discrete) {
    console.error('未跑在 RTX 4060 上，帧时间读数作废。');
    exitCode = 2;
  }
  await mkdir(outDir, { recursive: true });

  // ── 结构读数 ──
  const structure = await page.evaluate(() => {
    const rf = window.__RF;
    const scene = rf.engine.scene;
    const named = (name) => scene.getObjectByName(name);
    const lamps = named('tile-lamps');
    const props = named('props');
    return {
      lamps: rf.luminaires.counts,
      shafts: rf.shafts.counts,
      props: rf.props.counts,
      propsTriangles: rf.props.triangles,
      lampBatchMesh: lamps ? 1 : 0,
      propsOnMirrorLayer: props ? (props.layers.mask & 2) !== 0 : false,
      lampsOnMirrorLayer: lamps ? (lamps.layers.mask & 2) !== 0 : false,
      layerGain: rf.luminaires.layerGain.slice(),
      skyGain: rf.luminaires.skyGain.value,
      shaftGain: rf.shafts.gain.value,
      lampEmissive: rf.luminaires.lampEmissive.value,
    };
  });
  report.structure = structure;

  // ── 机位：动态找一个泳圈锚点和一个盆栽锚点 ──
  const views = await page.evaluate(() => {
    const rf = window.__RF;
    const pick = (kind) => rf.spec.anchors.find((a) => a.kind === kind && a.layer === 0);
    const ring = pick('ring');
    const plant = pick('plant');
    const out = {
      hero: [64, 1.7, 96, 64, 9, 64],
      shaft: [64, 1.6, 72, 64, 40, 64],
    };
    if (ring) out.ring = [ring.x - 3.2, ring.y + 1.9, ring.z - 3.2, ring.x, ring.y + 0.1, ring.z];
    if (plant) out.plant = [plant.x - 2.6, plant.y + 1.5, plant.z - 2.6, plant.x, plant.y + 0.7, plant.z];
    return out;
  });
  report.views = Object.keys(views);

  const shots = {};
  for (const [name, cam] of Object.entries(views)) {
    const shot = await shoot(page, cam);
    await sleep(250);
    await page.screenshot({ path: path.join(outDir, `s6-${name}.png`), type: 'png' });
    const { grid, ...rest } = shot;
    shots[name] = { ...rest, grid };
  }

  const base = shots.hero;
  const floorOn = regionStats(base.grid, 12, 18, 4, 28);

  // ── 灯全关：过曝像素归零、地面局部对比不塌、programCount 不变 ──
  const lampOff = await page.evaluate(() => {
    const rf = window.__RF;
    const backup = rf.luminaires.layerGain.slice();
    rf.luminaires.layerGain.fill(0);
    return backup;
  });
  const offShot = await shoot(page, views.hero);
  await sleep(250);
  await page.screenshot({ path: path.join(outDir, 's6-hero-lamps-off.png'), type: 'png' });
  const floorOff = regionStats(offShot.grid, 12, 18, 4, 28);
  await page.evaluate((backup) => {
    const rf = window.__RF;
    rf.luminaires.layerGain.forEach((_, i) => {
      rf.luminaires.layerGain[i] = backup[i];
    });
  }, lampOff);

  // ── 天窗 emissive 置 0 ──
  await page.evaluate(() => {
    window.__RF.luminaires.skyGain.value = 0;
  });
  const skyOff = await shoot(page, views.shaft);
  await page.evaluate(() => {
    window.__RF.luminaires.skyGain.value = window.__RF.cfg.render.skylightEmissive;
  });

  // ── 光柱增益置 0 ──
  await page.evaluate(() => {
    window.__RF.shafts.gain.value = 0;
  });
  const shaftOff = await shoot(page, views.shaft);
  await page.evaluate(() => {
    window.__RF.shafts.gain.value = window.__RF.cfg.render.shafts.opacity;
  });

  // 复原后再测一次，programCount 必须与最初一致
  const after = await shoot(page, views.hero);

  // ── 帧时间 ──
  const frames = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const out = [];
        let last = performance.now();
        let i = 0;
        const tick = () => {
          const now = performance.now();
          out.push(now - last);
          last = now;
          if (++i < 120) requestAnimationFrame(tick);
          else resolve(out.slice(5));
        };
        requestAnimationFrame(tick);
      }),
  );
  const sorted = [...frames].sort((x, y) => x - y);
  const q = (p) => Number(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))].toFixed(2));

  const origin = new URL(BASE).origin;
  const external = requests.filter(
    (u) => !u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:'),
  );

  const symbolKinds = ['exit', 'clock', 'rail', 'crt', 'shaft'];
  const symbolCounts = Object.fromEntries(
    symbolKinds.map((k) => [k, (structure.props[k] ?? 0) + (k === 'shaft' ? structure.shafts.symbol : 0)]),
  );

  Object.assign(checks, {
    skylightQuadLimit: structure.shafts.skylight <= 6 && structure.shafts.skylight > 0,
    skylightIsBright: Math.abs(shots.shaft.meanLuma - skyOff.meanLuma) > 0.01,
    shaftsVisible: Math.abs(shots.shaft.meanLuma - shaftOff.meanLuma) > 0.005,
    symbolsPerTile: Object.values(symbolCounts).every((n) => n >= 1 && n <= 2),
    lampsSingleBatch: structure.lampBatchMesh === 1,
    deadLampRatio: structure.lamps.dead / structure.lamps.lamps <= 0.15,
    lampBloom: base.pureWhite > 0 && offShot.pureWhite === 0,
    pureWhiteUnder8: base.pureWhite < 0.08,
    seamsStillVisible: floorOn.std > 0.004 && floorOn.std >= floorOff.std * 0.7,
    propsPresent:
      (structure.props.plant ?? 0) > 0 &&
      (structure.props.ring ?? 0) > 0 &&
      (structure.props.duck ?? 0) > 0 &&
      structure.propsTriangles > 0,
    propsNotInMirror: structure.propsOnMirrorLayer === false,
    lampsInMirror: structure.lampsOnMirrorLayer === true,
    programsStable:
      offShot.programs === base.programs &&
      skyOff.programs === base.programs &&
      shaftOff.programs === base.programs &&
      after.programs === base.programs,
    drawCallsOK: base.drawCallsMain <= 60,
    trianglesOK: base.triangles <= 1_200_000,
    noExternalRequests: external.length === 0,
  });

  report.renderer = gl.renderer;
  report.discreteGPU = discrete;
  report.symbolCounts = symbolCounts;
  report.shots = Object.fromEntries(
    Object.entries(shots).map(([name, s]) => {
      const { grid, ...rest } = s;
      return [name, rest];
    }),
  );
  report.lampsOff = {
    meanLuma: offShot.meanLuma,
    pureWhite: offShot.pureWhite,
    programs: offShot.programs,
    floor: floorOff,
  };
  report.floorWithLamps = floorOn;
  report.skyOff = { meanLuma: skyOff.meanLuma, programs: skyOff.programs };
  report.shaftOff = { meanLuma: shaftOff.meanLuma, programs: shaftOff.programs };
  report.frameMs = { p50: q(0.5), p95: q(0.95), worst: q(sorted.length - 1) };
  report.externalRequests = external;
  report.checks = checks;

  console.log(JSON.stringify(report, null, 2));
  for (const [name, ok] of Object.entries(checks)) {
    if (!ok) {
      console.error(`断言未通过: ${name}`);
      exitCode = exitCode || 1;
    }
  }
  if (exitCode === 0) console.log('S6 验收通过。');
} catch (err) {
  console.error('[check:s6] 失败:', err instanceof Error ? err.message : String(err));
  exitCode = exitCode || 1;
} finally {
  await browser.close();
}

process.exit(exitCode);
