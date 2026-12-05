#!/usr/bin/env node
/**
 * S3 压力验收：连飞 N 个 tile，量帧时间与内存。
 *
 * 断言：
 *   1. 主 pass drawCalls ≤ 60（与飞了多远无关）；
 *   2. 连飞 N 个 tile 后 renderer.info.memory.geometries 不增长；
 *   3. programCount 不变；
 *   4. p95 帧时间无尖峰（相对 p50 的倍数阈值）。
 *
 * 用法（先 npm run dev）：npm run stress:s3 -- --tiles 200
 */

import { isDiscreteGPU, launch, probeGL } from './browser.mjs';

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf('--' + name);
  return i === -1 ? fallback : argv[i + 1];
};

const tiles = Number(arg('tiles', 200));
const framesPerTile = Number(arg('frames', 3));
const url = arg('url', 'http://127.0.0.1:5173/?debug=1');
const spikeLimit = Number(arg('spike', 3));

const { browser } = await launch({ width: 1920, height: 1080 });

let exitCode = 0;
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => {
    console.error('[pageerror]', e.message);
    exitCode = 3;
  });

  await page.goto(url, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__RF_READY === true', { timeout: 30000 });

  const gl = await probeGL(page);
  if (!isDiscreteGPU(gl.renderer)) {
    console.error('未跑在 RTX 4060 上，本次测量作废。');
    exitCode = 2;
  }

  const result = await page.evaluate(
    async (tileCount, perTile) => {
      const rf = window.__RF;
      const cam = rf.engine.camera;
      const info = rf.engine.renderer.info;
      const period = rf.cfg.world.period;

      const geometriesStart = info.memory.geometries;
      const programsStart = info.programs.length;
      const frames = [];
      let last = performance.now();
      let i = 0;
      const total = tileCount * perTile;

      await new Promise((resolve) => {
        const tick = () => {
          const now = performance.now();
          frames.push(now - last);
          last = now;
          const tile = Math.floor(i / perTile);
          cam.position.set(tile * period + 20, 12, 20);
          cam.lookAt(tile * period + 64, 8, 64);
          rf.tileField.sync(cam.position, true);
          i++;
          if (i < total) requestAnimationFrame(tick);
          else resolve();
        };
        requestAnimationFrame(tick);
      });

      const sorted = frames.slice(5).sort((a, b) => a - b);
      const q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
      const measured = rf.measure();

      return {
        frames: sorted.length,
        p50: Number(q(0.5).toFixed(2)),
        p95: Number(q(0.95).toFixed(2)),
        worst: Number(sorted[sorted.length - 1].toFixed(2)),
        drawCallsMain: measured.drawCallsMain,
        triangles: measured.triangles,
        programCount: measured.programCount,
        programsStart,
        geometriesStart,
        geometriesEnd: info.memory.geometries,
        tilesInField: rf.tileField.tiles,
        batchCount: rf.tileField.drawCalls,
      };
    },
    tiles,
    framesPerTile,
  );

  const checks = {
    drawCalls: result.drawCallsMain <= 60,
    geometriesStable: result.geometriesEnd <= result.geometriesStart,
    programsStable: result.programCount === result.programsStart,
    noP95Spike: result.p95 <= result.p50 * spikeLimit,
  };

  console.log(
    JSON.stringify({ renderer: gl.renderer, tilesFlown: tiles, framesPerTile, ...result, checks }, null, 2),
  );

  for (const [name, ok] of Object.entries(checks)) {
    if (!ok) {
      console.error(`断言未通过: ${name}`);
      exitCode = exitCode || 1;
    }
  }
  if (exitCode === 0) console.log('S3 压力验收通过。');
} catch (err) {
  console.error('[stress:s3] 失败:', err instanceof Error ? err.message : String(err));
  exitCode = exitCode || 1;
} finally {
  await browser.close();
}

process.exit(exitCode);
