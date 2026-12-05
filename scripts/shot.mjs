#!/usr/bin/env node
/**
 * 定帧截图 + 渲染读数（强制独立显卡；renderer 不含 RTX 4060 即作废本次测量）。
 *
 * 用法（先 npm run dev）：
 *   npm run shot -- --out shots/sprint3.png
 *   npm run shot -- --out shots/sprint3.png --eval "window.__RF.setCamera(128,3,64, 200,3,64)"
 *   npm run shot -- --probe
 *
 * 参数：
 *   --url <地址>         默认 http://127.0.0.1:5173/?debug=1
 *   --out <文件>         默认 shots/shot.png
 *   --w / --h / --dpr    视口，默认 1920 / 1080 / 1
 *   --query <串>         追加到地址的查询串，如 "q=medium"
 *   --ready <ms>         等待 window.__RF_READY 的超时，默认 30000
 *   --settle <ms>        就绪后再等一会儿再执行 --eval，默认 800
 *   --after <ms>         --eval 之后再等一会儿再截帧（等 tile 邻域重建），默认 400
 *   --eval <js>          截帧前在页面里执行并打印结果（JSON）
 *   --probe              只探测 WebGL 能力
 *   --browser <路径>     浏览器可执行文件；也可用环境变量 RF_BROWSER
 */

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { isDiscreteGPU, launch, probeGL } from './browser.mjs';

const DEFAULTS = {
  url: 'http://127.0.0.1:5173/?debug=1',
  out: 'shots/shot.png',
  w: 1920,
  h: 1080,
  dpr: 1,
  ready: 30000,
  settle: 800,
  after: 400,
  query: '',
  eval: null,
  probe: false,
  browser: null,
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
      case 'after': opt.after = Number(next()); break;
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const opt = parseArgs(process.argv.slice(2));
const url = opt.query ? opt.url + (opt.url.includes('?') ? '&' : '?') + opt.query : opt.url;

const { browser, executablePath } = await launch({
  width: opt.w,
  height: opt.h,
  dpr: opt.dpr,
  browser: opt.browser,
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

  const gl = await probeGL(page);
  const discrete = isDiscreteGPU(gl.renderer);

  let evalResult;
  if (opt.eval) {
    evalResult = await page.evaluate(opt.eval);
    await sleep(opt.after);
  }

  let outPath = null;
  if (!opt.probe && opt.out) {
    outPath = path.resolve(opt.out);
    await mkdir(path.dirname(outPath), { recursive: true });
    await page.screenshot({ path: outPath, type: 'png' });
  }

  console.log(
    JSON.stringify(
      {
        url,
        browser: executablePath,
        viewport: `${opt.w}x${opt.h}@${opt.dpr}`,
        ...gl,
        discreteGPU: discrete,
        eval: evalResult,
        screenshot: outPath,
      },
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
