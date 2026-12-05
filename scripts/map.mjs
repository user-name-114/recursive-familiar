import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const server = await createServer({ root, logLevel: 'error', appType: 'custom', server: { middlewareMode: true, watch: null, hmr: false } });
try {
  const { buildModule } = await server.ssrLoadModule('/src/world/moduleSpec.ts');
  const { dreamConfig } = await server.ssrLoadModule('/src/core/dreamConfig.ts');
  const spec = buildModule(dreamConfig.world.seed, dreamConfig);
  const N = spec.cells;
  const cell = spec.cell;
  const cols = new Set(spec.columns.map((c) => Math.floor(c.x / spec.cell) + ',' + Math.floor(c.z / spec.cell)));
  const layer = Number(process.argv[2] ?? 0);
  const rows = [];
  for (let cz = 0; cz < N; cz++) {
    let row = '';
    for (let cx = 0; cx < N; cx++) {
      const solid = spec.layers[layer].slabMask[cz * N + cx] === 1;
      const isCol = cols.has(cx + ',' + cz);
      const pool = spec.pools.some((p) => p.layer === layer && cx >= p.cells.cx0 && cx < p.cells.cx1 && cz >= p.cells.cz0 && cz < p.cells.cz1);
      const hole = spec.holes.some((h) => h.layer === layer && cx >= h.cells.cx0 && cx < h.cells.cx1 && cz >= h.cells.cz0 && cz < h.cells.cz1);
      row += hole ? 'O' : pool ? '~' : !solid ? '.' : isCol ? '#' : '+';
    }
    rows.push(String(cz * cell).padStart(3) + ' ' + row);
  }
  console.log('layer ' + layer + '  baseY=' + spec.layers[layer].baseY + '  (x = 列 index * ' + cell + ' m, 每格 ' + cell + ' m)');
  console.log('    ' + Array.from({ length: N }, (_, i) => (i % 8 === 0 ? String(i * cell).padStart(8, ' ').slice(-1) : ' ')).join(''));
  console.log(rows.join('\n'));
  console.log('\ncolumns: ' + spec.columns.length + '  sample:', JSON.stringify(spec.columns.slice(0, 3)));
  console.log('pools(layer ' + layer + '):', JSON.stringify(spec.pools.filter((p) => p.layer === layer).map((p) => ({ shape: p.shape, bounds: p.bounds, round: p.round, floorY: p.floorY, waterY: p.waterY, rimY: p.rimY }))));
  console.log('holes(layer ' + layer + '):', JSON.stringify(spec.holes.filter((h) => h.layer === layer).map((h) => ({ reason: h.reason, cells: h.cells, round: h.round }))));
  console.log('holes(layer ' + (layer + 1) + ') [= 本层顶棚洞口]:', JSON.stringify(spec.holes.filter((h) => h.layer === layer + 1).map((h) => ({ reason: h.reason, cells: h.cells, round: h.round }))));
  console.log('skylights:', JSON.stringify(spec.skylights.map((s) => ({ cells: s.cells, round: s.round }))));
  console.log('connectors(layer ' + layer + '):', JSON.stringify(spec.connectors.filter((c) => c.layer === layer).map((c) => ({ kind: c.kind, loop: c.loop, footprint: c.footprint }))));
} finally {
  await server.close();
}