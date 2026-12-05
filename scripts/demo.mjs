#!/usr/bin/env node
/**
 * 演示录制：60 s 自动飞行（地面层 → 中层 → 顶层 → 俯冲回底池 → 0 点 + 手电 → 清晨），
 * 用浏览器内 MediaRecorder 录成 WebM（不需要 ffmpeg），另外出两张对照定帧：
 *   shots/demo-noon.png         正午 + 灯 0.85
 *   shots/demo-night-torch.png  0 点 + 灯 0 + 手电
 *
 * 用法（先 npm run dev）：npm run demo
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isDiscreteGPU, launch, probeGL } from './browser.mjs';

const BASE = 'http://127.0.0.1:5173/?debug=1';
const outDir = 'shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { browser } = await launch({ width: 1280, height: 720 });
let exitCode = 0;

try {
  await mkdir(outDir, { recursive: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__RF_READY === true', { timeout: 30000 });
  await sleep(800);
  const gl = await probeGL(page);
  if (!isDiscreteGPU(gl.renderer)) {
    console.error('未跑在 RTX 4060 上，录制可能掉帧。');
    exitCode = 2;
  }

  // ── 两张对照定帧 ──
  const stills = await page.evaluate(() => {
    const rf = window.__RF;
    rf.lookAt(64, 1.7, 96, 64, 9, 64);
    rf.panel.setValues({ time: 13, lamp: 0.85, torchOn: false, torchGain: 0.6 });
    const noon = rf.measure();
    return { noon: { luma: Number(noon.meanLuma.toFixed(4)), pass: noon.pass, programs: noon.programCount } };
  });
  await sleep(300);
  await page.screenshot({ path: path.join(outDir, 'demo-noon.png'), type: 'png' });

  const night = await page.evaluate(() => {
    const rf = window.__RF;
    rf.lookAt(64, 1.7, 96, 64, 0.2, 70);
    rf.panel.setValues({ time: 0, lamp: 0, torchOn: true, torchGain: 0.6 });
    const m = rf.measure();
    return { luma: Number(m.meanLuma.toFixed(4)), pass: m.pass, programs: m.programCount };
  });
  await sleep(300);
  await page.screenshot({ path: path.join(outDir, 'demo-night-torch.png'), type: 'png' });
  console.log('定帧：', JSON.stringify({ stills, night }));

  // ── 时间线定帧：seek 到 6 个时刻各出一张（可复现）──
  for (const at of [5, 15, 25, 35, 45, 55]) {
    await page.evaluate((t) => {
      const rf = window.__RF;
      rf.demo.seek(t);
      rf.measure();
    }, at);
    await sleep(300);
    await page.screenshot({ path: path.join(outDir, `demo-t${String(at).padStart(2, '0')}.png`), type: 'png' });
  }

  // ── 60 s 录制 ──
  const supported = await page.evaluate(() => {
    const canvas = window.__RF.engine.renderer.domElement;
    if (typeof MediaRecorder === 'undefined' || !canvas.captureStream) return null;
    const types = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    return types.find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
  });
  if (!supported) {
    console.error('浏览器不支持 MediaRecorder / captureStream，无法录制视频。');
    exitCode = exitCode || 1;
  } else {
    await page.evaluate((mime) => {
      const canvas = window.__RF.engine.renderer.domElement;
      const stream = canvas.captureStream(30);
      const chunks = [];
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      window.__REC = { rec, chunks, mime };
      rec.start(1000);
    }, supported);

    await page.evaluate(() => {
      const rf = window.__RF;
      rf.lookAt(20, 2, 96, 60, 4, 96);
      rf.panel.setValues({ time: 13, lamp: 0.85, torchOn: false, torchGain: 0.6 });
      rf.demo.start();
    });
    console.log('录制中（60 s）…');
    await sleep(61000);

    const result = await page.evaluate(async () => {
      const { rec, chunks, mime } = window.__REC;
      const done = new Promise((resolve) => {
        rec.onstop = resolve;
      });
      rec.stop();
      await done;
      const blob = new Blob(chunks, { type: mime });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      }
      return { mime, bytes: bytes.length, b64: btoa(bin), seconds: window.__RF.demo.seconds };
    });

    const file = path.join(outDir, 'demo.webm');
    await writeFile(file, Buffer.from(result.b64, 'base64'));
    console.log(`演示视频：${file}（${(result.bytes / 1048576).toFixed(1)} MB，${result.mime}，时间线 ${result.seconds.toFixed(1)} s）`);
    if (result.bytes < 100_000) {
      console.error('录制文件过小，可能没有录到画面。');
      exitCode = exitCode || 1;
    }
  }

  if (errors.length > 0) {
    console.error('[pageerror]', errors);
    exitCode = exitCode || 1;
  }
} catch (err) {
  console.error('[demo] 失败:', err instanceof Error ? err.message : String(err));
  exitCode = exitCode || 1;
} finally {
  await browser.close();
}

process.exit(exitCode);
