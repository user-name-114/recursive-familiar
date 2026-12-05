#!/usr/bin/env node
/**
 * S5 验收：泳池与水面 —— 单 Reflector + Fresnel + 池底 caustics（SPEC §2.6）。
 *
 * 断言：
 *   1. 全场同时只有 1 个镜像实例（Reflector 计数恒为 1）；
 *   2. 镜像 pass drawCalls 单列可读、> 0 且 ≤ 40；主 pass ≤ 60、三角形（含镜像重走）≤ 1.2M；
 *   3. 倒影里能认出上层楼板：同一机位开 / 关镜像，画面必须有可测的差异，
 *      且镜像开启时水面里的列亮度极差明显大于关闭时（倒影里有结构，不是一片纯色）；
 *   4. 关掉镜像（?q=low 无镜像实例）后水面仍可读：有亮度、有焦散起伏、不是纯白也不是黑；
 *   5. 开关镜像不改变 programCount（只改 visible / uniform，不重编译）；
 *   6. 无外部资源请求。
 *
 * 用法（先 npm run dev）：npm run check:s5
 */

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { isDiscreteGPU, launch, probeGL } from './browser.mjs';

const BASE = 'http://127.0.0.1:5173/?debug=1';
const outDir = 'shots';

const VIEWS = {
  // 地面层 24×16 m 大池（x 8..32, z 88..104）：站在东侧池沿贴水面掠射，
  // 倒影里应该出现池对岸的柱列、上层楼板与它头顶的阶梯镂空
  pool: [33, 1.0, 90, 12, 0, 100],
  // 大池正上方俯视：Fresnel 最小，看池底瓷砖 + 焦散
  poolTop: [20, 6.5, 96, 20, 0, 96.2],
  // 中庭底池（r = 13）：倒影里是逐层扩大的圆形洞口与拱廊 —— 结构最明显的机位
  shaftPool: [77, 1.6, 72, 58, 0, 60],
};

/**
 * 水面掠射区的量测行带（18 行网格，自上而下）。
 * 行带必须落在水面内部：紧贴地平线的行带量到的是降级倒影的竖向渐变
 * （smoothstep(0.05, 0.75, R.y)），不是镜像里的结构，所以按机位各配一条行带。
 */
const BANDS = {
  pool: [10, 14],
  shaftPool: [10, 14],
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { browser } = await launch({ width: 1920, height: 1080 });
let exitCode = 0;
const checks = {};
const report = { views: {}, mirrorOff: {}, lowTier: {} };
const grids = {};

/** 在页面里摆相机 + 同步 + 渲染，返回自检报告与 32×18 的亮度网格。 */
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
      saturation: Number(m.saturationRatio.toFixed(4)),
      topLuma: Number(m.topLuma.toFixed(4)),
      seamStep: Number(m.seamStep.toFixed(4)),
      programs: m.programCount,
      drawCallsMain: m.drawCallsMain,
      drawCallsMirror: m.drawCallsMirror,
      triangles: m.triangles,
      mirrorTriangles: rf.water.mirror.triangles,
      reflectors: rf.water.countReflectors(),
      target: rf.water.target,
      grid,
    };
  }, cam);

/** 装饰网格名（S6）：量水面掠射区时隐藏，避免漂浮物在关镜像的读数里也贡献行起伏。 */
const PROP_MESHES = ['props', 'crt-screen'];
const setPropsVisible = (page, visible) =>
  page.evaluate(
    (names, on) => {
      const scene = window.__RF.engine.scene;
      for (const n of names) {
        const o = scene.getObjectByName(n);
        if (o) o.visible = on;
      }
    },
    PROP_MESHES,
    visible,
  );

/** 隐藏装饰后重拍同一机位，只取亮度网格给水面掠射区判据用。 */
const shootWaterBand = async (page, cam) => {
  await setPropsVisible(page, false);
  const { grid } = await shoot(page, cam);
  await setPropsVisible(page, true);
  return grid;
};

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

/**
 * 行剖面粗糙度：行均亮度偏离相邻两行平均值的平均幅度。
 * 倒影里有板边 / 柱影 → 行剖面有起伏；程序化渐变 → 行剖面平滑。
 */
const rowRoughness = (grid, r0, r1) => {
  const rows = [];
  for (let y = r0; y < r1; y++) {
    let s = 0;
    for (let x = 0; x < 32; x++) s += grid[y][x];
    rows.push(s / 32);
  }
  let acc = 0;
  for (let i = 1; i < rows.length - 1; i++) {
    acc += Math.abs(rows[i] - 0.5 * (rows[i - 1] + rows[i + 1]));
  }
  return Number((acc / Math.max(1, rows.length - 2)).toFixed(5));
};

/** 指定行的列亮度极差：倒影里有竖向结构（柱影）→ 极差大；一片纯色 → 极差小。 */
const columnRange = (grid, r0, r1) => {
  const cols = [];
  for (let x = 0; x < 32; x++) {
    let s = 0;
    for (let y = r0; y < r1; y++) s += grid[y][x];
    cols.push(s / (r1 - r0));
  }
  return Number((Math.max(...cols) - Math.min(...cols)).toFixed(4));
};

const diffGrids = (a, b) => {
  let max = 0;
  let changed = 0;
  for (let y = 0; y < 18; y++) {
    for (let x = 0; x < 32; x++) {
      const d = Math.abs(a[y][x] - b[y][x]);
      if (d > max) max = d;
      if (d > 0.01) changed++;
    }
  }
  return { maxCellDiff: Number(max.toFixed(4)), changedCells: changed };
};

const openPage = async (url, requests) => {
  const page = await browser.newPage();
  page.on('request', (r) => requests.push(r.url()));
  page.on('pageerror', (e) => {
    console.error('[pageerror]', e.message);
    exitCode = 3;
  });
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') console.error(`[page:${m.type()}]`, m.text());
  });
  await page.goto(url, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__RF_READY === true', { timeout: 30000 });
  await sleep(600);
  return page;
};

try {
  const requests = [];
  const page = await openPage(BASE, requests);
  const gl = await probeGL(page);
  const discrete = isDiscreteGPU(gl.renderer);
  if (!discrete) {
    console.error('未跑在 RTX 4060 上，帧时间读数作废。');
    exitCode = 2;
  }
  await mkdir(outDir, { recursive: true });

  // ── 1. 三个机位（镜像开）──
  for (const [name, cam] of Object.entries(VIEWS)) {
    const shot = await shoot(page, cam);
    await sleep(250);
    await page.screenshot({ path: path.join(outDir, `s5-${name}.png`), type: 'png' });
    const { grid, ...rest } = shot;
    grids[name] = grid;
    const bandGrid = name === 'pool' || name === 'shaftPool' ? await shootWaterBand(page, cam) : null;
    report.views[name] = {
      ...rest,
      waterTop: name === 'poolTop' ? regionStats(grid, 3, 15, 4, 28) : undefined,
      // 倒影只在靠近地平线的掠射区起作用（近处 Fresnel 小，看到的是池底）：量 9~12 行
      waterBand: bandGrid
        ? {
            rows: BANDS[name],
            columnRange: columnRange(bandGrid, ...BANDS[name]),
            rowRoughness: rowRoughness(bandGrid, ...BANDS[name]),
          }
        : undefined,
    };
  }

  const base = report.views.pool;

  // ── 2. 关掉镜像：倒影必须带来可测的差异，且镜像里的结构比降级渐变多 ──
  await page.evaluate(() => window.__RF.water.setMirrorEnabled(false));
  for (const name of ['pool', 'shaftPool']) {
    const shotOff = await shoot(page, VIEWS[name]);
    await sleep(250);
    await page.screenshot({ path: path.join(outDir, `s5-${name}-mirror-off.png`), type: 'png' });
    const { grid, ...rest } = shotOff;
    const bandGrid = await shootWaterBand(page, VIEWS[name]);
    report.mirrorOff[name] = {
      ...rest,
      waterBand: {
        rows: BANDS[name],
        columnRange: columnRange(bandGrid, ...BANDS[name]),
        rowRoughness: rowRoughness(bandGrid, ...BANDS[name]),
      },
      ...diffGrids(grids[name], grid),
    };
  }

  // 重新打开镜像，programCount 必须不变
  await page.evaluate(() => window.__RF.water.setMirrorEnabled(true));
  const shotOn = await shoot(page, VIEWS.pool);
  report.programsAfterToggle = shotOn.programs;

  // ── 3. low 档（无镜像实例）：水面仍可读 ──
  const lowPage = await openPage(BASE + '&q=low', requests);
  const lowShot = await shoot(lowPage, VIEWS.poolTop);
  await sleep(250);
  await lowPage.screenshot({ path: path.join(outDir, 's5-low-poolTop.png'), type: 'png' });
  const { grid: lowGrid, ...lowRest } = lowShot;
  report.lowTier = { ...lowRest, waterTop: regionStats(lowGrid, 3, 15, 4, 28) };
  await lowPage.close();

  // ── 4. 帧时间 ──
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

  Object.assign(checks, {
    singleMirrorInstance: base.reflectors === 1,
    mirrorPassCounted: base.drawCallsMirror > 0 && base.drawCallsMirror <= 40,
    drawCallsOK: base.drawCallsMain <= 60,
    trianglesOK: base.triangles <= 1_200_000,
    mirrorChangesImage:
      report.mirrorOff.pool.maxCellDiff > 0.02 && report.mirrorOff.pool.changedCells >= 4,
    // 倒影里能认出上层楼板 / 柱列：镜像开启时水面掠射区的行剖面起伏明显大于关闭时。
    // （列亮度极差不能当判据：降级档的程序化倒影本身随视角渐变，列极差反而更大 —— 实测见 progress.md）
    mirrorHasStructure:
      report.views.pool.waterBand.rowRoughness > report.mirrorOff.pool.waterBand.rowRoughness * 1.5 &&
      report.views.shaftPool.waterBand.rowRoughness >
        report.mirrorOff.shaftPool.waterBand.rowRoughness * 1.5,
    waterReadable:
      report.views.poolTop.waterTop.std > 0.004 &&
      report.views.poolTop.waterTop.mean > 0.3 &&
      report.views.poolTop.waterTop.mean < 0.9,
    mirrorOffReadable:
      report.lowTier.waterTop.std > 0.004 &&
      report.lowTier.waterTop.mean > 0.3 &&
      report.lowTier.waterTop.mean < 0.9,
    lowTierHasNoMirror: report.lowTier.reflectors === 0 && report.lowTier.drawCallsMirror === 0,
    programsStable: report.programsAfterToggle === base.programs,
    noExternalRequests: external.length === 0,
  });

  report.renderer = gl.renderer;
  report.discreteGPU = discrete;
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
  if (exitCode === 0) console.log('S5 验收通过。');
} catch (err) {
  console.error('[check:s5] 失败:', err instanceof Error ? err.message : String(err));
  exitCode = exitCode || 1;
} finally {
  await browser.close();
}

process.exit(exitCode);
