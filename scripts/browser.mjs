import { existsSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

/**
 * 共享的浏览器启动器。
 *
 * 本机是双显卡笔记本：无头浏览器默认走 Intel 核显甚至 SwiftShader 软件渲染，
 * 直接测出来的是假数据。这里固定带上独显参数；调用方必须校验 renderer 字符串。
 */
export const GPU_ARGS = [
  '--use-angle=d3d11',
  '--force_high_performance_gpu',
  '--ignore-gpu-blocklist',
  '--no-first-run',
  '--no-default-browser-check',
  '--hide-scrollbars',
  '--mute-audio',
];

export function findBrowser(explicit) {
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

export async function launch({ width = 1920, height = 1080, dpr = 1, browser = null } = {}) {
  const executablePath = findBrowser(browser ?? process.env.RF_BROWSER ?? null);
  const instance = await puppeteer.launch({
    executablePath,
    headless: true,
    args: [...GPU_ARGS, `--window-size=${width},${height}`],
    defaultViewport: { width, height, deviceScaleFactor: dpr },
  });
  return { browser: instance, executablePath };
}

/** 在页面里探测 WebGL2 能力与实际渲染器。 */
export async function probeGL(page) {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return { webgl2: false, renderer: 'n/a', maxSamples: 0, maxTextureSize: 0 };
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      webgl2: true,
      renderer: String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)),
      maxSamples: gl.getParameter(gl.MAX_SAMPLES),
      maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    };
  });
}

export const isDiscreteGPU = (renderer) => /RTX 4060/i.test(renderer);
