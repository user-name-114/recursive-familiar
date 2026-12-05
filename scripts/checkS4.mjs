#!/usr/bin/env node
/**
 * S4 验收：瓷砖材质 + 世界锚定 UV + IBL + 双通道顶点烘焙。
 *
 * 断言：
 *   1. 无外部资源请求（纹理全部运行时程序化生成）；
 *   2. day / lamp 两个通道能分别置 0，且各自产生可见变化；
 *   3. 关掉烘焙的对照与全开有明显差距；
 *   4. 切换通道时 programCount 恒定（只改 uniform）；
 *   5. 三个封闭视角 meanLuma 落在白天区间、pureWhite < 8%、fogOK；
 *      （shaft 仰视天窗只作参考：背景雾白决定它的亮度上限，S6 装上天窗后会更亮）
 *   6. 硬边探测器自检：把 camera.far 调短到 25 m，seamStep 必须超阈值 ——
 *      证明判据在 smoothing 之后仍然抓得到 far 切断；
 *   7. 跨一个周期（128 m）同一世界位置的两帧必须逐块一致 —— 世界锚定 UV 的直接证据；
 *   8. 主 pass drawCalls ≤ 60、三角形 ≤ 1.2M。
 *
 * 用法（先 npm run dev）：npm run check:s4
 */

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { isDiscreteGPU, launch, probeGL } from './browser.mjs';

const url = process.argv.includes('--url')
  ? process.argv[process.argv.indexOf('--url') + 1]
  : 'http://127.0.0.1:5173/?debug=1';
const outDir = 'shots';

const VIEWS = {
  // 主视角：站在地面层南侧看通高中庭 —— 底池、各层退台拱廊、连桥与顶层天窗同框
  hero: [64, 1.7, 96, 64, 9, 64],
  // 掠射角贴地：无人机贴地飞时最容易闪噪的机位（这条走廊顶棚没有洞口）
  grazing: [44, 0.35, 120, 120, 0.2, 120],
  // 柱脚 + 池沿：烘焙梯度（接触暗部 / 洞口边缘）的验收机位
  corner: [36, 1.3, 106, 28, 0.3, 102],
  // 中庭里斜仰视：各层拱廊与顶层天窗（参考机位，不参与 lumaOK）
  shaft: [64, 1.6, 72, 64, 40, 64],
};
/** 参与 lumaOK 断言的机位。 */
const ENCLOSED = ['hero', 'grazing', 'corner'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { browser } = await launch({ width: 1920, height: 1080 });
let exitCode = 0;

try {
  const page = await browser.newPage();
  const requests = [];
  page.on('request', (r) => requests.push(r.url()));
  page.on('pageerror', (e) => {
    console.error('[pageerror]', e.message);
    exitCode = 3;
  });

  await page.goto(url, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__RF_READY === true', { timeout: 30000 });
  await sleep(600);

  const gl = await probeGL(page);
  const discrete = isDiscreteGPU(gl.renderer);
  if (!discrete) {
    console.error('未跑在 RTX 4060 上，帧时间读数作废。');
    exitCode = 2;
  }

  const origin = new URL(url).origin;
  const external = requests.filter((u) => !u.startsWith(origin) && !u.startsWith('data:') && !u.startsWith('blob:'));

  await mkdir(outDir, { recursive: true });

  const base = await page.evaluate(() => {
    const rf = window.__RF;
    const m = rf.measure();
    return {
      bakeMs: Number(rf.bakeMs.toFixed(1)),
      bakeStats: rf.bakeStats,
      programs: m.programCount,
      drawCalls: m.drawCallsMain,
      triangles: m.triangles,
      textures: rf.engine.renderer.info.memory.textures,
      geometries: rf.engine.renderer.info.memory.geometries,
      anisotropy: rf.engine.renderer.capabilities.getMaxAnisotropy(),
    };
  });

  /** 摆相机 + 同步 tile + 渲染 + 自检；顺带把画面切成 16×9 块返回亮度。 */
  const shoot = (cam, extra = {}) =>
    page.evaluate(
      (c, ex) => {
        const rf = window.__RF;
        if (ex.far) {
          rf.engine.camera.far = ex.far;
          rf.engine.camera.updateProjectionMatrix();
        }
        rf.setCamera(...c);
        rf.tileField.sync(rf.engine.camera.position, true);
        const m = rf.measure();
        const cv = document.createElement('canvas');
        cv.width = 320;
        cv.height = 180;
        const ctx = cv.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(rf.engine.renderer.domElement, 0, 0, 320, 180);
        const d = ctx.getImageData(0, 0, 320, 180).data;
        const blocks = [];
        for (let by = 0; by < 9; by++) {
          for (let bx = 0; bx < 16; bx++) {
            let s = 0;
            let n = 0;
            for (let y = by * 20; y < (by + 1) * 20; y++) {
              for (let x = bx * 20; x < (bx + 1) * 20; x++) {
                const i = (y * 320 + x) * 4;
                s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
                n++;
              }
            }
            blocks.push(s / n / 255);
          }
        }
        return {
          meanLuma: Number(m.meanLuma.toFixed(4)),
          pureWhite: Number(m.pureWhiteRatio.toFixed(4)),
          saturation: Number(m.saturationRatio.toFixed(4)),
          topLuma: Number(m.topLuma.toFixed(4)),
          seamStep: Number(m.seamStep.toFixed(4)),
          seamRow: m.seamRow,
          fogOK: m.fogOK,
          paletteOK: m.paletteOK,
          lumaOK: m.lumaOK,
          blocks,
        };
      },
      cam,
      extra,
    );

  const shots = {};
  for (const [name, cam] of Object.entries(VIEWS)) {
    const report = await shoot(cam);
    await sleep(250);
    await page.screenshot({ path: path.join(outDir, `s4-${name}.png`), type: 'png' });
    const { blocks, ...rest } = report;
    shots[name] = rest;
  }

  // ── 硬边探测器自检：far 调短到 25 m，掠射机位上必须出现超阈值的台阶 ──
  const farCut = await shoot(VIEWS.grazing, { far: 25 });
  await page.evaluate(() => {
    const rf = window.__RF;
    rf.engine.camera.far = rf.cfg.render.far;
    rf.engine.camera.updateProjectionMatrix();
  });

  // ── 跨一个周期：同一世界位置（+128 m）两帧逐块一致 ──
  const period = 128;
  const a = VIEWS.hero;
  const shifted = [a[0] + period, a[1], a[2], a[3] + period, a[4], a[5]];
  const frameA = await shoot(a);
  const frameB = await shoot(shifted);
  let maxBlockDiff = 0;
  for (let i = 0; i < frameA.blocks.length; i++) {
    maxBlockDiff = Math.max(maxBlockDiff, Math.abs(frameA.blocks[i] - frameB.blocks[i]));
  }

  // ── 双通道对照：同一机位（hero），只改 uniform ──
  const channel = async (label, day, lampGain) => {
    const report = await page.evaluate(
      (d, l) => {
        const rf = window.__RF;
        rf.materials.uniforms.uDayGain.value = d;
        rf.materials.uniforms.uLampGain.value = l;
        const m = rf.measure();
        return {
          meanLuma: Number(m.meanLuma.toFixed(4)),
          pureWhite: Number(m.pureWhiteRatio.toFixed(4)),
          programs: m.programCount,
        };
      },
      day,
      lampGain,
    );
    await sleep(200);
    await page.screenshot({ path: path.join(outDir, `s4-${label}.png`), type: 'png' });
    return report;
  };

  await shoot(VIEWS.hero);
  const full = await channel('bake-full', 1, 0.85);
  const dayOff = await channel('bake-day0', 0, 0.85);
  const lampOff = await channel('bake-lamp0', 1, 0);
  const bakeOff = await channel('bake-off', 0, 0);
  await page.evaluate(() => {
    const rf = window.__RF;
    rf.materials.uniforms.uDayGain.value = 1;
    rf.materials.uniforms.uLampGain.value = rf.cfg.lighting.lamp.default;
  });

  // ── 帧时间（静态机位；注意本机电源状态）──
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

  const checks = {
    noExternalRequests: external.length === 0,
    programsStable: [full, dayOff, lampOff, bakeOff].every((r) => r.programs === base.programs),
    dayChannelVisible: Math.abs(full.meanLuma - dayOff.meanLuma) > 0.01,
    lampChannelVisible: Math.abs(full.meanLuma - lampOff.meanLuma) > 0.01,
    bakeOffDiffers: Math.abs(full.meanLuma - bakeOff.meanLuma) > 0.02,
    drawCallsOK: base.drawCalls <= 60,
    trianglesOK: base.triangles <= 1_200_000,
    lumaOK: ENCLOSED.every((n) => shots[n].lumaOK),
    pureWhiteOK: Object.values(shots).every((s) => s.pureWhite < 0.08),
    fogOK: Object.values(shots).every((s) => s.fogOK),
    paletteOK: Object.values(shots).every((s) => s.paletteOK),
    seamDetectorWorks: farCut.seamStep > 0.02,
    periodIdentical: maxBlockDiff < 0.01,
  };

  console.log(
    JSON.stringify(
      {
        renderer: gl.renderer,
        discreteGPU: discrete,
        base,
        views: shots,
        seamSelfTest: { far: 25, seamStep: farCut.seamStep, seamRow: farCut.seamRow },
        periodShift: { period, maxBlockDiff: Number(maxBlockDiff.toFixed(5)) },
        channels: { full, dayOff, lampOff, bakeOff },
        frameMs: { p50: q(0.5), p95: q(0.95), worst: q(sorted.length - 1) },
        externalRequests: external,
        checks,
      },
      null,
      2,
    ),
  );

  for (const [name, ok] of Object.entries(checks)) {
    if (!ok) {
      console.error(`断言未通过: ${name}`);
      exitCode = exitCode || 1;
    }
  }
  if (exitCode === 0) console.log('S4 验收通过。');
} catch (err) {
  console.error('[check:s4] 失败:', err instanceof Error ? err.message : String(err));
  exitCode = exitCode || 1;
} finally {
  await browser.close();
}

process.exit(exitCode);