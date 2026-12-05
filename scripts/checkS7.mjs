#!/usr/bin/env node
/**
 * S7 验收：飞行 + 章节 + 变体。
 * 碰撞按作者要求暂缓，不在本脚本断言（相机可以穿过楼板与柱）。
 *
 * 断言：
 *   1. 飞行：推进 2 s 的位移接近巡航速度 × 时间；pitch 钳制 ±85°；转向有 120 ms 平滑；
 *   2. 水面可穿：俯冲能穿过水面；
 *   3. 方向键 / 空格 keydown 被 preventDefault（页面不滚动）；
 *   4. 变体：原点 tile 为基准（无生效轴）；其余 tile 恰好 1~2 个轴生效且都偏离中性值；
 *      同坐标两次取值逐字节一致；相邻 tile 取值确实不同；飞过去再飞回来，同一 tile 的变体一致；
 *   5. 章节：地面层 ARRIVAL、中层 RECOGNITION、顶层 SLIP；穿越 3 个周期后回到地面层为 RETURN；
 *   6. idle：空闲 20 s 进入展示模式，poke 后立刻交还控制权；
 *   7. 章节 / 变体切换前后 programCount 不变（只写 uniform 与材质属性）；
 *   8. 变体扫描：48 个 tile 用同一基准机位，亮度都落在 0.60~0.86、纯白 <8%、三角形数一致。
 *
 * 用法（先 npm run dev）：npm run check:s7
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

  /** 把机位摆好、把氛围插值收敛到稳态，再同步渲染一帧取读数。 */
  const settleAndMeasure = (cam) =>
    page.evaluate((c) => {
      const rf = window.__RF;
      rf.lookAt(...c);
      const snap = rf.simulate(0.05);
      for (let i = 0; i < 24; i++) rf.atmosphere.update(0.5, snap.chapter, snap.variant);
      const m = rf.measure();
      return {
        chapter: snap.chapter,
        tile: [snap.tileX, snap.tileZ],
        variant: snap.variant,
        meanLuma: Number(m.meanLuma.toFixed(4)),
        pureWhite: Number(m.pureWhiteRatio.toFixed(4)),
        programs: m.programCount,
        drawCallsMain: m.drawCallsMain,
        triangles: m.triangles,
      };
    }, cam);

  const report = await page.evaluate(() => {
    const rf = window.__RF;
    const cfg = rf.cfg;
    const out = {};

    // ── 1. 飞行 ──
    rf.lookAt(20, 4, 64, 60, 4, 64);
    const p0 = rf.snapshot();
    const s1 = rf.simulate(2, { thrust: true });
    const moved = Math.hypot(s1.x - p0.x, s1.y - p0.y, s1.z - p0.z);
    out.flight = {
      moved: Number(moved.toFixed(3)),
      expected: Number((cfg.flight.cruiseSpeed * 2).toFixed(3)),
      speed: Number(s1.speed.toFixed(3)),
      dirX: Number(((s1.x - p0.x) / Math.max(1e-6, moved)).toFixed(4)),
      driftY: Number((s1.y - p0.y).toFixed(4)),
    };
    rf.lookAt(20, 4, 64, 20, 40, 64);
    const s2 = rf.simulate(1.5, { pitch: 1 });
    out.pitchClampDeg = Number(((s2.pitch * 180) / Math.PI).toFixed(2));
    rf.lookAt(20, 4, 64, 60, 4, 64);
    const s3 = rf.simulate(1 / 120, { yaw: 1 });
    const s4 = rf.simulate(1, { yaw: 1 });
    out.turn = {
      firstStepDegPerSec: Number(s3.yawRate.toFixed(2)),
      fullDegPerSec: Number(s4.yawRate.toFixed(2)),
      target: cfg.flight.yawRateDeg,
    };

    // ── 2. 水面可穿 ──
    const pool = rf.spec.pools.find((p) => p.layer === 0 && !p.round && p.depth > 1.5) ?? rf.spec.pools[0];
    const cx = (pool.bounds.x0 + pool.bounds.x1) / 2;
    const cz = (pool.bounds.z0 + pool.bounds.z1) / 2;
    rf.lookAt(cx, 2.5, cz, cx, -1, cz);
    const s5 = rf.simulate(1.5, { thrust: true });
    out.water = { waterY: pool.waterY, floorY: pool.floorY, y: Number(s5.y.toFixed(3)), passed: s5.y < pool.waterY - 0.1 };

    // ── 4. 变体（纯函数）──
    const neutral = { tint: cfg.variantAxes.tint[0], lampTemp: 'neutral', waterLevel: 0, fogBias: 1 };
    const value = (v, axis) => (axis === 'tint' ? v.tint : axis === 'lampTemp' ? v.lampTemp : axis === 'waterLevel' ? v.waterLevel : v.fogBias);
    let bad = 0;
    let active = 0;
    for (let tx = -3; tx <= 3; tx++) {
      for (let tz = -3; tz <= 3; tz++) {
        const v = rf.variantAt(tx, tz);
        if (tx === 0 && tz === 0) {
          if (v.active.length !== 0) bad++;
          continue;
        }
        if (v.active.length < 1 || v.active.length > 2) bad++;
        for (const axis of v.active) if (value(v, axis) === neutral[axis]) bad++;
        active++;
      }
    }
    let differing = 0;
    let pairs = 0;
    for (let tx = -3; tx <= 2; tx++) {
      for (let tz = -3; tz <= 3; tz++) {
        pairs++;
        if (JSON.stringify(rf.variantAt(tx, tz)) !== JSON.stringify(rf.variantAt(tx + 1, tz))) differing++;
      }
    }
    out.variant = {
      origin: rf.variantAt(0, 0),
      tiles: active,
      bad,
      deterministic: JSON.stringify(rf.variantAt(3, -2)) === JSON.stringify(rf.variantAt(3, -2)),
      differing,
      pairs,
    };

    // 飞过去再飞回来：同一 tile 的变体必须一致
    rf.lookAt(120, 4, 64, 200, 4, 64);
    const away = rf.simulate(2, { thrust: true, boost: true });
    rf.lookAt(150, 4, 64, 40, 4, 64);
    const back = rf.simulate(2.5, { thrust: true, boost: true });
    out.roundTrip = {
      awayTile: [away.tileX, away.tileZ],
      awayTileCount: away.tileCount,
      awayMatches: JSON.stringify(away.variant) === JSON.stringify(rf.variantAt(away.tileX, away.tileZ)),
      backTile: [back.tileX, back.tileZ],
      backTileCount: back.tileCount,
      backMatches: JSON.stringify(back.variant) === JSON.stringify(rf.variantAt(back.tileX, back.tileZ)),
    };

    // ── 5. 章节 ──
    out.chapters = {
      ground: rf.chapterAt(2, 0),
      mid: rf.chapterAt(12, 0),
      top: rf.chapterAt(30, 0),
      groundAfter3: rf.chapterAt(2, 3),
      groundAfter4: rf.chapterAt(2, 4),
      midAfter3: rf.chapterAt(12, 3),
    };

    // ── 6. idle ──
    rf.setIdleEnabled(true);
    const idleAfter = rf.idle.update(cfg.flight.idleAfterSec + 1);
    rf.idle.poke();
    const idlePoked = rf.idle.update(0.1);
    rf.setIdleEnabled(false);
    out.idle = { idleAfter, idlePoked };

    // ── 3. 键盘 preventDefault（放最后，避免影响前面的机位）──
    const arrow = new KeyboardEvent('keydown', { code: 'ArrowDown', key: 'ArrowDown', cancelable: true, bubbles: true });
    window.dispatchEvent(arrow);
    const space = new KeyboardEvent('keydown', { code: 'Space', key: ' ', cancelable: true, bubbles: true });
    window.dispatchEvent(space);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowDown', key: 'ArrowDown', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', key: ' ', bubbles: true }));
    out.keys = { arrowPrevented: arrow.defaultPrevented, spacePrevented: space.defaultPrevented };

    return out;
  });

  // ── 7. 章节 / 变体切换前后的 programCount 与亮度 ──
  const ground = await settleAndMeasure([64, 1.7, 96, 64, 9, 64]);
  await sleep(250);
  await page.screenshot({ path: path.join(outDir, 's7-ground.png'), type: 'png' });
  const mid = await settleAndMeasure([64, 12, 96, 64, 12, 64]);
  await sleep(250);
  await page.screenshot({ path: path.join(outDir, 's7-mid.png'), type: 'png' });
  const neighbour = await settleAndMeasure([192, 4, 96, 192, 9, 64]);
  await sleep(250);
  await page.screenshot({ path: path.join(outDir, 's7-variant.png'), type: 'png' });

  // ── 8. 变体扫描：48 个 tile 用同一个基准机位，谁都不许把画面冲白或压暗 ──
  const scan = await page.evaluate(() => {
    const rf = window.__RF;
    const P = 128;
    const rows = [];
    for (let tx = -3; tx <= 3; tx++) {
      for (let tz = -3; tz <= 3; tz++) {
        if (tx === 0 && tz === 0) continue;
        const bx = tx * P;
        const bz = tz * P;
        rf.lookAt(bx + 64, 1.7, bz + 96, bx + 64, 9, bz + 64);
        const s = rf.snapshot();
        for (let i = 0; i < 30; i++) rf.atmosphere.update(0.5, s.chapter, s.variant);
        const m = rf.measure();
        rows.push({
          tile: `${tx},${tz}`,
          axes: s.variant.active.join('+'),
          dry: s.variant.waterLevel === 'dry',
          luma: Number(m.meanLuma.toFixed(4)),
          pureWhite: Number(m.pureWhiteRatio.toFixed(4)),
          triangles: m.triangles,
        });
      }
    }
    const luma = rows.map((r) => r.luma);
    const wet = rows.filter((r) => !r.dry);
    const dry = rows.filter((r) => r.dry);
    const wetTri = new Set(wet.map((r) => r.triangles));
    return {
      tiles: rows.length,
      lumaMax: Math.max(...luma),
      lumaMin: Math.min(...luma),
      pureWhiteMax: Math.max(...rows.map((r) => r.pureWhite)),
      wetTiles: wet.length,
      dryTiles: dry.length,
      wetTriangleKinds: wetTri.size,
      wetTriangles: wet[0]?.triangles ?? 0,
      dryTrianglesMax: dry.length ? Math.max(...dry.map((r) => r.triangles)) : 0,
      oddTiles: rows.filter((r) => !r.dry && r.triangles !== wet[0].triangles).map((r) => r.tile),
    };
  });

  const checks = {
    variantLumaInBand: scan.lumaMin > 0.6 && scan.lumaMax < 0.86,
    variantPureWhiteUnder8: scan.pureWhiteMax < 0.08,
    // 结构层不随变体改变：有水的 tile 三角形数完全一致，干涸的 tile 只会更少（隐藏水面与镜像）
    variantSameStructure:
      scan.wetTriangleKinds === 1 && scan.wetTriangles > 0 && scan.dryTrianglesMax < scan.wetTriangles && scan.oddTiles.length === 0,
    flightMoves: report.flight.moved > report.flight.expected * 0.8 && report.flight.moved < report.flight.expected * 1.05,
    flightDirection: report.flight.dirX > 0.999 && Math.abs(report.flight.driftY) < 0.01,
    pitchClamped: Math.abs(report.pitchClampDeg - 85) < 0.5,
    turnSmoothed: report.turn.firstStepDegPerSec < report.turn.target * 0.2 && report.turn.fullDegPerSec > report.turn.target * 0.95,
    waterPassable: report.water.passed,
    keysPrevented: report.keys.arrowPrevented && report.keys.spacePrevented,
    originTileNeutral: report.variant.origin.active.length === 0,
    variantAxesValid: report.variant.bad === 0 && report.variant.tiles === 48,
    variantDeterministic: report.variant.deterministic,
    variantDiffersBetweenTiles: report.variant.differing / report.variant.pairs > 0.9,
    variantRoundTrip: report.roundTrip.awayTile[0] === 1 && report.roundTrip.backTile[0] === 0 && report.roundTrip.awayMatches && report.roundTrip.backMatches && report.roundTrip.backTileCount > report.roundTrip.awayTileCount,
    chaptersByHeight: report.chapters.ground === 'ARRIVAL' && report.chapters.mid === 'RECOGNITION' && report.chapters.top === 'SLIP',
    chapterReturn: report.chapters.groundAfter3 === 'RETURN' && report.chapters.groundAfter4 === 'ARRIVAL' && report.chapters.midAfter3 === 'RECOGNITION',
    idleEntersAndLeaves: report.idle.idleAfter === true && report.idle.idlePoked === false,
    programsStable: ground.programs === mid.programs && mid.programs === neighbour.programs,
    pureWhiteUnder8: [ground, mid, neighbour].every((s) => s.pureWhite < 0.08),
  };

  console.log(JSON.stringify({ renderer: gl.renderer, discreteGPU: discrete, report, shots: { ground, mid, neighbour }, scan, checks }, null, 2));
  for (const [name, ok] of Object.entries(checks)) {
    if (!ok) {
      console.error(`断言未通过: ${name}`);
      exitCode = exitCode || 1;
    }
  }
  if (exitCode === 0) console.log('S7 验收通过。');
} catch (err) {
  console.error('[check:s7] 失败:', err instanceof Error ? err.message : String(err));
  exitCode = exitCode || 1;
} finally {
  await browser.close();
}

process.exit(exitCode);
