#!/usr/bin/env node
/**
 * S2 验收：moduleSpec + validate，纯 Node，不起浏览器。
 *
 * 用 Vite 的 SSR 加载器直接跑 src 里的 TS（不需要额外装 tsx / ts-node）。
 * 断言：
 *   1. validateStructure() 对默认 seed 返回空数组；
 *   2. 同 seed 两次生成逐字节一致（确定性）；
 *   3. 换 seed 结构会变（确认 seed 真的在起作用）；
 *   4. 多个 seed 都通过 validate（生成器不是只对某一个 seed 侥幸成立）。
 *
 * 用法：npm run check:s2
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const server = await createServer({
  root,
  logLevel: 'error',
  appType: 'custom',
  server: { middlewareMode: true, watch: null, hmr: false },
});

let exitCode = 0;

try {
  const { buildModule } = await server.ssrLoadModule('/src/world/moduleSpec.ts');
  const { validateStructure } = await server.ssrLoadModule('/src/world/validate.ts');
  const { dreamConfig } = await server.ssrLoadModule('/src/core/dreamConfig.ts');

  const serialize = (spec) =>
    JSON.stringify(spec, (_key, value) => (value instanceof Uint8Array ? Array.from(value) : value));

  const defaultSeed = dreamConfig.world.seed;
  const seeds = [defaultSeed, 1, 2, 3, 42, 2026];

  const perSeed = [];
  for (const seed of seeds) {
    const first = buildModule(seed, dreamConfig);
    const second = buildModule(seed, dreamConfig);
    const deterministic = serialize(first) === serialize(second);
    const violations = validateStructure(first, dreamConfig);
    perSeed.push({ seed, deterministic, violations, spec: first });
    if (!deterministic) exitCode = 1;
    if (violations.length > 0) exitCode = 1;
  }

  const base = perSeed[0];
  const spec = base.spec;

  const differsFromOthers = perSeed.slice(1).every((entry) => serialize(entry.spec) !== serialize(spec));
  if (!differsFromOthers) exitCode = 1;

  const periodArea = spec.period * spec.period;
  const byKind = (list, key) => {
    const out = {};
    for (const item of list) out[item[key]] = (out[item[key]] ?? 0) + 1;
    return out;
  };

  const summary = {
    seed: defaultSeed,
    period: spec.period,
    cells: spec.cells,
    roofY: spec.roofY,
    roofTopY: spec.roofTopY,
    layers: spec.layers.map((layer) => ({
      index: layer.index,
      baseY: layer.baseY,
      height: layer.height,
      clear: Number(layer.clear.toFixed(2)),
      solid: `${(layer.solidRatio * 100).toFixed(1)}%`,
      pools: spec.pools.filter((p) => p.layer === layer.index).length,
      water: `${((spec.pools.filter((p) => p.layer === layer.index).reduce((s, p) => s + p.area, 0) / periodArea) * 100).toFixed(2)}%`,
      lamps: spec.lamps.filter((l) => l.layer === layer.index).length,
      deadLamps: spec.lamps.filter((l) => l.layer === layer.index && l.dead).length,
    })),
    columns: spec.columns.length,
    connectors: byKind(spec.connectors, 'kind'),
    loopStairs: spec.connectors.filter((c) => c.loop).length,
    bridges: spec.bridges.length,
    arcades: spec.arcades.length,
    pools: spec.pools.length,
    holes: byKind(spec.holes, 'reason'),
    lamps: spec.lamps.length,
    skylights: {
      count: spec.skylights.length,
      coverage: `${((spec.skylights.reduce((s, x) => s + x.area, 0) / periodArea) * 100).toFixed(2)}%`,
      round: spec.skylights.filter((x) => x.round).length,
    },
    anchors: byKind(spec.anchors, 'kind'),
    walls: spec.walls.length,
  };

  console.log(JSON.stringify(summary, null, 2));
  console.log('\n── 逐 seed 验收 ──');
  for (const entry of perSeed) {
    const status = entry.deterministic && entry.violations.length === 0 ? 'PASS' : 'FAIL';
    console.log(`seed=${entry.seed}\t${status}\t确定性=${entry.deterministic}\t违规=${entry.violations.length}`);
    for (const violation of entry.violations.slice(0, 10)) {
      const at = violation.at ? ` @(${violation.at.x}, ${violation.at.y}, ${violation.at.z})` : '';
      console.log(`   [${violation.code}] ${violation.message}${at}`);
    }
    if (entry.violations.length > 10) {
      console.log(`   … 另有 ${entry.violations.length - 10} 条`);
    }
  }
  console.log(`\n换 seed 结构确实变化: ${differsFromOthers}`);

  if (exitCode !== 0) {
    console.error('\nS2 验收未通过。');
  } else {
    console.log('\nS2 验收通过：validateStructure() 返回空数组，同 seed 逐字节一致。');
  }
} catch (err) {
  console.error('[check:s2] 失败:', err instanceof Error ? (err.stack ?? err.message) : String(err));
  exitCode = 1;
} finally {
  await server.close();
}

process.exit(exitCode);
