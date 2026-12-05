#!/usr/bin/env node
/**
 * 定帧截图 + 渲染读数。
 *
 * 本机是双显卡笔记本：无头浏览器默认走 Intel 核显甚至 SwiftShader 软件渲染，
 * 直接测出来的是假数据。这里固定带上独显参数，并在读数里校验 renderer 字符串；
 * 不含 "RTX 4060" 时本脚本以退出码 2 结束 —— 本次测量作废。
 *
 * 用法（先 npm run dev）：
 *   npm run shot -- --out shots/sprint0.png
 *   npm run shot -- --out shots/sprint0.png --w 1280 --h 720 --query "q=high"
 *   npm run shot -- --probe                     # 只打印 WebGL renderer，不截图
 *   npm run shot -- --eval "window.__RF.engine.renderer.info.render"   # 读 draw calls / triangles
 *
 * 参数：
 *   --url <地址>         默认 http://127.0.0.1:5173/?debug=1
 *   --out <文件>         默认 shots/shot.png
 *   --w / --h / --dpr    视口，默认 1920 / 1080 / 1
 *   --query <串>         追加到地址的查询串，如 "q=medium&t=0"
 *   --ready <ms>         等待 window.__RF_READY 的超时，默认 30000
 *   --settle <ms>        就绪后再等一会儿再截，默认 800
 *   --eval <js>          截帧前在页面里执行并打印结果（JSON）
 *   --probe              只探测 WebGL 能力
 *   --browser <路径>     浏览器可执行文件；也可用环境变量 RF_BROWSER
 */

import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const DEFAULTS = {
  url: 'http://127.0.0.1:5173/?debug=1',
  out: 'shots/shot.png',
  w: 1920,
  h: 1080,
  dpr: 1,
  ready: 30000,
  settle: 800,
  query: '',
  eval: null,
  probe: false,
  browser: process.env.RF_BROWSER ?? null,
};

function parseArgs(argv) {
  const opt = { ...DEFAULTS };
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    const eq = raw.indexOf('=');
    const key = (eq === -1 ? raw : raw.slice(0, eq)).replace(/^--/, '');
    const inlineValue = eq === -1 ? null : raw.slice(eq + 1);
    const next = () => (inlineValue !== null ? inlineValue : argv[++i]);
    switch (key) {
      case 'url': opt.url = next(); break;
      case 'out': opt.out = next(); break;
      case 'w': opt.w = Number(next()); break;
      case 'h': opt.h = Number(next()); break;
      case 'dpr': opt.dpr = Number(next()); break;
      case 'ready': opt.ready = Number(next()); break;
      case 'settle': opt.settle = Number(next()); break;
      case 'query': opt.query = next(); break;
      case 'eval': opt.eval = next(); break;
      case 'probe': opt.probe = true; break;
      case 'browser': opt.browser = next(); break;
      default:
        console.error(`未知参数: ${raw}`);
        process.exit(1);
    }
  }
  return opt;
}

function findBrowser(explicit) {
  if (explicit) {
    if (!existsSync(explicit)) throw new Error(`浏览器不存在: ${explicit}`);
    return explicit;
  }
  const candidates = [
    process.env['ProgramFiles(x86)'] + '\\Microsoft\\Edge\\Application\\msedge.exe',
    process.env.ProgramFiles + '\\Microsoft\\Edge\\Application\\msedge.exe',
    process.env.ProgramFiles + '\\Google\\Chrome\\Application\\chrome.exe',
    process.env['ProgramFiles(x86)'] + '\\Google\\Chrome\\Application\\chrome.exe',
    process.env.LOCALAPPDATA + '\\Google\\Chrome\\Application\\chrome.exe',
  ];
  const hit = candidates.find((p) => p && existsSync(p));
  if (!hit) throw new Error('找不到 Edge / Chrome，请用 --browser 或 RF_BROWSER 指定');
  return hit;
}

// 实测：无头模式下不加 --force_high_performance_gpu 只会拿到 Intel 核显。
const GPU_ARGS = [
  '--use-angle=d3d11',
  '--force_high_performance_gpu',
  '--ignore-gpu-blocklist',
  '--no-first-run',
  '--no-default-browser-check',
  '--hide-scrollbars',
  '--mute-audio',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const opt = parseArgs(process.argv.slice(2));
const executablePath = findBrowser(opt.browser);
const url = opt.query ? opt.url + (opt.url.includes('?') ? '&' : '?') + opt.query : opt.url;

const browser = await puppeteer.launch({
  executablePath,
  headless: true,
  args: [...GPU_ARGS, `--window-size=${opt.w},${opt.h}`],
  defaultViewport: { width: opt.w, height: opt.h, deviceScaleFactor: opt.dpr },
});

let exitCode = 0;
try {
  const page = await browser.newPage();
  page.on('console', (m) => console.log(`[page:${m.type()}]`, m.text()));
  page.on('pageerror', (e) => {
    console.error('[pageerror]', e.message);
    exitCode = 3;
  });

  await page.goto(url, { waitUntil: 'load', timeout: 60000 });

  if (!opt.probe) {
    await page.waitForFunction('window.__RF_READY === true', { timeout: opt.ready });
    await sleep(opt.settle);
  }

  const gl = await page.evaluate(() => {
    const c = document.createElement('canvas');
    const ctx = c.getContext('webgl2');
    if (!ctx) return { webgl2: false, renderer: 'n/a', maxSamples: 0, maxTextureSize: 0 };
    const dbg = ctx.getExtension('WEBGL_debug_renderer_info');
    return {
      webgl2: true,
      renderer: String(dbg ? ctx.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : ctx.getParameter(ctx.RENDERER)),
      maxSamples: ctx.getParameter(ctx.MAX_SAMPLES),
      maxTextureSize: ctx.getParameter(ctx.MAX_TEXTURE_SIZE),
    };
  });

  const discrete = /RTX 4060/i.test(gl.renderer);

  let evalResult;
  if (opt.eval) {
    evalResult = await page.evaluate(opt.eval);
  }

  let outPath = null;
  if (!opt.probe && opt.out) {
    outPath = path.resolve(opt.out);
    await mkdir(path.dirname(outPath), { recursive: true });
    await page.screenshot({ path: outPath, type: 'png' });
  }

  console.log(
    JSON.stringify(
      { url, browser: executablePath, viewport: `${opt.w}x${opt.h}@${opt.dpr}`, ...gl, discreteGPU: discrete, eval: evalResult, screenshot: outPath },
      null,
      2,
    ),
  );

  if (!discrete) {
    console.error('警告：未跑在 RTX 4060 上，本次帧时间/性能读数作废。');
    exitCode = 2;
  }
} catch (err) {
  console.error('[shot] 失败:', err instanceof Error ? err.message : String(err));
  exitCode = exitCode || 1;
} finally {
  await browser.close();
}

process.exit(exitCode);
