import { isDiscreteGPU, launch, probeGL } from './browser.mjs';

const url = 'http://127.0.0.1:5173/?debug=1';
const VIEWS = {
  hero: [96, 1.7, 20, 80, 4, 120],
  grazing: [20, 0.35, 96, 120, 0.2, 96],
  corner: [96, 1.3, 56, 88, 0.2, 60],
  shaft: [60, 1.6, 60, 60, 40, 61],
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 运行时可改的量：[uDayGain, uLampGain, envIntensity, hemiIntensity, exposure]
const SETS = JSON.parse(process.argv[2] ?? '[[1,0.85,0.32,0.1,1.08]]');
const only = process.argv[3] ? process.argv[3].split(',') : Object.keys(VIEWS);

const { browser } = await launch({ width: 1920, height: 1080 });
try {
  const page = await browser.newPage();
  await page.goto(url, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction('window.__RF_READY === true', { timeout: 30000 });
  await sleep(500);
  const gl = await probeGL(page);
  console.log('renderer:', gl.renderer, 'discrete:', isDiscreteGPU(gl.renderer));

  for (const set of SETS) {
    console.log('\n== set ' + set.join('/') + ' ==');
    for (const name of only) {
      const cam = VIEWS[name];
      const m = await page.evaluate(
        (c, d, l, env, hemi, exposure) => {
          const rf = window.__RF;
          rf.materials.uniforms.uDayGain.value = d;
          rf.materials.uniforms.uLampGain.value = l;
          rf.engine.scene.environmentIntensity = env;
          rf.engine.renderer.toneMappingExposure = exposure;
          const lights = rf.engine.scene.children.filter((o) => o.isHemisphereLight);
          if (lights[0]) lights[0].intensity = hemi;
          rf.setCamera(...c);
          rf.tileField.sync(rf.engine.camera.position, true);
          const r = rf.measure();
          // 分块颜色：3×3 网格的平均 sRGB
          const src = rf.engine.renderer.domElement;
          const cv = document.createElement('canvas');
          cv.width = 96;
          cv.height = 54;
          const ctx = cv.getContext('2d');
          ctx.drawImage(src, 0, 0, 96, 54);
          const px = ctx.getImageData(0, 0, 96, 54).data;
          const blocks = [];
          for (let by = 0; by < 3; by++) {
            for (let bx = 0; bx < 3; bx++) {
              let r0 = 0, g0 = 0, b0 = 0, n = 0;
              for (let y = by * 18; y < (by + 1) * 18; y++) {
                for (let x = bx * 32; x < (bx + 1) * 32; x++) {
                  const i = (y * 96 + x) * 4;
                  r0 += px[i]; g0 += px[i + 1]; b0 += px[i + 2]; n++;
                }
              }
              blocks.push([Math.round(r0 / n), Math.round(g0 / n), Math.round(b0 / n)]);
            }
          }
          return {
            luma: +r.meanLuma.toFixed(4),
            white: +r.pureWhiteRatio.toFixed(4),
            seam: +r.seamStep.toFixed(4),
            seamRow: r.seamRow,
            top: +r.topLuma.toFixed(3),
            sat: +r.saturationRatio.toFixed(4),
            blocks,
          };
        },
        cam,
        ...set,
      );
      console.log(name.padEnd(8), JSON.stringify(m));
      if (process.env.SHOTS) {
        await sleep(200);
        await page.screenshot({ path: 'shots/probe-' + name + '.png', type: 'png' });
      }
    }
  }
} finally {
  await browser.close();
}